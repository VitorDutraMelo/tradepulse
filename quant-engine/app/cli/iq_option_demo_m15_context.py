from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from app.cli.get_iq_option_demo_m5_signal import (
    FETCH_LIMIT,
    M5_SYMBOL,
    duration_ms,
    ema200_quality_payload,
    ema_series,
    normalize_symbol,
    now_utc,
)
from app.domain.candle import Candle
from app.indicators.ema import ema_seed_weight
from app.providers.iq_option_market_data_provider import (
    IqOptionMarketDataProvider,
)
from app.signals.series_window import (
    series_quality_payload,
    trailing_contiguous_window,
)

M15_TIMEFRAME = "15m"
M15_INTERVAL_SECONDS = 15 * 60
# FETCH_LIMIT (999) is shared with the M5 engine: see the EMA 200 warm-up
# note there (A.3/A.4).
REQUIRED_CLOSED_CANDLES = 250
EMA_PERIOD = 200
EMA_SLOPE_LOOKBACK = 3
SWING_RADIUS = 2


def candle_close_time(candle: Candle) -> datetime:
    return candle.timestamp + timedelta(seconds=M15_INTERVAL_SECONDS)


def expected_latest_close_time(observed_at: datetime) -> datetime:
    seconds = int(observed_at.timestamp())

    return datetime.fromtimestamp(
        seconds - (seconds % M15_INTERVAL_SECONDS),
        tz=UTC,
    )


def determine_state(latest_close: datetime, expected_close: datetime) -> str:
    if latest_close >= expected_close:
        return "UPDATED"

    if latest_close == expected_close - timedelta(seconds=M15_INTERVAL_SECONDS):
        return "AWAITING_CONFIRMATION"

    return "STALE"


def candles_are_contiguous(candles: tuple[Candle, ...]) -> bool:
    expected_interval = timedelta(seconds=M15_INTERVAL_SECONDS)

    return all(
        current.timestamp - previous.timestamp == expected_interval
        for previous, current in zip(candles, candles[1:])
    )


def find_confirmed_swings(
    candles: tuple[Candle, ...],
) -> tuple[list[Candle], list[Candle]]:
    swing_highs: list[Candle] = []
    swing_lows: list[Candle] = []

    for index in range(SWING_RADIUS, len(candles) - SWING_RADIUS):
        candidate = candles[index]
        neighbours = candles[
            index - SWING_RADIUS : index + SWING_RADIUS + 1
        ]
        other_candles = [
            candle
            for neighbour_index, candle in enumerate(neighbours)
            if neighbour_index != SWING_RADIUS
        ]

        if all(candidate.high > candle.high for candle in other_candles):
            swing_highs.append(candidate)

        if all(candidate.low < candle.low for candle in other_candles):
            swing_lows.append(candidate)

    return swing_highs, swing_lows


def classify_structure(
    swing_highs: list[Candle],
    swing_lows: list[Candle],
) -> str:
    if len(swing_highs) < 2 or len(swing_lows) < 2:
        return "UNCONFIRMED"

    previous_high, current_high = swing_highs[-2:]
    previous_low, current_low = swing_lows[-2:]

    if (
        current_high.high > previous_high.high
        and current_low.low > previous_low.low
    ):
        return "HIGHER_HIGH_HIGHER_LOW"

    if (
        current_high.high < previous_high.high
        and current_low.low < previous_low.low
    ):
        return "LOWER_HIGH_LOWER_LOW"

    return "MIXED"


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


def get_iq_option_demo_m15_context(
    symbol: str,
    provider: IqOptionMarketDataProvider | None = None,
    now: Callable[[], datetime] | None = None,
    reference_close_time: datetime | None = None,
) -> dict[str, object]:
    """M15 trend context.

    ``reference_close_time`` (A.4) is the close of the M5 candle being
    confirmed. When given, only M15 candles that had closed by that instant
    are used, and the expected latest M15 close is derived from it, so the
    context can never contain information that did not exist when the M5
    candle closed, even if the M15 read happens after a later boundary.
    """
    resolved_now = now or now_utc
    normalized_symbol = normalize_symbol(symbol)

    if normalized_symbol != M5_SYMBOL:
        raise ValueError(
            "only GBPUSD-OTC is available for the first M15 context validation"
        )

    provider_call_started_at = resolved_now()
    resolved_provider = provider or IqOptionMarketDataProvider()

    candles = tuple(
        resolved_provider.get_candles(
            symbol=M5_SYMBOL,
            timeframe=M15_TIMEFRAME,
            limit=FETCH_LIMIT,
        )
    )

    provider_call_completed_at = resolved_now()

    if not candles:
        raise LookupError(
            "IQ Option returned no closed M15 candles for GBPUSD-OTC"
        )

    received_candles = tuple(sorted(candles, key=lambda candle: candle.timestamp))
    alignment_instant = (
        provider_call_completed_at
        if reference_close_time is None
        else min(provider_call_completed_at, reference_close_time)
    )
    candles = tuple(
        candle
        for candle in received_candles
        if candle_close_time(candle) <= alignment_instant
    )
    discarded_after_reference = len(received_candles) - len(candles)

    if not candles:
        raise LookupError(
            "IQ Option returned no M15 candle closed by the M5 reference close"
        )

    latest_candle = candles[-1]
    latest_close = candle_close_time(latest_candle)
    expected_close = expected_latest_close_time(alignment_instant)
    state = determine_state(latest_close, expected_close)
    contiguous = candles_are_contiguous(candles)
    window = trailing_contiguous_window(candles, M15_INTERVAL_SECONDS)
    closes = [candle.close for candle in window]
    ema200_values = ema_series(closes, EMA_PERIOD)
    ema200 = ema200_values[-1] if ema200_values else None
    ema200_previous = (
        ema200_values[-1 - EMA_SLOPE_LOOKBACK]
        if len(ema200_values) > EMA_SLOPE_LOOKBACK
        else None
    )

    swing_highs, swing_lows = find_confirmed_swings(window)
    structure = classify_structure(swing_highs, swing_lows)

    reasons: list[str] = []
    neutral_cause: str | None = None
    conditions: dict[str, bool | None] = {
        "closeAboveEma200": None,
        "closeBelowEma200": None,
        "ema200Rising": None,
        "ema200Falling": None,
        "higherHighHigherLow": structure == "HIGHER_HIGH_HIGHER_LOW",
        "lowerHighLowerLow": structure == "LOWER_HIGH_LOWER_LOW",
    }

    if ema200 is not None and ema200_previous is not None:
        conditions.update(
            closeAboveEma200=latest_candle.close > ema200,
            closeBelowEma200=latest_candle.close < ema200,
            ema200Rising=ema200 > ema200_previous,
            ema200Falling=ema200 < ema200_previous,
        )

    if len(candles) < REQUIRED_CLOSED_CANDLES:
        trend = "NEUTRAL"
        neutral_cause = "DATA_INSUFFICIENT"
        reasons.append(
            f"Only {len(candles)} closed M15 candles were received; "
            f"{REQUIRED_CLOSED_CANDLES} are required."
        )
    elif len(window) < REQUIRED_CLOSED_CANDLES:
        trend = "NEUTRAL"
        neutral_cause = "DATA_INSUFFICIENT"
        reasons.append("Closed M15 candles contain a timestamp gap.")
        reasons.append(
            f"Only the newest {len(window)} M15 candles are contiguous; "
            f"{REQUIRED_CLOSED_CANDLES} contiguous candles are required."
        )
    elif state != "UPDATED":
        trend = "NEUTRAL"
        neutral_cause = "DATA_NOT_CURRENT"
        reasons.append(
            f"M15 data state is {state}; directional confirmation is blocked."
        )
    elif ema200 is None or ema200_previous is None:
        trend = "NEUTRAL"
        neutral_cause = "DATA_INSUFFICIENT"
        reasons.append("EMA 200 could not be calculated from closed M15 candles.")
    elif (
        latest_candle.close > ema200
        and ema200 > ema200_previous
        and structure == "HIGHER_HIGH_HIGHER_LOW"
    ):
        trend = "BULLISH"
        reasons.extend(
            [
                "Close is above M15 EMA 200.",
                "M15 EMA 200 is rising over the configured three-candle lookback.",
                "Confirmed M15 swings form higher highs and higher lows.",
            ]
        )
    elif (
        latest_candle.close < ema200
        and ema200 < ema200_previous
        and structure == "LOWER_HIGH_LOWER_LOW"
    ):
        trend = "BEARISH"
        reasons.extend(
            [
                "Close is below M15 EMA 200.",
                "M15 EMA 200 is falling over the configured three-candle lookback.",
                "Confirmed M15 swings form lower highs and lower lows.",
            ]
        )
    else:
        trend = "NEUTRAL"
        neutral_cause = "CONDITIONS_NOT_MET"

        if latest_candle.close == ema200:
            reasons.append("M15 close equals EMA 200.")
        elif latest_candle.close > ema200:
            reasons.append(
                "M15 close is above EMA 200, but slope and confirmed structure do not "
                "fully confirm a bullish trend."
            )
        else:
            reasons.append(
                "M15 close is below EMA 200, but slope and confirmed structure do not "
                "fully confirm a bearish trend."
            )

        reasons.append(
            f"Confirmed M15 structure is {structure}."
        )

    observed_age_seconds = max(
        0.0,
        round((provider_call_completed_at - latest_close).total_seconds(), 3),
    )

    return {
        "state": state,
        "trend": trend,
        "timeframe": M15_TIMEFRAME,
        "latestClosedCandle": candle_to_payload(latest_candle),
        "expectedLatestCloseTime": expected_close.isoformat(),
        "ema200": ema200,
        "ema200ThreeCandlesAgo": ema200_previous,
        "structure": structure,
        "neutralCause": neutral_cause,
        "conditions": conditions,
        "swings": {
            "radius": SWING_RADIUS,
            "confirmedHighs": len(swing_highs),
            "confirmedLows": len(swing_lows),
            "lastHighs": [candle_to_payload(candle) for candle in swing_highs[-2:]],
            "lastLows": [candle_to_payload(candle) for candle in swing_lows[-2:]],
        },
        "alignment": {
            "referenceCloseTime": (
                reference_close_time.isoformat() if reference_close_time else None
            ),
            "usableUntil": alignment_instant.isoformat(),
            "discardedCandlesClosedAfterReference": discarded_after_reference,
        },
        "indicatorQuality": ema200_quality_payload(
            ema_seed_weight(EMA_PERIOD, len(closes)),
            len(closes),
        ),
        "dataQuality": {
            **series_quality_payload(
                candles=candles,
                window=window,
                interval_seconds=M15_INTERVAL_SECONDS,
                required_closed_candles=REQUIRED_CLOSED_CANDLES,
                requested_candles=FETCH_LIMIT,
            ),
            "candlesContiguous": contiguous,
        },
        "reasons": reasons,
        "timing": {
            "sourceCandleCloseTime": latest_close.isoformat(),
            "observedClosedCandleAgeSeconds": observed_age_seconds,
            "providerCallStartedAt": provider_call_started_at.isoformat(),
            "providerCallCompletedAt": provider_call_completed_at.isoformat(),
            "providerCallDurationMs": duration_ms(
                provider_call_started_at,
                provider_call_completed_at,
            ),
            "providerCallScope": (
                "IQ Option connection, M15 candle retrieval and provider parsing"
            ),
        },
    }
