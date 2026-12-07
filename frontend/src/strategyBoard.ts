/**
 * Client for GET /api/v1/strategy-board (A.8): one versioned strategy and the
 * evidence about it from REAL backtests only. Read-only; no IQ Option access.
 */
import { BASE_URL, LiveRequestError } from './live';

export type StrategyStatus = 'VALIDADA' | 'EXPERIMENTAL' | 'INCONCLUSIVA' | 'BLOQUEADA';

export type Interval = { low: number; high: number } | null;

export type ArmSummary = {
  decisions: number;
  call: number;
  put: number;
  wait: number;
  candidates: number;
  invalid: number;
  endOfData: number;
  notApplicable: number;
  unavailable: number;
  favorable: number;
  unfavorable: number;
  draws: number;
  evaluated: number;
  rate: number | null;
  rateExcludingDraws: number | null;
  wilson95: Interval;
  unavailableFraction: number | null;
};

export type Risk = {
  evaluated: number;
  cumulativeUnits: number | null;
  expectedValuePerDecision: number | null;
  maxDrawdownUnits: number | null;
  longestLosingStreak: number | null;
};

export type Bootstrap =
  | { status: 'INSUFFICIENT_SAMPLE'; evaluated: number; required: number }
  | {
      status: 'COMPUTED';
      evaluated: number;
      blockLength: number;
      iterations: number;
      finalUnits: { p05: number; p50: number; p95: number };
      maxDrawdownUnits: { p50: number; p95: number; p99: number };
      probabilityFinalBelowZero: number;
    };

export type Robustness = {
  payout: number;
  drawModel: string;
  risk: { all: Risk; holdout: Risk };
  walkForward: {
    verdict: 'INSUFICIENTE' | 'ESTAVEL' | 'INSTAVEL';
    note: string;
    windows: { index: number; from: string; to: string; summary: ArmSummary; expectedValue: number | null; sufficient: boolean }[];
  };
  sensitivity: null | {
    verdict: 'INSUFICIENTE' | 'ESTAVEL' | 'PICO_SUSPEITO';
    note: string;
    rows: { id: string; label: string; production: boolean; summary: ArmSummary; expectedValue: number | null }[];
  };
  bootstrap: Bootstrap;
};

export type Dataset = {
  timeframe: string;
  candles: number;
  firstOpenTime: string | null;
  lastOpenTime: string | null;
  gapFraction: number;
  gaps: number;
  rejected: Record<string, number>;
  source: string;
};

export type StrategyBoard = {
  schema: 'tradepulse.strategy-board/1';
  strategy: {
    id: string;
    version: string;
    label: string;
    symbol: string;
    signalTimeframe: string;
    contextTimeframe: string;
    indicators: string[];
    closedCandlesOnly: boolean;
    rules: string[];
    evaluation: { methodologyVersion: string; entry: string; expiration: string };
  };
  status: { status: StrategyStatus; reasons: string[] };
  backtest: null | {
    runId: string;
    createdAt: string;
    sourceKind: string;
    datasets: Dataset[];
    partition: { holdoutFraction: number; holdoutStartsAt: string | null; developmentDecisions: number; holdoutDecisions: number };
    minimumSample: { evaluatedRequired: number };
    quality: { blocked: boolean; reasons: string[] };
    holdout: ArmSummary;
    all: ArmSummary;
    hypotheses: { id: string; n: number; pValue: number | null; holmAdjustedP: number | null; conclusion: string }[];
    robustness: Robustness | null;
    profitabilityClaim: { allowed: false; reasons: string[] };
  };
  databaseState: 'MISSING' | 'NO_REAL_RUN' | 'AVAILABLE' | 'UNREADABLE';
  notices: string[];
};

export async function getStrategyBoard(signal: AbortSignal): Promise<StrategyBoard> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/api/v1/strategy-board`, { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new LiveRequestError('Backend TradePulse inacessível.', 'BACKEND_UNREACHABLE');
  }
  const body = (await response.json().catch(() => ({}))) as { data?: StrategyBoard; error?: { code?: string; message?: string } };
  if (!response.ok || body.data?.schema !== 'tradepulse.strategy-board/1') {
    throw new LiveRequestError(body.error?.message ?? `HTTP ${response.status}`, body.error?.code ?? null);
  }
  return body.data;
}
