/** Shared helpers of the local backtest commands (A.8.1). No HTTP, no IQ Option. */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { env } from "../src/config/env";
import { openBacktestDatabase } from "../src/modules/backtest/backtest-database";
import type { BacktestResult } from "../src/modules/backtest/engine";
import { runReplay, type ReplayRequest } from "../src/modules/backtest/replay-runner";

export function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

export function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

export function openDb(location = argument("db") ?? env.BACKTEST_DB_PATH) {
  return openBacktestDatabase(path.resolve(location), env.HISTORY_DB_PATH);
}

export function replay(request: ReplayRequest) {
  return runReplay(request, { pythonExecutable: env.QUANT_ENGINE_PYTHON, workingDirectory: env.QUANT_ENGINE_WORKING_DIRECTORY });
}

export async function writeReport(result: BacktestResult, report: string, directory = argument("out") ?? "data/backtest/reports") {
  await mkdir(directory, { recursive: true });
  const stem = path.join(directory, `${result.sourceKind.toLowerCase()}-${result.strategy.key}-${result.runId.slice(4, 16)}`);
  await writeFile(`${stem}.md`, report, "utf8");
  await writeFile(`${stem}.json`, JSON.stringify(result, null, 2), "utf8");
  return { markdown: `${stem}.md`, json: `${stem}.json` };
}
