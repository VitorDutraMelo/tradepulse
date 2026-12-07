"""M5 thresholds: production values unchanged; variants only for the backtest."""

import io
import json

import pytest

from app.backtest import replay_cli
from app.cli.get_iq_option_demo_m5_signal import (
    PRODUCTION_THRESHOLDS,
    M5Thresholds,
    evaluate_candidate_details,
)

CALL_CASE = dict(
    close=1.3,
    ema200=1.29,
    rsi14=60.0,
    macd=0.002,
    macd_signal=0.001,
    histogram=0.001,
    previous_histogram=0.0005,
    adx14=21.0,
    atr14=0.01,
)


def test_production_thresholds_are_the_approved_values() -> None:
    assert PRODUCTION_THRESHOLDS.to_payload() == {
        "adx_min": 20.0,
        "ema200_distance_atr_min": 0.20,
        "rsi_call_low": 55.0,
        "rsi_call_high": 68.0,
        "rsi_put_low": 32.0,
        "rsi_put_high": 45.0,
    }


def test_default_reason_texts_are_unchanged() -> None:
    _, reasons, failed = evaluate_candidate_details(
        **{**CALL_CASE, "adx14": 10.0, "rsi14": 70.0, "close": 1.2901}
    )
    assert "ADX 14 is 10.00; minimum is 20.00." in reasons
    assert "Close is too near EMA 200 (0.010 ATR; minimum is 0.200 ATR)." in reasons
    assert "RSI 14 is 70.00; CALL requires 55.00 to 68.00." in reasons
    assert failed[:3] == [
        "ADX_BELOW_MINIMUM",
        "EMA200_DISTANCE_BELOW_MINIMUM",
        "RSI_OUTSIDE_CALL_RANGE",
    ]


def test_a_variant_changes_only_the_threshold_it_names() -> None:
    assert evaluate_candidate_details(**CALL_CASE)[0] == "CALL"
    stricter = M5Thresholds(adx_min=22.0)
    action, _, failed = evaluate_candidate_details(**CALL_CASE, thresholds=stricter)
    assert action == "WAIT" and failed == ["ADX_BELOW_MINIMUM"]


def run_cli(monkeypatch, request):
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(request)))
    err = io.StringIO()
    monkeypatch.setattr("sys.stderr", err)
    return replay_cli.main([]), err.getvalue()


@pytest.mark.parametrize(
    "thresholds",
    [{"adx_min": "20"}, {"unknown": 1}, {"adx_min": True}, [1, 2]],
)
def test_cli_rejects_malformed_thresholds(monkeypatch, thresholds) -> None:
    code, err = run_cli(
        monkeypatch,
        {"strategy": "M5", "symbol": "GBPUSD-OTC", "series": {"5m": [], "15m": []},
         "thresholds": thresholds},
    )
    assert code == 1 and "BACKTEST_REPLAY_FAILED" in err


def test_cli_refuses_thresholds_for_m1(monkeypatch) -> None:
    code, err = run_cli(
        monkeypatch,
        {"strategy": "M1", "symbol": "EURUSD-OTC", "series": {"1m": []},
         "thresholds": {"adx_min": 22}},
    )
    assert code == 1 and "only available for the M5" in err


def test_parse_thresholds_merges_with_production_values() -> None:
    parsed = replay_cli.parse_thresholds({"adx_min": 18})
    assert parsed.adx_min == 18.0 and parsed.rsi_put_high == 45.0
    assert replay_cli.parse_thresholds(None) is PRODUCTION_THRESHOLDS
