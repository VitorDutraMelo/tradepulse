"""Candle contract shared by the replay and the history collector (A.8).

A dataset candle is ``{"openTime", "open", "high", "low", "close", "volume"}``
for one symbol and one timeframe. Invalid candles are rejected and counted,
never repaired; missing intervals are reported as gaps, never filled.
"""

import math
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from app.domain.candle import Candle

TIMEFRAME_SECONDS = {"1m": 60, "5m": 300, "15m": 900}


class CandleRejection(ValueError):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def parse_time(value: object) -> datetime:
    if not isinstance(value, str):
        raise CandleRejection("OPEN_TIME_INVALID")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise CandleRejection("OPEN_TIME_INVALID") from error
    if parsed.tzinfo is None:
        raise CandleRejection("OPEN_TIME_NOT_UTC")
    return parsed.astimezone(UTC)


def validate_candle(
    raw: Mapping[str, object],
    timeframe: str,
    collected_at: datetime | None = None,
) -> Candle:
    """Returns a domain candle or raises ``CandleRejection`` with a reason code."""
    interval = TIMEFRAME_SECONDS.get(timeframe)
    if interval is None:
        raise ValueError(f"unsupported timeframe {timeframe}")

    open_time = parse_time(raw.get("openTime"))
    if int(open_time.timestamp()) % interval != 0 or open_time.microsecond:
        raise CandleRejection("OPEN_TIME_NOT_ALIGNED")

    prices = []
    for key in ("open", "high", "low", "close"):
        value = raw.get(key)
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
        ):
            raise CandleRejection("PRICE_NOT_FINITE")
        if value <= 0:
            raise CandleRejection("PRICE_NOT_POSITIVE")
        prices.append(float(value))

    open_, high, low, close = prices
    if not low <= min(open_, close) or not max(open_, close) <= high:
        raise CandleRejection("OHLC_INCONSISTENT")

    volume = raw.get("volume", 0.0)
    if (
        isinstance(volume, bool)
        or not isinstance(volume, (int, float))
        or not math.isfinite(volume)
        or volume < 0
    ):
        raise CandleRejection("VOLUME_INVALID")

    if collected_at is not None and open_time + timedelta(seconds=interval) > collected_at:
        raise CandleRejection("NOT_CLOSED_AT_COLLECTION")

    return Candle(
        timestamp=open_time, open=open_, high=high, low=low, close=close, volume=float(volume)
    )


@dataclass(slots=True)
class ValidatedSeries:
    candles: list[Candle]
    rejected: dict[str, int] = field(default_factory=dict)
    duplicates: int = 0


def validate_series(
    raws: Iterable[Mapping[str, object]],
    timeframe: str,
    collected_at: datetime | None = None,
) -> ValidatedSeries:
    """Validates, sorts and de-duplicates. Two different candles for the same
    open time are both rejected (the source contradicts itself)."""
    by_open: dict[datetime, Candle] = {}
    conflicting: set[datetime] = set()
    result = ValidatedSeries(candles=[])

    for raw in raws:
        try:
            candle = validate_candle(raw, timeframe, collected_at)
        except CandleRejection as rejection:
            result.rejected[rejection.reason] = result.rejected.get(rejection.reason, 0) + 1
            continue

        existing = by_open.get(candle.timestamp)
        if existing is None:
            by_open[candle.timestamp] = candle
        elif existing == candle:
            result.duplicates += 1
        else:
            conflicting.add(candle.timestamp)

    for timestamp in conflicting:
        del by_open[timestamp]
        result.rejected["CONFLICTING_DUPLICATE"] = (
            result.rejected.get("CONFLICTING_DUPLICATE", 0) + 2
        )

    result.candles = sorted(by_open.values(), key=lambda candle: candle.timestamp)
    return result


def candle_to_record(candle: Candle) -> dict[str, object]:
    return {
        "openTime": candle.timestamp.astimezone(UTC).isoformat().replace("+00:00", "Z"),
        "open": candle.open,
        "high": candle.high,
        "low": candle.low,
        "close": candle.close,
        "volume": candle.volume,
    }
