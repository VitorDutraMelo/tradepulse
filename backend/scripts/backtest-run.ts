/**
 * Runs a backtest with the pre-registered protocol and writes the report.
 *   npm run backtest:run -- --strategy M5 --datasets <5m id>,<15m id> [--protocol protocol.json]
 * Real data is blocked (A.8.3) unless --i-authorize-real-backtest is given with
 * the owner's explicit authorisation. Never contacts IQ Option.
 */
import { readFile } from "node:fs/promises";

import { runBacktest } from "../src/modules/backtest/engine";
import { defaultProtocol, protocolSchema } from "../src/modules/backtest/protocol";
import { argument, flag, openDb, replay, writeReport } from "./backtest-cli-common";

async function main() {
  const strategy = argument("strategy");
  if (strategy !== "M1" && strategy !== "M5") throw new Error("--strategy M1|M5 is required");
  const datasetIds = (argument("datasets") ?? "").split(",").filter(Boolean);
  const protocolFile = argument("protocol");
  const protocol = protocolFile ? protocolSchema.parse(JSON.parse(await readFile(protocolFile, "utf8"))) : defaultProtocol(strategy);
  const db = openDb();
  const { status, result, report } = await runBacktest(db, { protocol, datasetIds, replay, authorizeRealBacktest: flag("i-authorize-real-backtest") });
  db.close();
  const files = await writeReport(result, report);
  console.log(JSON.stringify({ status, runId: result.runId, sourceKind: result.sourceKind, hypotheses: result.hypotheses.map((h) => [h.id, h.conclusion]), files }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ error: { code: error.code ?? "BACKTEST_RUN_FAILED", message: error.message } }));
  process.exit(1);
});
