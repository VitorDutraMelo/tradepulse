from datetime import UTC, datetime, timedelta

from app.domain.candle import Candle
from app.signals.series_window import (
    find_gaps,
    series_quality_payload,
    trailing_contiguous_window,
)

START = datetime(2026, 11, 20, 0, 0, tzinfo=UTC)


def candles_at(*minutes: int) -> tuple[Candle, ...]:
    return tuple(
        Candle(
            timestamp=START + timedelta(minutes=minute),
            open=1.0,
            high=1.1,
            low=0.9,
            close=1.0,
            volume=0.0,
        )
        for minute in minutes
    )


def test_contiguous_series_has_no_gap_and_is_its_own_window() -> None:
    candles = candles_at(0, 15, 30, 45)

    assert find_gaps(candles, 900) == []
    assert trailing_contiguous_window(candles, 900) == candles


def test_missing_candles_are_counted() -> None:
    gaps = find_gaps(candles_at(0, 15, 60, 75), 900)

    assert len(gaps) == 1
    assert gaps[0].kind == "MISSING_CANDLES"
    assert gaps[0].missing_candles == 2


def test_duplicates_and_misaligned_timestamps_break_the_window() -> None:
    assert find_gaps(candles_at(0, 15, 15, 30), 900)[0].kind == "DUPLICATE_OR_UNORDERED"
    assert find_gaps(candles_at(0, 15, 37, 52), 900)[0].kind == "MISALIGNED_TIMESTAMP"
    assert trailing_contiguous_window(candles_at(0, 15, 15, 30), 900) == candles_at(15, 30)


def test_window_is_the_newest_contiguous_run() -> None:
    window = trailing_contiguous_window(candles_at(0, 15, 60, 75, 90), 900)

    assert [candle.timestamp.minute for candle in window] == [0, 15, 30]  # 60, 75, 90 min
    assert len(window) == 3
    assert trailing_contiguous_window((), 900) == ()


def test_quality_payload_reports_newest_gap_first() -> None:
    candles = candles_at(0, 30, 45, 90, 105)
    window = trailing_contiguous_window(candles, 900)
    payload = series_quality_payload(candles, window, 900, 2, 10)

    assert payload["candlesContiguous"] is False
    assert payload["gapCount"] == 2
    assert payload["missingCandlesInGaps"] == 3
    assert payload["contiguousTrailingCandles"] == 2
    assert payload["analysisWindowCandles"] == 2
    assert payload["gaps"][0]["previousOpenTime"] == (START + timedelta(minutes=45)).isoformat()
    assert all(gap["origin"] == "SOURCE_SERIES_GAP" for gap in payload["gaps"])
