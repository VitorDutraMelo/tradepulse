"""A.8.1: replay = production strategies + clock; no look-ahead; equivalence."""

import json
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from app.backtest.candles import candle_to_record
from app.backtest.replay import ReplayProvider, replay_m1, replay_m5
from app.backtest.synthetic import random_walk
from app.cli.analyze_iq_option_binary_signal import analyze_iq_option_binary_signal
from app.cli.get_iq_option_demo_m5_signal_with_m15 import get_iq_option_demo_m5_signal_with_m15
from app.repositories.iq_option_demo_binary_signal_repository import (
    IqOptionDemoBinarySignalRepository,
)
from app.repositories.iq_option_demo_m5_validation_repository import (
    IqOptionDemoM5ValidationRepository,
)

END = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)
QUANT = Path(__file__).resolve().parents[2]


def m1(count=300, seed=3, skip=()):
    return random_walk("1m", count, END, seed, step=0.0006, skip=skip)


def m5_pair(m5_count=900, m15_count=320, seed=5):
    # M5 ends at 12:00 (opens); M15 must cover the same period.
    return random_walk("5m", m5_count, END, seed), random_walk(
        "15m", m15_count, END - timedelta(minutes=15), seed + 1
    )


def without_tracking(payload):
    return {key: value for key, value in payload.items() if key != "tracking"}


class Fixed:
    def __init__(self, candles_by_tf, now):
        self.provider = ReplayProvider(candles_by_tf, lambda: now)
        self.source = "iq_option_demo"
        self.venue = "iq"

    def get_candles(self, symbol, timeframe, limit):
        return self.provider.get_candles(symbol, timeframe, limit)


# ----------------------------------------------------------------- no look-ahead


def test_provider_never_returns_a_candle_that_closes_after_the_clock() -> None:
    candles = m1(50)
    for minutes in (0, 1, 7, 30):
        now = candles[10].timestamp + timedelta(minutes=minutes, seconds=59)
        served = ReplayProvider({"1m": candles}, lambda now=now: now).get_candles(
            "EURUSD-OTC", "1m", 999
        )
        assert served and all(c.timestamp + timedelta(minutes=1) <= now for c in served)
        assert served[-1].timestamp + timedelta(minutes=2) > now  # the newest closed one


def test_m1_decisions_do_not_change_when_future_candles_are_added() -> None:
    full = m1(300)
    cut = full[:250]
    last_cut = cut[-1].timestamp
    past = list(replay_m1("EURUSD-OTC", cut, decide_from=full[150].timestamp))
    with_future = list(
        replay_m1("EURUSD-OTC", full, decide_from=full[150].timestamp, decide_to=last_cut)
    )

    assert len(past) == len(with_future) == 100
    assert past == with_future


def test_m5_decisions_do_not_change_when_future_m5_and_m15_candles_are_added() -> None:
    m5_full, m15_full = m5_pair()
    m5_cut = m5_full[:-30]
    m15_cut = m15_full[:-10]
    decide_from = m5_cut[-6].timestamp
    past = list(replay_m5("GBPUSD-OTC", m5_cut, m15_cut, decide_from=decide_from))
    with_future = list(
        replay_m5(
            "GBPUSD-OTC", m5_full, m15_full, decide_from=decide_from, decide_to=m5_cut[-1].timestamp
        )
    )
    assert len(past) == 6
    assert past == with_future


# ----------------------------------------------------------------- equivalence


def test_m1_replay_equals_the_live_analysis_path(tmp_path) -> None:
    candles = m1(260)
    decisions = list(replay_m1("EURUSD-OTC", candles, decide_from=candles[200].timestamp))
    assert (
        any(d["payload"]["action"] != "WAIT" for d in decisions) or decisions
    )  # synthetic: may be all WAIT

    for decision in decisions:
        now = datetime.fromisoformat(decision["decisionTime"])
        live = analyze_iq_option_binary_signal(
            symbol="EURUSD-OTC",
            timeframe="1m",
            limit=120,
            max_candle_age_seconds=60,
            provider=Fixed({"1m": candles}, now),
            analysis_repository=IqOptionDemoBinarySignalRepository(tmp_path / "m1"),
            now=lambda now=now: now,
        )
        assert decision["payload"] == without_tracking(live)


def test_m5_replay_equals_the_live_engine_with_m15(tmp_path) -> None:
    m5, m15 = m5_pair()
    decisions = list(replay_m5("GBPUSD-OTC", m5, m15, decide_from=m5[-4].timestamp))
    assert len(decisions) == 4

    for decision in decisions:
        now = datetime.fromisoformat(decision["decisionTime"])
        live = get_iq_option_demo_m5_signal_with_m15(
            symbol="GBPUSD-OTC",
            provider=Fixed({"5m": m5, "15m": m15}, now),
            now=lambda now=now: now,
            validation_repository=IqOptionDemoM5ValidationRepository(tmp_path / "m5"),
        )
        assert decision["payload"] == without_tracking(live)
        assert decision["payload"]["contextM15"]["alignment"]["referenceCloseTime"] is not None


def test_replay_writes_nothing_to_the_live_repositories(tmp_path, monkeypatch) -> None:
    import app.cli.analyze_iq_option_binary_signal as m1_cli
    import app.cli.get_iq_option_demo_m5_signal_with_m15 as m5_cli

    monkeypatch.setattr(m1_cli, "DEFAULT_BINARY_SIGNAL_DIRECTORY", tmp_path / "m1")
    monkeypatch.setattr(m5_cli, "DEFAULT_M5_VALIDATION_DIRECTORY", tmp_path / "m5")
    list(replay_m1("EURUSD-OTC", m1(200)))
    m5, m15 = m5_pair()
    list(replay_m5("GBPUSD-OTC", m5, m15, decide_from=m5[-2].timestamp))
    assert not (tmp_path / "m1").exists() and not (tmp_path / "m5").exists()


# ----------------------------------------------------------------- gaps and scope


def test_a_gap_produces_the_same_data_wait_as_live() -> None:
    candles = m1(200, skip=(190,))
    decision = list(replay_m1("EURUSD-OTC", candles, decide_from=candles[-1].timestamp))[0]
    # The M1 strategy has no gap rule: the replay must reproduce exactly that, not invent one.
    assert decision["payload"]["lastClosedCandle"]["openTime"] == candles[-1].timestamp.isoformat()

    m5, m15 = m5_pair()
    gapped = m5[:-20] + m5[-19:]
    m5_decision = list(replay_m5("GBPUSD-OTC", gapped, m15, decide_from=gapped[-1].timestamp))[0]
    assert m5_decision["payload"]["decision"]["failedConditions"] == ["M5_GAP_IN_REQUIRED_WINDOW"]
    assert m5_decision["payload"]["decision"]["waitCategory"] == "DATA"


def test_the_m5_engine_keeps_its_single_asset_scope() -> None:
    m5, m15 = m5_pair()
    with pytest.raises(ValueError, match="only GBPUSD-OTC"):
        list(replay_m5("EURUSD-OTC", m5, m15, decide_from=m5[-1].timestamp))


# ----------------------------------------------------------------- CLI


def run_cli(request: dict) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "app.backtest.replay_cli"],
        input=json.dumps(request),
        capture_output=True,
        text=True,
        cwd=QUANT,
        timeout=120,
    )


def test_cli_streams_one_decision_per_closed_candle() -> None:
    candles = m1(60)
    result = run_cli(
        {
            "strategy": "M1",
            "symbol": "EURUSD-OTC",
            "series": {"1m": [candle_to_record(c) for c in candles]},
            "decideFrom": candles[50].timestamp.isoformat(),
        }
    )
    lines = [json.loads(line) for line in result.stdout.splitlines()]
    assert result.returncode == 0
    assert len(lines) == 10
    assert all(line["schema"] == "tradepulse.backtest.decision/1" for line in lines)


def test_cli_refuses_an_invalid_series() -> None:
    records = [candle_to_record(c) for c in m1(30)]
    records[3]["high"] = 0.5
    result = run_cli({"strategy": "M1", "symbol": "EURUSD-OTC", "series": {"1m": records}})
    assert result.returncode == 1
    assert "BACKTEST_REPLAY_FAILED" in result.stderr
