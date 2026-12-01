import { createHash } from "node:crypto";

import { candleId } from "../iq-gateway/timeframes";

/**
 * Candle dataset contract (A.8.1): "tradepulse.backtest.dataset/1".
 *
 * File = JSON Lines. Line 1 is the manifest, every other line one candle:
 *   {"type":"manifest","schema":"tradepulse.backtest.dataset/1","sourceKind":"SYNTHETIC",
 *    "source":"synthetic:random-walk@1","symbol":"GBPUSD-OTC","timeframe":"5m", ...}
 *   {"type":"candle","openTime":"2026-11-30T11:55:00Z","open":1.2,"high":1.3,"low":1.1,"close":1.25,"volume":0}
 *
 * Provenance is mandatory and cannot change after import:
 *   REAL      ⇔ source "iq_option_demo", accountMode "PRACTICE", collectedAt set
 *   SYNTHETIC ⇔ source "synthetic:<generator>"
 *   TEST      ⇔ source "test:<name>"
 * Invalid candles are rejected and counted, never repaired; gaps are listed, never filled.
 */

export const DATASET_SCHEMA = "tradepulse.backtest.dataset/1";
export const TIMEFRAME_MS = { "1m": 60_000, "5m": 300_000, "15m": 900_000 } as const;
export type DatasetTimeframe = keyof typeof TIMEFRAME_MS;
export type SourceKind = "REAL" | "SYNTHETIC" | "TEST";
export const SUPPORTED_SYMBOLS = [
  "EURUSD-OTC",
  "GBPUSD-OTC",
  "USDJPY-OTC",
  "EURJPY-OTC",
  "EURGBP-OTC",
  "AUDUSD-OTC",
  "USDCAD-OTC",
  "AUDCAD-OTC",
] as const;

export type DatasetCandle = {
  openMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type DatasetManifest = {
  schema: typeof DATASET_SCHEMA;
  sourceKind: SourceKind;
  source: string;
  symbol: string;
  timeframe: DatasetTimeframe;
  accountMode: "PRACTICE" | null;
  collectedAt: string | null;
  [key: string]: unknown;
};

export type ParsedDataset = {
  manifest: DatasetManifest;
  candles: DatasetCandle[];
  rejected: Record<string, number>;
  duplicatesIgnored: number;
  datasetId: string;
  gaps: { previousOpenMs: number; nextOpenMs: number; missingCandles: number }[];
  /** Fraction of the covered interval that is missing (0..1). */
  gapFraction: number;
};

export class DatasetError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DatasetError";
  }
}

function validateManifest(raw: Record<string, unknown>): DatasetManifest {
  const fail = (message: string) => {
    throw new DatasetError("DATASET_MANIFEST_INVALID", message);
  };

  if (raw.type !== "manifest" || raw.schema !== DATASET_SCHEMA) fail(`first line must be a ${DATASET_SCHEMA} manifest`);
  if (!SUPPORTED_SYMBOLS.includes(raw.symbol as (typeof SUPPORTED_SYMBOLS)[number])) fail("unsupported symbol");
  if (!(String(raw.timeframe) in TIMEFRAME_MS)) fail("timeframe must be 1m, 5m or 15m");

  const kind = raw.sourceKind;
  const source = typeof raw.source === "string" ? raw.source : "";

  if (kind === "REAL") {
    if (source !== "iq_option_demo") fail("REAL data must come from source iq_option_demo (IQ Option PRACTICE)");
    if (raw.accountMode !== "PRACTICE") fail("REAL data must declare accountMode PRACTICE");
    if (typeof raw.collectedAt !== "string" || !Number.isFinite(Date.parse(raw.collectedAt))) fail("REAL data needs collectedAt");
  } else if (kind === "SYNTHETIC") {
    if (!/^synthetic:[\w.@-]+$/.test(source)) fail("SYNTHETIC data must use a synthetic:<generator> source");
  } else if (kind === "TEST") {
    if (!/^test:[\w.@-]+$/.test(source)) fail("TEST data must use a test:<name> source");
  } else {
    fail("sourceKind must be REAL, SYNTHETIC or TEST");
  }

  return raw as unknown as DatasetManifest;
}

function validateCandle(raw: Record<string, unknown>, interval: number, collectedAtMs: number | null): DatasetCandle | string {
  if (raw.type !== "candle") return "NOT_A_CANDLE";
  if (typeof raw.openTime !== "string" || !/(Z|[+-]\d\d:\d\d)$/.test(raw.openTime)) return "OPEN_TIME_NOT_UTC";
  const openMs = Date.parse(raw.openTime);
  if (!Number.isFinite(openMs)) return "OPEN_TIME_INVALID";
  if (openMs % interval !== 0) return "OPEN_TIME_NOT_ALIGNED";

  const prices = [raw.open, raw.high, raw.low, raw.close];
  if (prices.some((value) => typeof value !== "number" || !Number.isFinite(value))) return "PRICE_NOT_FINITE";
  const [open, high, low, close] = prices as number[];
  if (prices.some((value) => (value as number) <= 0)) return "PRICE_NOT_POSITIVE";
  if (!(low <= Math.min(open, close) && Math.max(open, close) <= high)) return "OHLC_INCONSISTENT";

  const volume = raw.volume ?? 0;
  if (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0) return "VOLUME_INVALID";
  if (collectedAtMs !== null && openMs + interval > collectedAtMs) return "NOT_CLOSED_AT_COLLECTION";

  return { openMs, open, high, low, close, volume };
}

/** Same rules as quant-engine/app/backtest/candles.py (both are tested). */
export function parseDataset(content: string): ParsedDataset {
  const lines = content.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) throw new DatasetError("DATASET_EMPTY", "dataset file is empty");

  let header: Record<string, unknown>;
  try {
    header = JSON.parse(lines[0]) as Record<string, unknown>;
  } catch {
    throw new DatasetError("DATASET_MANIFEST_INVALID", "first line is not JSON");
  }

  const manifest = validateManifest(header);
  const interval = TIMEFRAME_MS[manifest.timeframe];
  const collectedAtMs = manifest.collectedAt ? Date.parse(manifest.collectedAt) : null;
  const rejected: Record<string, number> = {};
  const reject = (reason: string, count = 1) => (rejected[reason] = (rejected[reason] ?? 0) + count);
  const byOpen = new Map<number, DatasetCandle>();
  const conflicting = new Set<number>();
  let duplicates = 0;

  for (const line of lines.slice(1)) {
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(line) as Record<string, unknown>;
    } catch {
      reject("LINE_NOT_JSON");
      continue;
    }

    const candle = validateCandle(raw, interval, collectedAtMs);
    if (typeof candle === "string") {
      reject(candle);
      continue;
    }

    const existing = byOpen.get(candle.openMs);
    if (!existing) byOpen.set(candle.openMs, candle);
    else if (JSON.stringify(existing) === JSON.stringify(candle)) duplicates += 1;
    else conflicting.add(candle.openMs);
  }

  for (const openMs of conflicting) {
    byOpen.delete(openMs);
    reject("CONFLICTING_DUPLICATE", 2);
  }

  const candles = [...byOpen.values()].sort((a, b) => a.openMs - b.openMs);
  if (candles.length === 0) throw new DatasetError("DATASET_NO_VALID_CANDLES", "no valid candle in the dataset");

  const gaps = [];
  for (let index = 1; index < candles.length; index += 1) {
    const missing = (candles[index].openMs - candles[index - 1].openMs) / interval - 1;
    if (missing > 0) gaps.push({ previousOpenMs: candles[index - 1].openMs, nextOpenMs: candles[index].openMs, missingCandles: missing });
  }
  const slots = (candles[candles.length - 1].openMs - candles[0].openMs) / interval + 1;
  const missingTotal = gaps.reduce((sum, gap) => sum + gap.missingCandles, 0);

  return {
    manifest,
    candles,
    rejected,
    duplicatesIgnored: duplicates,
    datasetId: datasetHash(manifest, candles),
    gaps,
    gapFraction: missingTotal / slots,
  };
}

/** Immutable identity: provenance + symbol + timeframe + canonical candles. */
export function datasetHash(manifest: Pick<DatasetManifest, "sourceKind" | "source" | "symbol" | "timeframe">, candles: readonly DatasetCandle[]): string {
  const hash = createHash("sha256");
  hash.update(`${DATASET_SCHEMA}\n${manifest.sourceKind}\n${manifest.source}\n${manifest.symbol}\n${manifest.timeframe}\n`);
  for (const candle of candles) {
    hash.update(`${candle.openMs},${candle.open},${candle.high},${candle.low},${candle.close},${candle.volume}\n`);
  }
  return `${manifest.sourceKind === "REAL" ? "ds" : manifest.sourceKind === "SYNTHETIC" ? "synthetic" : "test"}:${hash.digest("hex")}`;
}

export function toCandleRecord(candle: DatasetCandle): Record<string, unknown> {
  return {
    openTime: new Date(candle.openMs).toISOString(),
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
  };
}

export function datasetCandleId(symbol: string, timeframe: DatasetTimeframe, openMs: number): string {
  return candleId(symbol, timeframe as never, openMs);
}
