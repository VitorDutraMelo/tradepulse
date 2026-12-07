"""Replay CLI: JSON request on stdin, one JSON decision per line on stdout.

Request: {"strategy": "M1" | "M5", "symbol": "...", "series": {"1m": [...]} or
{"5m": [...], "15m": [...]}, "decideFrom": ISO | null, "decideTo": ISO | null}.
Candles follow app.backtest.candles (already validated by the importer; they
are validated again here and any rejection aborts the run).
Never contacts IQ Option.
"""

import json
import sys
from collections.abc import Sequence

from app.backtest.candles import parse_time, validate_series
from app.backtest.replay import replay_m1, replay_m5
from app.cli.get_iq_option_demo_m5_signal import PRODUCTION_THRESHOLDS, M5Thresholds

REQUIRED_SERIES = {"M1": ("1m",), "M5": ("5m", "15m")}


def parse_thresholds(raw: object) -> M5Thresholds:
    """Sensitivity variant (backtest only). Unknown keys or non-numbers abort."""

    if raw is None:
        return PRODUCTION_THRESHOLDS
    if not isinstance(raw, dict):
        raise ValueError("thresholds must be an object")
    known = set(PRODUCTION_THRESHOLDS.to_payload())
    unknown = set(raw) - known
    if unknown:
        raise ValueError(f"unknown thresholds: {sorted(unknown)}")
    values = {}
    for key, value in raw.items():
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"threshold {key} must be a number")
        values[key] = float(value)
    return M5Thresholds(**{**PRODUCTION_THRESHOLDS.to_payload(), **values})


def main(argv: Sequence[str] | None = None) -> int:
    try:
        request = json.load(sys.stdin)
        strategy = request["strategy"]
        if strategy not in REQUIRED_SERIES:
            raise ValueError("strategy must be M1 or M5")

        series = {}
        for timeframe in REQUIRED_SERIES[strategy]:
            validated = validate_series(request["series"][timeframe], timeframe)
            if validated.rejected or validated.duplicates:
                raise ValueError(
                    f"{timeframe} series has invalid or duplicated candles: {validated.rejected}"
                )
            series[timeframe] = validated.candles

        decide_from = parse_time(request["decideFrom"]) if request.get("decideFrom") else None
        decide_to = parse_time(request["decideTo"]) if request.get("decideTo") else None
        symbol = str(request["symbol"])
        thresholds = parse_thresholds(request.get("thresholds"))
        if strategy != "M5" and thresholds != PRODUCTION_THRESHOLDS:
            raise ValueError("thresholds are only available for the M5 sensitivity analysis")

        decisions = (
            replay_m1(symbol, series["1m"], decide_from, decide_to)
            if strategy == "M1"
            else replay_m5(
                symbol, series["5m"], series["15m"], decide_from, decide_to, thresholds=thresholds
            )
        )

        for decision in decisions:
            sys.stdout.write(json.dumps(decision) + "\n")
    except (KeyError, TypeError, ValueError, LookupError) as error:
        sys.stderr.write(
            json.dumps({"error": {"code": "BACKTEST_REPLAY_FAILED", "message": str(error)}}) + "\n"
        )
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
