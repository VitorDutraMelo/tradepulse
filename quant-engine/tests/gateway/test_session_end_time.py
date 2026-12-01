"""A.8.2: optional end_time on the session (history paging); live default unchanged."""

from datetime import timedelta

from gateway_fakes import FakeClock, utc
from test_iq_session import build_session


def test_live_reads_still_end_now() -> None:
    clock = FakeClock(utc(2026, 11, 26, 12, 0, 30))
    session, created = build_session(clock)
    session.fetch_candles("EURUSD-OTC", "1m", 10)
    assert created[0].end_times == [int(clock.now().timestamp())]


def test_history_page_ends_at_the_requested_instant_and_stays_closed_only() -> None:
    clock = FakeClock(utc(2026, 11, 26, 12, 0, 30))
    session, created = build_session(clock)
    end = utc(2026, 11, 26, 10, 0, 0)
    result = session.fetch_candles("EURUSD-OTC", "1m", 5, end_time=end)

    assert created[0].end_times == [int(end.timestamp())]
    assert result.candles[-1].timestamp + timedelta(minutes=1) <= clock.now()
    assert len(result.candles) == 5  # every candle of a past page is closed
