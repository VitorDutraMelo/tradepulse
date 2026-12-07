/**
 * Client for GET /api/v1/diagnostics: one read-only view of the local
 * operation (backend, Python engine, IQ Option PRACTICE session, collection,
 * Strategy Board) and the checklist of what is missing to validate the
 * strategy. The backend answers from local state only: no login, no IQ
 * request, no credential value, no path.
 */
import type { ConnectionState } from './connection';
import { BASE_URL, LiveRequestError } from './live';
import type { StrategyStatus } from './strategyBoard';

export type CheckState = 'OK' | 'PENDING' | 'IN_PROGRESS' | 'BLOCKED' | 'UNKNOWN';

export type ValidationStep = { id: string; label: string; state: CheckState; detail: string };

export type CollectionState = 'NONE' | 'IN_PROGRESS' | 'STOPPED' | 'COMPLETED' | 'ABORTED' | 'UNREADABLE';

export type Diagnostics = {
  schema: 'tradepulse.diagnostics/1';
  observedAt: string;
  backend: { state: 'OK'; startedAt: string; uptimeSeconds: number; nodeVersion: string; mode: string };
  pythonEngine: {
    state: 'CONFIGURED' | 'MISSING_EXECUTABLE' | 'MISSING_DIRECTORY';
    executableFound: boolean;
    workingDirectoryFound: boolean;
    workerState: string;
  };
  connection: {
    state: ConnectionState;
    accountMode: 'PRACTICE' | null;
    credentialsConfigured: boolean | null;
    credentialSource: 'environment' | 'credential_store' | 'missing' | null;
    lastSuccessfulRequestAt: string | null;
    lastPracticeCheckAt: string | null;
    lastErrorCode: string | null;
    haltCode: string | null;
    halted: boolean;
    candleRequests: number | null;
  };
  storage: {
    history: 'ENABLED' | 'DISABLED';
    historyInSyncedFolder: boolean;
    backtestDatabase: 'MISSING' | 'NO_REAL_RUN' | 'AVAILABLE' | 'UNREADABLE';
  };
  collection: {
    state: CollectionState;
    updatedAt: string | null;
    steps: { name: string; finished: boolean; stopReason: string | null; requests: number | null; candlesReceived: number | null; updatedAt: string }[];
    planStatus: string | null;
    detail: string;
  };
  strategy: {
    id: string;
    version: string;
    symbol: string;
    status: StrategyStatus;
    reasons: string[];
    holdoutEvaluated: number | null;
    minimumSample: number | null;
  };
  validation: { steps: ValidationStep[]; complete: boolean; blockingReason: string | null };
  ordersSupported: false;
};

export async function getDiagnostics(signal: AbortSignal): Promise<Diagnostics> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/api/v1/diagnostics`, { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new LiveRequestError('Backend TradePulse inacessível.', 'BACKEND_UNREACHABLE');
  }
  const body = (await response.json().catch(() => ({}))) as { data?: Diagnostics; error?: { code?: string; message?: string } };
  if (!response.ok || body.data?.schema !== 'tradepulse.diagnostics/1') {
    throw new LiveRequestError(body.error?.message ?? `HTTP ${response.status}`, body.error?.code ?? null);
  }
  return body.data;
}
