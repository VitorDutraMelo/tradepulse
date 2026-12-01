import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { GatewayError } from "../iq-gateway/gateway-worker";
import { AnalysisLifecycleRegistry } from "../iq-gateway/signal-lifecycle";
import { openHistoryDatabase } from "./database";
import { SettlementService } from "./settlement.service";
import { SqliteLifecycleStore } from "./sqlite-lifecycle-store";
import { CLOSE, MINUTE, input, waitInput } from "./test-helpers";

type Candle = { openMs: number; close: number };

/** Fake IQ gateway serving SYNTHETIC closed candles (never market data). */
class FakeCandles {
  candles: Candle[] = [];
  fail: GatewayError | null = null;
  calls: Record<string, unknown>[] = [];

  async request(_command: string, args: Record<string, unknown>) {
    this.calls.push(args);
    if (this.fail) throw this.fail;
    return {
      result: {
        source: "iq_option_demo",
        venue: "iq",
        accountMode: "PRACTICE",
        symbol: args.symbol,
        timeframe: args.timeframe,
        candles: this.candles.map((candle) => ({
          timestamp: new Date(candle.openMs).toISOString(),
          open: candle.close,
          high: candle.close,
          low: candle.close,
          close: candle.close,
          volume: 0,
          closed: true,
        })),
      },
      meta: {},
      dispatchedAt: 0,
      respondedAt: 0,
    };
  }
}

function setup(location = ":memory:", nowRef = { ms: CLOSE }) {
  const db = openHistoryDatabase(location);
  const store = new SqliteLifecycleStore(db, () => nowRef.ms);
  const registry = new AnalysisLifecycleRegistry({ store });
  const gateway = new FakeCandles();
  const service = new SettlementService(gateway as never, registry, store, {
    now: () => nowRef.ms,
    graceMs: 2_000,
    retryScheduleMs: [1_000],
    missingCandleTimeoutMs: 5 * MINUTE,
    maxPendingMs: 60 * MINUTE,
  });
  return { db, store, registry, gateway, service, nowRef };
}

function evaluations(db: ReturnType<typeof openHistoryDatabase>) {
  return db.prepare("SELECT status, outcome, methodology_version, included_in_statistics, data_source FROM evaluations").all();
}

describe("experimental settlement", () => {
  it.each([
    ["CALL", 1.2, "FAVORABLE"],
    ["CALL", 1.0, "UNFAVORABLE"],
    ["PUT", 1.0, "FAVORABLE"],
    ["PUT", 1.2, "UNFAVORABLE"],
    ["CALL", 1.1, "DRAW"],
  ] as const)("settles %s with entry candle close %s as %s", async (direction, close, outcome) => {
    const ctx = setup();
    const { record } = ctx.registry.register(input({ direction }));
    ctx.gateway.candles = [{ openMs: CLOSE - MINUTE, close: 1.1 }, { openMs: CLOSE, close }];
    ctx.nowRef.ms = CLOSE + MINUTE + 3_000;

    await ctx.service.runOnce();

    expect(record.state).toBe("EVALUATED");
    expect(evaluations(ctx.db)).toEqual([
      { status: "THEORETICAL_RESULT", outcome, methodology_version: "exp-close-to-close-1candle@1", included_in_statistics: 1, data_source: "iq_option_demo:closed_candles" },
    ]);
  });

  it("never settles before the expiration and its grace period", async () => {
    const ctx = setup();
    const { record } = ctx.registry.register(input());
    ctx.gateway.candles = [{ openMs: CLOSE, close: 1.2 }];

    for (const ms of [CLOSE + 30_000, CLOSE + MINUTE, CLOSE + MINUTE + 1_999]) {
      ctx.nowRef.ms = ms;
      await ctx.service.runOnce();
    }

    expect(record.state).not.toBe("EVALUATED");
    expect(ctx.gateway.calls).toHaveLength(0);
  });

  it("waits for a candle the source has not published yet and records the attempts", async () => {
    const ctx = setup();
    const { record } = ctx.registry.register(input());
    ctx.gateway.candles = [{ openMs: CLOSE - MINUTE, close: 1.1 }];
    ctx.nowRef.ms = CLOSE + MINUTE + 3_000;
    await ctx.service.runOnce();
    expect(record.state).toBe("AWAITING_EVALUATION");

    ctx.nowRef.ms += 500; // before the retry delay: no new request
    await ctx.service.runOnce();
    expect(ctx.gateway.calls).toHaveLength(1);

    ctx.gateway.candles.push({ openMs: CLOSE, close: 1.05 });
    ctx.nowRef.ms += 1_000;
    await ctx.service.runOnce();

    expect(record.state).toBe("EVALUATED");
    expect(record.evaluation.theoretical?.outcome).toBe("UNFAVORABLE");
    expect(ctx.db.prepare("SELECT result FROM settlement_attempts ORDER BY attempt_id").all()).toEqual([
      { result: "CANDLE_NOT_AVAILABLE" },
      { result: "SETTLED" },
    ]);
  });

  it("keeps a source failure pending instead of inventing a result", async () => {
    const ctx = setup();
    const { record } = ctx.registry.register(input());
    ctx.gateway.fail = new GatewayError("IQ_OPTION_UNAVAILABLE", "down");
    ctx.nowRef.ms = CLOSE + MINUTE + 3_000;
    await ctx.service.runOnce();

    expect(record.state).toBe("AWAITING_EVALUATION");
    expect(evaluations(ctx.db)).toEqual([]);
    expect(ctx.db.prepare("SELECT result, detail FROM settlement_attempts").get()).toEqual({ result: "SOURCE_ERROR", detail: "IQ_OPTION_UNAVAILABLE" });
  });

  it("marks UNAVAILABLE when the source skips the entry candle beyond the timeout", async () => {
    const ctx = setup();
    const { record } = ctx.registry.register(input());
    ctx.gateway.candles = [{ openMs: CLOSE - MINUTE, close: 1.1 }, { openMs: CLOSE + MINUTE, close: 1.3 }];
    ctx.nowRef.ms = CLOSE + MINUTE + 3_000;
    await ctx.service.runOnce();
    expect(record.state).toBe("AWAITING_EVALUATION");

    ctx.nowRef.ms = CLOSE + 7 * MINUTE;
    await ctx.service.runOnce();
    expect(record.evaluation).toMatchObject({ status: "UNAVAILABLE", theoretical: null, includedInExperimentalStatistics: false });
    expect(evaluations(ctx.db)).toEqual([
      expect.objectContaining({ status: "UNAVAILABLE", outcome: null, included_in_statistics: 0 }),
    ]);
  });

  it("marks UNAVAILABLE after the maximum pending time even if the source stays down", async () => {
    const ctx = setup();
    const { record } = ctx.registry.register(input());
    ctx.gateway.fail = new GatewayError("IQ_OPTION_UNAVAILABLE", "down");
    ctx.nowRef.ms = CLOSE + 62 * MINUTE;
    await ctx.service.runOnce();
    expect(record.evaluation.status).toBe("UNAVAILABLE");
    expect(record.evaluation.unavailableReason).toMatch(/timed out/);
  });

  it("marks UNAVAILABLE when the entry candle is older than the retrievable history", async () => {
    const ctx = setup();
    const { record } = ctx.registry.register(input());
    ctx.nowRef.ms = CLOSE + 1_200 * MINUTE;
    await ctx.service.runOnce();
    expect(record.evaluation.unavailableReason).toMatch(/older than the history/);
    expect(ctx.gateway.calls).toHaveLength(0);
  });

  it("never evaluates WAIT, late or invalid analyses", async () => {
    const ctx = setup();
    const wait = ctx.registry.register(waitInput("DATA", [])).record;
    const late = ctx.registry.register(input({ symbol: "GBPUSD-OTC", publishedAtMs: CLOSE + 20_000 })).record;
    const invalid = ctx.registry.register(input({ symbol: "USDJPY-OTC", referencePrice: null })).record;
    ctx.gateway.candles = [{ openMs: CLOSE, close: 1.2 }];
    ctx.nowRef.ms = CLOSE + 5 * MINUTE;
    await ctx.service.runOnce();

    expect([wait.state, late.state, invalid.state]).toEqual(["WAIT_DATA_INSUFFICIENT", "EXPIRED", "INVALID"]);
    expect(evaluations(ctx.db)).toEqual([]);
    expect(ctx.gateway.calls).toHaveLength(0);
  });

  it("does not settle twice when two passes overlap", async () => {
    const ctx = setup();
    ctx.registry.register(input());
    ctx.gateway.candles = [{ openMs: CLOSE, close: 1.2 }];
    ctx.nowRef.ms = CLOSE + MINUTE + 3_000;
    await Promise.all([ctx.service.runOnce(), ctx.service.runOnce(), ctx.service.runOnce()]);
    expect(evaluations(ctx.db)).toHaveLength(1);
  });

  it("resumes pending settlements after a backend restart", async () => {
    const location = path.join(mkdtempSync(path.join(os.tmpdir(), "tp-settle-")), "h.sqlite");
    const nowRef = { ms: CLOSE + 2_000 };
    const before = setup(location, nowRef);
    const { record } = before.registry.register(input());
    before.db.close();

    nowRef.ms = CLOSE + 10 * MINUTE;
    const after = setup(location, nowRef);
    await after.registry.load();
    after.gateway.candles = [{ openMs: CLOSE, close: 1.3 }];
    await after.service.runOnce();

    const restored = after.registry.get(record.analysisId)!;
    expect(restored.state).toBe("EVALUATED");
    expect(restored.history.map((entry) => entry.state)).toEqual(["CANDIDATE_PUBLISHED", "AWAITING_EVALUATION", "EVALUATED"]);
  });

  it("two processes on one database: one evaluation, the other resynchronises and keeps going", async () => {
    const location = path.join(mkdtempSync(path.join(os.tmpdir(), "tp-two-")), "h.sqlite");
    const nowRef = { ms: CLOSE };
    const a = setup(location, nowRef);
    const b = setup(location, nowRef);
    for (const ctx of [a, b]) {
      ctx.registry.register(input());
      ctx.registry.register(input({ symbol: "GBPUSD-OTC", closeMs: CLOSE + MINUTE }));
      ctx.gateway.candles = [{ openMs: CLOSE, close: 1.2 }, { openMs: CLOSE + MINUTE, close: 1.0 }];
    }
    nowRef.ms = CLOSE + 3 * MINUTE;

    await a.service.runOnce();
    await expect(b.service.runOnce()).resolves.toBeUndefined();

    expect(b.registry.list().map((record) => record.state)).toEqual(["EVALUATED", "EVALUATED"]);
    expect(evaluations(a.db)).toHaveLength(2);
    expect(b.gateway.calls).toHaveLength(0); // b resynchronised first: no needless source read
  });

  it("one failing record never blocks the others in the same pass", async () => {
    const ctx = setup();
    const first = ctx.registry.register(input()).record;
    const second = ctx.registry.register(input({ symbol: "GBPUSD-OTC" })).record;
    ctx.gateway.candles = [{ openMs: CLOSE, close: 1.2 }];
    ctx.nowRef.ms = CLOSE + MINUTE + 3_000;
    const original = ctx.registry.evaluate.bind(ctx.registry);
    ctx.registry.evaluate = ((id: string, ...rest: Parameters<typeof original> extends [string, ...infer R] ? R : never) => {
      if (id === first.analysisId) throw new Error("disk I/O error (simulated)");
      return original(id, ...rest);
    }) as typeof ctx.registry.evaluate;

    await expect(ctx.service.runOnce()).resolves.toBeUndefined();

    expect(first.state).toBe("AWAITING_EVALUATION");
    expect(second.state).toBe("EVALUATED");
  });

  it("does nothing in mode off", async () => {
    const ctx = setup();
    const off = new SettlementService(ctx.gateway as never, ctx.registry, ctx.store, { mode: "off", now: () => CLOSE + 10 * MINUTE });
    ctx.registry.register(input());
    await off.runOnce();
    expect(ctx.gateway.calls).toHaveLength(0);
  });
});
