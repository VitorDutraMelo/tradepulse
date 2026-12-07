import { describe, expect, it } from "vitest";

import type { EvaluatedItem } from "./engine";
import { defaultProtocol } from "./protocol";
import {
  blockBootstrap,
  longestLosingStreak,
  M5_PRODUCTION_THRESHOLDS,
  M5_SENSITIVITY_VARIANTS,
  maxDrawdown,
  riskMetrics,
  sensitivity,
  strategyStatus,
  theoreticalReturns,
  walkForward,
} from "./robustness";
import { seededRandom } from "./statistics";

const T0 = Date.parse("2026-11-01T00:00:00Z");
const FIVE = 5 * 60_000;
const protocol = defaultProtocol("M5");

/** SYNTHETIC evaluated items (rendering of outcomes only, never market data). */
function items(outcomes: ("F" | "U" | "D" | "W")[], start = T0, holdoutFrom = Infinity): EvaluatedItem[] {
  return outcomes.map((code, index) => {
    const close = start + (index + 1) * FIVE;
    const outcome = code === "F" ? "FAVORABLE" : code === "U" ? "UNFAVORABLE" : code === "D" ? "DRAW" : null;
    return {
      candleOpenMs: close - FIVE,
      candleCloseMs: close,
      decisionTimeMs: close + 1000,
      direction: code === "W" ? "WAIT" : "CALL",
      waitCategory: code === "W" ? "STRATEGY_FILTER" : null,
      failedConditions: [],
      referencePrice: code === "W" ? null : 1.27,
      partition: index >= holdoutFrom ? "HOLDOUT" : "DEVELOPMENT",
      baselines: {},
      status: code === "W" ? "NOT_APPLICABLE" : "THEORETICAL_RESULT",
      outcome,
      settlementPrice: code === "W" ? null : 1.27,
      reason: null,
    } as EvaluatedItem;
  });
}

function randomOutcomes(n: number, pFavorable: number, seed: number): ("F" | "U")[] {
  const random = seededRandom(seed);
  return Array.from({ length: n }, () => (random() < pFavorable ? "F" : "U"));
}

describe("theoretical returns and risk", () => {
  it("maps outcomes with the payout scenario and the draw model; WAIT is excluded", () => {
    const list = items(["F", "U", "D", "W"]);
    expect(theoreticalReturns(list, 0.85, "REFUND")).toEqual([0.85, -1, 0]);
    expect(theoreticalReturns(list, 0.85, "LOSS")).toEqual([0.85, -1, -1]);
  });

  it("computes drawdown and losing streak", () => {
    expect(maxDrawdown([1, -1, -1, -1, 2, -1])).toBe(3);
    expect(maxDrawdown([1, 1, 1])).toBe(0);
    expect(longestLosingStreak([-1, -1, 1, -1, -1, -1, 0])).toBe(3);
    expect(riskMetrics([])).toMatchObject({ evaluated: 0, cumulativeUnits: null, maxDrawdownUnits: null });
    expect(riskMetrics([0.85, -1, -1])).toMatchObject({ evaluated: 3, maxDrawdownUnits: 2, longestLosingStreak: 2 });
  });
});

describe("block bootstrap", () => {
  it("refuses small samples instead of guessing", () => {
    expect(blockBootstrap([0.85, -1, 0.85], { seed: 1 })).toEqual({ status: "INSUFFICIENT_SAMPLE", evaluated: 3, required: 30 });
  });

  it("is deterministic with the seed and orders its percentiles", () => {
    const returns = theoreticalReturns(items(randomOutcomes(300, 0.55, 7)), 0.85, "REFUND");
    const a = blockBootstrap(returns, { seed: 42, iterations: 500 });
    const b = blockBootstrap(returns, { seed: 42, iterations: 500 });
    expect(a).toEqual(b);
    if (a.status !== "COMPUTED") throw new Error("expected computed");
    expect(a.blockLength).toBe(Math.round(Math.cbrt(300)));
    expect(a.finalUnits.p05).toBeLessThanOrEqual(a.finalUnits.p50);
    expect(a.finalUnits.p50).toBeLessThanOrEqual(a.finalUnits.p95);
    expect(a.maxDrawdownUnits.p50).toBeLessThanOrEqual(a.maxDrawdownUnits.p99);
    expect(a.probabilityFinalBelowZero).toBeGreaterThanOrEqual(0);
  });

  it("keeps the total of a constant sequence and puts the losing sequence below zero", () => {
    const losing = Array.from({ length: 60 }, () => -1);
    const result = blockBootstrap(losing, { seed: 3, iterations: 100 });
    if (result.status !== "COMPUTED") throw new Error("expected computed");
    expect(result.finalUnits).toEqual({ p05: -60, p50: -60, p95: -60 });
    expect(result.probabilityFinalBelowZero).toBe(1);
    expect(result.maxDrawdownUnits.p50).toBe(60);
  });
});

describe("walk-forward", () => {
  it("is INSUFICIENTE when windows have too few evaluations", () => {
    const result = walkForward(items(["F", "U", "F", "W", "F"]), protocol);
    expect(result.verdict).toBe("INSUFICIENTE");
    expect(result.windows).toHaveLength(5);
  });

  it("is ESTAVEL only when every sufficient window is positive", () => {
    const good = walkForward(items(Array.from({ length: 400 }, () => "F")), protocol);
    expect(good.verdict).toBe("ESTAVEL");
    expect(good.sufficientWindows).toBe(5);

    const mixed = walkForward(items([...Array.from({ length: 320 }, () => "F" as const), ...Array.from({ length: 80 }, () => "U" as const)]), protocol);
    expect(mixed.verdict).toBe("INSTAVEL");
    expect(mixed.positiveWindows).toBe(4);
  });

  it("covers every decision exactly once", () => {
    const list = items(randomOutcomes(250, 0.5, 11));
    const total = walkForward(list, protocol).windows.reduce((sum, window) => sum + window.summary.decisions, 0);
    expect(total).toBe(250);
  });
});

describe("sensitivity", () => {
  const variants = (outcomes: ("F" | "U")[][]) =>
    M5_SENSITIVITY_VARIANTS.map((variant, index) => ({ variant, items: items(outcomes[index] ?? outcomes[0]) }));

  it("uses only the development partition", () => {
    const production = items([...Array.from({ length: 150 }, () => "F" as const), ...Array.from({ length: 150 }, () => "U" as const)], T0, 150);
    const result = sensitivity(production, variants([Array.from({ length: 150 }, () => "F")]), protocol);
    expect(result.rows[0]).toMatchObject({ id: "PRODUCTION", production: true });
    expect(result.rows[0].summary.evaluated).toBe(150);
    expect(result.rows[0].summary.rate).toBe(1);
  });

  it("flags a parameter peak when a neighbour is clearly worse", () => {
    const production = items(randomOutcomes(200, 0.62, 1));
    const neighbours = M5_SENSITIVITY_VARIANTS.map(() => randomOutcomes(200, 0.62, 1));
    neighbours[2] = randomOutcomes(200, 0.45, 2);
    const result = sensitivity(production, variants(neighbours), protocol);
    expect(result.verdict).toBe("PICO_SUSPEITO");
  });

  it("is ESTAVEL when the neighbours behave alike, INSUFICIENTE when small", () => {
    const outcomes = randomOutcomes(200, 0.62, 5);
    expect(sensitivity(items(outcomes), variants([outcomes]), protocol).verdict).toBe("ESTAVEL");
    const small = randomOutcomes(40, 0.62, 5);
    expect(sensitivity(items(small), variants([small]), protocol).verdict).toBe("INSUFICIENTE");
  });

  it("varies one approved threshold at a time", () => {
    for (const variant of M5_SENSITIVITY_VARIANTS) {
      const changed = Object.keys(M5_PRODUCTION_THRESHOLDS).filter(
        (key) => variant.thresholds[key as keyof typeof M5_PRODUCTION_THRESHOLDS] !== M5_PRODUCTION_THRESHOLDS[key as keyof typeof M5_PRODUCTION_THRESHOLDS],
      );
      expect(changed.length === 1 || variant.id.startsWith("RSI_")).toBe(true);
    }
  });
});

describe("strategy status", () => {
  const passing = {
    sourceKind: "REAL",
    qualityBlocked: false,
    qualityReasons: [],
    holdoutEvaluated: 700,
    minimumSample: 609,
    breakEvenConclusion: "SIGNIFICATIVO",
    walkForward: "ESTAVEL" as const,
    sensitivity: "ESTAVEL" as const,
    bootstrap: blockBootstrap(Array.from({ length: 100 }, () => 0.85), { seed: 1, iterations: 50 }),
  };

  it("never validates without real data or with poor quality", () => {
    expect(strategyStatus({ ...passing, sourceKind: null }).status).toBe("BLOQUEADA");
    expect(strategyStatus({ ...passing, sourceKind: "SYNTHETIC" }).status).toBe("BLOQUEADA");
    expect(strategyStatus({ ...passing, qualityBlocked: true, qualityReasons: ["gaps"] })).toEqual({ status: "BLOQUEADA", reasons: ["gaps"] });
  });

  it("treats an insufficient sample as INCONCLUSIVA, never positive", () => {
    expect(strategyStatus({ ...passing, holdoutEvaluated: 608 }).status).toBe("INCONCLUSIVA");
  });

  it("is VALIDADA only when every criterion passes, EXPERIMENTAL otherwise", () => {
    expect(strategyStatus(passing).status).toBe("VALIDADA");
    for (const change of [
      { breakEvenConclusion: "NAO_SIGNIFICATIVO" },
      { walkForward: "INSTAVEL" as const },
      { sensitivity: "PICO_SUSPEITO" as const },
      { bootstrap: blockBootstrap(Array.from({ length: 100 }, (_, i) => (i % 2 ? 0.85 : -1)), { seed: 1, iterations: 50 }) },
    ]) {
      const result = strategyStatus({ ...passing, ...change });
      expect(result.status).toBe("EXPERIMENTAL");
      expect(result.reasons.length).toBeGreaterThan(0);
    }
  });
});
