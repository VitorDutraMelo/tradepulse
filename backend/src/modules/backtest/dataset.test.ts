import { describe, expect, it } from "vitest";

import { DatasetError, parseDataset } from "./dataset";
import { MINUTE, START, datasetFile, walk } from "./test-fixtures";

const candle = (minute: number, overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "candle", openTime: new Date(START + minute * MINUTE).toISOString(), open: 1.2, high: 1.3, low: 1.1, close: 1.25, volume: 0, ...overrides });

describe("dataset contract", () => {
  it("parses a valid file and gives a stable content hash", () => {
    const file = datasetFile(walk(10, MINUTE));
    const first = parseDataset(file);
    expect(first.candles).toHaveLength(10);
    expect(first.datasetId).toMatch(/^test:[0-9a-f]{64}$/);
    expect(parseDataset(file).datasetId).toBe(first.datasetId);
    expect(parseDataset(datasetFile(walk(10, MINUTE, 2))).datasetId).not.toBe(first.datasetId);
  });

  it("ties the identity to the provenance, not only to the prices", () => {
    const candles = walk(5, MINUTE);
    const test = parseDataset(datasetFile(candles));
    const synthetic = parseDataset(datasetFile(candles, { sourceKind: "SYNTHETIC", source: "synthetic:fixture@1" }));
    expect(synthetic.datasetId).toMatch(/^synthetic:/);
    expect(synthetic.datasetId.slice(10)).not.toBe(test.datasetId.slice(5));
  });

  it.each([
    [{ sourceKind: "REAL", source: "synthetic:x" }, /REAL data must come from source iq_option_demo/],
    [{ sourceKind: "REAL", source: "iq_option_demo", accountMode: "REAL", collectedAt: "2026-12-01T00:00:00Z" }, /accountMode PRACTICE/],
    [{ sourceKind: "REAL", source: "iq_option_demo", accountMode: "PRACTICE" }, /collectedAt/],
    [{ sourceKind: "SYNTHETIC", source: "iq_option_demo" }, /synthetic:<generator>/],
    [{ sourceKind: "TEST", source: "synthetic:x" }, /test:<name>/],
    [{ sourceKind: "OTHER" }, /sourceKind/],
    [{ symbol: "BTCUSD" }, /unsupported symbol/],
    [{ timeframe: "1h" }, /timeframe/],
    [{ schema: "x" }, /manifest/],
  ])("rejects inconsistent provenance %o", (manifest, message) => {
    expect(() => parseDataset(datasetFile(walk(3, MINUTE), manifest))).toThrow(message);
  });

  it("rejects invalid candles with reasons and never repairs them (same rules as Python)", () => {
    const file = [
      datasetFile([], {}),
      candle(0),
      candle(1, { openTime: new Date(START + MINUTE + 30_000).toISOString() }),
      candle(2, { high: 1.2 }),
      candle(3, { open: -1 }),
      candle(4, { close: "1.2" }),
      candle(5, { volume: -2 }),
      candle(6, { openTime: "2026-11-30T00:06:00" }),
      candle(7),
      candle(7),
      candle(8),
      candle(8, { close: 1.21 }),
      "not json",
    ].join("\n");
    const parsed = parseDataset(file);

    expect(parsed.candles.map((c) => (c.openMs - START) / MINUTE)).toEqual([0, 7]);
    expect(parsed.duplicatesIgnored).toBe(1);
    expect(parsed.rejected).toEqual({
      OPEN_TIME_NOT_ALIGNED: 1,
      OHLC_INCONSISTENT: 1,
      PRICE_NOT_POSITIVE: 1,
      PRICE_NOT_FINITE: 1,
      VOLUME_INVALID: 1,
      OPEN_TIME_NOT_UTC: 1,
      CONFLICTING_DUPLICATE: 2,
      LINE_NOT_JSON: 1,
    });
    expect(parsed.gaps).toEqual([{ previousOpenMs: START, nextOpenMs: START + 7 * MINUTE, missingCandles: 6 }]);
    expect(parsed.gapFraction).toBeCloseTo(6 / 8);
  });

  it("rejects candles not closed at collection time for real data", () => {
    const candles = walk(3, MINUTE);
    const collectedAt = new Date(candles[2].openMs + 30_000).toISOString();
    const parsed = parseDataset(datasetFile(candles, { sourceKind: "REAL", source: "iq_option_demo", accountMode: "PRACTICE", collectedAt }));
    expect(parsed.candles).toHaveLength(2);
    expect(parsed.rejected).toEqual({ NOT_CLOSED_AT_COLLECTION: 1 });
  });

  it("refuses an empty dataset", () => {
    expect(() => parseDataset("")).toThrow(DatasetError);
    expect(() => parseDataset(datasetFile([]))).toThrow(/no valid candle/);
  });
});
