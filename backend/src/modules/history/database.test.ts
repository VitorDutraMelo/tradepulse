import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  MigrationIntegrityError,
  migrate,
  openHistoryDatabase,
  schemaVersion,
  syncedFolderWarning,
  transaction,
} from "./database";
import { MIGRATIONS } from "./migrations";
import { SqliteLifecycleStore } from "./sqlite-lifecycle-store";
import { AnalysisLifecycleRegistry } from "../iq-gateway/signal-lifecycle";
import { input } from "./test-helpers";

function tempDb() {
  return path.join(mkdtempSync(path.join(os.tmpdir(), "tp-history-")), "history.sqlite");
}

describe("synchronised folder warning (review of A.7)", () => {
  it.each([
    ["C:\\Users\\owner\\OneDrive\\Documents\\GitHub\\tradepulse\\backend\\data\\history\\tradepulse.sqlite", "OneDrive"],
    ["C:\\Users\\x\\OneDrive - Empresa\\tp\\h.sqlite", "OneDrive - Empresa"],
    ["/home/x/Dropbox/tp/h.sqlite", "Dropbox"],
    ["/Users/x/Library/Mobile Documents/iCloud Drive/h.sqlite", "iCloud Drive"],
  ])("warns for %s", (location, folder) => {
    expect(syncedFolderWarning(location)).toContain(folder);
  });

  it.each([
    "C:\\Users\\owner\\AppData\\Local\\TradePulse\\tradepulse.sqlite",
    "/home/user/tradepulse/backend/data/history/tradepulse.sqlite",
    "C:\\data\\NotOneDriveRelated.sqlite",
  ])("stays silent for a local path %s", (location) => {
    expect(syncedFolderWarning(location)).toBeNull();
  });
});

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
    const next = MIGRATIONS.length + 1;
    const db = openHistoryDatabase(file, [...MIGRATIONS, { version: next, name: "extra", sql: "CREATE TABLE extra (x)" }]);
    expect(schemaVersion(db)).toBe(next);
  });
});

describe("upgrade of an existing v1 database (review of A.7)", () => {
  it("applies migration 2 on a v1 database with data, keeps the data and enforces the new triggers", () => {
    const file = tempDb();
    const v1 = openHistoryDatabase(file, MIGRATIONS.slice(0, 1));
    const store = new SqliteLifecycleStore(v1);
    const registry = new AnalysisLifecycleRegistry({ store });
    const { record } = registry.register(input());
    registry.refresh(Date.parse("2026-11-28T12:01:00Z"));
    store.recordAttempt(record.analysisId, "m", "SOURCE_ERROR", "x");
    expect(schemaVersion(v1)).toBe(1);
    v1.close();

    const upgraded = openHistoryDatabase(file);
    expect(schemaVersion(upgraded)).toBe(2);
    expect((upgraded.prepare("SELECT state FROM analysis_state").get() as any).state).toBe("AWAITING_EVALUATION");
    expect(() => upgraded.exec("DELETE FROM settlement_attempts")).toThrow(/append-only/);

    // The upgraded database keeps working through the normal path.
    const again = new AnalysisLifecycleRegistry({ store: new SqliteLifecycleStore(upgraded) });
    expect(again.register(input()).created).toBe(false);
  });
});

describe("audit integrity (migration 2)", () => {
  function seeded() {
    const db = openHistoryDatabase(":memory:");
    const store = new SqliteLifecycleStore(db);
    const { record } = new AnalysisLifecycleRegistry({ store }).register(input());
    store.recordAttempt(record.analysisId, "m", "SOURCE_ERROR", "x");
    return { db, record };
  }

  it("makes settlement attempts and imports append-only", () => {
    const { db } = seeded();
    db.exec("INSERT INTO imports VALUES ('p', 'h', 1, 1, 1, 0, 't')");

    expect(() => db.exec("UPDATE settlement_attempts SET result = 'SETTLED'")).toThrow(/append-only/);
    expect(() => db.exec("DELETE FROM settlement_attempts")).toThrow(/append-only/);
    expect(() => db.exec("UPDATE imports SET lines = 9")).toThrow(/append-only/);
    expect(() => db.exec("DELETE FROM imports")).toThrow(/append-only/);
  });

  it("refuses a forged or deleted current state", () => {
    const { db, record } = seeded();

    expect(() =>
      db.exec("UPDATE analysis_state SET state = 'EVALUATED', evaluation_status = 'THEORETICAL_RESULT'"),
    ).toThrow(/must follow a newer lifecycle event/);
    expect(() => db.exec("DELETE FROM analysis_state")).toThrow(/cannot be deleted/);
    expect(() =>
      db.prepare("INSERT INTO analysis_state VALUES (?, 'EVALUATED', 'THEORETICAL_RESULT', '{}', NULL, NULL, 999, 't')").run(record.analysisId),
    ).toThrow();
    expect((db.prepare("SELECT state FROM analysis_state").get() as any).state).toBe("CANDIDATE_PUBLISHED");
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
