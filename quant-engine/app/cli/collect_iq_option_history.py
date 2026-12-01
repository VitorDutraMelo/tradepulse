"""Manual, read-only IQ Option PRACTICE history collector (A.8.2).

BLOCKED BY DEFAULT. It refuses to start (before reading any credential or
opening any connection) unless ``--i-authorize-real-iq-option-read`` is
given. A.8.3 (real collection) requires a new, explicit authorisation from
the owner. Never runs on import, never scheduled, never sends orders.

    python -m app.cli.collect_iq_option_history --symbol GBPUSD-OTC --timeframe 5m \
        --mode measure-depth --end 2026-12-01T00:00:00Z --work-dir data/backtest-collect \
        --i-authorize-real-iq-option-read
"""

import argparse
import json
import os
import sys
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

from app.backtest.candles import parse_time
from app.backtest.history_collector import CollectorConfig, HistoryCollector, SessionPageSource
from app.gateway.credentials import resolve_credentials, system_store
from app.gateway.redaction import redact

SUPPORTED_SYMBOLS = (
    "EURUSD-OTC",
    "GBPUSD-OTC",
    "USDJPY-OTC",
    "EURJPY-OTC",
    "EURGBP-OTC",
    "AUDUSD-OTC",
    "USDCAD-OTC",
    "AUDCAD-OTC",
)
AUTHORIZATION_FLAG = "--i-authorize-real-iq-option-read"
EXIT_BLOCKED = 3


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(description="Read-only IQ Option PRACTICE history collector.")
    result.add_argument("--symbol", choices=SUPPORTED_SYMBOLS, required=True)
    result.add_argument("--timeframe", choices=("1m", "5m", "15m"), required=True)
    result.add_argument(
        "--mode", choices=("collect", "measure-depth", "plan-m5"), default="collect"
    )
    result.add_argument("--out-dir", default=None, help="plan-m5: datasets + summary folder")
    result.add_argument("--depth-max-requests", type=int, default=40)
    result.add_argument(
        "--end", required=True, help="collect candles closing before this instant (ISO, UTC)"
    )
    result.add_argument(
        "--start", default=None, help="stop once this open time is reached (ISO, UTC)"
    )
    result.add_argument("--work-dir", required=True)
    result.add_argument("--out", default=None, help="dataset file (collect mode)")
    result.add_argument("--page-size", type=int, default=1000)
    result.add_argument("--min-interval", type=float, default=2.0)
    result.add_argument("--max-requests", type=int, default=500)
    result.add_argument(AUTHORIZATION_FLAG, dest="authorized", action="store_true")
    return result


def _log_to(stream, secrets: tuple[str, ...]):
    def log(event: str, data: dict[str, object]) -> None:
        record = {"type": "log", "at": datetime.now(tz=UTC).isoformat(), "event": event}
        record.update(
            {
                key: redact(value, secrets) if isinstance(value, str) else value
                for key, value in data.items()
            }
        )
        stream.write(json.dumps(record) + "\n")
        stream.flush()

    return log


def session_factory_or_default(session_factory):
    if session_factory is not None:
        return session_factory

    from app.gateway.session import IqSession
    from app.gateway.transport import IqOptionApiTransport

    def default(user: str, secret: str, logger):
        # One session; PRACTICE is verified after login. The transport exposes no
        # order method (ALLOWED_LIBRARY_METHODS).
        return IqSession(
            email=user,
            password=secret,
            transport_factory=lambda u, s: IqOptionApiTransport(u, s),
            logger=logger,
        )

    return default


def _run_plan(arguments, session, log) -> int:
    """GBPUSD-OTC M5 plan in this single session (app.backtest.collection_plan)."""
    from app.backtest.collection_plan import run_m5_plan

    counters = getattr(session, "counters", None)

    def session_counters() -> dict[str, object]:
        return {
            "loginAttempts": counters.login_attempts,
            "loginsSucceeded": counters.logins_succeeded,
            "candleRequests": counters.candle_requests,
            "candleRequestFailures": counters.candle_request_failures,
        }

    try:
        summary = run_m5_plan(
            SessionPageSource(session),
            end=parse_time(arguments.end),
            work_directory=Path(arguments.work_dir),
            output_directory=Path(arguments.out_dir),
            page_size=arguments.page_size,
            min_interval_seconds=arguments.min_interval,
            depth_max_requests=arguments.depth_max_requests,
            collect_max_requests=arguments.max_requests,
            log=log,
            session_counters=session_counters if counters is not None else None,
        )
    finally:
        close = getattr(session, "close", None)
        if callable(close):
            close()

    result = {
        "status": summary["status"],
        "summary": str(Path(arguments.out_dir) / "plan-summary.json"),
    }
    sys.stdout.write(json.dumps(result) + "\n")
    return 0 if summary["status"] == "COMPLETED" else 4


def main(
    argv: Sequence[str] | None = None,
    env: dict[str, str] | None = None,
    session_factory=None,
    store_factory=system_store,
) -> int:
    arguments = parser().parse_args(argv)

    if not arguments.authorized:
        sys.stderr.write(
            json.dumps(
                {
                    "error": {
                        "code": "COLLECTION_NOT_AUTHORIZED",
                        "message": (
                            "Real IQ Option collection is blocked (A.8.3 not authorised). "
                            f"Pass {AUTHORIZATION_FLAG} only with the owner's "
                            "explicit authorisation."
                        ),
                    }
                }
            )
            + "\n"
        )
        return EXIT_BLOCKED

    if arguments.mode == "plan-m5" and (arguments.symbol != "GBPUSD-OTC" or not arguments.out_dir):
        message = "plan-m5 needs --symbol GBPUSD-OTC and --out-dir"
        sys.stderr.write(
            json.dumps({"error": {"code": "PLAN_ARGUMENTS", "message": message}}) + "\n"
        )
        return 2

    if arguments.mode == "collect" and not arguments.out:
        sys.stderr.write(
            json.dumps({"error": {"code": "OUT_REQUIRED", "message": "--out is required"}}) + "\n"
        )
        return 2

    environment = dict(os.environ if env is None else env)
    # Environment variables first, then the Windows Credential Manager (keyring).
    credentials = resolve_credentials(environment, store_factory)
    email, password = credentials.email, credentials.password
    log = _log_to(sys.stderr, credentials.secrets)
    log("iq_credentials_source", credentials.describe())
    factory = session_factory_or_default(session_factory)

    if arguments.mode == "plan-m5":
        return _run_plan(arguments, factory(email, password, log), log)

    config = CollectorConfig(
        symbol=arguments.symbol,
        timeframe=arguments.timeframe,
        end=parse_time(arguments.end),
        start=parse_time(arguments.start) if arguments.start else None,
        mode=arguments.mode,
        page_size=arguments.page_size,
        min_interval_seconds=arguments.min_interval,
        max_requests=arguments.max_requests,
    )

    session = factory(email, password, log)

    try:
        collector = HistoryCollector(
            SessionPageSource(session), config, Path(arguments.work_dir), log=log
        )
        state = collector.run()

        if arguments.mode == "measure-depth":
            sys.stdout.write(json.dumps(collector.depth_report(state)) + "\n")
        elif state.finished:
            header = collector.finalize(state, Path(arguments.out))
            sys.stdout.write(
                json.dumps({"dataset": arguments.out, "gaps": len(header["gaps"])}) + "\n"
            )
        else:
            sys.stdout.write(json.dumps({"resumable": True, "state": state.to_json()}) + "\n")
    finally:
        close = getattr(session, "close", None)
        if callable(close):
            close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
