"""A.5: the M1 strategy names why it waits; decisions are unchanged."""

from datetime import timedelta

import pytest
from test_iq_option_trend_strategy import (
    analysis_time_for,
    create_candles,
    create_permissive_strategy,
)

from app.cli.analyze_iq_option_binary_signal import signal_to_payload
from app.domain.trade_signal import TradeAction
from app.strategies.iq_option_trend_strategy import IqOptionTrendStrategy


def analyse(strategy, candles, late_seconds: float | None = None):
    at = (
        analysis_time_for(candles)
        if late_seconds is None
        else candles[-1].timestamp + timedelta(minutes=1, seconds=late_seconds)
    )
    return strategy.analyze(
        symbol="EURUSD-OTC",
        timeframe="1m",
        candles=candles,
        source="iq_option_demo",
        analysis_at=at,
    )


def test_no_candles_is_a_data_wait() -> None:
    signal = IqOptionTrendStrategy().analyze(
        symbol="EURUSD-OTC", timeframe="1m", candles=(), source="iq_option_demo"
    )
    assert (signal.wait_category, signal.failed_condition) == ("DATA", "M1_NO_CANDLES")


def test_short_history_is_a_data_wait() -> None:
    signal = analyse(IqOptionTrendStrategy(), create_candles([100.0] * 10))
    assert (signal.wait_category, signal.failed_condition) == ("DATA", "M1_HISTORY_TOO_SHORT")


def test_old_candle_is_a_temporal_wait() -> None:
    candles = create_candles([100.0 + index for index in range(29)])
    signal = analyse(create_permissive_strategy(), candles, late_seconds=90)
    assert (signal.wait_category, signal.failed_condition) == ("TEMPORAL", "M1_CANDLE_TOO_OLD")


def test_flat_market_is_a_strategy_filter_wait() -> None:
    signal = analyse(IqOptionTrendStrategy(), create_candles([100.0] * 40))
    assert signal.action is TradeAction.WAIT
    assert signal.wait_category == "STRATEGY_FILTER"
    assert signal.failed_condition in {"EMA_SEPARATION_BELOW_MINIMUM", "ADX_BELOW_MINIMUM"}


def test_extreme_rsi_is_a_strategy_filter_wait() -> None:
    strategy = IqOptionTrendStrategy(minimum_adx=0.0, minimum_ema_atr_ratio=0.0)
    signal = analyse(strategy, create_candles([100.0 + index for index in range(29)]))
    assert (signal.wait_category, signal.failed_condition) == (
        "STRATEGY_FILTER",
        "RSI_OUTSIDE_CALL_RANGE",
    )


@pytest.mark.parametrize("direction", [1, -1])
def test_candidates_carry_no_wait_diagnostic(direction: int) -> None:
    candles = create_candles([100.0 + direction * index for index in range(29)])
    signal = analyse(create_permissive_strategy(), candles)
    payload = signal_to_payload(signal)

    assert signal.action is not TradeAction.WAIT
    assert payload["waitCategory"] is None
    assert payload["failedConditions"] == []


def test_payload_exposes_the_wait_diagnostic() -> None:
    payload = signal_to_payload(analyse(IqOptionTrendStrategy(), create_candles([100.0] * 10)))
    assert payload["waitCategory"] == "DATA"
    assert payload["failedConditions"] == ["M1_HISTORY_TOO_SHORT"]
