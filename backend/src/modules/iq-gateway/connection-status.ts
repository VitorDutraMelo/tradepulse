import type { GatewayWorkerStatus } from "./gateway-worker";

/**
 * Read-only diagnostic view of the IQ Option PRACTICE connection.
 *
 * Built only from the state the backend already holds (the worker status and
 * the last session snapshot it reported): reading it never starts the worker,
 * never logs in and never sends a request to IQ Option. Every field is copied
 * explicitly (allow-list), so nothing else from the worker can leak here; the
 * session snapshot never contains credentials in the first place.
 */

export const CONNECTION_STATES = [
  "NOT_STARTED",
  "DISCONNECTED",
  "CONNECTING",
  "CONNECTED_PRACTICE",
  "RECONNECTING",
  "AUTH_FAILED",
  "RATE_LIMITED",
  "TIMEOUT",
  "CREDENTIALS_MISSING",
  "PRACTICE_NOT_CONFIRMED",
  "RECONNECT_LIMIT",
  "HALTED",
] as const;

export type ConnectionState = (typeof CONNECTION_STATES)[number];

export type ConnectionView = {
  schema: "tradepulse.connection/1";
  state: ConnectionState;
  accountMode: "PRACTICE" | null;
  credentialsConfigured: boolean | null;
  credentialSource: "environment" | "credential_store" | "missing" | null;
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
  worker: {
    state: GatewayWorkerStatus["workerState"];
    starts: number;
    crashes: number;
    nextRestartAt: string | null;
  };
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

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

const RATE_LIMIT_CODES = new Set(["IQ_OPTION_RATE_LIMITED"]);
const TIMEOUT_CODES = new Set(["IQ_OPTION_TIMEOUT", "IQ_OPTION_CONNECT_HUNG"]);

export function connectionView(status: GatewayWorkerStatus, nowMs: number): ConnectionView {
  const session = (status.session ?? null) as Record<string, unknown> | null;
  const sessionState = str(session?.state);
  const haltCode = str(session?.haltCode) ?? status.haltReason;
  const lastErrorCode = str(session?.lastErrorCode) ?? status.lastErrorCode;
  const counters = (session?.counters ?? {}) as Record<string, unknown>;
  const source = str(session?.credentialSource);

  const state = deriveState(status, sessionState, haltCode, lastErrorCode, session?.accountMode === "PRACTICE");

  return {
    schema: "tradepulse.connection/1",
    state,
    // PRACTICE is shown only with positive, current evidence from the session.
    accountMode: state === "CONNECTED_PRACTICE" && session?.accountMode === "PRACTICE" ? "PRACTICE" : null,
    credentialsConfigured: typeof session?.credentialsConfigured === "boolean" ? session.credentialsConfigured : null,
    credentialSource:
      source === "environment" || source === "credential_store" || source === "missing" ? source : null,
    connectedSince: str(session?.connectedSince),
    lastSuccessfulRequestAt: str(session?.lastSuccessfulRequestAt),
    lastPracticeCheckAt: str(session?.lastPracticeCheckAt),
    lastErrorCode,
    lastErrorAt: str(session?.lastErrorAt),
    nextReconnectAt: str(session?.nextReconnectAt) ?? status.nextRestartAt,
    consecutiveFailures: num(session?.consecutiveFailures),
    maxConsecutiveFailures: num(session?.maxConsecutiveFailures),
    halted: session?.halted === true || status.workerState === "HALTED",
    haltCode: haltCode ?? null,
    sessionObservedAt: status.sessionObservedAt,
    worker: {
      state: status.workerState,
      starts: status.workerStarts,
      crashes: status.workerCrashes,
      nextRestartAt: status.nextRestartAt,
    },
    counters: {
      loginAttempts: num(counters.loginAttempts),
      loginsSucceeded: num(counters.loginsSucceeded),
      loginFailures: num(counters.loginFailures),
      reconnects: num(counters.reconnects),
      candleRequests: num(counters.candleRequests),
      candleRequestFailures: num(counters.candleRequestFailures),
    },
    observedAt: new Date(nowMs).toISOString(),
    ordersSupported: false,
  };
}

function deriveState(
  status: GatewayWorkerStatus,
  sessionState: string | null,
  haltCode: string | null,
  lastErrorCode: string | null,
  sessionPractice: boolean,
): ConnectionState {
  // Safety stops first: they need the owner's action (restart the backend).
  if (sessionState === "AUTH_FAILED" || haltCode === "IQ_OPTION_AUTH_FAILED") return "AUTH_FAILED";
  if (sessionState === "PRACTICE_NOT_CONFIRMED" || haltCode === "IQ_OPTION_PRACTICE_NOT_CONFIRMED") {
    return "PRACTICE_NOT_CONFIRMED";
  }
  if (sessionState === "RECONNECT_LIMIT_REACHED" || haltCode === "IQ_OPTION_RECONNECT_LIMIT") return "RECONNECT_LIMIT";
  if (status.workerState === "HALTED") return "HALTED";
  if (sessionState === "CREDENTIALS_MISSING" || lastErrorCode === "IQ_OPTION_CREDENTIALS_MISSING") {
    return "CREDENTIALS_MISSING";
  }

  // Without a running worker the last session snapshot is stale.
  if (status.workerState === "RESTART_BACKOFF") {
    return lastErrorCode !== null && TIMEOUT_CODES.has(lastErrorCode) ? "TIMEOUT" : "RECONNECTING";
  }
  if (status.workerState === "STOPPED") return status.workerStarts === 0 ? "NOT_STARTED" : "DISCONNECTED";
  if (status.workerState === "STARTING" || sessionState === null) return "CONNECTING";

  if (sessionState === "CONNECTED") {
    return sessionPractice ? "CONNECTED_PRACTICE" : "PRACTICE_NOT_CONFIRMED";
  }
  if (sessionState === "CONNECTING") return "CONNECTING";
  if (sessionState === "RATE_LIMITED" || (lastErrorCode !== null && RATE_LIMIT_CODES.has(lastErrorCode))) {
    return "RATE_LIMITED";
  }
  if (lastErrorCode !== null && TIMEOUT_CODES.has(lastErrorCode)) return "TIMEOUT";
  if (sessionState === "BACKOFF") return "RECONNECTING";

  return "DISCONNECTED";
}
