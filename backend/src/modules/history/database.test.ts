import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MigrationIntegrityError, migrate, openHistoryDatabase, schemaVersion, transaction } from "./database";
import { MIGRATIONS } from "./migrations";
import { SqliteLifecycleStore } from "./sqlite-lifecycle-store";
import { AnalysisLifecycleRegistry } from "../iq-gateway/signal-lifecycle";
import { input } from "./test-helpers";

function tempDb() {
  return path.join(mkdtempSync(path.join(os.tmpdir(), "tp-history-")), "history.sqlite");
}

describe("migrations", () => {
  it("creates the schema once and is idempotent on reopen", () => {
    const file = tempDb();
    const first = openHistoryDatabase(file);
    expect(schemaVersion(first)).toBe(MIGRATIONS.length);
    first.close();

    const second = openHistoryDatabase(file);
    expect(migrate(second)).toEqual([]);
    const tables = second.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row: any) => row.name);
    expect(tables).toEqual(expect.arrayContaining(["analyses", "lifecycle_events", "analysis_state", "evaluations", "settlement_attempts", "analysis_corrections", "imports", "schema_migrations"]));
    expect((second.prepare("PRAGMA journal_mode").get() as any).journal_mode).toBe("wal");
    second.close();
  });

  it("refuses a migration that was edited after being applied", () => {
    const file = tempDb();
    openHistoryDatabase(file).close();
    const edited = [{ ...MIGRATIONS[0], sql: `${MIGRATIONS[0].sql}\n-- edited` }];
    expect(() => openHistoryDatabase(file, edited)).toThrow(MigrationIntegrityError);
  });

  it("refuses a database created by a newer backend", () => {
    const file = tempDb();
    openHistoryDatabase(file, [...MIGRATIONS, { version: 99, name: "future", sql: "CREATE TABLE future (x)" }]).close();
    expect(() => openHistoryDatabase(file)).toThrow(/unknown to this backend/);
  });

  it("applies a new migration on top of an existing database", () => {
    const file = tempDb();
    openHistoryDatabase(file).close();
    const db = openHistoryDatabase(file, [...MIGRATIONS, { version: 2, name: "extra", sql: "CREATE TABLE extra (x)" }]);
    expect(schemaVersion(db)).toBe(2);
  });
});

describe("immutability and transactions", () => {
  function seeded() {
    const db = openHistoryDatabase(":memory:");
    const store = new SqliteLifecycleStore(db);
    const registry = new AnalysisLifecycleRegistry({ store });
    const { record } = registry.register(input());
    return { db, store, registry, record };
  }

  it("rejects updates and deletes of published analyses and events", () => {
    const { db, record } = seeded();

    expect(() => db.prepare("UPDATE analyses SET direction = 'PUT' WHERE analysis_id = ?").run(record.analysisId)).toThrow(/immutable/);
    expect(() => db.prepare("DELETE FROM analyses").run()).toThrow(/cannot be deleted/);
    expect(() => db.prepare("UPDATE lifecycle_events SET reason = 'x'").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM lifecycle_events").run()).toThrow(/append-only/);
    expect((db.prepare("SELECT direction FROM analyses").get() as any).direction).toBe("CALL");
  });

  it("enforces PRACTICE, experimental and non-operational at the database level", () => {
    const { db } = seeded();
    const row = db.prepare("SELECT account_mode, experimental, operational FROM analyses").get() as any;
    expect(row).toEqual({ account_mode: "PRACTICE", experimental: 1, operational: 0 });
  });

  it("rolls back everything when a transaction fails half-way", () => {
    const { db, store } = seeded();
    const before = (db.prepare("SELECT COUNT(*) AS n FROM analyses").get() as any).n;

    expect(() =>
      transaction(db, () => {
        store.insertAnalysis(new AnalysisLifecycleRegistry().register(input({ symbol: "GBPUSD-OTC" })).record, null);
        throw new Error("simulated crash");
      }),
    ).toThrow("simulated crash");
    expect((db.prepare("SELECT COUNT(*) AS n FROM analyses").get() as any).n).toBe(before);
    expect(db.isTransaction).toBe(false);
  });

  it("keeps a correction separate from the original record", () => {
    const { db, store, record } = seeded();
    store.recordCorrection(record.analysisId, "observedQuote", 1.1002, null, "Quote belonged to another symbol in a test.");

    expect((db.prepare("SELECT observed_quote_price FROM analyses").get() as any).observed_quote_price).toBe(1.1002);
    expect(db.prepare("SELECT field, justification FROM analysis_corrections").all()).toHaveLength(1);
    expect(() => store.recordCorrection(record.analysisId, "x", 1, 2, "short")).toThrow();
  });
});
