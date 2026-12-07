import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { connectionView } from "../iq-gateway/connection-status";
import type { GatewayWorkerStatus } from "../iq-gateway/gateway-worker";
import { buildStrategyBoard, type StrategyBoard } from "../strategy-board/strategy-board";
import { COLLECTION_ACTIVE_WINDOW_MS, readCollectionStatus } from "./collection-status";
import { buildDiagnostics, type DiagnosticsInput } from "./diagnostics";

const NOW = Date.parse("2026-12-07T12:00:00Z");

function worker(overrides: Partial<GatewayWorkerStatus> = {}, session: Record<string, unknown> | null = null): GatewayWorkerStatus {
  return {
    workerState: "STOPPED",
    workerPid: null,
    workerStarts: 0,
    workerCrashes: 0,
    queue: { pending: 0, max: 16, inFlight: false },
    requests: { total: 0, failed: 0, deduplicated: 0, cancelled: 0, rejectedQueueFull: 0, timedOut: 0 },
    lastErrorCode: null,
    session,
    sessionObservedAt: session ? "2026-12-07T11:59:58.000Z" : null,
    nextRestartAt: null,
    haltReason: null,
    ...overrides,
  };
}

const connectedSession = {
  state: "CONNECTED",
  accountMode: "PRACTICE",
  credentialsConfigured: true,
  credentialSource: "credential_store",
  lastSuccessfulRequestAt: "2026-12-07T11:59:58+00:00",
  counters: { candleRequests: 12 },
};

const missingBoard = buildStrategyBoard(path.join(os.tmpdir(), "tradepulse-no-such-backtest.sqlite"));

function input(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    nowMs: NOW,
    startedAtMs: NOW - 90_000,
    nodeVersion: "v24.0.0",
    mode: "development",
    python: { executableFound: true, workingDirectoryFound: true },
    connection: connectionView(worker(), NOW),
    history: { enabled: true, inSyncedFolder: false },
    board: missingBoard,
    collection: readCollectionStatus(null, NOW),
    ...overrides,
  };
}

/** SYNTHETIC board: only the fields the diagnostics read (never shown as real data). */
function boardWith(status: StrategyBoard["status"], holdoutEvaluated: number, required: number): StrategyBoard {
  return {
    ...missingBoard,
    databaseState: "AVAILABLE",
    status,
    backtest: {
      holdout: { evaluated: holdoutEvaluated },
      minimumSample: { evaluatedRequired: required },
    } as unknown as StrategyBoard["backtest"],
  };
}

const stateOf = (diagnostics: ReturnType<typeof buildDiagnostics>, id: string) =>
  diagnostics.validation.steps.find((step) => step.id === id)?.state;

describe("buildDiagnostics", () => {
  it("reports a fresh local install honestly: nothing real yet, strategy blocked", () => {
    const result = buildDiagnostics(input());

    expect(result).toMatchObject({
      schema: "tradepulse.diagnostics/1",
      backend: { state: "OK", uptimeSeconds: 90 },
      pythonEngine: { state: "CONFIGURED", workerState: "STOPPED" },
      connection: { state: "NOT_STARTED", accountMode: null, credentialsConfigured: null },
      storage: { backtestDatabase: "MISSING" },
      collection: { state: "NONE" },
      strategy: { status: "BLOQUEADA", holdoutEvaluated: null, minimumSample: null, symbol: "GBPUSD-OTC" },
      ordersSupported: false,
    });
    expect(result.validation.complete).toBe(false);
    expect(stateOf(result, "credentials")).toBe("UNKNOWN");
    expect(stateOf(result, "practice")).toBe("PENDING");
    expect(result.validation.blockingReason).toMatch(/^Credenciais PRACTICE:/);
  });

  it("blocks on a missing Python before anything else", () => {
    const result = buildDiagnostics(input({ python: { executableFound: false, workingDirectoryFound: true } }));
    expect(result.pythonEngine.state).toBe("MISSING_EXECUTABLE");
    expect(result.validation.blockingReason).toMatch(/^Motor Python:/);
  });

  it("shows PRACTICE, the credential source and candle reading only with session evidence", () => {
    const result = buildDiagnostics(
      input({ connection: connectionView(worker({ workerState: "READY", workerStarts: 1 }, connectedSession), NOW) }),
    );
    expect(result.connection).toMatchObject({ state: "CONNECTED_PRACTICE", accountMode: "PRACTICE", credentialSource: "credential_store", candleRequests: 12 });
    expect(stateOf(result, "credentials")).toBe("OK");
    expect(stateOf(result, "practice")).toBe("OK");
    expect(stateOf(result, "realCandles")).toBe("OK");
    expect(result.validation.blockingReason).toMatch(/^Coleta histórica:/);
  });

  it.each([
    [{ state: "AUTH_FAILED", halted: true, haltCode: "IQ_OPTION_AUTH_FAILED" }, "BLOCKED"],
    [{ state: "PRACTICE_NOT_CONFIRMED", halted: true }, "BLOCKED"],
    [{ state: "CREDENTIALS_MISSING", credentialsConfigured: false }, "BLOCKED"],
    [{ state: "BACKOFF" }, "IN_PROGRESS"],
  ])("maps session %o to PRACTICE step %s", (session, expected) => {
    const result = buildDiagnostics(input({ connection: connectionView(worker({ workerState: "READY", workerStarts: 1 }, session), NOW) }));
    expect(stateOf(result, "practice")).toBe(expected);
  });

  it("treats an insufficient real sample as pending (inconclusive), never as validated", () => {
    const result = buildDiagnostics(input({ board: boardWith({ status: "INCONCLUSIVA", reasons: ["amostra"] }, 120, 609) }));
    expect(stateOf(result, "realBacktest")).toBe("OK");
    expect(stateOf(result, "sample")).toBe("PENDING");
    expect(stateOf(result, "criteria")).toBe("PENDING");
    expect(result.validation.complete).toBe(false);
  });

  it("marks failed criteria as blocked with the first reason", () => {
    const result = buildDiagnostics(input({ board: boardWith({ status: "EXPERIMENTAL", reasons: ["walk-forward instável"] }, 700, 609) }));
    const criteria = result.validation.steps.find((step) => step.id === "criteria");
    expect(criteria).toMatchObject({ state: "BLOCKED", detail: "walk-forward instável" });
  });

  it("never carries paths, credentials or personal values", () => {
    const session = { ...connectedSession, email: "owner@example.com", password: "hunter2" };
    const text = JSON.stringify(
      buildDiagnostics(input({ connection: connectionView(worker({ workerState: "READY", workerStarts: 1 }, session), NOW) })),
    );
    expect(text).not.toMatch(/owner@example\.com|hunter2|password|email|tmp|[A-Z]:\\|\/home\//i);
  });
});

describe("readCollectionStatus", () => {
  const folder = () => mkdtempSync(path.join(os.tmpdir(), "tradepulse-collect-"));
  const touch = (file: string, ms: number) => utimesSync(file, ms / 1000, ms / 1000);
  const state = (dir: string, name: string, data: Record<string, unknown>, mtimeMs: number) => {
    const file = path.join(dir, `${name}.state.json`);
    writeFileSync(file, JSON.stringify(data));
    touch(file, mtimeMs);
  };

  it("is NONE without a folder or without collector files", () => {
    expect(readCollectionStatus(null, NOW).state).toBe("NONE");
    expect(readCollectionStatus(path.join(os.tmpdir(), "tradepulse-absent-dir"), NOW).state).toBe("NONE");
    expect(readCollectionStatus(folder(), NOW).state).toBe("NONE");
  });

  it("is IN_PROGRESS while an unfinished state file is recent", () => {
    const dir = folder();
    state(dir, "GBPUSD-OTC-5m-collect", { cursor: "x", requests: 3, candlesReceived: 2400, finished: false, stopReason: null }, NOW - 30_000);
    const result = readCollectionStatus(dir, NOW);
    expect(result.state).toBe("IN_PROGRESS");
    expect(result.steps[0]).toMatchObject({ name: "GBPUSD-OTC-5m-collect", requests: 3, candlesReceived: 2400, finished: false });
  });

  it("is STOPPED when stale or stopped with a reason", () => {
    const dir = folder();
    state(dir, "GBPUSD-OTC-5m-collect", { cursor: "x", finished: false, stopReason: null }, NOW - COLLECTION_ACTIVE_WINDOW_MS - 1000);
    expect(readCollectionStatus(dir, NOW).state).toBe("STOPPED");

    const other = folder();
    state(other, "GBPUSD-OTC-5m-collect", { cursor: "x", finished: false, stopReason: "MAX_REQUESTS_REACHED_RESUMABLE" }, NOW);
    expect(readCollectionStatus(other, NOW)).toMatchObject({ state: "STOPPED", detail: expect.stringContaining("MAX_REQUESTS_REACHED_RESUMABLE") });
  });

  it("reads the plan summary from a sub-folder: COMPLETED or ABORTED", () => {
    const dir = folder();
    state(dir, "GBPUSD-OTC-5m-collect", { cursor: "x", finished: true }, NOW - 60_000);
    mkdirSync(path.join(dir, "out"));
    const summary = path.join(dir, "out", "plan-summary.json");
    writeFileSync(summary, JSON.stringify({ status: "COMPLETED" }));
    expect(readCollectionStatus(dir, NOW)).toMatchObject({ state: "COMPLETED", planStatus: "COMPLETED" });

    writeFileSync(summary, JSON.stringify({ status: "ABORTED_DEPTH" }));
    expect(readCollectionStatus(dir, NOW).state).toBe("ABORTED");
  });

  it("reports an unreadable state file without guessing", () => {
    const dir = folder();
    writeFileSync(path.join(dir, "GBPUSD-OTC-5m-collect.state.json"), "{not json");
    expect(readCollectionStatus(dir, NOW).state).toBe("UNREADABLE");
  });
});
