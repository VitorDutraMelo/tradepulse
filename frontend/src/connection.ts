/**
 * Client for GET /api/v1/iq-option/demo/connection: read-only diagnostics of
 * the IQ Option PRACTICE session. The backend answers from cached state only
 * (no login, no IQ request). Credentials never reach the frontend.
 */
import { BASE_URL, LiveRequestError } from './live';

export type ConnectionState =
  | 'NOT_STARTED'
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED_PRACTICE'
  | 'RECONNECTING'
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'CREDENTIALS_MISSING'
  | 'PRACTICE_NOT_CONFIRMED'
  | 'RECONNECT_LIMIT'
  | 'HALTED';

export type ConnectionView = {
  schema: 'tradepulse.connection/1';
  state: ConnectionState;
  accountMode: 'PRACTICE' | null;
  credentialsConfigured: boolean | null;
  credentialSource: 'environment' | 'credential_store' | 'missing' | null;
  connectedSince: string | null;
  lastSuccessfulRequestAt: string | null;
  lastPracticeCheckAt: string | null;
  lastErrorCode: string | null;
  lastErrorAt: string | null;
  nextReconnectAt: string | null;
  consecutiveFailures: number | null;
  maxConsecutiveFailures: number | null;
  halted: boolean;
  haltCode: string | null;
  sessionObservedAt: string | null;
  worker: { state: string; starts: number; crashes: number; nextRestartAt: string | null };
  counters: {
    loginAttempts: number | null;
    loginsSucceeded: number | null;
    loginFailures: number | null;
    reconnects: number | null;
    candleRequests: number | null;
    candleRequestFailures: number | null;
  };
  observedAt: string;
  ordersSupported: false;
};

export async function getConnection(signal: AbortSignal): Promise<ConnectionView> {
  let response: Response;

  try {
    response = await fetch(`${BASE_URL}/api/v1/iq-option/demo/connection`, {
      method: 'GET',
      signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new LiveRequestError('Backend TradePulse inacessível.', 'BACKEND_UNREACHABLE');
  }

  const body = (await response.json().catch(() => ({}))) as { data?: ConnectionView; error?: { code?: string; message?: string } };

  if (!response.ok || body.data === undefined || body.data.schema !== 'tradepulse.connection/1') {
    throw new LiveRequestError(body.error?.message ?? `HTTP ${response.status}`, body.error?.code ?? null);
  }

  return body.data;
}
