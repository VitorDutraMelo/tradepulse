/**
 * Client for the history API (block A.7): GET /api/v1/iq-option/demo/history/*.
 * Read-only. Results are theoretical and experimental; nothing is an order.
 */
import { BASE_URL, LiveRequestError } from './live';

export type HistoryFilters = {
  symbol?: string;
  timeframe?: string;
  strategyId?: string;
  strategyVersion?: string;
  from?: string;
  to?: string;
  direction?: string;
  state?: string;
  result?: string;
  waitCategory?: string;
  methodologyVersion?: string;
};

export type HistoryItem = {
  analysisId: string;
  strategyId: string;
  strategyVersion: string;
  symbol: string;
  timeframe: string;
  candleOpenTime: string;
  candleCloseTime: string;
  publishedAt: string;
  direction: 'CALL' | 'PUT' | 'WAIT';
  state: string;
  waitCategory: string | null;
  failedConditions: string[];
  reason: string | null;
  theoreticalReferencePrice: number | null;
  observedQuotePrice: number | null;
  theoreticalExpirationTime: string | null;
  publicationDelayMs: number;
  toleranceMs: number;
  timeliness: 'ON_TIME' | 'LATE';
  evaluationStatus: string;
  theoreticalOutcome: 'FAVORABLE' | 'UNFAVORABLE' | 'DRAW' | null;
  methodologyVersion: string | null;
  settlementPrice: number | null;
  dataSource: string;
  ema200Convergence: string | null;
};

export type HistoryPage = { items: HistoryItem[]; page: number; pageSize: number; total: number; totalPages: number };

export type HistoryDetail = {
  analysisId: string;
  strategyId: string;
  strategyVersion: string;
  symbol: string;
  timeframe: string;
  direction: string;
  state: string;
  waitCategory: string | null;
  failedConditions: string[];
  reasons: string[];
  indicators: Record<string, number | null> | null;
  indicatorQuality: Record<string, unknown> | null;
  contextM15: Record<string, unknown> | null;
  dataQuality: Record<string, unknown> | null;
  diagnostics: Record<string, unknown> | null;
  timeline: Record<string, string | null>;
  prices: { theoreticalReferencePrice: number | null; observedQuoteAtPublication: number | null };
  latency: Record<string, number | string | null>;
  dataSource: string;
  invalidReason: string | null;
  evaluation: { status: string; methodologyVersion: string | null; unavailableReason: string | null; theoretical: null | { outcome: string; settlementPrice: number; referencePrice: number } } | null;
  events: { seq: number; from_state: string | null; to_state: string; at: string; reason: string }[];
  evaluations: Record<string, unknown>[];
  settlementAttempts: { attempted_at: string; result: string; detail: string | null }[];
};

export type MetricsGroup = {
  strategyId: string;
  strategyVersion: string;
  methodologyVersion: string;
  period: { firstCandleClose: string | null; lastCandleClose: string | null };
  sample: {
    totalAnalyses: number;
    call: number;
    put: number;
    wait: number;
    candidatesPublished: number;
    candidatesLate: number;
    candidatesInvalid: number;
    awaitingEvaluation: number;
  };
  results: { favorable: number; unfavorable: number; draws: number; unavailable: number; evaluated: number };
  experimentalFavorableRate: {
    value: number | null;
    numerator: number;
    denominator: number;
    wilson95: { low: number; high: number } | null;
    definition: string;
    excluded: Record<string, number>;
    note: string;
  };
  latency: { count: number; mean: number | null; median: number | null; p90: number | null; p95: number | null; p99: number | null; max: number | null };
  waitCauses: { totalWait: number; byCategory: Record<string, number>; byFailedCondition: Record<string, number> };
};

export type Metrics = {
  kind: 'DESCRIPTIVE_NOT_STATISTICAL_VALIDATION';
  methodology: { version: string; status?: string; description?: string };
  groups: MetricsGroup[];
};

const HISTORY_URL = `${BASE_URL}/api/v1/iq-option/demo/history`;

export function historyQuery(filters: HistoryFilters, extra: Record<string, string | number> = {}): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries({ ...filters, ...extra })) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      params.set(key, String(value));
    }
  }

  return params.toString();
}

async function getData<T>(path: string, signal: AbortSignal): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${HISTORY_URL}${path}`, { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new LiveRequestError('Backend TradePulse inacessível.', 'BACKEND_UNREACHABLE');
  }

  const body = (await response.json().catch(() => ({}))) as { data?: T; error?: { code?: string; message?: string } };

  if (!response.ok || body.data === undefined) {
    throw new LiveRequestError(body.error?.message ?? `HTTP ${response.status}`, body.error?.code ?? null);
  }

  return body.data;
}

export function listHistory(filters: HistoryFilters, page: number, pageSize: number, signal: AbortSignal) {
  return getData<HistoryPage>(`/analyses?${historyQuery(filters, { page, pageSize })}`, signal);
}

export function getHistoryDetail(analysisId: string, signal: AbortSignal) {
  return getData<HistoryDetail>(`/analyses/${encodeURIComponent(analysisId)}`, signal);
}

export function getMetrics(filters: HistoryFilters, signal: AbortSignal) {
  return getData<Metrics>(`/metrics?${historyQuery(filters)}`, signal);
}

export function exportUrl(format: 'csv' | 'json', filters: HistoryFilters): string {
  return `${HISTORY_URL}/export?${historyQuery(filters, { format })}`;
}
