/**
 * A.8.3: imports the REAL GBPUSD-OTC M5 + M15 datasets written by the
 * collection plan and runs the first real backtest with the approved protocol.
 * Reads local files only; never contacts IQ Option, never sends orders.
 *
 *   npm run backtest:real-m5 -- --summary <out-dir>/plan-summary.json --i-authorize-real-backtest
 *
 * Refuses to run without the authorisation flag, or when BACKTEST_DB_PATH is
 * inside a synchronised folder (OneDrive etc.) or is the live history file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { env } from "../src/config/env";
import { syncedFolderWarning } from "../src/modules/history/database";
import { importDataset } from "../src/modules/backtest/backtest-database";
import { parseDataset } from "../src/modules/backtest/dataset";
import { runBacktest } from "../src/modules/backtest/engine";
import { defaultProtocol } from "../src/modules/backtest/protocol";
import { argument, flag, openDb, replay, writeReport } from "./backtest-cli-common";

async function main() {
  if (!flag("i-authorize-real-backtest")) throw Object.assign(new Error("Real backtest needs --i-authorize-real-backtest."), { code: "REAL_BACKTEST_NOT_AUTHORIZED" });
  const summaryFile = argument("summary");
  if (!summaryFile) throw new Error("--summary is required");
  const dbPath = path.resolve(argument("db") ?? env.BACKTEST_DB_PATH);
  const synced = syncedFolderWarning(dbPath);
  if (synced) throw Object.assign(new Error(synced.replace("HISTORY_DB_PATH", "BACKTEST_DB_PATH")), { code: "BACKTEST_DB_IN_SYNCHRONISED_FOLDER" });

  const summary = JSON.parse(readFileSync(summaryFile, "utf8"));
  if (summary.status !== "COMPLETED") throw Object.assign(new Error(`Collection plan status is ${summary.status}; nothing is imported.`), { code: "PLAN_NOT_COMPLETED" });

  const directory = path.dirname(path.resolve(summaryFile));
  const db = openDb(dbPath);
  const ids: string[] = [];
  const datasets: Record<string, unknown>[] = [];
  for (const timeframe of ["5m", "15m"]) {
    const parsed = parseDataset(readFileSync(path.join(directory, summary.datasets[timeframe].file), "utf8"));
    if (parsed.manifest.sourceKind !== "REAL") throw new Error(`${timeframe} dataset is not REAL`);
    const imported = importDataset(db, parsed);
    ids.push(imported.datasetId);
    datasets.push({
      timeframe,
      datasetId: imported.datasetId,
      import: imported.status,
      candles: parsed.candles.length,
      first: new Date(parsed.candles[0].openMs).toISOString(),
      last: new Date(parsed.candles[parsed.candles.length - 1].openMs).toISOString(),
      rejected: parsed.rejected,
      gaps: parsed.gaps.length,
      gapFraction: parsed.gapFraction,
    });
  }

  const { status, result, report } = await runBacktest(db, { protocol: defaultProtocol("M5"), datasetIds: ids, replay, authorizeRealBacktest: true });
  db.close();
  const files = await writeReport(result, report, argument("out") ?? path.join(path.dirname(dbPath), "reports"));
  const holdout = result.summaries.holdout.strategy;
  const all = result.summaries.all.strategy;

  console.log(
    JSON.stringify(
      {
        status,
        source: "IQ Option PRACTICE",
        ordersSent: 0,
        datasets,
        decisions: all.decisions,
        candidates: all.candidates,
        evaluatedAll: all.evaluated,
        evaluatedHoldout: holdout.evaluated,
        unavailableHoldout: holdout.unavailable,
        minimumSample: result.minimumSample.evaluatedRequired,
        quality: result.quality,
        hypotheses: result.hypotheses.map((h) => ({ id: h.id, n: h.n, p: h.pValue, holm: h.holmAdjustedP, conclusion: h.conclusion })),
        strategyStatus: result.strategyStatus,
        walkForward: result.robustness.walkForward.verdict,
        sensitivity: result.robustness.sensitivity?.verdict ?? null,
        bootstrap: result.robustness.bootstrap,
        risk: result.robustness.risk,
        profitabilityClaim: result.profitabilityClaim,
        files,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(JSON.stringify({ error: { code: error.code ?? "BACKTEST_REAL_FAILED", message: error.message } }));
  process.exit(1);
});
