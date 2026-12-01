import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisLifecycleRegistry } from "../iq-gateway/signal-lifecycle";
import { openHistoryDatabase } from "./database";
import { SqliteLifecycleStore } from "./sqlite-lifecycle-store";
import { CLOSE, MINUTE, input, waitInput } from "./test-helpers";

function file() {
  return path.join(mkdtempSync(path.join(os.tmpdir(), "tp-store-")), "history.sqlite");
}

function open(location: string, maxRecords?: number) {
  const db = openHistoryDatabase(location);
  const store = new SqliteLifecycleStore(db);
  const registry = new AnalysisLifecycleRegistry({ store, maxRecords });
  return { db, store, registry };
}

describe("SQLite lifecycle persistence", () => {
  it("survives a restart with state, history and original facts", async () => {
    const location = file();
    const before = open(location);
    const { record } = before.registry.register(input());
    before.registry.register(waitInput("DATA", ["M1_HISTORY_TOO_SHORT"], { symbol: "GBPUSD-OTC" }));
    before.registry.refresh(CLOSE + MINUTE);
    before.db.close();

    const after = open(location);
    expect(await after.registry.load()).toMatchObject({ records: 2 });
    const restored = after.registry.get(record.analysisId)!;
    expect(restored.state).toBe("AWAITING_EVALUATION");
    expect(restored.history.map((entry) => entry.state)).toEqual(["CANDIDATE_PUBLISHED", "AWAITING_EVALUATION"]);
    expect(restored.timeline.publishedAt).toBe(record.timeline.publishedAt);
    expect(restored.direction).toBe("CALL");
  });

  it("is idempotent: repeated and re-dated registrations never duplicate", () => {
    const { db, registry } = open(":memory:");
    registry.register(input());
    registry.register(input({ publishedAtMs: CLOSE + 50_000, direction: "PUT" }));

    expect((db.prepare("SELECT COUNT(*) AS n FROM analyses").get() as any).n).toBe(1);
    expect((db.prepare("SELECT direction, published_at FROM analyses").get() as any)).toEqual({
      direction: "CALL",
      published_at: new Date(CLOSE + 1_500).toISOString(),
    });
  });

  it("stores indicators, M15 context, diagnostics, latency and data source", () => {
    const { db, registry } = open(":memory:");
    registry.register(input());
    const row = db.prepare("SELECT indicators, diagnostics, total_latency_ms, data_source, reasons FROM analyses").get() as any;

    expect(JSON.parse(row.indicators)).toMatchObject({ ema9: 1.1 });
    expect(row.total_latency_ms).toBe(1500);
    expect(row.data_source).toBe("synthetic:test");
    expect(JSON.parse(row.reasons)).toEqual(["rule evaluation"]);
  });

  it("keeps unavailable facts as null", () => {
    const { db, registry } = open(":memory:");
    registry.register(input({ observedQuote: null, dataReceivedAt: null, details: null }));
    const row = db.prepare("SELECT observed_quote_price, data_received_at, indicators, data_source FROM analyses").get() as any;

    expect(row).toEqual({ observed_quote_price: null, data_received_at: null, indicators: null, data_source: "unknown" });
  });

  it("does not duplicate when two backends share the file (concurrency)", () => {
    const location = file();
    const a = open(location);
    const b = open(location);
    const first = a.registry.register(input());
    const second = b.registry.register(input());

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.record.analysisId).toBe(first.record.analysisId);

    // a moves the record; b's stale write is refused by the database and b
    // resynchronises from it instead of failing (review of A.7).
    a.registry.refresh(CLOSE + MINUTE);
    expect(() => b.registry.refresh(CLOSE + MINUTE)).not.toThrow();
    expect(b.registry.get(first.record.analysisId)!.state).toBe("AWAITING_EVALUATION");
    expect(b.registry.get(first.record.analysisId)!.history).toHaveLength(2);
    expect((a.db.prepare("SELECT COUNT(*) AS n FROM lifecycle_events").get() as any).n).toBe(2);
  });

  it("rethrows a concurrent direct transition after resynchronising memory", () => {
    const location = file();
    const a = open(location);
    const b = open(location);
    const { record } = a.registry.register(input());
    b.registry.register(input());
    a.registry.refresh(CLOSE + MINUTE);
    a.registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1.2 }, CLOSE + MINUTE + 1);

    expect(() => b.registry.transition(record.analysisId, "AWAITING_EVALUATION", CLOSE + MINUTE, "stale")).toThrow(/Concurrent change/);
    expect(b.registry.get(record.analysisId)!.state).toBe("EVALUATED");
    expect(b.registry.get(record.analysisId)!.evaluation.theoretical?.outcome).toBe("FAVORABLE");
  });

  it("never evaluates the same analysis twice under one methodology", () => {
    const { db, registry } = open(":memory:");
    const { record } = registry.register(input());
    registry.refresh(CLOSE + MINUTE);
    registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1.2 }, CLOSE + MINUTE + 1000);

    expect(() => registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1.0 }, CLOSE + 2 * MINUTE)).toThrow();
    expect(db.prepare("SELECT outcome FROM evaluations").all()).toEqual([{ outcome: "FAVORABLE" }]);
  });

  it("reloads every pending candidate even beyond the memory limit", async () => {
    const location = file();
    const before = open(location, 3);
    const pending = before.registry.register(input({ closeMs: CLOSE - 100 * MINUTE })).record;
    before.registry.refresh(CLOSE - 98 * MINUTE);
    for (let index = 0; index < 10; index += 1) {
      before.registry.register(waitInput("STRATEGY_FILTER", ["ADX_BELOW_MINIMUM"], { closeMs: CLOSE + index * MINUTE }));
    }
    expect(before.registry.get(pending.analysisId)?.state).toBe("AWAITING_EVALUATION");
    before.db.close();

    const after = open(location, 3);
    await after.registry.load();
    expect(after.registry.get(pending.analysisId)?.state).toBe("AWAITING_EVALUATION");
  });

  it("returns the stored record when the memory copy was evicted", () => {
    const { registry } = open(":memory:", 1);
    const first = registry.register(waitInput("DATA", [], { closeMs: CLOSE - MINUTE })).record;
    registry.register(waitInput("DATA", [], { closeMs: CLOSE }));
    const again = registry.register(waitInput("DATA", [], { closeMs: CLOSE - MINUTE, publishedAtMs: CLOSE + 90_000 }));

    expect(again.created).toBe(false);
    expect(again.record.timeline.publishedAt).toBe(first.timeline.publishedAt);
  });
});
