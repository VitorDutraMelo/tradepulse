"""A.8.3 plan: one session, depth first, stop at the first error. FAKE source only."""

import json
from datetime import UTC, datetime, timedelta

from app.backtest.collection_plan import run_m5_plan
from app.backtest.synthetic import random_walk
from app.cli import collect_iq_option_history as cli
from app.gateway.session import AuthenticationFailedError, SourceTimeoutError

END = datetime(2026, 11, 30, 12, tzinfo=UTC)
NOW = END + timedelta(hours=1)
SERIES = {
    "5m": random_walk("5m", 1200, END - timedelta(minutes=5), 1),
    "15m": random_walk("15m", 1600, END - timedelta(minutes=15), 2, skip=(700,)),
}
STEP = {"5m": timedelta(minutes=5), "15m": timedelta(minutes=15)}


class Source:
    def __init__(self, fail_at=None, error=None):
        self.calls = []
        self.fail_at = fail_at
        self.error = error

    def fetch_page(self, symbol, timeframe, count, end_time):
        self.calls.append((timeframe, end_time))
        if self.fail_at is not None and len(self.calls) == self.fail_at:
            raise self.error
        return [c for c in SERIES[timeframe] if c.timestamp + STEP[timeframe] <= end_time][-count:]


def plan(source, tmp_path):
    return run_m5_plan(
        source,
        END,
        tmp_path / "work",
        tmp_path / "out",
        min_interval_seconds=0.5,
        clock=lambda: NOW,
        sleep=lambda s: None,
        monotonic=lambda: 0.0,
    )


def test_plan_measures_depth_then_collects_m5_and_m15_warmup(tmp_path) -> None:
    source = Source()
    summary = plan(source, tmp_path)

    assert summary["status"] == "COMPLETED" and summary["ordersSent"] == 0
    assert [call[0] for call in source.calls][:3] == ["5m", "5m", "5m"]  # depth first
    assert (
        summary["steps"]["depth5m"]["earliestOpenReturned"] == SERIES["5m"][0].timestamp.isoformat()
    )
    m5_start = SERIES["5m"][0].timestamp
    assert summary["window"]["m15Start"] == (m5_start - 999 * timedelta(minutes=15)).isoformat()
    assert summary["datasets"]["5m"]["validCandles"] == 1200
    assert summary["datasets"]["15m"]["gaps"] == 1  # the real gap is listed, not filled
    stored = json.loads((tmp_path / "out" / "plan-summary.json").read_text())
    assert stored["status"] == "COMPLETED"
    header = json.loads((tmp_path / "out" / "GBPUSD-OTC-5m.jsonl").read_text().splitlines()[0])
    assert header["sourceKind"] == "REAL" and header["accountMode"] == "PRACTICE"


def test_authentication_failure_stops_at_once_without_retry(tmp_path) -> None:
    source = Source(fail_at=1, error=AuthenticationFailedError("refused"))
    summary = plan(source, tmp_path)
    assert summary["status"] == "ABORTED_AT_DEPTH:FATAL_IQ_OPTION_AUTH_FAILED"
    assert len(source.calls) == 1


def test_first_timeout_stops_the_plan_resumably(tmp_path) -> None:
    source = Source(fail_at=4, error=SourceTimeoutError("slow"))
    summary = plan(source, tmp_path)
    assert summary["status"].startswith("ABORTED_AT_COLLECT5M:SOURCE_ERROR_RESUMABLE")
    assert len(source.calls) == 4  # no retry after the error
    assert not (tmp_path / "out" / "GBPUSD-OTC-5m.jsonl").exists()


def test_cli_plan_uses_one_session_and_no_credential_in_logs(tmp_path, capsys) -> None:
    created = []

    class Session:
        class counters:
            login_attempts = 1
            logins_succeeded = 1
            candle_requests = 0
            candle_request_failures = 0

        def fetch_candles(self, symbol, timeframe, count, *, end_time):
            class Result:
                candles = Source().fetch_page(symbol, timeframe, count, end_time)

            return Result()

        def close(self):
            pass

    def factory(user, secret, log):
        created.append(user)
        return Session()

    code = cli.main(
        [
            "--symbol",
            "GBPUSD-OTC",
            "--timeframe",
            "5m",
            "--mode",
            "plan-m5",
            "--end",
            END.isoformat(),
            "--work-dir",
            str(tmp_path / "w"),
            "--out-dir",
            str(tmp_path / "o"),
            "--min-interval",
            "0.5",
            "--i-authorize-real-iq-option-read",
        ],
        env={"IQ_OPTION_DEMO_EMAIL": "owner@example.com", "IQ_OPTION_DEMO_PASSWORD": "s3cret-pass"},
        session_factory=factory,
    )
    output = capsys.readouterr()
    summary = json.loads((tmp_path / "o" / "plan-summary.json").read_text())

    assert code == 0 and len(created) == 1
    assert summary["session"]["loginsSucceeded"] == 1
    assert "s3cret-pass" not in output.err + output.out and "owner@example.com" not in output.err


def test_cli_plan_is_blocked_without_the_flag(tmp_path) -> None:
    code = cli.main(
        [
            "--symbol",
            "GBPUSD-OTC",
            "--timeframe",
            "5m",
            "--mode",
            "plan-m5",
            "--end",
            END.isoformat(),
            "--work-dir",
            str(tmp_path),
            "--out-dir",
            str(tmp_path),
        ],
        env={},
        session_factory=lambda *a: (_ for _ in ()).throw(AssertionError("no session")),
    )
    assert code == cli.EXIT_BLOCKED
