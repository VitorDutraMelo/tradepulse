import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { createIqGatewayRouter } from "./iq-gateway.router";
import type { LiveAnalysisService } from "./live-analysis.service";
import { AnalysisLifecycleRegistry } from "./signal-lifecycle";

const CLOSE = Date.parse("2026-11-28T12:00:00Z");

function app() {
  const lifecycle = new AnalysisLifecycleRegistry();
  lifecycle.register({
    strategyId: "m1-trend-ema9-21-rsi-adx-atr",
    strategyVersion: "1.1.0",
    symbol: "EURUSD-OTC",
    timeframe: "1m",
    candleOpenMs: CLOSE - 60_000,
    candleCloseMs: CLOSE,
    direction: "WAIT",
    waitCategory: "STRATEGY_FILTER",
    failedConditions: ["ADX_BELOW_MINIMUM"],
    publishedAtMs: CLOSE + 1000,
    toleranceMs: 10_000,
    dataReceivedAt: null,
    analysisStartedAt: null,
    analysisCompletedAt: null,
    entryMs: CLOSE,
    expirationMs: CLOSE + 60_000,
    referencePrice: null,
    observedQuote: null,
  });
  const live = {
    listLifecycle: (filter: Parameters<AnalysisLifecycleRegistry["list"]>[0]) => lifecycle.list(filter),
    status: () => ({}),
  } as unknown as LiveAnalysisService;
  const server = express();
  server.use("/api/v1/iq-option/demo", createIqGatewayRouter(live));
  return server;
}

describe("GET /api/v1/iq-option/demo/lifecycle", () => {
  it("lists lifecycle records with their state and cause", async () => {
    const response = await request(app()).get("/api/v1/iq-option/demo/lifecycle?symbol=EURUSD-OTC&timeframe=1m");

    expect(response.status).toBe(200);
    expect(response.body.data.records).toHaveLength(1);
    expect(response.body.data.records[0]).toMatchObject({
      state: "WAIT_STRATEGY_FILTER",
      direction: "WAIT",
      operational: false,
      failedConditions: ["ADX_BELOW_MINIMUM"],
    });
  });

  it("filters by symbol and rejects invalid parameters", async () => {
    const other = await request(app()).get("/api/v1/iq-option/demo/lifecycle?symbol=GBPUSD-OTC");
    expect(other.body.data.records).toHaveLength(0);

    const invalid = await request(app()).get("/api/v1/iq-option/demo/lifecycle?limit=0");
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("INVALID_LIFECYCLE_REQUEST");
  });
});
