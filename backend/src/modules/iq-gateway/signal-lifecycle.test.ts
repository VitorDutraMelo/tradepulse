import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  AnalysisLifecycleRegistry,
  analysisIdOf,
  InvalidTransitionError,
  LIFECYCLE_TRANSITIONS,
  TERMINAL_STATES,
  theoreticalOutcome,
  type LifecycleState,
  type RegisterInput,
} from "./signal-lifecycle";

const MINUTE = 60_000;
const CLOSE = Date.parse("2026-11-28T12:00:00Z");

function input(overrides: Partial<RegisterInput> = {}): RegisterInput {
  return {
    strategyId: "m1-trend-ema9-21-rsi-adx-atr",
    strategyVersion: "1.1.0",
    symbol: "EURUSD-OTC",
    timeframe: "1m",
    candleOpenMs: CLOSE - MINUTE,
    candleCloseMs: CLOSE,
    direction: "CALL",
    waitCategory: null,
    failedConditions: [],
    publishedAtMs: CLOSE + 1_500,
    toleranceMs: 10_000,
    dataReceivedAt: new Date(CLOSE + 900).toISOString(),
    analysisStartedAt: new Date(CLOSE + 1_000).toISOString(),
    analysisCompletedAt: new Date(CLOSE + 1_200).toISOString(),
    entryMs: CLOSE,
    expirationMs: CLOSE + MINUTE,
    referencePrice: 1.1,
    observedQuote: { price: 1.1002, sourceTimestamp: null },
    ...overrides,
  };
}

describe("analysis identity", () => {
  it("is stable for the same strategy, version, symbol, timeframe and candle", () => {
    const id = analysisIdOf("m1", "1.1.0", "eurusd-otc", "1m", CLOSE - MINUTE);

    expect(id).toBe(analysisIdOf("m1", "1.1.0", "EURUSD-OTC", "1m", CLOSE - MINUTE));
    expect(id).toBe(`m1@1.1.0:EURUSD-OTC:1m:${(CLOSE - MINUTE) / 1000}`);
    expect(id).not.toBe(analysisIdOf("m1", "1.2.0", "EURUSD-OTC", "1m", CLOSE - MINUTE));
    expect(id).not.toBe(analysisIdOf("m1", "1.1.0", "EURUSD-OTC", "5m", CLOSE - MINUTE));
  });

  it("registers an analysis once; repeated registrations never change it", () => {
    const registry = new AnalysisLifecycleRegistry();
    const first = registry.register(input());
    const again = registry.register(input({ publishedAtMs: CLOSE + 40_000, direction: "PUT" }));

    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.record).toBe(first.record);
    expect(again.record.direction).toBe("CALL");
    expect(again.record.timeline.publishedAt).toBe(new Date(CLOSE + 1_500).toISOString());
    expect(registry.list()).toHaveLength(1);
  });
});

describe("initial state", () => {
  it.each([
    ["DATA", "WAIT_DATA_INSUFFICIENT"],
    ["TEMPORAL", "WAIT_TEMPORAL"],
    ["STRATEGY_FILTER", "WAIT_STRATEGY_FILTER"],
    [null, "WAIT_UNCLASSIFIED"],
  ])("WAIT with category %s is %s and not evaluable", (category, state) => {
    const { record } = new AnalysisLifecycleRegistry().register(
      input({ direction: "WAIT", waitCategory: category, referencePrice: null }),
    );

    expect(record.state).toBe(state);
    expect(record.direction).toBe("WAIT");
    expect(record.evaluation.status).toBe("NOT_APPLICABLE");
  });

  it("separates direction and state for an on-time candidate", () => {
    const { record } = new AnalysisLifecycleRegistry().register(input({ direction: "PUT" }));

    expect(record.direction).toBe("PUT");
    expect(record.state).toBe("CANDIDATE_PUBLISHED");
    expect(record.timeliness.timeliness).toBe("ON_TIME");
    expect(record.experimental).toBe(true);
    expect(record.operational).toBe(false);
    expect(record.evaluation).toMatchObject({ status: "PENDING", countsAsExecutedOperation: false });
  });

  it("marks a candidate published after the tolerance as late and excluded", () => {
    const { record } = new AnalysisLifecycleRegistry().register(
      input({ timeframe: "5m", candleOpenMs: CLOSE - 5 * MINUTE, publishedAtMs: CLOSE + 30_001, toleranceMs: 30_000, expirationMs: CLOSE + 5 * MINUTE }),
    );

    expect(record.state).toBe("CANDIDATE_LATE");
    expect(record.timeliness.publicationDelayMs).toBe(30_001);
    expect(record.evaluation.status).toBe("EXCLUDED_LATE");
    expect(record.evaluation.includedInExperimentalStatistics).toBe(false);
  });

  it("accepts a publication exactly at the tolerance", () => {
    const { record } = new AnalysisLifecycleRegistry().register(input({ publishedAtMs: CLOSE + 10_000 }));
    expect(record.state).toBe("CANDIDATE_PUBLISHED");
  });

  it.each([
    [{ candleOpenMs: CLOSE - 2 * MINUTE }, "does not span exactly one timeframe"],
    [{ publishedAtMs: CLOSE - 1 }, "precedes the close"],
    [{ referencePrice: null }, "no theoretical reference price"],
    [{ entryMs: CLOSE + MINUTE }, "not the reference candle close"],
    [{ expirationMs: CLOSE }, "not after the entry"],
  ])("flags an inconsistent publication as INVALID (%o)", (change, message) => {
    const { record } = new AnalysisLifecycleRegistry().register(input(change));

    expect(record.state).toBe("INVALID");
    expect(record.invalidReason).toContain(message);
    expect(record.evaluation.status).toBe("EXCLUDED_INVALID");
  });

  it("records every time separately and never invents an unavailable one", () => {
    const { record } = new AnalysisLifecycleRegistry().register(
      input({ dataReceivedAt: null, observedQuote: null }),
    );

    expect(record.timeline).toMatchObject({
      candleOpenTime: "2026-11-28T11:59:00.000Z",
      candleCloseTime: "2026-11-28T12:00:00.000Z",
      dataReceivedAt: null,
      publishedAt: "2026-11-28T12:00:01.500Z",
      theoreticalEntryTime: "2026-11-28T12:00:00.000Z",
      theoreticalEntryKind: "REFERENCE_CANDLE_CLOSE",
      theoreticalExpirationTime: "2026-11-28T12:01:00.000Z",
      evaluatedAt: null,
    });
    expect(record.prices.observedQuoteAtPublication).toBeNull();
    expect(record.prices.theoreticalReferencePriceKind).toBe("REFERENCE_CANDLE_CLOSE");
  });
});

describe("transitions", () => {
  it("only allows the declared forward transitions", () => {
    const states = Object.keys(LIFECYCLE_TRANSITIONS) as LifecycleState[];

    for (const from of states) {
      for (const to of states) {
        const registry = new AnalysisLifecycleRegistry();
        const { record } = registry.register(input());
        record.state = from; // force the starting state for the matrix
        const evaluation = to === "EVALUATED" ? { ...record.evaluation, status: "UNAVAILABLE" as const } : undefined;
        const attempt = () => registry.transition(record.analysisId, to, CLOSE + 2 * MINUTE, "test", evaluation);

        if (LIFECYCLE_TRANSITIONS[from].includes(to)) {
          expect(attempt).not.toThrow();
        } else {
          expect(attempt).toThrow(InvalidTransitionError);
        }
      }
    }
  });

  it("treats WAIT, EVALUATED, EXPIRED and INVALID as terminal", () => {
    expect([...TERMINAL_STATES].sort()).toEqual(
      ["EVALUATED", "EXPIRED", "INVALID", "WAIT_DATA_INSUFFICIENT", "WAIT_STRATEGY_FILTER", "WAIT_TEMPORAL", "WAIT_UNCLASSIFIED"].sort(),
    );
  });

  it("moves an on-time candidate to AWAITING_EVALUATION at expiration, not before", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input());

    expect(registry.refresh(CLOSE + MINUTE - 1)).toEqual([]);
    expect(record.state).toBe("CANDIDATE_PUBLISHED");
    expect(registry.refresh(CLOSE + MINUTE)).toEqual([record.analysisId]);
    expect(record.state).toBe("AWAITING_EVALUATION");
    expect(registry.refresh(CLOSE + 10 * MINUTE)).toEqual([]);
  });

  it("expires a late candidate without ever evaluating it", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input({ publishedAtMs: CLOSE + 20_000 }));
    registry.refresh(CLOSE + MINUTE);

    expect(record.state).toBe("EXPIRED");
    expect(() => registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1.2 }, CLOSE + MINUTE)).toThrow(
      InvalidTransitionError,
    );
    expect(record.evaluation.status).toBe("EXCLUDED_LATE");
  });

  it("keeps the history append-only and rejects back-dated transitions", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input());
    registry.refresh(CLOSE + MINUTE);
    const snapshot = structuredClone(record.history);

    expect(() =>
      registry.transition(record.analysisId, "EVALUATED", CLOSE + 30_000, "back-dated"),
    ).toThrow(/before the previous/);
    expect(record.history).toEqual(snapshot);
    expect(record.history.map((entry) => entry.state)).toEqual(["CANDIDATE_PUBLISHED", "AWAITING_EVALUATION"]);
  });

  it("never dates a refresh transition before a very late publication", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input({ publishedAtMs: CLOSE + 2 * MINUTE }));
    registry.refresh(CLOSE + 3 * MINUTE);

    expect(record.state).toBe("EXPIRED");
    expect(record.history[1].at).toBe(record.history[0].at);
  });
});

describe("theoretical evaluation contract", () => {
  it.each([
    ["CALL", 1.2, "FAVORABLE"],
    ["CALL", 1.0, "UNFAVORABLE"],
    ["PUT", 1.0, "FAVORABLE"],
    ["PUT", 1.2, "UNFAVORABLE"],
    ["CALL", 1.1, "DRAW"],
  ] as const)("%s settled at %s is a theoretical %s", (direction, settlement, outcome) => {
    expect(theoreticalOutcome(direction, 1.1, settlement)).toBe(outcome);
  });

  it("evaluates an on-time candidate with the entry candle, as a theoretical result only", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input());
    registry.refresh(CLOSE + MINUTE);
    registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1.15 }, CLOSE + MINUTE + 2_000);

    expect(record.state).toBe("EVALUATED");
    expect(record.timeline.evaluatedAt).toBe("2026-11-28T12:01:02.000Z");
    expect(record.evaluation).toMatchObject({
      status: "THEORETICAL_RESULT",
      countsAsExecutedOperation: false,
      includedInExperimentalStatistics: true,
      observed: { available: false, reason: "NO_ORDER_IS_EVER_EXECUTED" },
      methodologyVersion: "exp-close-to-close-1candle@1",
      theoretical: {
        referencePrice: 1.1,
        settlementPrice: 1.15,
        outcome: "FAVORABLE",
        settlementCandleId: `EURUSD-OTC:1m:${CLOSE / 1000}`,
        settlementCandleCloseTime: "2026-11-28T12:01:00.000Z",
      },
    });
  });

  it("records an unavailable settlement instead of inventing a price", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input());
    registry.refresh(CLOSE + MINUTE);
    registry.evaluate(record.analysisId, null, CLOSE + 2 * MINUTE);

    expect(record.evaluation.status).toBe("UNAVAILABLE");
    expect(record.evaluation.theoretical).toBeNull();
    expect(record.evaluation.includedInExperimentalStatistics).toBe(false);
  });

  it("requires an evaluation to reach EVALUATED", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input());
    registry.refresh(CLOSE + MINUTE);
    expect(() => registry.transition(record.analysisId, "EVALUATED", CLOSE + MINUTE, "no evaluation")).toThrow(/requires an evaluation/);
    expect(record.state).toBe("AWAITING_EVALUATION");
  });

  it("refuses a settlement candle that is not closed at the expiration", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input());
    registry.refresh(CLOSE + MINUTE);
    expect(() =>
      registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1.2, closeMs: CLOSE + 2 * MINUTE }, CLOSE + 3 * MINUTE),
    ).toThrow(/not closed at the theoretical expiration/);
  });

  it("refuses the wrong candle or an evaluation before expiration", () => {
    const registry = new AnalysisLifecycleRegistry();
    const { record } = registry.register(input());

    expect(() => registry.evaluate(record.analysisId, { openMs: CLOSE, close: 1 }, CLOSE + 30_000)).toThrow();
    registry.refresh(CLOSE + MINUTE);
    expect(() => registry.evaluate(record.analysisId, { openMs: CLOSE - MINUTE, close: 1 }, CLOSE + MINUTE)).toThrow(
      /not the entry candle/,
    );
    expect(record.state).toBe("AWAITING_EVALUATION");
  });
});

describe("persistence across a backend restart", () => {
  it("restores records and transitions, without duplicates or re-dated publications", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "tp-lifecycle-"));
    const storePath = path.join(directory, "lifecycle.jsonl");
    const before = new AnalysisLifecycleRegistry({ storePath });
    const { record } = before.register(input());
    before.register(input({ symbol: "GBPUSD-OTC", direction: "WAIT", waitCategory: "DATA", referencePrice: null }));
    before.refresh(CLOSE + MINUTE);
    await before.flush();

    const after = new AnalysisLifecycleRegistry({ storePath });
    expect(await after.load()).toEqual({ records: 2, skippedEvents: 0 });

    const restored = after.get(record.analysisId)!;
    expect(restored.state).toBe("AWAITING_EVALUATION");
    expect(restored.timeline.publishedAt).toBe(record.timeline.publishedAt);

    // The restarted backend analyses the same candle again, 2 minutes later.
    const again = after.register(input({ publishedAtMs: CLOSE + 2 * MINUTE }));
    expect(again.created).toBe(false);
    expect(again.record.timeliness.timeliness).toBe("ON_TIME");
    expect(after.list()).toHaveLength(2);
  });

  it("skips malformed or inconsistent events instead of failing", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "tp-lifecycle-"));
    const storePath = path.join(directory, "lifecycle.jsonl");
    const registry = new AnalysisLifecycleRegistry({ storePath });
    const { record } = registry.register(input());
    await registry.flush();
    const lines = await readFile(storePath, "utf8");
    await writeFile(
      storePath,
      `${lines}not json\n${JSON.stringify({ type: "transition", analysisId: record.analysisId, to: "EVALUATED", at: new Date(CLOSE + MINUTE).toISOString(), reason: "skip" })}\n`,
    );

    const restored = new AnalysisLifecycleRegistry({ storePath });
    expect(await restored.load()).toEqual({ records: 1, skippedEvents: 2 });
    expect(restored.get(record.analysisId)!.state).toBe("CANDIDATE_PUBLISHED");
  });
});
