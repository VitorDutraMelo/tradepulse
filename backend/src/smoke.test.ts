import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "./app";
import { GatewayWorker } from "./modules/iq-gateway/gateway-worker";

/**
 * Smoke tests of the local operation surface (health, connection,
 * diagnostics, strategy board) and of the expected failures. No IQ Option
 * worker may ever be spawned: every route here reads local state only.
 */
function localApp() {
  const empty = mkdtempSync(path.join(os.tmpdir(), "tradepulse-smoke-"));
  let spawned = 0;
  const gatewayWorker = new GatewayWorker({
    spawnWorker: () => {
      spawned += 1;
      throw new Error("no IQ worker may be spawned in a smoke test");
    },
  });
  const app = createApp({
    gatewayWorker,
    historyDb: null,
    backtestDbPath: path.join(empty, "backtest.sqlite"),
    collectionDir: path.join(empty, "collect"),
  });
  return { app, spawned: () => spawned };
}

describe("smoke: local operation", () => {
  it("health answers without starting the IQ worker", async () => {
    const { app, spawned } = localApp();
    const response = await request(app).get("/api/v1/health").expect(200);
    expect(response.body).toMatchObject({ status: "ok", service: "tradepulse-backend", iqGateway: { workerState: "STOPPED", sessionState: null } });
    expect(spawned()).toBe(0);
  });

  it("connection reports NOT_STARTED and no PRACTICE without evidence", async () => {
    const { app, spawned } = localApp();
    const response = await request(app).get("/api/v1/iq-option/demo/connection").expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.data).toMatchObject({ state: "NOT_STARTED", accountMode: null, ordersSupported: false });
    expect(spawned()).toBe(0);
  });

  it("strategy board is BLOQUEADA with no backtest database (and never creates it)", async () => {
    const { app } = localApp();
    const response = await request(app).get("/api/v1/strategy-board").expect(200);
    expect(response.body.data).toMatchObject({ databaseState: "MISSING", backtest: null, status: { status: "BLOQUEADA" } });
  });

  it("diagnostics lists what is missing to validate the strategy", async () => {
    const { app, spawned } = localApp();
    const response = await request(app).get("/api/v1/diagnostics").expect(200);
    const data = response.body.data;
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(data).toMatchObject({
      schema: "tradepulse.diagnostics/1",
      backend: { state: "OK" },
      connection: { state: "NOT_STARTED" },
      storage: { history: "DISABLED", backtestDatabase: "MISSING" },
      collection: { state: "NONE" },
      strategy: { status: "BLOQUEADA" },
      validation: { complete: false },
      ordersSupported: false,
    });
    expect(data.validation.steps.map((step: { id: string }) => step.id)).toEqual([
      "backend", "pythonEngine", "credentials", "practice", "realCandles", "collection", "realBacktest", "sample", "criteria",
    ]);
    expect(typeof data.validation.blockingReason).toBe("string");
    expect(spawned()).toBe(0);
  });

  describe("expected failures", () => {
    it("unknown routes are 404", async () => {
      await request(localApp().app).get("/api/v1/does-not-exist").expect(404);
    });

    it("read-only endpoints refuse writes", async () => {
      const { app } = localApp();
      for (const url of ["/api/v1/diagnostics", "/api/v1/strategy-board", "/api/v1/iq-option/demo/connection", "/api/v1/health"]) {
        await request(app).post(url).send({}).expect(404);
        await request(app).delete(url).expect(404);
      }
    });

    it("an invalid live request is 400 and never reaches IQ Option", async () => {
      const { app, spawned } = localApp();
      const response = await request(app).get("/api/v1/iq-option/demo/live?symbol=BTCUSD&timeframe=1m").expect(400);
      expect(response.body.error.code).toBe("INVALID_LIVE_REQUEST");
      expect(spawned()).toBe(0);
    });

    it("the history API answers 503 when the database is disabled", async () => {
      const response = await request(localApp().app).get("/api/v1/iq-option/demo/history/status").expect(503);
      expect(response.body.error.code).toBe("HISTORY_UNAVAILABLE");
    });

    it("no REAL account route exists", async () => {
      await request(localApp().app).get("/api/v1/iq-option/real/status").expect(404);
    });
  });
});
