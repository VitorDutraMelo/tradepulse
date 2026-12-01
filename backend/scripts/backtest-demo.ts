/**
 * End-to-end SYNTHETIC demonstration (A.8.1): generates deterministic random
 * walk datasets with the Python generator, imports them into a separate demo
 * database and runs M1 and M5 backtests. The reports are marked as synthetic
 * and draw no conclusion. Never contacts IQ Option.
 *   npm run backtest:demo
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { env } from "../src/config/env";
import { importDataset } from "../src/modules/backtest/backtest-database";
import { parseDataset } from "../src/modules/backtest/dataset";
import { runBacktest } from "../src/modules/backtest/engine";
import { defaultProtocol } from "../src/modules/backtest/protocol";
import { argument, openDb, replay, writeReport } from "./backtest-cli-common";

const directory = path.resolve(argument("dir") ?? "data/backtest/synthetic-demo");
const END = "2026-11-30T00:00:00Z";

function generate(timeframe: string, count: number, end: string, seed: number, symbol: string): string {
  const file = path.join(directory, `${symbol}-${timeframe}-seed${seed}.jsonl`);
  execFileSync(
    env.QUANT_ENGINE_PYTHON,
    ["-m", "app.backtest.synthetic", "--symbol", symbol, "--timeframe", timeframe, "--count", String(count), "--end", end, "--seed", String(seed), "--out", file],
    { cwd: env.QUANT_ENGINE_WORKING_DIRECTORY },
  );
  return file;
}

async function main() {
  mkdirSync(directory, { recursive: true });
  const db = openDb(argument("db") ?? path.join(directory, "synthetic-demo-backtest.sqlite"));
  const load = (file: string) => importDataset(db, parseDataset(readFileSync(file, "utf8"))).datasetId;

  const m1 = load(generate("1m", 1500, END, 11, "EURUSD-OTC"));
  const m5 = load(generate("5m", 1300, END, 21, "GBPUSD-OTC"));
  const m15 = load(generate("15m", 600, "2026-11-29T23:45:00Z", 22, "GBPUSD-OTC"));

  for (const [strategy, ids] of [["M1", [m1]], ["M5", [m5, m15]]] as const) {
    const { status, result, report } = await runBacktest(db, { protocol: defaultProtocol(strategy), datasetIds: [...ids], replay });
    const files = await writeReport(result, report, argument("out") ?? path.join(directory, "reports"));
    console.log(JSON.stringify({ strategy, status, sourceKind: result.sourceKind, decisions: result.summaries.all.strategy.decisions, evaluated: result.summaries.all.strategy.evaluated, conclusions: result.hypotheses.map((h) => h.conclusion), files }));
  }
  db.close();
}

main().catch((error) => {
  console.error(JSON.stringify({ error: { code: error.code ?? "BACKTEST_DEMO_FAILED", message: error.message } }));
  process.exit(1);
});
