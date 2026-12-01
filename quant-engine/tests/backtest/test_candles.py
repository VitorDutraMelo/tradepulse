from datetime import UTC, datetime

import pytest

from app.backtest.candles import CandleRejection, validate_candle, validate_series


def raw(open_time="2026-11-30T12:05:00Z", **overrides):
    return {
        "openTime": open_time,
        "open": 1.2,
        "high": 1.3,
        "low": 1.1,
        "close": 1.25,
        "volume": 0,
        **overrides,
    }


@pytest.mark.parametrize(
    "candle, reason",
    [
        (raw(open_time="2026-11-30T12:05:30Z"), "OPEN_TIME_NOT_ALIGNED"),
        (raw(open_time="2026-11-30T12:05:00"), "OPEN_TIME_NOT_UTC"),
        (raw(open_time=123), "OPEN_TIME_INVALID"),
        (raw(high=1.2, close=1.25), "OHLC_INCONSISTENT"),
        (raw(low=1.3), "OHLC_INCONSISTENT"),
        (raw(open=0), "PRICE_NOT_POSITIVE"),
        (raw(close=float("nan")), "PRICE_NOT_FINITE"),
        (raw(close="1.2"), "PRICE_NOT_FINITE"),
        (raw(volume=-1), "VOLUME_INVALID"),
    ],
)
def test_rejects_invalid_candles_with_a_reason(candle, reason) -> None:
    with pytest.raises(CandleRejection) as error:
        validate_candle(candle, "5m")
    assert error.value.reason == reason


def test_rejects_a_candle_not_closed_at_collection_time() -> None:
    with pytest.raises(CandleRejection, match="NOT_CLOSED_AT_COLLECTION"):
        validate_candle(raw(), "5m", collected_at=datetime(2026, 11, 30, 12, 9, 59, tzinfo=UTC))
    assert validate_candle(raw(), "5m", collected_at=datetime(2026, 11, 30, 12, 10, tzinfo=UTC))


def test_series_sorts_counts_duplicates_and_rejects_conflicts_without_repairing() -> None:
    series = validate_series(
        [
            raw("2026-11-30T12:10:00Z"),
            raw("2026-11-30T12:00:00Z"),
            raw("2026-11-30T12:00:00Z"),  # identical duplicate: ignored, counted
            raw("2026-11-30T12:05:00Z"),
            raw("2026-11-30T12:05:00Z", close=1.21),  # contradicting duplicate: both rejected
            raw("2026-11-30T12:20:00Z", low=9),
        ],
        "5m",
    )
    assert [c.timestamp.minute for c in series.candles] == [0, 10]
    assert series.duplicates == 1
    assert series.rejected == {"OHLC_INCONSISTENT": 1, "CONFLICTING_DUPLICATE": 2}
