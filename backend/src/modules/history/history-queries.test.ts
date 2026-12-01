import { describe, expect, it } from "vitest";

import { AnalysisLifecycleRegistry } from "../iq-gateway/signal-lifecycle";
import { openHistoryDatabase } from "./database";
import { HistoryQueries, percentile, toCsv, wilson } from "./history-queries";
import { MIGRATIONS } from "./migrations";
import { SqliteLifecycleStore } from "./sqlite-lifecycle-store";
import { CLOSE, MINUTE, input, waitInput } from "./test-helpers";

/** SYNTHETIC history: 3 on-time evaluated, 1 pending, 1 late, 1 invalid, 3 WAIT, plus an M5 strategy. */
function seeded() {
  const db = openHistoryDatabase(":memory:");
  const registry = new AnalysisLifecycleRegistry({ store: new SqliteLifecycleStore(db) });
  const settle = (closeMs: number, close: number | null) => {
    const { record } = registry.register(input({ closeMs, publishedAtMs: closeMs + 2_000 }));
    registry.refresh(closeMs + MINUTE);
    registry.evaluate(record.analysisId, close === null ? null : { openMs: closeMs, close }, closeMs + MINUTE + 1);
  };
  settle(CLOSE - 10 * MINUTE, 1.2); // favorable
  settle(CLOSE - 9 * MINUTE, 1.0); // unfavorable
  settle(CLOSE - 8 * MINUTE, 1.1); // draw
  settle(CLOSE - 7 * MINUTE, null); // unavailable
  registry.register(input({ closeMs: CLOSE, direction: "PUT" })); // pending
  registry.register(input({ closeMs: CLOSE - 6 * MINUTE, publishedAtMs: CLOSE - 6 * MINUTE + 25_000 })); // late
  registry.register(input({ closeMs: CLOSE - 5 * MINUTE, referencePrice: null })); // invalid
  registry.register(waitInput("STRATEGY_FILTER", ["ADX_BELOW_MINIMUM"], { closeMs: CLOSE - 4 * MINUTE }));
  registry.register(waitInput("STRATEGY_FILTER", ["ADX_BELOW_MINIMUM", "RSI_OUTSIDE_CALL_RANGE"], { closeMs: CLOSE - 3 * MINUTE }));
  registry.register(waitInput("DATA", ["M1_HISTORY_TOO_SHORT"], { closeMs: CLOSE - 2 * MINUTE }));
  registry.register(
    input({ strategyId: "m5-ema200-rsi14-macd-m15", strategyVersion: "0.1.0-experimental", symbol: "GBPUSD-OTC", timeframe: "5m", closeMs: CLOSE }),
  );
  return { db, registry, queries: new HistoryQueries(db) };
}

describe("descriptive metrics", () => {
  it("counts the sample and keeps the rate's denominator explicit", () => {
    const { queries } = seeded();
    const m1 = queries.metrics({}).groups.find((group) => group.strategyId === "m1-trend-ema9-21-rsi-adx-atr")!;

    expect(m1.sample).toEqual({
      totalAnalyses: 10, call: 6, put: 1, wait: 3,
      candidatesPublished: 5, candidatesLate: 1, candidatesInvalid: 1, awaitingEvaluation: 1,
    });
    expect(m1.results).toEqual({ favorable: 1, unfavorable: 1, draws: 1, unavailable: 1, evaluated: 3 });
    expect(m1.experimentalFavorableRate).toMatchObject({
      value: 1 / 3, numerator: 1, denominator: 3,
      excluded: { wait: 3, late: 1, invalid: 1, unavailable: 1, pending: 1 },
    });
    expect(m1.experimentalFavorableRate.wilson95!.low).toBeGreaterThan(0);
    expect(m1.experimentalFavorableRate.wilson95!.high).toBeLessThan(1);
  });

  it("separates strategies and versions and never mixes methodologies", () => {
    const { queries } = seeded();
    const metrics = queries.metrics({});
    expect(metrics.kind).toBe("DESCRIPTIVE_NOT_STATISTICAL_VALIDATION");
    expect(metrics.groups.map((group) => `${group.strategyId}@${group.strategyVersion}`)).toEqual([
      "m1-trend-ema9-21-rsi-adx-atr@1.1.0",
      "m5-ema200-rsi14-macd-m15@0.1.0-experimental",
    ]);

    const other = queries.metrics({ methodologyVersion: "future-method@2" }).groups[0];
    expect(other.results.evaluated).toBe(0);
    expect(other.experimentalFavorableRate.value).toBeNull();
  });

  it("reports an empty sample as unavailable, never as 0%", () => {
    const { queries } = seeded();
    const m5 = queries.metrics({ strategyId: "m5-ema200-rsi14-macd-m15" }).groups[0];
    expect(m5.experimentalFavorableRate.value).toBeNull();
    expect(m5.experimentalFavorableRate.note).toMatch(/unavailable \(not 0%\)/);
    expect(new HistoryQueries(openHistoryDatabase(":memory:")).metrics({}).groups).toEqual([]);
  });

  it("describes publication latency", () => {
    const { queries } = seeded();
    const latency = queries.latency({ strategyId: "m1-trend-ema9-21-rsi-adx-atr" });
    expect(latency.count).toBe(10);
    expect(latency.median).toBe(1500);
    expect(latency.max).toBe(25_000);
    expect(percentile([], 50)).toBeNull();
  });

  it("distributes WAIT causes by category and failed rule", () => {
    const { queries } = seeded();
    expect(queries.waitCauses({})).toEqual({
      totalWait: 3,
      byCategory: { STRATEGY_FILTER: 2, DATA: 1 },
      byFailedCondition: { ADX_BELOW_MINIMUM: 2, RSI_OUTSIDE_CALL_RANGE: 1, M1_HISTORY_TOO_SHORT: 1 },
    });
  });

  it("computes the Wilson interval", () => {
    const interval = wilson(50, 100);
    expect(interval.low).toBeCloseTo(0.4038, 3);
    expect(interval.high).toBeCloseTo(0.5962, 3);
  });
});

describe("history filters and pagination", () => {
  it.each([
    [{ direction: "WAIT" as const }, 3],
    [{ state: "EVALUATED" }, 4],
    [{ result: "FAVORABLE" }, 1],
    [{ result: "UNAVAILABLE" }, 1],
    [{ result: "PENDING" }, 2],
    [{ waitCategory: "DATA" }, 1],
    [{ failedCondition: "ADX_BELOW_MINIMUM" }, 2],
    [{ symbol: "GBPUSD-OTC" }, 1],
    [{ timeframe: "5m" }, 1],
    [{ strategyVersion: "1.1.0" }, 10],
    [{ dataSource: "synthetic:test" }, 11],
    [{ dataSource: "iq_option_demo" }, 0],
    [{ from: new Date(CLOSE - 4 * MINUTE).toISOString(), to: new Date(CLOSE).toISOString() }, 3],
    [{ methodologyVersion: "exp-close-to-close-1candle@1" }, 4],
  ])("filters %o", (filter, expected) => {
    expect(seeded().queries.list(filter).total).toBe(expected);
  });

  it("paginates newest first with a bounded page size", () => {
    const { queries } = seeded();
    const first = queries.list({}, 1, 4);
    const third = queries.list({}, 3, 4);

    expect(first).toMatchObject({ page: 1, pageSize: 4, total: 11, totalPages: 3 });
    expect(first.items).toHaveLength(4);
    expect(third.items).toHaveLength(3);
    expect(first.items[0].candleCloseTime >= first.items[3].candleCloseTime).toBe(true);
    expect(queries.list({}, 1, 10_000).pageSize).toBe(200);
  });

  it("returns the full detail with events, evaluations and attempts", () => {
    const { queries } = seeded();
    const item = queries.list({ result: "FAVORABLE" }).items[0];
    const detail = queries.detail(item.analysisId)!;

    expect(detail.events.map((event) => event.to_state)).toEqual(["CANDIDATE_PUBLISHED", "AWAITING_EVALUATION", "EVALUATED"]);
    expect(detail.evaluations).toHaveLength(1);
    expect(detail.indicators).toMatchObject({ rsi14: 55 });
    expect(detail.operational).toBe(false);
    expect(queries.detail("missing")).toBeNull();
  });
});

describe("export", () => {
  it("exports rows with schema and methodology versions in CSV", () => {
    const { queries } = seeded();
    const { rows } = queries.exportRows({ direction: "CALL" });
    const meta = queries.exportMetadata({}, rows.length, false);
    const csv = toCsv(rows, meta);
    const [header, ...lines] = csv.trim().split("\r\n");

    expect(meta).toMatchObject({ schemaVersion: MIGRATIONS.length, exportFormatVersion: 1, methodology: { version: "exp-close-to-close-1candle@1" } });
    expect(header.split(",")).toEqual(expect.arrayContaining(["analysisId", "theoreticalOutcome", "methodologyVersion", "schemaVersion"]));
    expect(lines).toHaveLength(7); // 6 M1 + 1 M5 CALL
    expect(csv).toContain('"{""ema9"":1.1'); // JSON cells are quoted and escaped
    expect(csv).not.toMatch(/password|email|ssid|token/i);
  });
});
