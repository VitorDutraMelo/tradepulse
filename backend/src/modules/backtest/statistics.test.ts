import { describe, expect, it } from "vitest";

import {
  binomialUpperTail,
  breakEven,
  holm,
  minimumSample,
  normalQuantile,
  seededRandom,
  twoProportionUpper,
} from "./statistics";

// Reference values computed with SciPy 1.18.1 (scipy.stats.binomtest,
// scipy.stats.norm) — an independent implementation.
describe("statistics against SciPy", () => {
  it.each([
    [7, 10, 0.5, 0.171875],
    [60, 100, 0.5, 0.028443966820490444],
    [340, 609, 0.5405405405405406, 0.20100694716995773],
    [0, 5, 0.5, 1],
    [5, 5, 0.5, 0.03125],
    [380, 609, 0.5405405405405406, 1.9148712311933884e-5],
    [31, 50, 0.5263157894736842, 0.11763263535303135],
  ])("binomial P(X >= %i | n=%i, p=%f)", (k, n, p, expected) => {
    expect(binomialUpperTail(k, n, p)).toBeCloseTo(expected, 10);
  });

  it.each([
    [0.95, 1.6448536269514722],
    [0.8, 0.8416212335729143],
    [0.975, 1.959963984540054],
    [0.5, 0],
    [0.01, -2.3263478740408408],
  ])("normal quantile %f", (q, expected) => {
    expect(normalQuantile(q)).toBeCloseTo(expected, 7);
  });

  it.each([
    [60, 100, 50, 100, 1.4213381090374024, 0.07760924484234205],
    [330, 600, 300, 600, 1.7342199390482416, 0.041439533221407886],
    [10, 20, 15, 20, -1.6329931618554523, 0.9487647825701253],
  ])("two proportions %i/%i vs %i/%i", (x1, n1, x2, n2, z, p) => {
    const result = twoProportionUpper(x1, n1, x2, n2)!;
    expect(result.z).toBeCloseTo(z, 10);
    expect(result.p).toBeCloseTo(p, 6);
  });
});

describe("protocol helpers", () => {
  it("adjusts with Holm step-down, keeping input order", () => {
    expect(holm([0.01, 0.04, 0.03, 0.005])).toEqual([0.03, 0.06, 0.06, 0.02]);
    expect(holm([0.6, 0.9])).toEqual([1, 1]);
  });

  it("computes break-even and the minimum sample of the proposal", () => {
    expect(breakEven(0.85)).toBeCloseTo(0.5405405, 6);
    expect(minimumSample(breakEven(0.85), 0.05, 0.05, 0.8)).toBe(609);
    expect(minimumSample(breakEven(0.8), 0.05, 0.05, 0.8)).toBe(604);
    expect(minimumSample(breakEven(0.9), 0.05, 0.05, 0.8)).toBe(613); // ceil(612.07)
  });

  it("rejects invalid inputs", () => {
    expect(() => binomialUpperTail(6, 5, 0.5)).toThrow();
    expect(() => breakEven(0)).toThrow();
    expect(twoProportionUpper(0, 0, 1, 2)).toBeNull();
  });

  it("produces a deterministic random sequence for a seed", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(seededRandom(43)()).not.toBe(seededRandom(42)());
  });
});
