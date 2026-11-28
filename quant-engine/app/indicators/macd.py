"""MACD (Appel) built on the common EMA (SMA seed).

Convention (A.3): the fast and slow EMAs are seeded with the simple average of
their first ``period`` values; the MACD line exists from the first index where
the slow EMA exists; the signal line is the EMA of the MACD line, seeded with
the simple average of its first ``signal_period`` values. TA-Lib produces
values at the same indexes but seeds the fast EMA later (with the 12 values
ending where the slow EMA starts); the difference decays by 11/13 per candle
and is below 1e-12 after about 200 candles. The M5 engine reads the last value
of a series of up to 999 candles, where both conventions agree
(``tests/indicators/test_reference_values.py``).
"""

from collections.abc import Sequence
from dataclasses import dataclass

from app.indicators.ema import calculate_ema


@dataclass(frozen=True, slots=True)
class MacdSeries:
    """MACD values aligned to the *last* input values.

    ``macd[i]``, ``signal[i]`` and ``histogram[i]`` all refer to the same input
    index; the lists only contain indexes where the signal line exists.
    """

    macd: list[float]
    signal: list[float]
    histogram: list[float]


def minimum_macd_values(
    fast_period: int = 12,
    slow_period: int = 26,
    signal_period: int = 9,
) -> int:
    """Smallest input length that yields one signal value."""
    return max(fast_period, slow_period) + signal_period - 1


def calculate_macd(
    values: Sequence[float],
    fast_period: int = 12,
    slow_period: int = 26,
    signal_period: int = 9,
) -> MacdSeries:
    for name, period in (
        ("fast_period", fast_period),
        ("slow_period", slow_period),
        ("signal_period", signal_period),
    ):
        if isinstance(period, bool) or not isinstance(period, int) or period <= 0:
            raise ValueError(f"{name} must be a positive integer")

    if fast_period >= slow_period:
        raise ValueError("fast_period must be smaller than slow_period")

    if len(values) < minimum_macd_values(fast_period, slow_period, signal_period):
        raise ValueError("values are too short for one MACD signal value")

    fast = calculate_ema(values, fast_period)
    slow = calculate_ema(values, slow_period)
    # fast[k] refers to input index k + fast_period - 1; align it to slow.
    offset = slow_period - fast_period
    macd_line = [fast_value - slow_value for fast_value, slow_value in zip(fast[offset:], slow)]
    signal_line = calculate_ema(macd_line, signal_period)
    aligned_macd = macd_line[signal_period - 1 :]
    histogram = [line - signal for line, signal in zip(aligned_macd, signal_line)]

    return MacdSeries(macd=aligned_macd, signal=signal_line, histogram=histogram)
