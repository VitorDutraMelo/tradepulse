"""GBPUSD-OTC M5 collection plan (A.8.3), run in ONE authenticated session.

1. measure the available M5 depth (keeps no candle);
2. collect M5 back to that depth;
3. collect M15 from 999 M15 candles before the M5 start (EMA 200 warm-up of
   the M15 context) to the same end.

Any fatal source error, transport error or unreadable page stops the plan at
once (no retry, so no second login). Every step is resumable from its state
file. Read-only: nothing here can send an order.
"""

import json
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.backtest.candles import TIMEFRAME_SECONDS
from app.backtest.history_collector import CandlePageSource, CollectorConfig, HistoryCollector

PLAN_ID = "gbpusd-otc-m5@1"
SYMBOL = "GBPUSD-OTC"
M15_WARMUP_CANDLES = 999
OK_STOPS = {"NO_OLDER_CANDLES", "START_REACHED"}


def _step_summary(
    collector: HistoryCollector, state, duration: float, page_size: int
) -> dict[str, object]:
    return {
        "requests": state.requests,
        "requestedCandles": state.requests * page_size,
        "rawReceived": state.raw_received,
        "validReceived": state.candles_received,
        "rejected": state.rejected,
        "errors": state.errors,
        "earliestOpenReturned": state.earliest_open,
        "stopReason": state.stop_reason,
        "durationSeconds": round(duration, 1),
    }


def run_m5_plan(
    source: CandlePageSource,
    end: datetime,
    work_directory: Path,
    output_directory: Path,
    page_size: int = 1000,
    min_interval_seconds: float = 2.0,
    depth_max_requests: int = 40,
    collect_max_requests: int = 40,
    clock: Callable[[], datetime] = lambda: datetime.now(tz=UTC),
    sleep: Callable[[float], None] = time.sleep,
    monotonic: Callable[[], float] = time.monotonic,
    log: Callable[[str, dict[str, object]], None] = lambda event, data: None,
    session_counters: Callable[[], dict[str, object]] | None = None,
) -> dict[str, object]:
    output_directory.mkdir(parents=True, exist_ok=True)
    started = clock()
    summary: dict[str, object] = {
        "type": "collection-plan-summary",
        "plan": PLAN_ID,
        "source": "iq_option_demo",
        "accountMode": "PRACTICE",
        "symbol": SYMBOL,
        "requestedEnd": end.isoformat(),
        "startedAt": started.isoformat(),
        "steps": {},
        "datasets": {},
        "ordersSent": 0,
        "status": "RUNNING",
    }

    def collector(
        timeframe: str, mode: str, start: datetime | None, max_requests: int
    ) -> HistoryCollector:
        return HistoryCollector(
            source,
            CollectorConfig(
                symbol=SYMBOL,
                timeframe=timeframe,
                end=end,
                start=start,
                mode=mode,
                page_size=page_size,
                min_interval_seconds=min_interval_seconds,
                max_requests=max_requests,
                max_consecutive_errors=1,  # never retry: a retry means a new login
            ),
            work_directory,
            clock=clock,
            sleep=sleep,
            monotonic=monotonic,
            log=log,
        )

    def finish(status: str) -> dict[str, object]:
        summary["status"] = status
        summary["finishedAt"] = clock().isoformat()
        if session_counters is not None:
            summary["session"] = session_counters()
        (output_directory / "plan-summary.json").write_text(json.dumps(summary, indent=2), "utf-8")
        log("collection_plan_finished", {"status": status})
        return summary

    # 1. depth of M5 (no candle kept)
    t0 = monotonic()
    depth = collector("5m", "measure-depth", None, depth_max_requests)
    depth_state = depth.run()
    summary["steps"]["depth5m"] = _step_summary(depth, depth_state, monotonic() - t0, page_size)
    if (
        depth_state.stop_reason not in OK_STOPS | {"MAX_REQUESTS_REACHED_RESUMABLE"}
        or not depth_state.earliest_open
    ):
        return finish(f"ABORTED_AT_DEPTH:{depth_state.stop_reason}")

    m5_start = datetime.fromisoformat(depth_state.earliest_open)
    m15_start = m5_start - timedelta(seconds=TIMEFRAME_SECONDS["15m"] * M15_WARMUP_CANDLES)
    summary["window"] = {
        "m5Start": m5_start.isoformat(),
        "m15Start": m15_start.isoformat(),
        "end": end.isoformat(),
    }

    # 2-3. collections
    for key, timeframe, start in (("collect5m", "5m", m5_start), ("collect15m", "15m", m15_start)):
        t0 = monotonic()
        step = collector(timeframe, "collect", start, collect_max_requests)
        state = step.run()
        summary["steps"][key] = _step_summary(step, state, monotonic() - t0, page_size)
        if state.stop_reason not in OK_STOPS:
            return finish(f"ABORTED_AT_{key.upper()}:{state.stop_reason}")
        out = output_directory / f"{SYMBOL}-{timeframe}.jsonl"
        header = step.finalize(state, out)
        lines = out.read_text("utf-8").splitlines()
        candles = [json.loads(line) for line in lines[1:]]
        summary["datasets"][timeframe] = {
            "file": out.name,
            "validCandles": len(candles),
            "firstOpen": candles[0]["openTime"] if candles else None,
            "lastOpen": candles[-1]["openTime"] if candles else None,
            "rejected": header["rejected"],
            "gaps": len(header["gaps"]),
            "missingCandlesInGaps": sum(gap["missingCandles"] for gap in header["gaps"]),
        }

    return finish("COMPLETED")
