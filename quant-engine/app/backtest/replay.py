"""Chronological replay of the PRODUCTION strategies (A.8.1).

The replay never reimplements a strategy. For each closed candle it sets a
simulated clock just after that close and calls the same functions the live
gateway calls (M1 ``IqOptionTrendStrategy`` / ``signal_to_payload``; M5
``get_iq_option_demo_m5_signal`` + ``get_iq_option_demo_m15_context`` +
``apply_m15_confirmation``). The provider only returns candles that had
closed by the simulated clock, limited like production, so a decision can
never see a future candle. Outcome tracking (the live repositories) is not
used: evaluation happens later, in the backend, with the A.7 methodology.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from app.backtest.candles import TIMEFRAME_SECONDS
from app.cli.analyze_iq_option_binary_signal import signal_to_payload
from app.cli.get_iq_option_demo_m5_signal import (
    PRODUCTION_THRESHOLDS,
    M5Thresholds,
    get_iq_option_demo_m5_signal,
)
from app.cli.get_iq_option_demo_m5_signal_with_m15 import apply_m15_confirmation
from app.cli.iq_option_demo_m15_context import get_iq_option_demo_m15_context
from app.domain.candle import Candle
from app.strategies.iq_option_trend_strategy import IqOptionTrendStrategy

DECISION_SCHEMA = "tradepulse.backtest.decision/1"
# Live M1 reads 120 closed candles (backend strategies.ts args); the M5 engine
# reads its own FETCH_LIMIT. The replay provider honours each requested limit.
M1_LIVE_LIMIT = 120
DEFAULT_DECISION_DELAY = timedelta(seconds=1)


class ReplayProvider:
    """Serves only candles closed at the simulated clock (no look-ahead)."""

    source = "iq_option_demo"
    venue = "iq"

    def __init__(self, series: dict[str, Sequence[Candle]], clock: Callable[[], datetime]) -> None:
        self._series = {
            timeframe: sorted(candles, key=lambda c: c.timestamp)
            for timeframe, candles in series.items()
        }
        self._clock = clock
        self.requests: list[tuple[str, str, int]] = []

    def get_candles(self, symbol: str, timeframe: str, limit: int) -> tuple[Candle, ...]:
        self.requests.append((symbol, timeframe, limit))
        interval = timedelta(seconds=TIMEFRAME_SECONDS[timeframe])
        now = self._clock()
        closed = [
            candle
            for candle in self._series.get(timeframe, ())
            if candle.timestamp + interval <= now
        ]
        return tuple(closed[-limit:])


@dataclass(slots=True)
class _Clock:
    now: datetime

    def __call__(self) -> datetime:
        return self.now


def _decision(decision_time: datetime, payload: dict[str, object]) -> dict[str, object]:
    return {
        "schema": DECISION_SCHEMA,
        "decisionTime": decision_time.isoformat(),
        "payload": payload,
    }


def _decision_candles(
    candles: Sequence[Candle], decide_from: datetime | None, decide_to: datetime | None
):
    for candle in sorted(candles, key=lambda c: c.timestamp):
        if decide_from is not None and candle.timestamp < decide_from:
            continue
        if decide_to is not None and candle.timestamp > decide_to:
            continue
        yield candle


def replay_m1(
    symbol: str,
    candles: Sequence[Candle],
    decide_from: datetime | None = None,
    decide_to: datetime | None = None,
    delay: timedelta = DEFAULT_DECISION_DELAY,
):
    """One decision per closed M1 candle, exactly like the live gateway."""
    clock = _Clock(now=datetime.min)
    provider = ReplayProvider({"1m": candles}, clock)
    # Live freshness = one timeframe (worker._cmd_analyze_m1).
    strategy = IqOptionTrendStrategy(max_candle_age_seconds=TIMEFRAME_SECONDS["1m"])

    for candle in _decision_candles(candles, decide_from, decide_to):
        clock.now = candle.timestamp + timedelta(seconds=60) + delay
        window = provider.get_candles(symbol, "1m", M1_LIVE_LIMIT)
        signal = strategy.analyze(
            symbol=symbol,
            timeframe="1m",
            candles=window,
            source=provider.source,
            analysis_at=clock.now,
        )
        yield _decision(clock.now, signal_to_payload(signal))


def replay_m5(
    symbol: str,
    m5_candles: Sequence[Candle],
    m15_candles: Sequence[Candle],
    decide_from: datetime | None = None,
    decide_to: datetime | None = None,
    delay: timedelta = DEFAULT_DECISION_DELAY,
    thresholds: M5Thresholds = PRODUCTION_THRESHOLDS,
):
    """One decision per closed M5 candle: M5 engine + aligned M15 context.

    ``thresholds`` other than the production ones are used ONLY by the
    backtest sensitivity analysis; the strategy itself is unchanged.
    """
    clock = _Clock(now=datetime.min)
    provider = ReplayProvider({"5m": m5_candles, "15m": m15_candles}, clock)

    for candle in _decision_candles(m5_candles, decide_from, decide_to):
        clock.now = candle.timestamp + timedelta(seconds=300) + delay
        m5_payload = get_iq_option_demo_m5_signal(
            symbol=symbol, provider=provider, now=clock, thresholds=thresholds
        )
        reference_close = datetime.fromisoformat(str(m5_payload["latestClosedCandle"]["closeTime"]))
        context = get_iq_option_demo_m15_context(
            symbol=symbol,
            provider=provider,
            now=clock,
            reference_close_time=reference_close,
        )
        payload = dict(m5_payload)
        payload["contextM15"] = context
        payload["decision"] = apply_m15_confirmation(m5_payload, context)
        yield _decision(clock.now, payload)
