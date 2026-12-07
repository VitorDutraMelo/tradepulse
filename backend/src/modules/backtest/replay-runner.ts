import { spawn } from "node:child_process";

import { M1_TREND_STRATEGY, M5_ENGINE_STRATEGY, type ExtractedAnalysis, type StrategyDefinition } from "../iq-gateway/strategies";
import type { DatasetCandle } from "./dataset";
import { toCandleRecord } from "./dataset";
import type { M5Thresholds } from "./robustness";

/**
 * Runs the Python replay (quant-engine app.backtest.replay_cli) and turns each
 * production payload into a decision with the SAME parse/extract used live
 * (strategies.ts). Never contacts IQ Option.
 */

export type ReplayDecision = {
  decisionTimeMs: number;
  extracted: ExtractedAnalysis;
  payload: Record<string, unknown>;
};

export type ReplayRequest = {
  strategy: "M1" | "M5";
  symbol: string;
  series: Partial<Record<"1m" | "5m" | "15m", DatasetCandle[]>>;
  /** M5 sensitivity analysis only; omitted = production thresholds. */
  thresholds?: M5Thresholds;
};

export function strategyDefinition(strategy: "M1" | "M5"): StrategyDefinition {
  return strategy === "M1" ? M1_TREND_STRATEGY : M5_ENGINE_STRATEGY;
}

export class ReplayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayError";
  }
}

export function parseDecisionLines(strategy: "M1" | "M5", output: string): ReplayDecision[] {
  const definition = strategyDefinition(strategy);

  return output
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const record = JSON.parse(line) as { schema?: string; decisionTime?: string; payload?: unknown };
      if (record.schema !== "tradepulse.backtest.decision/1" || typeof record.decisionTime !== "string") {
        throw new ReplayError("unexpected replay output line");
      }
      const payload = definition.parse(record.payload);
      return { decisionTimeMs: Date.parse(record.decisionTime), extracted: definition.extract(payload), payload };
    });
}

export function runReplay(
  request: ReplayRequest,
  options: { pythonExecutable: string; workingDirectory: string; timeoutMs?: number },
): Promise<ReplayDecision[]> {
  const body = JSON.stringify({
    strategy: request.strategy,
    symbol: request.symbol,
    series: Object.fromEntries(Object.entries(request.series).map(([timeframe, candles]) => [timeframe, (candles ?? []).map(toCandleRecord)])),
    ...(request.thresholds ? { thresholds: request.thresholds } : {}),
  });

  return new Promise((resolve, reject) => {
    // Credentials are removed from the child environment: the replay never logs in.
    const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: "1" };
    delete env.IQ_OPTION_DEMO_EMAIL;
    delete env.IQ_OPTION_DEMO_PASSWORD;
    env.IQ_OPTION_CREDENTIAL_STORE = "off"; // never read the Windows Credential Manager
    const child = spawn(options.pythonExecutable, ["-m", "app.backtest.replay_cli"], { cwd: options.workingDirectory, env });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new ReplayError("replay timed out"));
    }, options.timeoutMs ?? 30 * 60_000);

    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new ReplayError(`could not start the replay: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new ReplayError(`replay failed (${code}): ${stderr.slice(0, 500)}`));
        return;
      }
      try {
        resolve(parseDecisionLines(request.strategy, stdout));
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(body);
  });
}
