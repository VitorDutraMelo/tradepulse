/**
 * Imports a candle dataset file (tradepulse.backtest.dataset/1) into the
 * backtest database. Idempotent. Never contacts IQ Option.
 *   npm run backtest:import -- --file dataset.jsonl [--db data/backtest/backtest.sqlite]
 */
import { readFile } from "node:fs/promises";

import { importDataset } from "../src/modules/backtest/backtest-database";
import { parseDataset } from "../src/modules/backtest/dataset";
import { argument, openDb } from "./backtest-cli-common";

async function main() {
  const file = argument("file");
  if (!file) throw new Error("--file is required");
  const dataset = parseDataset(await readFile(file, "utf8"));
  const db = openDb();
  const result = importDataset(db, dataset);
  db.close();
  console.log(JSON.stringify({ ...result, sourceKind: dataset.manifest.sourceKind, rejected: dataset.rejected, gaps: dataset.gaps.length, gapFraction: dataset.gapFraction }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ error: { code: error.code ?? "BACKTEST_IMPORT_FAILED", message: error.message } }));
  process.exit(1);
});
