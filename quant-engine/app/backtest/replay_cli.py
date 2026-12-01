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

REQUIRED_SERIES = {"M1": ("1m",), "M5": ("5m", "15m")}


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

        decisions = (
            replay_m1(symbol, series["1m"], decide_from, decide_to)
            if strategy == "M1"
            else replay_m5(symbol, series["5m"], series["15m"], decide_from, decide_to)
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
