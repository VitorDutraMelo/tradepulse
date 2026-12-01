/** SYNTHETIC/TEST fixtures for backtest tests only (never market data). */
import type { DatasetCandle } from "./dataset";

export const MINUTE = 60_000;
export const START = Date.parse("2026-11-30T00:00:00Z");

export function walk(count: number, intervalMs: number, seed = 1, start = START): DatasetCandle[] {
  let state = seed;
  let price = 1.27;
  const candles: DatasetCandle[] = [];
  for (let index = 0; index < count; index += 1) {
    state = (state * 1103515245 + 12345) % 2147483648;
    const open = price;
    price = Math.round((price + (state / 2147483648 - 0.5) * 0.001) * 1e6) / 1e6;
    candles.push({ openMs: start + index * intervalMs, open, high: Math.max(open, price) + 0.0001, low: Math.min(open, price) - 0.0001, close: price, volume: 0 });
  }
  return candles;
}

export function datasetFile(
  candles: readonly DatasetCandle[],
  manifest: Record<string, unknown> = {},
  extraLines: string[] = [],
): string {
  const header = {
    type: "manifest",
    schema: "tradepulse.backtest.dataset/1",
    sourceKind: "TEST",
    source: "test:fixture",
    symbol: "EURUSD-OTC",
    timeframe: "1m",
    accountMode: null,
    collectedAt: null,
    ...manifest,
  };
  return [
    JSON.stringify(header),
    ...candles.map((candle) =>
      JSON.stringify({ type: "candle", openTime: new Date(candle.openMs).toISOString(), open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: candle.volume }),
    ),
    ...extraLines,
  ].join("\n");
}
