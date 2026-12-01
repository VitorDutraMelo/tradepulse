import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { connectionView } from "./connection-status";
import type { GatewayWorkerStatus } from "./gateway-worker";
import { createIqGatewayRouter } from "./iq-gateway.router";
import type { LiveAnalysisService } from "./live-analysis.service";

const NOW = Date.parse("2026-12-01T12:00:00Z");

function status(overrides: Partial<GatewayWorkerStatus> = {}, session: Record<string, unknown> | null = null): GatewayWorkerStatus {
  return {
    workerState: "READY",
    workerPid: 1234,
    workerStarts: 1,
    workerCrashes: 0,
    queue: { pending: 0, max: 16, inFlight: false },
    requests: { total: 1, failed: 0, deduplicated: 0, cancelled: 0, rejectedQueueFull: 0, timedOut: 0 },
    lastErrorCode: null,
    session,
    sessionObservedAt: session ? "2026-12-01T11:59:58.000Z" : null,
    nextRestartAt: null,
    haltReason: null,
    ...overrides,
  };
}

const connected = {
  state: "CONNECTED",
  accountMode: "PRACTICE",
  credentialsConfigured: true,
  credentialSource: "credential_store",
  connectedSince: "2026-12-01T11:00:00+00:00",
  lastSuccessfulRequestAt: "2026-12-01T11:59:58+00:00",
  consecutiveFailures: 0,
  maxConsecutiveFailures: 10,
  halted: false,
  haltCode: null,
  counters: { loginAttempts: 1, loginsSucceeded: 1, candleRequests: 40 },
};

describe("connectionView", () => {
  it.each([
    ["never started", status({ workerState: "STOPPED", workerStarts: 0 }), "NOT_STARTED"],
    ["worker starting", status({ workerState: "STARTING" }), "CONNECTING"],
    ["connected PRACTICE", status({}, connected), "CONNECTED_PRACTICE"],
    ["logging in", status({}, { state: "CONNECTING" }), "CONNECTING"],
    ["backoff", status({}, { state: "BACKOFF", lastErrorCode: "IQ_OPTION_UNAVAILABLE" }), "RECONNECTING"],
    ["rate limited", status({}, { state: "RATE_LIMITED", lastErrorCode: "IQ_OPTION_RATE_LIMITED" }), "RATE_LIMITED"],
    ["timeout", status({}, { state: "DISCONNECTED", lastErrorCode: "IQ_OPTION_TIMEOUT" }), "TIMEOUT"],
    ["killed after timeout", status({ workerState: "RESTART_BACKOFF", lastErrorCode: "IQ_OPTION_TIMEOUT" }, connected), "TIMEOUT"],
    ["restart backoff", status({ workerState: "RESTART_BACKOFF" }, connected), "RECONNECTING"],
    ["auth failed", status({}, { state: "AUTH_FAILED", halted: true, haltCode: "IQ_OPTION_AUTH_FAILED" }), "AUTH_FAILED"],
    ["not practice", status({}, { state: "PRACTICE_NOT_CONFIRMED", halted: true }), "PRACTICE_NOT_CONFIRMED"],
    ["limit", status({}, { state: "RECONNECT_LIMIT_REACHED", halted: true }), "RECONNECT_LIMIT"],
    ["worker halted", status({ workerState: "HALTED", haltReason: "GATEWAY_RESTART_LIMIT" }), "HALTED"],
    ["no credentials", status({}, { state: "CREDENTIALS_MISSING", credentialsConfigured: false }), "CREDENTIALS_MISSING"],
    ["stopped after use", status({ workerState: "STOPPED", workerStarts: 2 }, connected), "DISCONNECTED"],
  ])("%s", (_name, input, expected) => {
    expect(connectionView(input, NOW).state).toBe(expected);
  });

  it("shows PRACTICE only with current, positive evidence", () => {
    expect(connectionView(status({}, connected), NOW).accountMode).toBe("PRACTICE");
    expect(connectionView(status({ workerState: "RESTART_BACKOFF" }, connected), NOW).accountMode).toBeNull();
    const unproven = connectionView(status({}, { ...connected, accountMode: null }), NOW);
    expect(unproven.state).toBe("PRACTICE_NOT_CONFIRMED");
    expect(unproven.accountMode).toBeNull();
  });

  it("copies an allow-list only and never exposes unexpected fields", () => {
    const view = connectionView(
      status({}, { ...connected, email: "owner@example.com", password: "hunter2", ssid: "abc" }),
      NOW,
    );
    const text = JSON.stringify(view);
    expect(text).not.toMatch(/owner@example\.com|hunter2|ssid|password|email/i);
    expect(view).toMatchObject({
      credentialSource: "credential_store",
      lastSuccessfulRequestAt: "2026-12-01T11:59:58+00:00",
      sessionObservedAt: "2026-12-01T11:59:58.000Z",
      ordersSupported: false,
      observedAt: "2026-12-01T12:00:00.000Z",
    });
  });
});

describe("GET /api/v1/iq-option/demo/connection", () => {
  it("returns the cached view without starting anything", async () => {
    let calls = 0;
    const live = {
      connection: () => {
        calls += 1;
        return connectionView(status({ workerState: "STOPPED", workerStarts: 0 }), NOW);
      },
      getLive: () => {
        throw new Error("must not analyse");
      },
    } as unknown as LiveAnalysisService;
    const server = express();
    server.use("/api/v1/iq-option/demo", createIqGatewayRouter(live));

    const response = await request(server).get("/api/v1/iq-option/demo/connection");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.data).toMatchObject({ schema: "tradepulse.connection/1", state: "NOT_STARTED" });
    expect(calls).toBe(1);
  });

  it("is read-only", async () => {
    const live = { connection: () => ({}) } as unknown as LiveAnalysisService;
    const server = express();
    server.use("/api/v1/iq-option/demo", createIqGatewayRouter(live));

    for (const method of ["post", "put", "delete"] as const) {
      const response = await request(server)[method]("/api/v1/iq-option/demo/connection");
      expect(response.status).toBe(404);
    }
  });
});
