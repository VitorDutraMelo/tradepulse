"""Frozen copy of the M5 engine math as published in 9c0107c (before A.3).

Used only by regression tests: A.3 replaced these private copies with the
common indicator modules and split ``evaluate_candidate`` to expose condition
ids. The tests compare the new code with this copy to prove that no value and
no decision changed. Do not edit.
"""

from datetime import timedelta

from app.domain.candle import Candle

M5_INTERVAL_SECONDS = 300
RSI_PERIOD = 14
ADX_PERIOD = 14


def ema_series(values: list[float], period: int) -> list[float | None]:
    result: list[float | None] = [None] * len(values)

    if len(values) < period:
        return result

    multiplier = 2 / (period + 1)
    result[period - 1] = sum(values[:period]) / period

    for index in range(period, len(values)):
        previous = result[index - 1]

        if previous is None:
            raise RuntimeError("EMA calculation lost its previous value")

        result[index] = (values[index] - previous) * multiplier + previous

    return result


def latest_rsi(values: list[float], period: int = RSI_PERIOD) -> float | None:
    if len(values) < period + 1:
        return None

    gains: list[float] = []
    losses: list[float] = []

    for previous, current in zip(values, values[1:]):
        difference = current - previous
        gains.append(max(difference, 0.0))
        losses.append(max(-difference, 0.0))

    average_gain = sum(gains[:period]) / period
    average_loss = sum(losses[:period]) / period

    for gain, loss in zip(gains[period:], losses[period:]):
        average_gain = ((average_gain * (period - 1)) + gain) / period
        average_loss = ((average_loss * (period - 1)) + loss) / period

    if average_loss == 0:
        return 100.0

    relative_strength = average_gain / average_loss
    return 100 - (100 / (1 + relative_strength))


def latest_macd(
    values: list[float],
) -> tuple[float | None, float | None, float | None, float | None]:
    fast = ema_series(values, 12)
    slow = ema_series(values, 26)

    macd_values = [
        fast_value - slow_value
        for fast_value, slow_value in zip(fast, slow)
        if fast_value is not None and slow_value is not None
    ]

    signal_values = ema_series(macd_values, 9)

    if len(macd_values) < 10 or signal_values[-1] is None:
        return None, None, None, None

    signal = signal_values[-1]
    previous_signal = signal_values[-2]

    if signal is None or previous_signal is None:
        return None, None, None, None

    histogram = macd_values[-1] - signal
    previous_histogram = macd_values[-2] - previous_signal

    return macd_values[-1], signal, histogram, previous_histogram


def latest_adx_atr(
    candles: tuple[Candle, ...],
    period: int = ADX_PERIOD,
) -> tuple[float | None, float | None]:
    if len(candles) < (period * 2) + 1:
        return None, None

    true_ranges: list[float] = []
    positive_dm: list[float] = []
    negative_dm: list[float] = []

    for previous, current in zip(candles, candles[1:]):
        true_ranges.append(
            max(
                current.high - current.low,
                abs(current.high - previous.close),
                abs(current.low - previous.close),
            )
        )

        upward_move = current.high - previous.high
        downward_move = previous.low - current.low

        positive_dm.append(
            upward_move if upward_move > downward_move and upward_move > 0 else 0.0
        )
        negative_dm.append(
            downward_move if downward_move > upward_move and downward_move > 0 else 0.0
        )

    smoothed_tr = sum(true_ranges[:period])
    smoothed_positive = sum(positive_dm[:period])
    smoothed_negative = sum(negative_dm[:period])
    dx_values: list[float] = []

    def calculate_dx() -> float:
        if smoothed_tr == 0:
            return 0.0

        positive_di = 100 * (smoothed_positive / smoothed_tr)
        negative_di = 100 * (smoothed_negative / smoothed_tr)
        denominator = positive_di + negative_di

        if denominator == 0:
            return 0.0

        return 100 * abs(positive_di - negative_di) / denominator

    dx_values.append(calculate_dx())

    for index in range(period, len(true_ranges)):
        smoothed_tr = smoothed_tr - (smoothed_tr / period) + true_ranges[index]
        smoothed_positive = (
            smoothed_positive
            - (smoothed_positive / period)
            + positive_dm[index]
        )
        smoothed_negative = (
            smoothed_negative
            - (smoothed_negative / period)
            + negative_dm[index]
        )
        dx_values.append(calculate_dx())

    if len(dx_values) < period:
        return None, smoothed_tr / period

    adx = sum(dx_values[:period]) / period

    for dx in dx_values[period:]:
        adx = ((adx * (period - 1)) + dx) / period

    return adx, smoothed_tr / period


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
) -> tuple[str, list[str]]:
    reasons: list[str] = []

    if atr14 <= 0:
        return "WAIT", ["ATR 14 is not positive."]

    distance_in_atr = abs(close - ema200) / atr14

    if adx14 < 20:
        reasons.append(f"ADX 14 is {adx14:.2f}; minimum is 20.00.")

    if distance_in_atr < 0.20:
        reasons.append(
            "Close is too near EMA 200 "
            f"({distance_in_atr:.3f} ATR; minimum is 0.200 ATR)."
        )

    if close > ema200:
        if not 55 <= rsi14 <= 68:
            reasons.append(
                f"RSI 14 is {rsi14:.2f}; CALL requires 55.00 to 68.00."
            )

        if not (macd > macd_signal and histogram > 0 and histogram > previous_histogram):
            reasons.append(
                "MACD CALL confirmation failed: line, histogram and momentum "
                "must all be positive."
            )

        if reasons:
            return "WAIT", reasons

        return "CALL", [
            "Close is above EMA 200 with sufficient ATR distance.",
            "RSI 14 is within the configured CALL range.",
            "MACD is above signal with positive and rising histogram.",
            "ADX 14 confirms the configured minimum trend strength.",
        ]

    if close < ema200:
        if not 32 <= rsi14 <= 45:
            reasons.append(
                f"RSI 14 is {rsi14:.2f}; PUT requires 32.00 to 45.00."
            )

        if not (macd < macd_signal and histogram < 0 and histogram < previous_histogram):
            reasons.append(
                "MACD PUT confirmation failed: line, histogram and momentum "
                "must all be negative."
            )

        if reasons:
            return "WAIT", reasons

        return "PUT", [
            "Close is below EMA 200 with sufficient ATR distance.",
            "RSI 14 is within the configured PUT range.",
            "MACD is below signal with negative and falling histogram.",
            "ADX 14 confirms the configured minimum trend strength.",
        ]

    return "WAIT", ["Close equals EMA 200; no directional candidate exists."]


