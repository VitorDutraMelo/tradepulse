import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { EXPERIMENTAL_METHODOLOGY } from "../iq-gateway/evaluation-methodology";
import { M5_ENGINE_STRATEGY } from "../iq-gateway/strategies";
import type { BacktestResult } from "../backtest/engine";
import { M5_PRODUCTION_THRESHOLDS, strategyStatus, type StrategyStatus } from "../backtest/robustness";

/**
 * Strategy Board (A.8): ONE versioned strategy — the existing M5 engine on
 * GBPUSD-OTC with M15 context — and the evidence about it. Only backtests on
 * REAL IQ Option PRACTICE candles of the SAME version are shown; anything
 * else leaves the strategy BLOQUEADA. Reading never touches IQ Option and
 * never writes the backtest database (opened read-only).
 */

export const BOARD_SCHEMA = "tradepulse.strategy-board/1";

const t = M5_PRODUCTION_THRESHOLDS;

export const M5_BOARD_STRATEGY = {
  id: M5_ENGINE_STRATEGY.id,
  version: M5_ENGINE_STRATEGY.version,
  label: M5_ENGINE_STRATEGY.label,
  symbol: "GBPUSD-OTC",
  signalTimeframe: "5m",
  contextTimeframe: "15m",
  indicators: ["EMA 200", "RSI 14", "MACD 12/26/9", "ADX 14", "ATR 14"],
  closedCandlesOnly: true,
  thresholds: t,
  rules: [
    `CALL candidato: fechamento acima da EMA 200 a ≥ ${t.ema200_distance_atr_min} ATR, RSI 14 entre ${t.rsi_call_low} e ${t.rsi_call_high}, MACD acima do sinal com histograma positivo e subindo, ADX 14 ≥ ${t.adx_min}.`,
    `PUT candidato: fechamento abaixo da EMA 200 a ≥ ${t.ema200_distance_atr_min} ATR, RSI 14 entre ${t.rsi_put_low} e ${t.rsi_put_high}, MACD abaixo do sinal com histograma negativo e caindo, ADX 14 ≥ ${t.adx_min}.`,
    "Contexto M15 alinhado ao fechamento do M5 confirma ou bloqueia o candidato.",
    "Somente candles fechados; janela contígua mínima de 250 candles M5; qualquer condição não atendida = WAIT.",
    "A ação final do motor permanece WAIT (bloqueio deliberado): candidatos são experimentais e nunca operacionais.",
  ],
  evaluation: {
    methodologyVersion: EXPERIMENTAL_METHODOLOGY.version,
    entry: "fechamento do candle de decisão",
    expiration: "fechamento do candle seguinte (1 candle M5)",
  },
} as const;

type RunRow = { run_id: string; results_json: string; created_at: string };

export type StrategyBoard = {
  schema: typeof BOARD_SCHEMA;
  strategy: typeof M5_BOARD_STRATEGY;
  status: { status: StrategyStatus; reasons: string[] };
  backtest: null | {
    runId: string;
    createdAt: string;
    resultSchema: string;
    sourceKind: string;
    datasets: BacktestResult["datasets"];
    partition: BacktestResult["partition"];
    minimumSample: BacktestResult["minimumSample"];
    quality: BacktestResult["quality"];
    holdout: BacktestResult["summaries"]["holdout"]["strategy"];
    all: BacktestResult["summaries"]["all"]["strategy"];
    hypotheses: BacktestResult["hypotheses"];
    expectedValueSensitivity: BacktestResult["expectedValueSensitivity"];
    robustness: BacktestResult["robustness"] | null;
    profitabilityClaim: BacktestResult["profitabilityClaim"];
  };
  databaseState: "MISSING" | "NO_REAL_RUN" | "AVAILABLE" | "UNREADABLE";
  notices: string[];
};

const NOTICES = [
  "Resultados teóricos: não são operações executadas nem lucro.",
  "Payout é um cenário teórico; a regra de empate da IQ Option não está confirmada.",
  "Nenhuma ordem é enviada pelo TradePulse.",
];

function latestRealRun(location: string): { row: RunRow | null; state: StrategyBoard["databaseState"] } {
  if (!existsSync(location)) return { row: null, state: "MISSING" };
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(location, { readOnly: true });
    const row = db
      .prepare("SELECT run_id, results_json, created_at FROM runs WHERE strategy_id = ? AND strategy_version = ? AND source_kind = 'REAL' ORDER BY created_at DESC LIMIT 1")
      .get(M5_BOARD_STRATEGY.id, M5_BOARD_STRATEGY.version) as RunRow | undefined;
    return { row: row ?? null, state: row ? "AVAILABLE" : "NO_REAL_RUN" };
  } catch {
    return { row: null, state: "UNREADABLE" };
  } finally {
    db?.close();
  }
}

export function buildStrategyBoard(backtestDbPath: string): StrategyBoard {
  const { row, state } = latestRealRun(backtestDbPath);

  if (!row) {
    return {
      schema: BOARD_SCHEMA,
      strategy: M5_BOARD_STRATEGY,
      status: strategyStatus({
        sourceKind: null,
        qualityBlocked: false,
        qualityReasons: [],
        holdoutEvaluated: 0,
        minimumSample: 0,
        breakEvenConclusion: null,
        walkForward: null,
        sensitivity: null,
        bootstrap: null,
      }),
      backtest: null,
      databaseState: state,
      notices: NOTICES,
    };
  }

  const result = JSON.parse(row.results_json) as BacktestResult;
  const robustness = result.robustness ?? null;
  const status =
    result.strategyStatus ??
    strategyStatus({
      sourceKind: result.sourceKind,
      qualityBlocked: result.quality.blocked,
      qualityReasons: result.quality.reasons,
      holdoutEvaluated: result.summaries.holdout.strategy.evaluated,
      minimumSample: result.minimumSample.evaluatedRequired,
      breakEvenConclusion: result.hypotheses.find((item) => item.id === "H_BREAK_EVEN")?.conclusion ?? null,
      walkForward: null,
      sensitivity: null,
      bootstrap: null,
    });

  return {
    schema: BOARD_SCHEMA,
    strategy: M5_BOARD_STRATEGY,
    status,
    backtest: {
      runId: row.run_id,
      createdAt: row.created_at,
      resultSchema: result.schema,
      sourceKind: result.sourceKind,
      datasets: result.datasets,
      partition: result.partition,
      minimumSample: result.minimumSample,
      quality: result.quality,
      holdout: result.summaries.holdout.strategy,
      all: result.summaries.all.strategy,
      hypotheses: result.hypotheses,
      expectedValueSensitivity: result.expectedValueSensitivity,
      robustness,
      profitabilityClaim: result.profitabilityClaim,
    },
    databaseState: state,
    notices: NOTICES,
  };
}
