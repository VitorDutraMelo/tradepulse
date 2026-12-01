import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { openHistoryDatabase, MigrationIntegrityError } from "../history/database";
import { BacktestSeparationError, datasetCandles, getDataset, importDataset, openBacktestDatabase } from "./backtest-database";
import { parseDataset } from "./dataset";
import { MINUTE, datasetFile, walk } from "./test-fixtures";

const tempFile = (name: string) => path.join(mkdtempSync(path.join(os.tmpdir(), "tp-bt-")), name);

describe("backtest database separation", () => {
  it("refuses the history database path and a history database file", () => {
    const history = tempFile("history.sqlite");
    openHistoryDatabase(history).close();

    expect(() => openBacktestDatabase(history, history)).toThrow(BacktestSeparationError);
    expect(() => openBacktestDatabase(history, null)).toThrow(/live history database/);
  });

  it("the history migrator refuses a backtest file", () => {
    const file = tempFile("backtest.sqlite");
    openBacktestDatabase(file).close();
    expect(() => openHistoryDatabase(file)).toThrow(MigrationIntegrityError);
  });

  it("has no history table and carries its own marker", () => {
    const db = openBacktestDatabase(":memory:");
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name);
    expect(tables).toEqual(expect.arrayContaining(["backtest_marker", "datasets", "candles", "runs", "run_decisions"]));
    expect(tables).not.toContain("analyses");
    expect(tables).not.toContain("lifecycle_events");
  });
});

describe("dataset import", () => {
  it("is idempotent and immutable", () => {
    const db = openBacktestDatabase(":memory:");
    const dataset = parseDataset(datasetFile(walk(20, MINUTE)));

    expect(importDataset(db, dataset).status).toBe("IMPORTED");
    expect(importDataset(db, dataset)).toMatchObject({ status: "ALREADY_IMPORTED", candles: 20 });
    expect(datasetCandles(db, dataset.datasetId)).toHaveLength(20);
    expect(getDataset(db, dataset.datasetId)).toMatchObject({ sourceKind: "TEST", source: "test:fixture", candleCount: 20 });

    expect(() => db.exec("UPDATE candles SET close = 9")).toThrow(/immutable/);
    expect(() => db.exec("DELETE FROM datasets")).toThrow(/immutable/);
    expect(() => db.exec("UPDATE datasets SET source_kind = 'REAL'")).toThrow(/immutable/);
  });

  it("enforces provenance consistency at the database level too", () => {
    const db = openBacktestDatabase(":memory:");
    expect(() =>
      db.exec(
        "INSERT INTO datasets VALUES ('x', 'REAL', 'synthetic:y', 'EURUSD-OTC', '1m', 'a', 'b', 0, '{}', 0, '[]', 0, '{}', 'now')",
      ),
    ).toThrow();
    expect(() =>
      db.exec(
        "INSERT INTO datasets VALUES ('x', 'SYNTHETIC', 'iq_option_demo', 'EURUSD-OTC', '1m', 'a', 'b', 0, '{}', 0, '[]', 0, '{}', 'now')",
      ),
    ).toThrow();
  });
});
