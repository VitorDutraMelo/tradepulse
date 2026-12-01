import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../../app";
import { AnalysisLifecycleRegistry } from "../iq-gateway/signal-lifecycle";
import { openHistoryDatabase } from "./database";
import { MIGRATIONS } from "./migrations";
import { SqliteLifecycleStore } from "./sqlite-lifecycle-store";
import { CLOSE, MINUTE, input, waitInput } from "./test-helpers";

const BASE = "/api/v1/iq-option/demo/history";

function app(seed = true) {
  const db = openHistoryDatabase(":memory:");
  if (seed) {
    const registry = new AnalysisLifecycleRegistry({ store: new SqliteLifecycleStore(db) });
    const { record } = registry.register(input());
    registry.refresh(CLOSE + MINUTE);
    registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1.2 }, CLOSE + MINUTE + 1);
    registry.register(waitInput("DATA", ["M1_HISTORY_TOO_SHORT"], { closeMs: CLOSE + MINUTE }));
  }
  return createApp({ historyDb: db });
}

describe("history API", () => {
  it("lists analyses with filters and pagination", async () => {
    const response = await request(app()).get(`${BASE}/analyses?direction=CALL&pageSize=10`).expect(200);
    expect(response.body.data).toMatchObject({ total: 1, page: 1, pageSize: 10 });
    expect(response.body.data.items[0]).toMatchObject({ direction: "CALL", theoreticalOutcome: "FAVORABLE", operational: false });
  });

  it("returns details and lifecycle events, 404 for unknown ids", async () => {
    const server = app();
    const id = (await request(server).get(`${BASE}/analyses?direction=CALL`)).body.data.items[0].analysisId;
    const detail = await request(server).get(`${BASE}/analyses/${encodeURIComponent(id)}`).expect(200);
    const events = await request(server).get(`${BASE}/analyses/${encodeURIComponent(id)}/events`).expect(200);

    expect(detail.body.data.evaluations).toHaveLength(1);
    expect(events.body.data.events.map((event: any) => event.to_state)).toEqual(["CANDIDATE_PUBLISHED", "AWAITING_EVALUATION", "EVALUATED"]);
    await request(server).get(`${BASE}/analyses/unknown`).expect(404);
    await request(server).get(`${BASE}/analyses/unknown/events`).expect(404);
  });

  it("serves evaluations, metrics, WAIT causes and the methodology", async () => {
    const server = app();
    expect((await request(server).get(`${BASE}/evaluations`).expect(200)).body.data.total).toBe(1);
    const metrics = (await request(server).get(`${BASE}/metrics`).expect(200)).body.data;
    expect(metrics.kind).toBe("DESCRIPTIVE_NOT_STATISTICAL_VALIDATION");
    expect(metrics.groups[0].experimentalFavorableRate).toMatchObject({ numerator: 1, denominator: 1 });
    expect((await request(server).get(`${BASE}/wait-causes`).expect(200)).body.data.byCategory).toEqual({ DATA: 1 });
    expect((await request(server).get(`${BASE}/methodology`).expect(200)).body.data.status).toBe("EXPERIMENTAL");
    expect((await request(server).get(`${BASE}/status`).expect(200)).body.data.schemaVersion).toBe(MIGRATIONS.length);
  });

  it("exports CSV and JSON with schema and methodology versions", async () => {
    const server = app();
    const csv = await request(server).get(`${BASE}/export?format=csv`).expect(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["x-tradepulse-schema-version"]).toBe(String(MIGRATIONS.length));
    expect(csv.headers["x-tradepulse-methodology"]).toBe("exp-close-to-close-1candle@1");
    expect(csv.headers["content-disposition"]).toMatch(/attachment; filename="tradepulse-history-/);
    expect(csv.text.split("\r\n")[0]).toContain("analysisId");

    const json = await request(server).get(`${BASE}/export?format=json&direction=WAIT`).expect(200);
    expect(json.body.meta).toMatchObject({ schemaVersion: MIGRATIONS.length, exportFormatVersion: 1, rowCount: 1 });
    expect(JSON.stringify(json.body)).not.toMatch(/password|IQ_OPTION_DEMO_EMAIL|ssid/i);
  });

  it("returns an honest empty state", async () => {
    const server = app(false);
    expect((await request(server).get(`${BASE}/analyses`).expect(200)).body.data).toMatchObject({ total: 0, items: [] });
    expect((await request(server).get(`${BASE}/metrics`).expect(200)).body.data.groups).toEqual([]);
  });

  it("rejects invalid filters and unsupported formats", async () => {
    const server = app();
    for (const query of ["symbol=BTCUSD", "direction=BUY", "pageSize=500", "from=yesterday", "format=xlsx", "failedCondition=drop%20table"]) {
      const path = query.startsWith("format") ? "export" : "analyses";
      await request(server).get(`${BASE}/${path}?${query}`).expect(400);
    }
  });

  it("is read-only and disabled honestly without a database", async () => {
    const server = app();
    await request(server).post(`${BASE}/analyses`).send({}).expect(404);
    await request(server).delete(`${BASE}/analyses/x`).expect(404);
    const disabled = await request(createApp({ historyDb: null })).get(`${BASE}/analyses`).expect(503);
    expect(disabled.body.error.code).toBe("HISTORY_UNAVAILABLE");
  });
});
