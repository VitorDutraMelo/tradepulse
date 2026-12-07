import argparse
import json
import sys
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta

from app.domain.candle import Candle
from app.indicators.adx import calculate_adx
from app.indicators.atr import calculate_atr
from app.indicators.ema import calculate_ema, ema_seed_weight
from app.indicators.macd import calculate_macd, minimum_macd_values
from app.indicators.rsi import calculate_rsi
from app.providers.iq_option_market_data_provider import (
    IqOptionMarketDataProvider,
)
from app.signals.series_window import (
    series_quality_payload,
    trailing_contiguous_window,
)

M5_SYMBOL = "GBPUSD-OTC"
M5_TIMEFRAME = "5m"
M5_INTERVAL_SECONDS = 300
REQUIRED_CLOSED_CANDLES = 250
# A.3: 260 candles left 55% of the EMA 200 value in its SMA seed (median error
# about 0.47 ATR in simulation). The cache serves at most 999 closed candles
# (IQ Option returns 1000 including the open one); with a contiguous history of
# that size the seed weight is 0.03%. The minimum stays 250 (rule N.8).
FETCH_LIMIT = 999
# Diagnostic only (not a filter): seed weight at or below which the EMA 200 is
# reported as converged. 1% needs 661 contiguous candles.
EMA200_CONVERGED_MAX_SEED_WEIGHT = 0.01
RSI_PERIOD = 14
ADX_PERIOD = 14
EMA_PERIOD = 200


@dataclass(frozen=True, slots=True)
class M5Thresholds:
    """Approved M5 candidate limits (rule N.8).

    ``PRODUCTION_THRESHOLDS`` is the only value the live engine uses. Other
    values exist solely for the backtest sensitivity analysis (A.8): they never
    change the strategy, its version or a live decision.
    """

    adx_min: float = 20.0
    ema200_distance_atr_min: float = 0.20
    rsi_call_low: float = 55.0
    rsi_call_high: float = 68.0
    rsi_put_low: float = 32.0
    rsi_put_high: float = 45.0

    def to_payload(self) -> dict[str, float]:
        return asdict(self)


PRODUCTION_THRESHOLDS = M5Thresholds()


class JsonArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        raise ValueError(message)


def now_utc() -> datetime:
    return datetime.now(tz=UTC)


def duration_ms(started_at: datetime, completed_at: datetime) -> float:
    return max(
        0.0,
        round((completed_at - started_at).total_seconds() * 1000, 3),
    )


def normalize_symbol(symbol: str) -> str:
    return symbol.strip().upper().replace("/", "")


def candle_close_time(candle: Candle) -> datetime:
    return candle.timestamp + timedelta(seconds=M5_INTERVAL_SECONDS)


def expected_latest_close_time(observed_at: datetime) -> datetime:
    seconds = int(observed_at.timestamp())
    return datetime.fromtimestamp(
        seconds - (seconds % M5_INTERVAL_SECONDS),
        tz=UTC,
    )


def determine_state(latest_close: datetime, expected_close: datetime) -> str:
    if latest_close >= expected_close:
        return "UPDATED"

    if latest_close == expected_close - timedelta(seconds=M5_INTERVAL_SECONDS):
        return "AWAITING_CONFIRMATION"

    return "STALE"


def ema_series(values: list[float], period: int) -> list[float | None]:
    """EMA aligned to ``values`` (``None`` before the SMA seed).

    Delegates to the common, numerically tested ``calculate_ema`` (A.3); the
    former private copy produced identical values.
    """
    result: list[float | None] = [None] * len(values)

    if len(values) < period:
        return result

    result[period - 1 :] = calculate_ema(values, period)
    return result


def latest_rsi(values: list[float], period: int = RSI_PERIOD) -> float | None:
    """Last Wilder RSI value (common module, A.3)."""
    if len(values) < period + 1:
        return None

    return calculate_rsi(values, period)[-1]


def latest_macd(
    values: list[float],
) -> tuple[float | None, float | None, float | None, float | None]:
    """Last MACD 12/26/9 line, signal, histogram and previous histogram."""
    if len(values) < minimum_macd_values(12, 26, 9) + 1:
        return None, None, None, None

    series = calculate_macd(values, 12, 26, 9)

    return (
        series.macd[-1],
        series.signal[-1],
        series.histogram[-1],
        series.histogram[-2],
    )


def latest_adx_atr(
    candles: tuple[Candle, ...],
    period: int = ADX_PERIOD,
) -> tuple[float | None, float | None]:
    """Last Wilder ADX and ATR (common modules, A.3)."""
    if len(candles) < (period * 2) + 1:
        return None, None

    return calculate_adx(candles, period)[-1], calculate_atr(candles, period)[-1]


def candles_are_contiguous(candles: tuple[Candle, ...]) -> bool:
    expected_interval = timedelta(seconds=M5_INTERVAL_SECONDS)

    return all(
        current.timestamp - previous.timestamp == expected_interval
        for previous, current in zip(candles, candles[1:])
    )


def evaluate_candidate(
    close: float,
    ema200: float,
    rsi14: float,
    macd: float,
    macd_signal: float,
    histogram: float,
    previous_histogram: float,
    adx14: float,
    atr14: float,
    thresholds: M5Thresholds = PRODUCTION_THRESHOLDS,
) -> tuple[str, list[str]]:
    action, reasons, _ = evaluate_candidate_details(
        close=close,
        ema200=ema200,
        rsi14=rsi14,
        macd=macd,
        macd_signal=macd_signal,
        histogram=histogram,
        previous_histogram=previous_histogram,
        adx14=adx14,
        atr14=atr14,
        thresholds=thresholds,
    )
    return action, reasons


def evaluate_candidate_details(
    close: float,
    ema200: float,
    rsi14: float,
    macd: float,
    macd_signal: float,
    histogram: float,
    previous_histogram: float,
    adx14: float,
    atr14: float,
    thresholds: M5Thresholds = PRODUCTION_THRESHOLDS,
) -> tuple[str, list[str], list[str]]:
    """Candidate, human reasons and the ids of every failed condition.

    The rules and reason texts are exactly the ones approved before A.3; the
    third element only names, in a stable machine-readable form, which rule
    stopped the candidate so WAIT causes can be counted (A.3).
    """
    t = thresholds
    reasons: list[str] = []
    failed: list[str] = []

    if atr14 <= 0:
        return "WAIT", ["ATR 14 is not positive."], ["ATR_NOT_POSITIVE"]

    distance_in_atr = abs(close - ema200) / atr14

    if adx14 < t.adx_min:
        reasons.append(f"ADX 14 is {adx14:.2f}; minimum is {t.adx_min:.2f}.")
        failed.append("ADX_BELOW_MINIMUM")

    if distance_in_atr < t.ema200_distance_atr_min:
        reasons.append(
            "Close is too near EMA 200 "
            f"({distance_in_atr:.3f} ATR; minimum is {t.ema200_distance_atr_min:.3f} ATR)."
        )
        failed.append("EMA200_DISTANCE_BELOW_MINIMUM")

    if close > ema200:
        if not t.rsi_call_low <= rsi14 <= t.rsi_call_high:
            reasons.append(
                f"RSI 14 is {rsi14:.2f}; CALL requires "
                f"{t.rsi_call_low:.2f} to {t.rsi_call_high:.2f}."
            )
            failed.append("RSI_OUTSIDE_CALL_RANGE")

        macd_failures = [
            condition
            for condition, passed in (
                ("MACD_NOT_ABOVE_SIGNAL", macd > macd_signal),
                ("MACD_HISTOGRAM_NOT_POSITIVE", histogram > 0),
                ("MACD_HISTOGRAM_NOT_RISING", histogram > previous_histogram),
            )
            if not passed
        ]

        if macd_failures:
            reasons.append(
                "MACD CALL confirmation failed: line, histogram and momentum "
                "must all be positive."
            )
            failed.extend(macd_failures)

        if reasons:
            return "WAIT", reasons, failed

        return "CALL", [
            "Close is above EMA 200 with sufficient ATR distance.",
            "RSI 14 is within the configured CALL range.",
            "MACD is above signal with positive and rising histogram.",
            "ADX 14 confirms the configured minimum trend strength.",
        ], []

    if close < ema200:
        if not t.rsi_put_low <= rsi14 <= t.rsi_put_high:
            reasons.append(
                f"RSI 14 is {rsi14:.2f}; PUT requires "
                f"{t.rsi_put_low:.2f} to {t.rsi_put_high:.2f}."
            )
            failed.append("RSI_OUTSIDE_PUT_RANGE")

        macd_failures = [
            condition
            for condition, passed in (
                ("MACD_NOT_BELOW_SIGNAL", macd < macd_signal),
                ("MACD_HISTOGRAM_NOT_NEGATIVE", histogram < 0),
                ("MACD_HISTOGRAM_NOT_FALLING", histogram < previous_histogram),
            )
            if not passed
        ]

        if macd_failures:
            reasons.append(
                "MACD PUT confirmation failed: line, histogram and momentum "
                "must all be negative."
            )
            failed.extend(macd_failures)

        if reasons:
            return "WAIT", reasons, failed

        return "PUT", [
            "Close is below EMA 200 with sufficient ATR distance.",
            "RSI 14 is within the configured PUT range.",
            "MACD is below signal with negative and falling histogram.",
            "ADX 14 confirms the configured minimum trend strength.",
        ], []

    return (
        "WAIT",
        ["Close equals EMA 200; no directional candidate exists."],
        failed + ["CLOSE_EQUALS_EMA200"],
    )


# Why the final answer is WAIT (A.3). ``actionability`` keeps its values; this
# groups them into the four kinds of WAIT the engineering asked to separate.
WAIT_CATEGORY_BY_ACTIONABILITY = {
    "DATA_INSUFFICIENT": "DATA",
    "DATA_NOT_CURRENT": "TEMPORAL",
    "NO_CANDIDATE": "STRATEGY_FILTER",
    "M15_CONTEXT_DATA_INSUFFICIENT": "DATA",
    "M15_CONTEXT_NOT_CURRENT": "TEMPORAL",
    "M15_CONTEXT_NOT_ALIGNED": "STRATEGY_FILTER",
    # A candidate passed every rule: WAIT only because the experimental engine
    # never publishes an action (decision.action is fixed).
    "NOT_ACTIONABLE_LATE": "DELIBERATE_BLOCK",
}

DELIBERATE_ACTION_BLOCK = "EXPERIMENTAL_ENGINE_ACTION_FIXED_TO_WAIT"


def ema200_quality_payload(seed_weight: float | None, window_candles: int) -> dict[str, object]:
    """How far the EMA 200 still depends on its SMA seed (A.3, diagnostic)."""
    if seed_weight is None:
        convergence = "UNAVAILABLE"
    elif seed_weight <= EMA200_CONVERGED_MAX_SEED_WEIGHT:
        convergence = "CONVERGED"
    else:
        convergence = "WARMING_UP"

    return {
        "ema200WindowCandles": window_candles,
        "ema200SeedWeight": seed_weight,
        "ema200Convergence": convergence,
        "ema200ConvergedMaxSeedWeight": EMA200_CONVERGED_MAX_SEED_WEIGHT,
    }


def candle_to_payload(candle: Candle) -> dict[str, object]:
    return {
        "timestamp": candle.timestamp.isoformat(),
        "open": candle.open,
        "high": candle.high,
        "low": candle.low,
        "close": candle.close,
        "volume": candle.volume,
        "closed": True,
        "closeTime": candle_close_time(candle).isoformat(),
    }


def get_iq_option_demo_m5_signal(
    symbol: str,
    provider: IqOptionMarketDataProvider | None = None,
    now: Callable[[], datetime] | None = None,
    *,
    thresholds: M5Thresholds = PRODUCTION_THRESHOLDS,
) -> dict[str, object]:
    resolved_now = now or now_utc
    normalized_symbol = normalize_symbol(symbol)

    if normalized_symbol != M5_SYMBOL:
        raise ValueError(
            "only GBPUSD-OTC is available for the first M5 signal validation"
        )

    analysis_started_at = resolved_now()
    provider_call_started_at = resolved_now()
    resolved_provider = provider or IqOptionMarketDataProvider()

    candles = tuple(
        resolved_provider.get_candles(
            symbol=M5_SYMBOL,
            timeframe=M5_TIMEFRAME,
            limit=FETCH_LIMIT,
        )
    )

    provider_call_completed_at = resolved_now()

    if not candles:
        raise LookupError("IQ Option returned no closed M5 candles for GBPUSD-OTC")

    candles = tuple(sorted(candles, key=lambda candle: candle.timestamp))
    latest_candle = candles[-1]
    latest_close = candle_close_time(latest_candle)
    expected_close = expected_latest_close_time(provider_call_completed_at)
    state = determine_state(latest_close, expected_close)
    # A.3: indicators use only the newest contiguous run of candles; they
    # never join both sides of a hole and nothing is filled in.
    window = trailing_contiguous_window(candles, M5_INTERVAL_SECONDS)
    closes = [candle.close for candle in window]

    ema200_values = ema_series(closes, EMA_PERIOD)
    ema200 = ema200_values[-1] if ema200_values else None
    ema200_seed_weight = ema_seed_weight(EMA_PERIOD, len(closes))
    rsi14 = latest_rsi(closes)
    macd, macd_signal, histogram, previous_histogram = latest_macd(closes)
    adx14, atr14 = latest_adx_atr(window)

    entry_time = latest_close
    expiration_time = latest_close + timedelta(seconds=M5_INTERVAL_SECONDS)

    indicators_available = all(
        value is not None
        for value in (
            ema200,
            rsi14,
            macd,
            macd_signal,
            histogram,
            previous_histogram,
            adx14,
            atr14,
        )
    )
    failed_conditions: list[str] = []

    if len(candles) < REQUIRED_CLOSED_CANDLES:
        candidate_action = "WAIT"
        actionability = "DATA_INSUFFICIENT"
        failed_conditions = ["M5_HISTORY_TOO_SHORT"]
        reasons = [
            f"Only {len(candles)} closed M5 candles were received; "
            f"{REQUIRED_CLOSED_CANDLES} are required."
        ]
    elif len(window) < REQUIRED_CLOSED_CANDLES:
        candidate_action = "WAIT"
        actionability = "DATA_INSUFFICIENT"
        failed_conditions = ["M5_GAP_IN_REQUIRED_WINDOW"]
        reasons = [
            "Closed M5 candles contain a timestamp gap.",
            f"Only the newest {len(window)} candles are contiguous; "
            f"{REQUIRED_CLOSED_CANDLES} contiguous candles are required.",
        ]
    elif state != "UPDATED":
        candidate_action = "WAIT"
        actionability = "DATA_NOT_CURRENT"
        failed_conditions = [f"M5_STATE_{state}"]
        reasons = [
            f"M5 data state is {state}; no current technical candidate is allowed."
        ]
    elif not indicators_available:
        candidate_action = "WAIT"
        actionability = "DATA_INSUFFICIENT"
        failed_conditions = ["M5_INDICATORS_UNAVAILABLE"]
        reasons = ["The M5 indicators could not be calculated from closed candles."]
    else:
        candidate_action, reasons, failed_conditions = evaluate_candidate_details(
            close=latest_candle.close,
            ema200=float(ema200),
            rsi14=float(rsi14),
            macd=float(macd),
            macd_signal=float(macd_signal),
            histogram=float(histogram),
            previous_histogram=float(previous_histogram),
            adx14=float(adx14),
            atr14=float(atr14),
            thresholds=thresholds,
        )

        if candidate_action == "WAIT":
            actionability = "NO_CANDIDATE"
        else:
            actionability = "NOT_ACTIONABLE_LATE"
            reasons.append(
                "The theoretical next M5 opening already passed after closed-candle "
                "confirmation; no order is executable."
            )

    payload_built_at = resolved_now()
    observed_age_seconds = max(
        0.0,
        round((provider_call_completed_at - latest_close).total_seconds(), 3),
    )

    return {
        "source": IqOptionMarketDataProvider.source,
        "venue": IqOptionMarketDataProvider.venue,
        "accountMode": "PRACTICE",
        "symbol": M5_SYMBOL,
        "timeframe": M5_TIMEFRAME,
        "state": state,
        "latestClosedCandle": candle_to_payload(latest_candle),
        "expectedLatestCloseTime": expected_close.isoformat(),
        "indicators": {
            "ema200": ema200,
            "rsi14": rsi14,
            "macd": macd,
            "macdSignal": macd_signal,
            "macdHistogram": histogram,
            "previousMacdHistogram": previous_histogram,
            "adx14": adx14,
            "atr14": atr14,
        },
        "indicatorQuality": ema200_quality_payload(ema200_seed_weight, len(closes)),
        "dataQuality": series_quality_payload(
            candles=candles,
            window=window,
            interval_seconds=M5_INTERVAL_SECONDS,
            required_closed_candles=REQUIRED_CLOSED_CANDLES,
            requested_candles=FETCH_LIMIT,
        ),
        "decision": {
            "action": "WAIT",
            "actionBlock": DELIBERATE_ACTION_BLOCK,
            "candidateAction": candidate_action,
            "actionability": actionability,
            "waitCategory": WAIT_CATEGORY_BY_ACTIONABILITY[actionability],
            "failedConditions": failed_conditions,
            "theoreticalEntryTime": entry_time.isoformat(),
            "theoreticalExpirationTime": expiration_time.isoformat(),
            "reasons": reasons,
        },
        "timing": {
            "clockSource": "application_utc_clock",
            "iqCandleAvailabilityAt": None,
            "iqCandleAvailabilityMeasurement": (
                "NOT_AVAILABLE_FROM_IQ_OPTION_API"
            ),
            "sourceCandleCloseTime": latest_close.isoformat(),
            "observedClosedCandleAgeSeconds": observed_age_seconds,
            "python": {
                "analysisStartedAt": analysis_started_at.isoformat(),
                "providerCallStartedAt": provider_call_started_at.isoformat(),
                "providerCallCompletedAt": provider_call_completed_at.isoformat(),
                "payloadBuiltAt": payload_built_at.isoformat(),
                "providerCallDurationMs": duration_ms(
                    provider_call_started_at,
                    provider_call_completed_at,
                ),
                "payloadProcessingDurationMs": duration_ms(
                    provider_call_completed_at,
                    payload_built_at,
                ),
                "totalDurationMs": duration_ms(
                    analysis_started_at,
                    payload_built_at,
                ),
                "providerCallScope": (
                    "IQ Option connection, candle retrieval and provider parsing"
                ),
            },
        },
    }


def error_to_payload(error: Exception) -> dict[str, object]:
    if isinstance(error, PermissionError):
        code = "IQ_OPTION_ACCESS_DENIED"
    elif isinstance(error, ConnectionError):
        code = "IQ_OPTION_UNAVAILABLE"
    elif isinstance(error, LookupError):
        code = "IQ_OPTION_M5_SIGNAL_UNAVAILABLE"
    else:
        code = "INVALID_IQ_OPTION_M5_SIGNAL_REQUEST"

    return {"error": {"code": code, "message": str(error)}}


def main(argv: Sequence[str] | None = None) -> int:
    parser = JsonArgumentParser(
        description="Evaluate a closed-candle GBPUSD-OTC M5 technical candidate.",
    )
    parser.add_argument("--symbol", default=M5_SYMBOL)

    try:
        arguments = parser.parse_args(argv)
        payload = get_iq_option_demo_m5_signal(symbol=arguments.symbol)
    except (
        ConnectionError,
        LookupError,
        PermissionError,
        RuntimeError,
        ValueError,
    ) as error:
        print(json.dumps(error_to_payload(error)), file=sys.stderr)
        return 1

    print(json.dumps(payload, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())