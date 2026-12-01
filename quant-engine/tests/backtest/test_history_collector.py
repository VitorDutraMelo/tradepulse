"""A.8.2: collector paging, rate limit, resume, depth, validation, lock.

Every test uses a FAKE page source; no test touches IQ Option or the network.
"""

import json
from datetime import UTC, datetime, timedelta

import pytest

from app.backtest.history_collector import CollectorConfig, HistoryCollector
from app.backtest.synthetic import random_walk
from app.cli import collect_iq_option_history as cli
from app.domain.candle import Candle

END = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)
NOW = END + timedelta(hours=1)


class FakeSource:
    """Serves a finite SYNTHETIC history backwards, like IQ's end_time paging."""

    def __init__(self, candles, fail=(), bad=()):
        self.candles = sorted(candles, key=lambda c: c.timestamp)
        self.calls: list[tuple[int, datetime]] = []
        self.fail = set(fail)
        self.bad = set(bad)

    def fetch_page(self, symbol, timeframe, count, end_time):
        self.calls.append((count, end_time))
        if len(self.calls) in self.fail:
            raise TimeoutError("simulated timeout")
        page = [c for c in self.candles if c.timestamp + timedelta(minutes=5) <= end_time][-count:]
        # A "bad" candle has a misaligned open time: representable, but invalid.
        return [
            Candle(c.timestamp + timedelta(seconds=30), c.open, c.high, c.low, c.close, 0.0)
            if c.timestamp in self.bad
            else c
            for c in page
        ]


class Clock:
    def __init__(self):
        self.mono = 0.0
        self.sleeps: list[float] = []

    def monotonic(self):
        return self.mono

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.mono += seconds


def collector(source, tmp_path, **config):
    clock = Clock()
    events = []
    defaults = dict(
        symbol="GBPUSD-OTC", timeframe="5m", end=END, page_size=100, min_interval_seconds=2.0
    )
    instance = HistoryCollector(
        source,
        CollectorConfig(**{**defaults, **config}),
        tmp_path,
        clock=lambda: NOW,
        sleep=clock.sleep,
        monotonic=clock.monotonic,
        log=lambda event, data: events.append((event, data)),
    )
    return instance, clock, events


def history(count=350, skip=()):
    return random_walk("5m", count, END - timedelta(minutes=5), 9, skip=skip)


def test_pages_backwards_until_the_source_has_no_older_candles(tmp_path) -> None:
    source = FakeSource(history(350))
    instance, clock, _ = collector(source, tmp_path)
    state = instance.run()

    assert state.finished and state.stop_reason == "NO_OLDER_CANDLES"
    assert state.candles_received == 350
    assert [end for _, end in source.calls][:2] == [END, history(350)[-100].timestamp]
    assert all(wait <= 2.0 for wait in clock.sleeps) and len(clock.sleeps) == len(source.calls) - 1


def test_stops_at_the_requested_start(tmp_path) -> None:
    candles = history(350)
    instance, _, _ = collector(FakeSource(candles), tmp_path, start=candles[200].timestamp)
    state = instance.run()
    assert state.stop_reason == "START_REACHED"


def test_dataset_lists_gaps_and_rejections_and_never_fills(tmp_path) -> None:
    candles = history(300, skip=(100, 101))
    bad = {candles[50].timestamp}
    instance, _, _ = collector(FakeSource(candles, bad=bad), tmp_path)
    state = instance.run()
    header = instance.finalize(state, tmp_path / "dataset.jsonl")
    lines = (tmp_path / "dataset.jsonl").read_text().splitlines()

    assert header["sourceKind"] == "REAL" and header["source"] == "iq_option_demo"
    assert header["accountMode"] == "PRACTICE"
    assert header["rejected"] == {"OPEN_TIME_NOT_ALIGNED": 1}
    assert [gap["missingCandles"] for gap in header["gaps"]] == [
        1,
        2,
    ]  # rejected one + the real gap
    assert len(lines) - 1 == 297  # 300 - 2 skipped - 1 rejected; nothing invented


def test_resumes_after_an_interruption_without_duplicating(tmp_path) -> None:
    candles = history(350)
    first, _, _ = collector(FakeSource(candles), tmp_path, max_requests=2)
    state = first.run()
    assert not state.finished and state.stop_reason == "MAX_REQUESTS_REACHED_RESUMABLE"

    second, _, events = collector(FakeSource(candles), tmp_path, max_requests=10)
    state = second.run()
    header = second.finalize(state, tmp_path / "d.jsonl")
    assert events[0][0] == "collector_resumed"
    assert state.finished and state.candles_received == 350
    assert header["duplicatesIgnored"] == 0
    assert len((tmp_path / "d.jsonl").read_text().splitlines()) == 351


def test_source_errors_back_off_then_stop_resumably(tmp_path) -> None:
    source = FakeSource(history(350), fail={1, 2, 3})
    instance, clock, events = collector(source, tmp_path)
    state = instance.run()
    assert state.stop_reason == "SOURCE_ERROR_RESUMABLE" and state.errors == 3
    assert 10.0 in clock.sleeps
    assert all(
        "simulated" not in json.dumps(data) for _, data in events
    )  # only the error type is logged


def test_an_unparseable_page_stops_resumably_without_dropping_data(tmp_path) -> None:
    class BrokenSource(FakeSource):
        def fetch_page(self, symbol, timeframe, count, end_time):
            self.calls.append((count, end_time))
            raise ValueError("high must be greater than or equal to open and close")

    instance, _, _ = collector(BrokenSource(history(100)), tmp_path)
    state = instance.run()
    assert state.stop_reason == "SOURCE_PAGE_INVALID_RESUMABLE"
    assert state.rejected == {"PAGE_PARSE_ERROR": 1} and state.candles_received == 0
    assert not state.finished


def test_measure_depth_keeps_no_candles(tmp_path) -> None:
    candles = history(250)
    instance, _, _ = collector(FakeSource(candles), tmp_path, mode="measure-depth")
    state = instance.run()
    report = instance.depth_report(state)

    assert report["earliestOpenReturned"] == candles[0].timestamp.isoformat()
    assert report["candlesSeen"] == 250
    assert not instance.partial_path.exists()
    with pytest.raises(ValueError):
        instance.finalize(state, tmp_path / "x.jsonl")


def test_config_refuses_unsafe_rates_and_sizes() -> None:
    with pytest.raises(ValueError):
        CollectorConfig(symbol="GBPUSD-OTC", timeframe="5m", end=END, min_interval_seconds=0.1)
    with pytest.raises(ValueError):
        CollectorConfig(symbol="GBPUSD-OTC", timeframe="5m", end=END, page_size=5000)


# ----------------------------------------------------------------- CLI lock


def test_cli_is_blocked_without_the_authorisation_flag(tmp_path, capsys) -> None:
    def explode(*_args):
        raise AssertionError("no session may be created without authorisation")

    code = cli.main(
        [
            "--symbol",
            "GBPUSD-OTC",
            "--timeframe",
            "5m",
            "--end",
            END.isoformat(),
            "--work-dir",
            str(tmp_path),
        ],
        env={"IQ_OPTION_DEMO_EMAIL": "owner@example.com", "IQ_OPTION_DEMO_PASSWORD": "pw"},
        session_factory=explode,
    )
    assert code == cli.EXIT_BLOCKED
    assert "COLLECTION_NOT_AUTHORIZED" in capsys.readouterr().err


def test_cli_with_the_flag_uses_the_session_and_never_logs_credentials(tmp_path, capsys) -> None:
    candles = history(150)

    class FakeSession:
        closed = False

        def fetch_candles(self, symbol, timeframe, count, *, end_time):
            class Result:
                pass

            result = Result()
            result.candles = FakeSource(candles).fetch_page(symbol, timeframe, count, end_time)
            return result

        def close(self):
            FakeSession.closed = True

    code = cli.main(
        [
            "--symbol",
            "GBPUSD-OTC",
            "--timeframe",
            "5m",
            "--mode",
            "measure-depth",
            "--end",
            END.isoformat(),
            "--work-dir",
            str(tmp_path),
            "--min-interval",
            "0.5",
            "--i-authorize-real-iq-option-read",
        ],
        env={"IQ_OPTION_DEMO_EMAIL": "owner@example.com", "IQ_OPTION_DEMO_PASSWORD": "s3cret-pass"},
        session_factory=lambda user, secret, log: FakeSession(),
    )
    output = capsys.readouterr()
    assert code == 0 and FakeSession.closed
    assert json.loads(output.out)["candlesSeen"] == 150
    assert "s3cret-pass" not in output.err and "owner@example.com" not in output.err


def test_importing_the_cli_module_has_no_side_effects() -> None:
    import importlib

    module = importlib.reload(cli)
    assert module.AUTHORIZATION_FLAG == "--i-authorize-real-iq-option-read"
