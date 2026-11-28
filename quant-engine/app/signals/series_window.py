"""Contiguity of closed-candle series (A.3/A.4).

Indicators with long memory (EMA 200) must never be computed across a hole in
the series: the missing prices cannot be invented, and joining both sides as
if they were consecutive would distort every value after the hole. These
helpers locate the holes and return the newest contiguous window, which is the
only part of a series the M5 engine and the M15 context analyse.

Origin of a hole: every gap reported here is a hole **inside the series that
IQ Option returned** (``SOURCE_SERIES_GAP``). The provider asks for N candles
ending now and the server answers with the candles it has; a missing interval
therefore comes from the source (market pause, maintenance or missing history
on the server side), not from the local collection. The IQ Option API does not
expose a historical trading calendar for OTC assets, so a market pause and a
server-side data hole cannot be told apart from the series alone. Collection
problems are reported separately: fewer candles than requested
(``receivedClosedCandles``) and a latest candle that is not current (``state``).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from app.domain.candle import Candle

MAX_REPORTED_GAPS = 10


@dataclass(frozen=True, slots=True)
class SeriesGap:
    previous_open: datetime
    next_open: datetime
    kind: str
    missing_candles: int

    def to_payload(self) -> dict[str, object]:
        return {
            "previousOpenTime": self.previous_open.isoformat(),
            "nextOpenTime": self.next_open.isoformat(),
            "kind": self.kind,
            "missingCandles": self.missing_candles,
            "origin": "SOURCE_SERIES_GAP",
        }


def find_gaps(candles: Sequence[Candle], interval_seconds: int) -> list[SeriesGap]:
    """Every break in the expected one-interval spacing, oldest first."""
    interval = timedelta(seconds=interval_seconds)
    gaps: list[SeriesGap] = []

    for previous, current in zip(candles, candles[1:]):
        delta = current.timestamp - previous.timestamp

        if delta == interval:
            continue

        if delta <= timedelta(0):
            kind = "DUPLICATE_OR_UNORDERED"
            missing = 0
        elif delta % interval == timedelta(0):
            kind = "MISSING_CANDLES"
            missing = int(delta / interval) - 1
        else:
            kind = "MISALIGNED_TIMESTAMP"
            missing = 0

        gaps.append(
            SeriesGap(
                previous_open=previous.timestamp,
                next_open=current.timestamp,
                kind=kind,
                missing_candles=missing,
            )
        )

    return gaps


def trailing_contiguous_window(
    candles: Sequence[Candle],
    interval_seconds: int,
) -> tuple[Candle, ...]:
    """Newest run of candles spaced by exactly one interval."""
    if not candles:
        return ()

    interval = timedelta(seconds=interval_seconds)
    start = len(candles) - 1

    while start > 0 and candles[start].timestamp - candles[start - 1].timestamp == interval:
        start -= 1

    return tuple(candles[start:])


def series_quality_payload(
    candles: Sequence[Candle],
    window: Sequence[Candle],
    interval_seconds: int,
    required_closed_candles: int,
    requested_candles: int,
) -> dict[str, object]:
    gaps = find_gaps(candles, interval_seconds)

    return {
        "requiredClosedCandles": required_closed_candles,
        "requestedClosedCandles": requested_candles,
        "receivedClosedCandles": len(candles),
        # Unchanged meaning: every received candle is contiguous.
        "candlesContiguous": not gaps,
        "contiguousTrailingCandles": len(window),
        "analysisWindowCandles": len(window) if len(window) >= required_closed_candles else 0,
        "gapCount": len(gaps),
        "missingCandlesInGaps": sum(gap.missing_candles for gap in gaps),
        # Newest gaps first: they are the ones that limit the window.
        "gaps": [gap.to_payload() for gap in reversed(gaps[-MAX_REPORTED_GAPS:])],
    }
