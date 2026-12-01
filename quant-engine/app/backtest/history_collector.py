"""Historical candle collector for IQ Option PRACTICE (A.8.2).

Read-only, manual and resumable. It pages BACKWARDS through closed candles
with the existing persistent session (``IqSession.fetch_candles(...,
end_time=...)``), validates every candle, never fills a gap and never
fabricates a candle. In ``measure-depth`` mode it keeps no candles and only
reports how far back the source answers.

Nothing here runs on import, on backend start or on a schedule. The CLI
``app.cli.collect_iq_option_history`` refuses to run without an explicit
authorisation flag (A.8.3 is blocked until the owner authorises it).
"""

import json
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Protocol

from app.backtest.candles import (
    TIMEFRAME_SECONDS,
    CandleRejection,
    candle_to_record,
    parse_time,
    validate_candle,
    validate_series,
)
from app.backtest.synthetic import DATASET_SCHEMA
from app.domain.candle import Candle
from app.signals.series_window import find_gaps

COLLECTOR_VERSION = "iq-history-collector@2"
# Session errors that must stop the run at once, without any retry or new login.
FATAL_SOURCE_CODES = frozenset(
    {
        "IQ_OPTION_CREDENTIALS_MISSING",
        "IQ_OPTION_AUTH_FAILED",
        "IQ_OPTION_PRACTICE_NOT_CONFIRMED",
        "IQ_OPTION_RECONNECT_BACKOFF",
    }
)
MAX_PAGE_SIZE = 1000


class CandlePageSource(Protocol):
    """One backwards page: closed candles whose close is at or before ``end_time``."""

    def fetch_page(
        self, symbol: str, timeframe: str, count: int, end_time: datetime
    ) -> Sequence[Candle]: ...


class SessionPageSource:
    """Adapter over the persistent gateway session (PRACTICE verified at login)."""

    def __init__(self, session) -> None:  # IqSession; untyped to avoid a hard import
        self._session = session

    def fetch_page(
        self, symbol: str, timeframe: str, count: int, end_time: datetime
    ) -> Sequence[Candle]:
        return self._session.fetch_candles(symbol, timeframe, count, end_time=end_time).candles


@dataclass(slots=True)
class CollectorConfig:
    symbol: str
    timeframe: str
    end: datetime
    start: datetime | None = None
    mode: str = "collect"  # "collect" | "measure-depth"
    page_size: int = MAX_PAGE_SIZE
    min_interval_seconds: float = 2.0
    max_requests: int = 500
    max_consecutive_errors: int = 3
    error_backoff_seconds: float = 10.0

    def __post_init__(self) -> None:
        if self.timeframe not in TIMEFRAME_SECONDS:
            raise ValueError("timeframe must be 1m, 5m or 15m")
        if self.mode not in ("collect", "measure-depth"):
            raise ValueError("mode must be collect or measure-depth")
        if not 1 <= self.page_size <= MAX_PAGE_SIZE:
            raise ValueError("page_size must be between 1 and 1000")
        if self.min_interval_seconds < 0.5:
            raise ValueError("min_interval_seconds must be at least 0.5 (rate limit)")
        if self.start is not None and self.start >= self.end:
            raise ValueError("start must be before end")


@dataclass(slots=True)
class CollectorState:
    """Persisted after every page so an interrupted run resumes where it stopped."""

    cursor: str  # end_time of the next page (ISO)
    earliest_open: str | None = None
    requests: int = 0
    errors: int = 0
    candles_received: int = 0
    raw_received: int = 0
    rejected: dict[str, int] = field(default_factory=dict)
    finished: bool = False
    stop_reason: str | None = None

    def to_json(self) -> dict[str, object]:
        return {
            "cursor": self.cursor,
            "earliestOpen": self.earliest_open,
            "requests": self.requests,
            "errors": self.errors,
            "candlesReceived": self.candles_received,
            "rawReceived": self.raw_received,
            "rejected": self.rejected,
            "finished": self.finished,
            "stopReason": self.stop_reason,
        }

    @staticmethod
    def from_json(data: dict[str, object]) -> "CollectorState":
        return CollectorState(
            cursor=str(data["cursor"]),
            earliest_open=data.get("earliestOpen"),  # type: ignore[arg-type]
            requests=int(data.get("requests", 0)),  # type: ignore[arg-type]
            errors=int(data.get("errors", 0)),  # type: ignore[arg-type]
            candles_received=int(data.get("candlesReceived", 0)),  # type: ignore[arg-type]
            raw_received=int(data.get("rawReceived", 0)),  # type: ignore[arg-type]
            rejected=dict(data.get("rejected", {})),  # type: ignore[arg-type]
            finished=bool(data.get("finished", False)),
            stop_reason=data.get("stopReason"),  # type: ignore[arg-type]
        )


class HistoryCollector:
    def __init__(
        self,
        source: CandlePageSource,
        config: CollectorConfig,
        work_directory: Path,
        clock: Callable[[], datetime] = lambda: datetime.now(tz=UTC),
        sleep: Callable[[float], None] = time.sleep,
        monotonic: Callable[[], float] = time.monotonic,
        log: Callable[[str, dict[str, object]], None] = lambda event, data: None,
    ) -> None:
        self._source = source
        self._config = config
        self._clock = clock
        self._sleep = sleep
        self._monotonic = monotonic
        self._log = log
        self._last_request: float | None = None
        stem = f"{config.symbol}-{config.timeframe}-{config.mode}"
        work_directory.mkdir(parents=True, exist_ok=True)
        self.state_path = work_directory / f"{stem}.state.json"
        self.partial_path = work_directory / f"{stem}.partial.jsonl"

    # ------------------------------------------------------------------ state

    def load_state(self) -> CollectorState:
        if self.state_path.exists():
            state = CollectorState.from_json(json.loads(self.state_path.read_text("utf-8")))
            self._log("collector_resumed", state.to_json())
            return state
        return CollectorState(cursor=self._config.end.isoformat())

    def _save(self, state: CollectorState) -> None:
        temporary = self.state_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(state.to_json()), "utf-8")
        temporary.replace(self.state_path)

    # ------------------------------------------------------------------- loop

    def _rate_limit(self) -> None:
        if self._last_request is not None:
            wait = self._config.min_interval_seconds - (self._monotonic() - self._last_request)
            if wait > 0:
                self._sleep(wait)
        self._last_request = self._monotonic()

    def run(self) -> CollectorState:
        config = self._config
        state = self.load_state()
        consecutive_errors = 0
        interval = timedelta(seconds=TIMEFRAME_SECONDS[config.timeframe])

        while not state.finished:
            if state.requests >= config.max_requests:
                state.stop_reason = "MAX_REQUESTS_REACHED_RESUMABLE"
                break

            cursor = parse_time(state.cursor)
            self._rate_limit()
            state.requests += 1

            try:
                page = list(
                    self._source.fetch_page(
                        config.symbol, config.timeframe, config.page_size, cursor
                    )
                )
            except ValueError:
                # The session could not parse a page (e.g. an inconsistent candle
                # from the source). A single candle cannot be skipped there, so
                # the run stops, resumably, without inventing or dropping data.
                state.errors += 1
                state.rejected["PAGE_PARSE_ERROR"] = state.rejected.get("PAGE_PARSE_ERROR", 0) + 1
                state.stop_reason = "SOURCE_PAGE_INVALID_RESUMABLE"
                self._log("collector_page_invalid", {"request": state.requests})
                self._save(state)
                break
            except Exception as error:
                code = getattr(error, "code", None)
                if not isinstance(
                    error, (TimeoutError, ConnectionError, OSError, RuntimeError)
                ) and not isinstance(code, str):
                    raise
                if code in FATAL_SOURCE_CODES:
                    # Authentication / PRACTICE / back-off: stop now, never retry.
                    state.errors += 1
                    state.stop_reason = f"FATAL_{code}"
                    self._log("collector_fatal_error", {"request": state.requests, "code": code})
                    self._save(state)
                    break
                state.errors += 1
                consecutive_errors += 1
                self._log(
                    "collector_request_failed",
                    {"request": state.requests, "error": type(error).__name__, "code": code},
                )
                self._save(state)
                if consecutive_errors >= config.max_consecutive_errors:
                    state.stop_reason = "SOURCE_ERROR_RESUMABLE"
                    break
                self._sleep(config.error_backoff_seconds)
                continue

            consecutive_errors = 0
            state.raw_received += len(page)
            collected_at = self._clock()
            # Only strictly older candles make progress; anything else is ignored.
            older = [candle for candle in page if candle.timestamp + interval <= cursor]
            accepted: list[Candle] = []

            for candle in older:
                try:
                    accepted.append(
                        validate_candle(candle_to_record(candle), config.timeframe, collected_at)
                    )
                except CandleRejection as rejection:
                    state.rejected[rejection.reason] = state.rejected.get(rejection.reason, 0) + 1

            self._log(
                "collector_page",
                {
                    "request": state.requests,
                    "endTime": cursor.isoformat(),
                    "received": len(page),
                    "older": len(older),
                    "accepted": len(accepted),
                },
            )

            if not older:
                state.finished = True
                state.stop_reason = "NO_OLDER_CANDLES"
                self._save(state)
                break

            earliest = min(candle.timestamp for candle in older)
            state.candles_received += len(accepted)
            state.earliest_open = earliest.isoformat()
            state.cursor = earliest.isoformat()

            if config.mode == "collect" and accepted:
                with self.partial_path.open("a", encoding="utf-8") as stream:
                    for candle in accepted:
                        stream.write(json.dumps(candle_to_record(candle)) + "\n")

            if config.start is not None and earliest <= config.start:
                state.finished = True
                state.stop_reason = "START_REACHED"

            self._save(state)

        self._save(state)
        self._log("collector_stopped", state.to_json())
        return state

    # --------------------------------------------------------------- outputs

    def depth_report(self, state: CollectorState) -> dict[str, object]:
        return {
            "type": "depth-report",
            "collector": COLLECTOR_VERSION,
            "symbol": self._config.symbol,
            "timeframe": self._config.timeframe,
            "requestedEnd": self._config.end.isoformat(),
            "earliestOpenReturned": state.earliest_open,
            "stopReason": state.stop_reason,
            "requests": state.requests,
            "errors": state.errors,
            "candlesSeen": state.candles_received,
            "rejected": state.rejected,
            "note": "Measured depth only; no candle is stored or fabricated.",
        }

    def finalize(self, state: CollectorState, output: Path) -> dict[str, object]:
        """Writes the dataset file (manifest + validated candles). Gaps are listed, never filled."""
        if self._config.mode != "collect":
            raise ValueError("only collect mode produces a dataset")

        raws = []
        if self.partial_path.exists():
            for line in self.partial_path.read_text("utf-8").splitlines():
                if line.strip():
                    raws.append(json.loads(line))

        validated = validate_series(raws, self._config.timeframe)
        candles = [
            candle
            for candle in validated.candles
            if (self._config.start is None or candle.timestamp >= self._config.start)
            and candle.timestamp < self._config.end
        ]
        gaps = find_gaps(candles, TIMEFRAME_SECONDS[self._config.timeframe])
        rejected = dict(state.rejected)
        for reason, count in validated.rejected.items():
            rejected[reason] = rejected.get(reason, 0) + count

        header = {
            "type": "manifest",
            "schema": DATASET_SCHEMA,
            "sourceKind": "REAL",
            "source": "iq_option_demo",
            "accountMode": "PRACTICE",
            "symbol": self._config.symbol,
            "timeframe": self._config.timeframe,
            "collectedAt": self._clock().isoformat(),
            "collector": {
                "version": COLLECTOR_VERSION,
                "requests": state.requests,
                "errors": state.errors,
            },
            "requested": {
                "start": self._config.start.isoformat() if self._config.start else None,
                "end": self._config.end.isoformat(),
            },
            "stopReason": state.stop_reason,
            "earliestOpenReturned": state.earliest_open,
            "rejected": rejected,
            "duplicatesIgnored": validated.duplicates,
            "gaps": [gap.to_payload() for gap in gaps],
            "notes": "IQ Option PRACTICE closed candles. Gaps are listed, never filled.",
        }

        with output.open("w", encoding="utf-8") as stream:
            stream.write(json.dumps(header) + "\n")
            for candle in candles:
                stream.write(json.dumps({"type": "candle", **candle_to_record(candle)}) + "\n")

        return header
