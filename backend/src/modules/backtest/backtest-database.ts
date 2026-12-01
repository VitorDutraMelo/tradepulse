import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openHistoryDatabase, transaction, type HistoryDatabase } from "../history/database";
import { BACKTEST_MIGRATIONS } from "./migrations";
import type { ParsedDataset } from "./dataset";

export type BacktestDatabase = HistoryDatabase;

export class BacktestSeparationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BacktestSeparationError";
  }
}

/**
 * Opens the backtest database. Refuses the live history file (same path, or
 * a file that already holds history tables), so backtest data can never land
 * in the live history and vice versa (the history migrator also refuses this
 * file: its schema_migrations checksums differ).
 */
export function openBacktestDatabase(location: string, historyLocation: string | null = null): BacktestDatabase {
  if (location !== ":memory:") {
    if (historyLocation && path.resolve(location) === path.resolve(historyLocation)) {
      throw new BacktestSeparationError("BACKTEST_DB_PATH must differ from HISTORY_DB_PATH.");
    }

    if (existsSync(location)) {
      const probe = new DatabaseSync(location, { readOnly: true });
      try {
        const tables = (probe.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name);
        if (tables.includes("analyses") || tables.includes("lifecycle_events")) {
          throw new BacktestSeparationError("This file is a live history database; backtests use a separate file.");
        }
        if (tables.length > 0 && !tables.includes("backtest_marker")) {
          throw new BacktestSeparationError("This file is not a TradePulse backtest database.");
        }
      } finally {
        probe.close();
      }
    }
  }

  return openHistoryDatabase(location, BACKTEST_MIGRATIONS);
}

export type ImportResult = { datasetId: string; status: "IMPORTED" | "ALREADY_IMPORTED"; candles: number };

/** Idempotent by content hash; one transaction for the whole dataset. */
export function importDataset(db: BacktestDatabase, dataset: ParsedDataset, now: () => Date = () => new Date()): ImportResult {
  const existing = db.prepare("SELECT candle_count FROM datasets WHERE dataset_id = ?").get(dataset.datasetId) as { candle_count: number } | undefined;
  if (existing) return { datasetId: dataset.datasetId, status: "ALREADY_IMPORTED", candles: Number(existing.candle_count) };

  transaction(db, () => {
    const { manifest, candles } = dataset;
    db.prepare(
      `INSERT INTO datasets (dataset_id, source_kind, source, symbol, timeframe, first_open_time, last_open_time, candle_count,
         rejected_json, duplicates_ignored, gaps_json, gap_fraction, manifest_json, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      dataset.datasetId,
      manifest.sourceKind,
      manifest.source,
      manifest.symbol,
      manifest.timeframe,
      new Date(candles[0].openMs).toISOString(),
      new Date(candles[candles.length - 1].openMs).toISOString(),
      candles.length,
      JSON.stringify(dataset.rejected),
      dataset.duplicatesIgnored,
      JSON.stringify(dataset.gaps),
      dataset.gapFraction,
      JSON.stringify(manifest),
      now().toISOString(),
    );
    const insert = db.prepare("INSERT INTO candles (dataset_id, open_time_ms, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const candle of candles) {
      insert.run(dataset.datasetId, candle.openMs, candle.open, candle.high, candle.low, candle.close, candle.volume);
    }
  });

  return { datasetId: dataset.datasetId, status: "IMPORTED", candles: dataset.candles.length };
}

export type StoredDataset = {
  datasetId: string;
  sourceKind: "REAL" | "SYNTHETIC" | "TEST";
  source: string;
  symbol: string;
  timeframe: "1m" | "5m" | "15m";
  candleCount: number;
  gapFraction: number;
  gaps: unknown[];
  rejected: Record<string, number>;
  firstOpenTime: string;
  lastOpenTime: string;
};

export function getDataset(db: BacktestDatabase, datasetId: string): StoredDataset | null {
  const row = db.prepare("SELECT * FROM datasets WHERE dataset_id = ?").get(datasetId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    datasetId,
    sourceKind: row.source_kind as StoredDataset["sourceKind"],
    source: String(row.source),
    symbol: String(row.symbol),
    timeframe: row.timeframe as StoredDataset["timeframe"],
    candleCount: Number(row.candle_count),
    gapFraction: Number(row.gap_fraction),
    gaps: JSON.parse(String(row.gaps_json)),
    rejected: JSON.parse(String(row.rejected_json)),
    firstOpenTime: String(row.first_open_time),
    lastOpenTime: String(row.last_open_time),
  };
}

export function datasetCandles(db: BacktestDatabase, datasetId: string) {
  return (
    db.prepare("SELECT open_time_ms, open, high, low, close, volume FROM candles WHERE dataset_id = ? ORDER BY open_time_ms").all(datasetId) as Record<string, number>[]
  ).map((row) => ({ openMs: Number(row.open_time_ms), open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume }));
}
