"""SYNTHETIC candle datasets for tests and local demonstrations (A.8.1).

Deterministic random walks. They are NOT market data and are always written
with ``sourceKind = "SYNTHETIC"`` and ``source = "synthetic:<generator>"``.
The backend refuses to draw any conclusion from them.

    python -m app.backtest.synthetic --symbol GBPUSD-OTC --timeframe 5m \
        --count 900 --end 2026-11-30T00:00:00Z --seed 7 --out dataset.jsonl
"""

import argparse
import json
import random
from collections.abc import Sequence
from datetime import datetime, timedelta

from app.backtest.candles import TIMEFRAME_SECONDS, candle_to_record, parse_time
from app.domain.candle import Candle

GENERATOR = "synthetic:random-walk@1"
DATASET_SCHEMA = "tradepulse.backtest.dataset/1"


def random_walk(
    timeframe: str,
    count: int,
    end_open: datetime,
    seed: int,
    start_price: float = 1.27,
    step: float = 0.0004,
    skip: Sequence[int] = (),
) -> list[Candle]:
    """``count`` candles whose last one opens at ``end_open``. ``skip`` drops
    indexes to create gaps (the gap is real: nothing is filled)."""
    rng = random.Random(seed)
    interval = timedelta(seconds=TIMEFRAME_SECONDS[timeframe])
    price = start_price
    skipped = set(skip)
    candles = []

    for index in range(count):
        open_ = price
        price = max(0.01, price + rng.gauss(0, step))
        if index in skipped:
            continue
        candles.append(
            Candle(
                timestamp=end_open - (count - 1 - index) * interval,
                open=round(open_, 6),
                high=round(max(open_, price) + rng.uniform(0, step / 2), 6),
                low=round(min(open_, price) - rng.uniform(0, step / 2), 6),
                close=round(price, 6),
                volume=0.0,
            )
        )

    return candles


def manifest(symbol: str, timeframe: str, seed: int, note: str = "") -> dict[str, object]:
    return {
        "type": "manifest",
        "schema": DATASET_SCHEMA,
        "sourceKind": "SYNTHETIC",
        "source": GENERATOR,
        "symbol": symbol,
        "timeframe": timeframe,
        "accountMode": None,
        "collectedAt": None,
        "generator": {"name": GENERATOR, "seed": seed},
        "notes": note
        or "SYNTHETIC random walk. Not market data. No statistical conclusion allowed.",
    }


def write_dataset(path: str, header: dict[str, object], candles: Sequence[Candle]) -> None:
    with open(path, "w", encoding="utf-8") as stream:
        stream.write(json.dumps(header) + "\n")
        for candle in candles:
            stream.write(json.dumps({"type": "candle", **candle_to_record(candle)}) + "\n")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Write a SYNTHETIC candle dataset.")
    parser.add_argument("--symbol", required=True)
    parser.add_argument("--timeframe", choices=sorted(TIMEFRAME_SECONDS), required=True)
    parser.add_argument("--count", type=int, required=True)
    parser.add_argument("--end", required=True, help="open time of the last candle (ISO, UTC)")
    parser.add_argument("--seed", type=int, required=True)
    parser.add_argument("--out", required=True)
    arguments = parser.parse_args(argv)

    candles = random_walk(
        arguments.timeframe, arguments.count, parse_time(arguments.end), arguments.seed
    )
    write_dataset(
        arguments.out, manifest(arguments.symbol, arguments.timeframe, arguments.seed), candles
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
