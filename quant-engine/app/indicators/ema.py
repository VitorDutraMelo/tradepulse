from collections.abc import Sequence

from app.domain.candle import Candle


def calculate_ema(values: Sequence[float], period: int) -> list[float]:
    """Calculate the Exponential Moving Average (EMA)."""
    if period <= 0:
        raise ValueError("period must be greater than zero")

    if len(values) < period:
        raise ValueError("values must contain at least `period` items")

    multiplier = 2 / (period + 1)
    first_ema = sum(values[:period]) / period
    ema_values = [first_ema]

    for value in values[period:]:
        next_ema = (value - ema_values[-1]) * multiplier + ema_values[-1]
        ema_values.append(next_ema)

    return ema_values


def calculate_close_ema(candles: Sequence[Candle], period: int) -> list[float]:
    """Calculate EMA using the closing price of chronological candles."""
    close_prices = [candle.close for candle in candles]

    return calculate_ema(close_prices, period)

def ema_seed_weight(period: int, length: int) -> float | None:
    """Weight that the SMA seed still has in the last EMA value.

    An EMA seeded with the SMA of the first ``period`` values and updated
    ``length - period`` times keeps ``(1 - alpha) ** (length - period)`` of the
    seed, with ``alpha = 2 / (period + 1)``. The seed is a simple average of
    old prices, so a large weight means the value is still far from the
    converged EMA that charting platforms show. ``None`` when there is no EMA.
    """
    if period <= 0:
        raise ValueError("period must be greater than zero")

    if length < period:
        return None

    return (1 - (2 / (period + 1))) ** (length - period)


def ema_length_for_seed_weight(period: int, max_seed_weight: float) -> int:
    """Shortest series whose last EMA value keeps at most ``max_seed_weight``."""
    if not 0 < max_seed_weight < 1:
        raise ValueError("max_seed_weight must be between 0 and 1")

    length = period

    while (ema_seed_weight(period, length) or 1.0) > max_seed_weight:
        length += 1

    return length
