import { describe, expect, it } from "vitest";

import type { ExtractedAnalysis } from "../iq-gateway/strategies";
import { importDataset, openBacktestDatabase } from "./backtest-database";
import { parseDataset, type DatasetCandle } from "./dataset";
import { BacktestBlockedError, evaluateDecisions, expectedValue, hypotheses, runBacktest, summarize } from "./engine";
import { defaultProtocol, protocolHash } from "./protocol";
import type { ReplayDecision, ReplayRequest } from "./replay-runner";
import { MINUTE, START, datasetFile, walk } from "./test-fixtures";

/** SYNTHETIC decision on the candle with index i of a 1m series. */
function decision(candles: DatasetCandle[], i: number, action: "CALL" | "PUT" | "WAIT", overrides: Partial<ExtractedAnalysis> = {}): ReplayDecision {
  const candle = candles[i];
  const close = candle.openMs + MINUTE;
  return {
    decisionTimeMs: close + 1000,
    payload: {},
    extracted: {
      candleOpenMs: candle.openMs,
      candleCloseMs: close,
      action,
      engineAction: action,
      reasons: ["synthetic"],
      waitCategory: action === "WAIT" ? "STRATEGY_FILTER" : null,
      failedConditions: action === "WAIT" ? ["ADX_BELOW_MINIMUM"] : [],
      referencePrice: action === "WAIT" ? null : candle.close,
      entryMs: close,
      expirationMs: close + MINUTE,
      ...overrides,
    },
  };
}

/** Candles whose closes are set explicitly (open = previous close). */
function series(closes: number[]): DatasetCandle[] {
  return closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1];
    return { openMs: START + index * MINUTE, open, high: Math.max(open, close) + 0.01, low: Math.min(open, close) - 0.01, close, volume: 0 };
  });
}

describe("evaluation of replay decisions (A.7 methodology)", () => {
  const candles = series([1.0, 1.1, 1.2, 1.1, 1.1, 1.3, 1.2]);
  const protocol = { ...defaultProtocol("M1"), holdoutFraction: 0.5 };

  it("evaluates CALL/PUT on the entry candle and never evaluates WAIT", () => {
    const items = evaluateDecisions(
      [decision(candles, 0, "CALL"), decision(candles, 1, "PUT"), decision(candles, 2, "WAIT"), decision(candles, 3, "CALL")],
      candles,
      MINUTE,
      protocol,
    );
    expect(items.map((item) => [item.direction, item.status, item.outcome, item.settlementPrice])).toEqual([
      ["CALL", "THEORETICAL_RESULT", "FAVORABLE", 1.1],
      ["PUT", "THEORETICAL_RESULT", "UNFAVORABLE", 1.2],
      ["WAIT", "NOT_APPLICABLE", null, null],
      ["CALL", "THEORETICAL_RESULT", "DRAW", 1.1],
    ]);
  });

  it("marks inconsistent decisions INVALID, the last one END_OF_DATA and a gap UNAVAILABLE", () => {
    const gapped = candles.filter((_, index) => index !== 3);
    const items = evaluateDecisions(
      [decision(candles, 0, "CALL", { entryMs: candles[0].openMs }), decision(candles, 2, "CALL"), decision(candles, 6, "PUT")],
      gapped,
      MINUTE,
      protocol,
    );
    expect(items.map((item) => item.status)).toEqual(["INVALID", "UNAVAILABLE", "END_OF_DATA"]);
    expect(items.every((item) => item.outcome === null)).toBe(true);
  });

  it("evaluates naive references on exactly the same candles", () => {
    const [item] = evaluateDecisions([decision(candles, 1, "PUT")], candles, MINUTE, protocol);
    expect(item.baselines.ALWAYS_CALL).toMatchObject({ direction: "CALL", outcome: "FAVORABLE" });
    expect(item.baselines.ALWAYS_PUT).toMatchObject({ direction: "PUT", outcome: "UNFAVORABLE" });
    expect(item.baselines.PREVIOUS_CANDLE).toMatchObject({ direction: "CALL" }); // candle 1 closed up
    expect(["CALL", "PUT"]).toContain(item.baselines.RANDOM!.direction);

    const [doji] = evaluateDecisions([decision(candles, 4, "CALL")], candles, MINUTE, protocol);
    expect(doji.baselines.PREVIOUS_CANDLE).toMatchObject({ direction: null, status: "NOT_APPLICABLE" });
  });

  it("splits chronologically with the final period reserved", () => {
    const long = walk(20, MINUTE);
    const items = evaluateDecisions(long.slice(0, 19).map((_, i) => decision(long, i, "WAIT")), long, MINUTE, defaultProtocol("M1"));
    const holdout = items.filter((item) => item.partition === "HOLDOUT");
    expect(holdout.length).toBe(6);
    expect(Math.min(...holdout.map((i) => i.candleCloseMs))).toBeGreaterThan(Math.max(...items.filter((i) => i.partition === "DEVELOPMENT").map((i) => i.candleCloseMs)));
  });
});

describe("metrics", () => {
  const item = (outcome: string | null, status = "THEORETICAL_RESULT") => ({ direction: "CALL", status: status as never, outcome: outcome as never, settlementPrice: null, reason: null });

  it("counts, rates with the A.7 definition and reports an empty sample as null", () => {
    const summary = summarize([item("FAVORABLE"), item("FAVORABLE"), item("UNFAVORABLE"), item("DRAW"), item(null, "UNAVAILABLE")]);
    expect(summary).toMatchObject({ favorable: 2, unfavorable: 1, draws: 1, unavailable: 1, evaluated: 4, rate: 0.5, rateExcludingDraws: 2 / 3, unavailableFraction: 0.2 });
    expect(summarize([]).rate).toBeNull();
    expect(summarize([]).wilson95).toBeNull();
  });

  it("computes the theoretical expected value under both draw models", () => {
    const summary = summarize([item("FAVORABLE"), item("UNFAVORABLE"), item("DRAW"), item("FAVORABLE")]);
    expect(expectedValue(summary, 0.85, "REFUND")).toBeCloseTo((2 * 0.85 - 1) / 4);
    expect(expectedValue(summary, 0.85, "LOSS")).toBeCloseTo((2 * 0.85 - 1 - 1) / 4);
    expect(expectedValue(summarize([]), 0.85, "REFUND")).toBeNull();
  });

  it("never concludes on non-real data, blocked quality or a small sample", () => {
    const strong = summarize([...Array(700)].map((_, i) => item(i < 500 ? "FAVORABLE" : "UNFAVORABLE")));
    const weak = summarize([...Array(50)].map((_, i) => item(i < 40 ? "FAVORABLE" : "UNFAVORABLE")));
    const arms = (strategy: typeof strong) => ({ strategy, baselines: { ALWAYS_CALL: summarize([...Array(700)].map((_, i) => item(i < 350 ? "FAVORABLE" : "UNFAVORABLE"))) } as never });
    const protocol = { ...defaultProtocol("M1"), baselines: ["ALWAYS_CALL" as const] };

    const run = (strategy: typeof strong, sourceKind: string, qualityBlocked = false) =>
      hypotheses(arms(strategy), protocol, { sourceKind, qualityBlocked, minimumSample: 609 }).map((h) => h.conclusion);

    expect(run(strong, "SYNTHETIC")).toEqual(["SEM_CONCLUSAO_DADOS_NAO_REAIS", "SEM_CONCLUSAO_DADOS_NAO_REAIS"]);
    expect(run(strong, "REAL", true)).toEqual(["BLOQUEADO_QUALIDADE", "BLOQUEADO_QUALIDADE"]);
    expect(run(weak, "REAL")).toEqual(["INCONCLUSIVO", "INCONCLUSIVO"]);
    expect(run(strong, "REAL")).toEqual(["SIGNIFICATIVO", "SIGNIFICATIVO"]);
    const holmed = hypotheses(arms(strong), protocol, { sourceKind: "REAL", qualityBlocked: false, minimumSample: 609 });
    expect(holmed.every((h) => h.holmAdjustedP! >= h.pValue!)).toBe(true);
  });
});

describe("runBacktest", () => {
  function setup(manifest: Record<string, unknown> = {}) {
    const db = openBacktestDatabase(":memory:");
    const candles = walk(60, MINUTE);
    const dataset = parseDataset(datasetFile(candles, manifest));
    importDataset(db, dataset);
    let calls = 0;
    const replay = async (request: ReplayRequest) => {
      calls += 1;
      const input = request.series["1m"]!;
      return input.slice(0, -1).map((_, i) => decision(input, i, i % 3 === 0 ? "CALL" : i % 3 === 1 ? "PUT" : "WAIT"));
    };
    return { db, dataset, replay, calls: () => calls };
  }

  it("runs once per protocol and dataset set (the reserved period is opened once)", async () => {
    const { db, dataset, replay, calls } = setup();
    const first = await runBacktest(db, { protocol: defaultProtocol("M1"), datasetIds: [dataset.datasetId], replay });
    const second = await runBacktest(db, { protocol: defaultProtocol("M1"), datasetIds: [dataset.datasetId], replay });

    expect(first.status).toBe("CREATED");
    expect(second.status).toBe("ALREADY_RUN");
    expect(calls()).toBe(1);
    expect(second.result.runId).toBe(first.result.runId);
    expect(first.result.protocolHash).toBe(protocolHash(defaultProtocol("M1")));
    expect(() => db.exec("DELETE FROM runs")).toThrow(/immutable/);
  });

  it("marks synthetic results and never allows a profitability claim", async () => {
    const { db, dataset, replay } = setup();
    const { result, report } = await runBacktest(db, { protocol: defaultProtocol("M1"), datasetIds: [dataset.datasetId], replay });

    expect(result.sourceKind).toBe("TEST");
    expect(result.dataNotice).toMatch(/DOES NOT REPRESENT REAL PERFORMANCE/);
    expect(result.profitabilityClaim.allowed).toBe(false);
    expect(result.hypotheses.every((h) => h.conclusion === "SEM_CONCLUSAO_DADOS_NAO_REAIS")).toBe(true);
    expect(result.expectedValueSensitivity.every((row) => row.drawRuleConfirmed === false && row.payoutKind === "THEORETICAL_SCENARIO")).toBe(true);
    expect(result.expectedValueSensitivity.map((row) => row.payout)).toEqual([0.85, 0.85, 0.8, 0.8, 0.9, 0.9]);
    expect(report).toContain("DADOS SINTÉTICOS / DE TESTE — NÃO REPRESENTAM DESEMPENHO REAL");
    expect(report).not.toMatch(/lucro garantido|lucrativ/i);
  });

  it("blocks real data without authorisation (A.8.3), mixed kinds and wrong datasets", async () => {
    const collectedAt = new Date(START + 120 * MINUTE).toISOString();
    const real = setup({ sourceKind: "REAL", source: "iq_option_demo", accountMode: "PRACTICE", collectedAt });
    await expect(runBacktest(real.db, { protocol: defaultProtocol("M1"), datasetIds: [real.dataset.datasetId], replay: real.replay })).rejects.toMatchObject({ code: "REAL_BACKTEST_NOT_AUTHORIZED" });
    expect(real.calls()).toBe(0);

    const other = parseDataset(datasetFile(walk(30, MINUTE, 9), { sourceKind: "SYNTHETIC", source: "synthetic:x@1" }));
    importDataset(real.db, other);
    await expect(runBacktest(real.db, { protocol: defaultProtocol("M1"), datasetIds: [real.dataset.datasetId, other.datasetId], replay: real.replay, authorizeRealBacktest: true })).rejects.toMatchObject({ code: "MIXED_SOURCE_KINDS" });
    await expect(runBacktest(real.db, { protocol: defaultProtocol("M5"), datasetIds: [other.datasetId], replay: real.replay })).rejects.toMatchObject({ code: "WRONG_DATASETS" });
    await expect(runBacktest(real.db, { protocol: defaultProtocol("M1"), datasetIds: ["nope"], replay: real.replay })).rejects.toBeInstanceOf(BacktestBlockedError);
  });

  it("opens the reserved period of real data once, whatever the protocol", async () => {
    const collectedAt = new Date(START + 120 * MINUTE).toISOString();
    const real = setup({ sourceKind: "REAL", source: "iq_option_demo", accountMode: "PRACTICE", collectedAt });
    const run = (seed: number) =>
      runBacktest(real.db, { protocol: { ...defaultProtocol("M1"), randomSeed: seed }, datasetIds: [real.dataset.datasetId], replay: real.replay, authorizeRealBacktest: true });

    expect((await run(1)).status).toBe("CREATED");
    expect((await run(1)).status).toBe("ALREADY_RUN");
    await expect(run(2)).rejects.toMatchObject({ code: "HOLDOUT_ALREADY_OPENED" });

    const synthetic = setup({ sourceKind: "SYNTHETIC", source: "synthetic:x@1" });
    const rerun = (seed: number) => runBacktest(synthetic.db, { protocol: { ...defaultProtocol("M1"), randomSeed: seed }, datasetIds: [synthetic.dataset.datasetId], replay: synthetic.replay });
    expect((await rerun(1)).status).toBe("CREATED");
    expect((await rerun(2)).status).toBe("CREATED"); // synthetic data carries no conclusion
  });

  it("refuses a protocol that claims a confirmed draw rule or changes the methodology", async () => {
    const { db, dataset, replay } = setup();
    const confirmed = { ...defaultProtocol("M1"), drawRule: { primaryModel: "REFUND", confirmed: true } } as never;
    const otherMethod = { ...defaultProtocol("M1"), methodologyVersion: "other@1" } as never;
    await expect(runBacktest(db, { protocol: confirmed, datasetIds: [dataset.datasetId], replay })).rejects.toThrow();
    await expect(runBacktest(db, { protocol: otherMethod, datasetIds: [dataset.datasetId], replay })).rejects.toThrow();
  });
});
