"""A.3: M5 engine math, data window and WAIT causes."""

import random
from datetime import UTC, datetime, timedelta

import pre_a3_m5_reference as before
import pytest

from app.cli.get_iq_option_demo_m5_signal import (
    DELIBERATE_ACTION_BLOCK,
    FETCH_LIMIT,
    WAIT_CATEGORY_BY_ACTIONABILITY,
    ema_series,
    evaluate_candidate,
    evaluate_candidate_details,
    get_iq_option_demo_m5_signal,
    latest_adx_atr,
    latest_macd,
    latest_rsi,
)
from app.domain.candle import Candle

START = datetime(2026, 11, 13, 0, 0, tzinfo=UTC)


class RecordingProvider:
    def __init__(self, candles: tuple[Candle, ...]) -> None:
        self.candles = candles
        self.requests: list[tuple[str, str, int]] = []

    def get_candles(self, symbol: str, timeframe: str, limit: int) -> tuple[Candle, ...]:
        self.requests.append((symbol, timeframe, limit))
        return self.candles


def random_walk(count: int, seed: int, start: datetime = START) -> tuple[Candle, ...]:
    rng = random.Random(seed)
    price = 1.27
    candles = []

    for index in range(count):
        open_ = price
        price += rng.gauss(0, 0.0004)
        candles.append(
            Candle(
                timestamp=start + timedelta(minutes=5 * index),
                open=open_,
                high=max(open_, price) + rng.uniform(0, 0.0003),
                low=min(open_, price) - rng.uniform(0, 0.0003),
                close=price,
                volume=0.0,
            )
        )

    return tuple(candles)


def drop(candles: tuple[Candle, ...], *indexes: int) -> tuple[Candle, ...]:
    removed = {index % len(candles) for index in indexes}
    return tuple(candle for index, candle in enumerate(candles) if index not in removed)


def analyse(candles: tuple[Candle, ...], late_seconds: int = 1) -> tuple[dict, RecordingProvider]:
    provider = RecordingProvider(candles)
    now = candles[-1].timestamp + timedelta(minutes=5, seconds=late_seconds)
    payload = get_iq_option_demo_m5_signal(
        symbol="GBPUSD-OTC", provider=provider, now=lambda: now
    )
    return payload, provider


# ------------------------------------------------- regression vs 9c0107c


@pytest.mark.parametrize("seed", range(20))
def test_indicator_wrappers_reproduce_the_pre_a3_private_copies(seed: int) -> None:
    candles = random_walk(300, seed)
    closes = [candle.close for candle in candles]

    assert ema_series(closes, 200) == pytest.approx(before.ema_series(closes, 200), abs=1e-15)
    assert latest_rsi(closes) == pytest.approx(before.latest_rsi(closes), abs=1e-12)
    assert latest_macd(closes) == pytest.approx(before.latest_macd(closes), abs=1e-15)
    assert latest_adx_atr(candles) == pytest.approx(before.latest_adx_atr(candles), abs=1e-12)


def test_indicator_wrappers_keep_the_pre_a3_none_results_for_short_series() -> None:
    for count in (0, 5, 14, 15, 28, 29, 34, 35, 199, 200):
        candles = random_walk(count, 1) if count else ()
        closes = [candle.close for candle in candles]

        assert (latest_rsi(closes) is None) == (before.latest_rsi(closes) is None)
        assert (latest_macd(closes)[0] is None) == (before.latest_macd(closes)[0] is None)
        assert (latest_adx_atr(candles)[0] is None) == (
            before.latest_adx_atr(candles)[0] is None
        )
        assert ema_series(closes, 200) == before.ema_series(closes, 200)


def test_candidate_rules_are_unchanged_on_random_inputs() -> None:
    rng = random.Random(42)

    for _ in range(5000):
        ema200 = 1.27
        arguments = {
            "close": ema200 + rng.choice([-1, 0, 1]) * rng.uniform(0, 0.004),
            "ema200": ema200,
            "rsi14": rng.uniform(20, 80),
            "macd": rng.uniform(-0.001, 0.001),
            "macd_signal": rng.uniform(-0.001, 0.001),
            "histogram": rng.uniform(-0.0005, 0.0005),
            "previous_histogram": rng.uniform(-0.0005, 0.0005),
            "adx14": rng.uniform(5, 45),
            "atr14": rng.choice([0.0, rng.uniform(0.0001, 0.003)]),
        }

        assert evaluate_candidate(**arguments) == before.evaluate_candidate(**arguments)


# ------------------------------------------------- failed condition ids

BASE_CALL = {
    "close": 1.2100,
    "ema200": 1.2000,
    "rsi14": 60.0,
    "macd": 0.003,
    "macd_signal": 0.002,
    "histogram": 0.001,
    "previous_histogram": 0.0005,
    "adx14": 25.0,
    "atr14": 0.010,
}
BASE_PUT = {
    **BASE_CALL,
    "close": 1.1900,
    "rsi14": 40.0,
    "macd": -0.003,
    "macd_signal": -0.002,
    "histogram": -0.001,
    "previous_histogram": -0.0005,
}


@pytest.mark.parametrize(
    "base, change, expected",
    [
        (BASE_CALL, {}, []),
        (BASE_PUT, {}, []),
        (BASE_CALL, {"atr14": 0.0}, ["ATR_NOT_POSITIVE"]),
        (BASE_CALL, {"adx14": 19.99}, ["ADX_BELOW_MINIMUM"]),
        (BASE_CALL, {"close": 1.2019}, ["EMA200_DISTANCE_BELOW_MINIMUM"]),
        (BASE_CALL, {"rsi14": 54.99}, ["RSI_OUTSIDE_CALL_RANGE"]),
        (BASE_CALL, {"rsi14": 68.01}, ["RSI_OUTSIDE_CALL_RANGE"]),
        (BASE_CALL, {"macd": 0.001}, ["MACD_NOT_ABOVE_SIGNAL"]),
        (
            BASE_CALL,
            {"histogram": -0.0001},
            ["MACD_HISTOGRAM_NOT_POSITIVE", "MACD_HISTOGRAM_NOT_RISING"],
        ),
        (BASE_CALL, {"previous_histogram": 0.002}, ["MACD_HISTOGRAM_NOT_RISING"]),
        (BASE_PUT, {"rsi14": 45.01}, ["RSI_OUTSIDE_PUT_RANGE"]),
        (BASE_PUT, {"macd": -0.001}, ["MACD_NOT_BELOW_SIGNAL"]),
        (
            BASE_PUT,
            {"histogram": 0.0001},
            ["MACD_HISTOGRAM_NOT_NEGATIVE", "MACD_HISTOGRAM_NOT_FALLING"],
        ),
        (BASE_PUT, {"previous_histogram": -0.002}, ["MACD_HISTOGRAM_NOT_FALLING"]),
        (BASE_CALL, {"close": 1.2000}, ["EMA200_DISTANCE_BELOW_MINIMUM", "CLOSE_EQUALS_EMA200"]),
        (
            BASE_CALL,
            {"adx14": 10.0, "rsi14": 75.0},
            ["ADX_BELOW_MINIMUM", "RSI_OUTSIDE_CALL_RANGE"],
        ),
    ],
)
def test_failed_condition_ids(base: dict, change: dict, expected: list[str]) -> None:
    action, reasons, failed = evaluate_candidate_details(**{**base, **change})

    assert failed == expected
    assert (action == "WAIT") == bool(expected)
    assert (action, reasons) == before.evaluate_candidate(**{**base, **change})


def test_every_actionability_has_a_wait_category() -> None:
    assert set(WAIT_CATEGORY_BY_ACTIONABILITY.values()) == {
        "DATA",
        "TEMPORAL",
        "STRATEGY_FILTER",
        "DELIBERATE_BLOCK",
    }


# ------------------------------------------------- data window


def test_requests_999_candles_for_ema_convergence() -> None:
    payload, provider = analyse(random_walk(999, 3))

    assert FETCH_LIMIT == 999
    assert provider.requests == [("GBPUSD-OTC", "5m", 999)]
    assert payload["indicatorQuality"]["ema200Convergence"] == "CONVERGED"
    assert payload["indicatorQuality"]["ema200SeedWeight"] == pytest.approx(0.000339, abs=1e-6)
    assert payload["dataQuality"]["contiguousTrailingCandles"] == 999


def test_a_260_candle_history_is_still_analysed_and_flagged_as_warming_up() -> None:
    payload, _ = analyse(random_walk(260, 3))

    assert payload["decision"]["actionability"] != "DATA_INSUFFICIENT"
    assert payload["indicatorQuality"]["ema200Convergence"] == "WARMING_UP"
    assert payload["indicatorQuality"]["ema200SeedWeight"] == pytest.approx(0.5488, abs=1e-4)


def test_indicators_never_cross_an_old_gap() -> None:
    candles = random_walk(999, 5)
    with_gap = drop(candles, 400)  # hole far older than the required 250
    payload, _ = analyse(with_gap)
    window = with_gap[-(999 - 401) :]
    closes = [candle.close for candle in window]

    assert payload["dataQuality"]["candlesContiguous"] is False
    assert payload["dataQuality"]["gapCount"] == 1
    assert payload["dataQuality"]["missingCandlesInGaps"] == 1
    assert payload["dataQuality"]["contiguousTrailingCandles"] == len(window) == 598
    assert payload["decision"]["actionability"] != "DATA_INSUFFICIENT"
    assert payload["indicators"]["ema200"] == pytest.approx(ema_series(closes, 200)[-1])
    assert payload["indicators"]["rsi14"] == pytest.approx(latest_rsi(closes))
    assert payload["indicatorQuality"]["ema200WindowCandles"] == 598
    gap = payload["dataQuality"]["gaps"][0]
    assert gap["kind"] == "MISSING_CANDLES" and gap["origin"] == "SOURCE_SERIES_GAP"


def test_a_gap_inside_the_required_window_is_a_data_wait() -> None:
    payload, _ = analyse(drop(random_walk(999, 5), -100))
    decision = payload["decision"]

    assert decision["action"] == "WAIT"
    assert decision["candidateAction"] == "WAIT"
    assert decision["actionability"] == "DATA_INSUFFICIENT"
    assert decision["waitCategory"] == "DATA"
    assert decision["failedConditions"] == ["M5_GAP_IN_REQUIRED_WINDOW"]
    assert decision["reasons"][0] == "Closed M5 candles contain a timestamp gap."
    assert payload["dataQuality"]["analysisWindowCandles"] == 0


def test_a_short_history_is_a_data_wait() -> None:
    payload, _ = analyse(random_walk(249, 1))

    assert payload["decision"]["failedConditions"] == ["M5_HISTORY_TOO_SHORT"]
    assert payload["decision"]["waitCategory"] == "DATA"


def test_a_stale_series_is_a_temporal_wait() -> None:
    payload, _ = analyse(random_walk(999, 2), late_seconds=600)

    assert payload["state"] == "STALE"
    assert payload["decision"]["actionability"] == "DATA_NOT_CURRENT"
    assert payload["decision"]["waitCategory"] == "TEMPORAL"
    assert payload["decision"]["failedConditions"] == ["M5_STATE_STALE"]


def test_a_filtered_candidate_names_the_failed_rules() -> None:
    # A steady ramp: RSI 100 is outside every range.
    candles = tuple(
        Candle(
            timestamp=START + timedelta(minutes=5 * index),
            open=1.3 + index * 0.00001,
            high=1.3004 + index * 0.00001,
            low=1.2996 + index * 0.00001,
            close=1.3001 + index * 0.00001,
            volume=0.0,
        )
        for index in range(999)
    )
    payload, _ = analyse(candles)
    decision = payload["decision"]

    assert decision["actionability"] == "NO_CANDIDATE"
    assert decision["waitCategory"] == "STRATEGY_FILTER"
    assert "RSI_OUTSIDE_CALL_RANGE" in decision["failedConditions"]


def test_final_action_is_always_wait_with_an_explicit_block() -> None:
    for seed in range(30):
        payload, _ = analyse(random_walk(999, seed))
        decision = payload["decision"]

        assert decision["action"] == "WAIT"
        assert decision["actionBlock"] == DELIBERATE_ACTION_BLOCK

        if decision["candidateAction"] != "WAIT":
            assert decision["waitCategory"] == "DELIBERATE_BLOCK"
            assert decision["failedConditions"] == []
