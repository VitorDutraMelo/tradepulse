"""A.4: M15 context — trend classes, data sufficiency, alignment, look-ahead."""

from datetime import UTC, datetime, timedelta

import pytest

from app.cli.get_iq_option_demo_m5_signal_with_m15 import apply_m15_confirmation
from app.cli.iq_option_demo_m15_context import (
    SWING_RADIUS,
    find_confirmed_swings,
    get_iq_option_demo_m15_context,
)
from app.domain.candle import Candle
from app.indicators.ema import calculate_ema

START = datetime(2026, 11, 1, 0, 0, tzinfo=UTC)
M15 = timedelta(minutes=15)


class FakeProvider:
    def __init__(self, candles: tuple[Candle, ...]) -> None:
        self.candles = candles

    def get_candles(self, symbol: str, timeframe: str, limit: int) -> tuple[Candle, ...]:
        return self.candles


def trend_candles(
    count: int,
    direction: int,
    high_spikes: tuple[float, float],
    low_spikes: tuple[float, float],
) -> tuple[Candle, ...]:
    """Monotonic closes with two high and two low spikes near the end.

    Ordinary candles never form swings (their highs and lows are monotonic);
    the spikes at count-25/count-15 (highs) and count-22/count-12 (lows) are
    the only confirmed swings, so the structure is fully controlled.
    """
    candles = []

    for index in range(count):
        close = 1.30 + direction * index * 0.0001
        high = close + 0.00005
        low = close - 0.00005

        if index == count - 25:
            high = close + high_spikes[0]
        elif index == count - 15:
            high = close + high_spikes[1]
        elif index == count - 22:
            low = close - low_spikes[0]
        elif index == count - 12:
            low = close - low_spikes[1]

        candles.append(
            Candle(
                timestamp=START + index * M15,
                open=close - direction * 0.00002,
                high=high,
                low=low,
                close=close,
                volume=0.0,
            )
        )

    return tuple(candles)


def bullish(count: int = 700) -> tuple[Candle, ...]:
    # Rising closes: the second high spike is higher, the second low is higher.
    return trend_candles(count, +1, (0.010, 0.020), (0.020, 0.010))


def bearish(count: int = 700) -> tuple[Candle, ...]:
    return trend_candles(count, -1, (0.020, 0.010), (0.010, 0.020))


def mixed(count: int = 700) -> tuple[Candle, ...]:
    # Rising closes, higher high but lower low: structure MIXED.
    return trend_candles(count, +1, (0.010, 0.020), (0.010, 0.030))


def context(candles: tuple[Candle, ...], **kwargs) -> dict:
    now = kwargs.pop("now", candles[-1].timestamp + M15 + timedelta(seconds=2))
    return get_iq_option_demo_m15_context(
        symbol="GBPUSD-OTC",
        provider=FakeProvider(candles),
        now=lambda: now,
        **kwargs,
    )


# ------------------------------------------------------------ trend classes


def test_bullish_context() -> None:
    payload = context(bullish())

    assert payload["trend"] == "BULLISH"
    assert payload["structure"] == "HIGHER_HIGH_HIGHER_LOW"
    assert payload["neutralCause"] is None
    assert payload["conditions"] == {
        "closeAboveEma200": True,
        "closeBelowEma200": False,
        "ema200Rising": True,
        "ema200Falling": False,
        "higherHighHigherLow": True,
        "lowerHighLowerLow": False,
    }
    assert payload["swings"]["confirmedHighs"] == 2
    assert payload["swings"]["confirmedLows"] == 2
    assert payload["indicatorQuality"]["ema200Convergence"] == "CONVERGED"


def test_bearish_context() -> None:
    payload = context(bearish())

    assert payload["trend"] == "BEARISH"
    assert payload["structure"] == "LOWER_HIGH_LOWER_LOW"
    assert payload["conditions"]["closeBelowEma200"] is True
    assert payload["conditions"]["ema200Falling"] is True


def test_neutral_when_structure_is_mixed() -> None:
    payload = context(mixed())

    assert payload["trend"] == "NEUTRAL"
    assert payload["structure"] == "MIXED"
    assert payload["neutralCause"] == "CONDITIONS_NOT_MET"
    assert payload["conditions"]["closeAboveEma200"] is True
    assert payload["conditions"]["higherHighHigherLow"] is False


def test_neutral_when_structure_is_unconfirmed() -> None:
    candles = trend_candles(700, +1, (0.00005, 0.00005), (0.00005, 0.00005))
    payload = context(candles)

    assert payload["structure"] == "UNCONFIRMED"
    assert payload["trend"] == "NEUTRAL"
    assert payload["neutralCause"] == "CONDITIONS_NOT_MET"


# ------------------------------------------------------------ data sufficiency


def test_insufficient_history_is_a_data_neutral() -> None:
    payload = context(bullish(249))

    assert payload["trend"] == "NEUTRAL"
    assert payload["neutralCause"] == "DATA_INSUFFICIENT"
    assert payload["dataQuality"]["receivedClosedCandles"] == 249


def test_250_contiguous_candles_are_enough_but_the_ema_is_flagged() -> None:
    payload = context(bullish(250))

    assert payload["trend"] == "BULLISH"
    assert payload["indicatorQuality"]["ema200Convergence"] == "WARMING_UP"
    assert payload["indicatorQuality"]["ema200SeedWeight"] == pytest.approx(0.6065, abs=1e-4)


def test_gap_inside_the_newest_250_candles_is_a_data_neutral() -> None:
    candles = bullish()
    with_gap = candles[:-100] + candles[-99:]
    payload = context(with_gap)

    assert payload["trend"] == "NEUTRAL"
    assert payload["neutralCause"] == "DATA_INSUFFICIENT"
    assert payload["dataQuality"]["gapCount"] == 1
    assert payload["dataQuality"]["contiguousTrailingCandles"] == 99
    assert payload["reasons"][0] == "Closed M15 candles contain a timestamp gap."


def test_old_gap_is_excluded_and_never_bridged() -> None:
    candles = bullish()
    with_gap = candles[:100] + candles[101:]
    payload = context(with_gap)
    window_closes = [candle.close for candle in with_gap[100:]]

    assert payload["trend"] == "BULLISH"
    assert payload["dataQuality"]["candlesContiguous"] is False
    assert payload["dataQuality"]["contiguousTrailingCandles"] == 599
    assert payload["ema200"] == pytest.approx(calculate_ema(window_closes, 200)[-1])


def test_stale_series_is_a_temporal_neutral() -> None:
    candles = bullish()
    payload = context(candles, now=candles[-1].timestamp + 3 * M15)

    assert payload["state"] == "STALE"
    assert payload["trend"] == "NEUTRAL"
    assert payload["neutralCause"] == "DATA_NOT_CURRENT"


# ------------------------------------------------------------ look-ahead


def test_swings_are_never_confirmed_in_the_last_radius_candles() -> None:
    candles = list(bullish())
    # A spike on the newest candle cannot be confirmed: its right side is unknown.
    newest = candles[-1]
    candles[-1] = Candle(
        timestamp=newest.timestamp,
        open=newest.open,
        high=newest.high + 1.0,
        low=newest.low,
        close=newest.close,
        volume=0.0,
    )
    highs, lows = find_confirmed_swings(tuple(candles))
    latest_allowed = candles[-1 - SWING_RADIUS].timestamp

    assert all(candle.timestamp <= latest_allowed for candle in highs + lows)


def test_m15_candles_closed_after_the_m5_reference_are_discarded() -> None:
    candles = bullish()
    # Last M15 closes at T+15. The M5 reference candle closes at T+25, the M15
    # read happens at T+30:30, after the next M15 boundary: the M15 candle
    # closing at T+30 did not exist when the M5 candle closed.
    reference_close = candles[-1].timestamp + M15 + timedelta(minutes=10)
    future = Candle(
        timestamp=candles[-1].timestamp + M15,
        open=9.0,
        high=9.9,
        low=0.1,
        close=9.0,
        volume=0.0,
    )
    payload = context(
        candles + (future,),
        now=reference_close + timedelta(minutes=5, seconds=30),
        reference_close_time=reference_close,
    )

    assert payload["alignment"]["discardedCandlesClosedAfterReference"] == 1
    assert payload["latestClosedCandle"]["timestamp"] == candles[-1].timestamp.isoformat()
    assert payload["state"] == "UPDATED"
    assert payload["trend"] == "BULLISH"


def test_context_is_identical_with_or_without_future_candles() -> None:
    base = bullish()
    reference_close = base[-1].timestamp + M15
    future = tuple(
        Candle(
            timestamp=base[-1].timestamp + (index + 1) * M15,
            open=0.5,
            high=0.6,
            low=0.4,
            close=0.5,
            volume=0.0,
        )
        for index in range(5)
    )
    now = reference_close + 6 * M15
    without = context(base, now=now, reference_close_time=reference_close)
    with_future = context(base + future, now=now, reference_close_time=reference_close)

    for key in ("trend", "structure", "ema200", "ema200ThreeCandlesAgo", "conditions", "state"):
        assert without[key] == with_future[key]


def test_without_reference_the_previous_behaviour_is_kept() -> None:
    payload = context(bullish())

    assert payload["alignment"]["referenceCloseTime"] is None
    assert payload["alignment"]["discardedCandlesClosedAfterReference"] == 0


# ------------------------------------------------------------ M5 confirmation


def m5_candidate(action: str) -> dict:
    return {
        "decision": {
            "action": "WAIT",
            "candidateAction": action,
            "actionability": "NOT_ACTIONABLE_LATE",
            "waitCategory": "DELIBERATE_BLOCK",
            "failedConditions": [],
            "reasons": ["M5 candidate."],
        }
    }


def test_neutral_from_missing_m15_data_is_reported_as_data_not_alignment() -> None:
    decision = apply_m15_confirmation(
        m5_candidate("CALL"),
        {"state": "UPDATED", "trend": "NEUTRAL", "neutralCause": "DATA_INSUFFICIENT"},
    )

    assert decision["candidateAction"] == "WAIT"
    assert decision["actionability"] == "M15_CONTEXT_DATA_INSUFFICIENT"
    assert decision["waitCategory"] == "DATA"
    assert decision["failedConditions"] == ["M15_DATA_INSUFFICIENT"]


def test_neutral_from_conditions_is_a_strategy_filter() -> None:
    decision = apply_m15_confirmation(
        m5_candidate("PUT"),
        {"state": "UPDATED", "trend": "NEUTRAL", "neutralCause": "CONDITIONS_NOT_MET"},
    )

    assert decision["actionability"] == "M15_CONTEXT_NOT_ALIGNED"
    assert decision["waitCategory"] == "STRATEGY_FILTER"
    assert decision["failedConditions"] == ["M15_TREND_NOT_BEARISH"]


def test_m15_not_current_is_temporal() -> None:
    decision = apply_m15_confirmation(
        m5_candidate("CALL"), {"state": "AWAITING_CONFIRMATION", "trend": "NEUTRAL"}
    )

    assert decision["actionability"] == "M15_CONTEXT_NOT_CURRENT"
    assert decision["waitCategory"] == "TEMPORAL"


def test_confirmed_candidate_stays_a_deliberate_block() -> None:
    decision = apply_m15_confirmation(
        m5_candidate("CALL"), {"state": "UPDATED", "trend": "BULLISH", "neutralCause": None}
    )

    assert decision["candidateAction"] == "CALL"
    assert decision["action"] == "WAIT"
    assert decision["waitCategory"] == "DELIBERATE_BLOCK"
    assert decision["failedConditions"] == []
