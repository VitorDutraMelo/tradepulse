import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { MIGRATIONS, type Migration } from "./migrations";

/**
 * History database (A.7): SQLite built into Node (``node:sqlite``), so no
 * native module has to be compiled on Windows or Linux. One file, WAL
 * journal, foreign keys and a busy timeout for a second reader/writer.
 */

export type HistoryDatabase = DatabaseSync;

export class MigrationIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationIntegrityError";
  }
}

/**
 * SQLite must not live in a folder synchronised by a cloud client (OneDrive,
 * Dropbox, Google Drive, iCloud): the client can lock or upload the -wal and
 * -shm files half-written and corrupt the database. Returns a warning, or
 * null when the path looks local. The default path is not changed: the
 * owner sets HISTORY_DB_PATH (review of A.7).
 */
export function syncedFolderWarning(location: string): string | null {
  const match = /(^|[\\/])(OneDrive[^\\/]*|Dropbox|Google Drive|My Drive|iCloud Drive|iCloudDrive)([\\/]|$)/i.exec(location);

  if (!match) return null;

  return (
    `HISTORY_DB_PATH is inside a synchronised folder (${match[2]}). SQLite files there can be locked or ` +
    "corrupted by the sync client. Set HISTORY_DB_PATH to a local folder outside it, for example " +
    "%LOCALAPPDATA%\\TradePulse\\tradepulse.sqlite on Windows."
  );
}

export function migrationChecksum(migration: Migration): string {
  return createHash("sha256").update(migration.sql).digest("hex");
}

export function openHistoryDatabase(
  location: string,
  migrations: readonly Migration[] = MIGRATIONS,
): HistoryDatabase {
  if (location !== ":memory:") {
    mkdirSync(path.dirname(location), { recursive: true });
  }

  const db = new DatabaseSync(location);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");

  if (location !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
  }

  migrate(db, migrations);
  return db;
}

/** Applies pending migrations, each in its own transaction. */
export function migrate(db: HistoryDatabase, migrations: readonly Migration[] = MIGRATIONS): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const applied = new Map<number, { name: string; checksum: string }>();

  for (const row of db.prepare("SELECT version, name, checksum FROM schema_migrations").all() as {
    version: number;
    name: string;
    checksum: string;
  }[]) {
    applied.set(row.version, { name: row.name, checksum: row.checksum });
  }

  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const newlyApplied: number[] = [];

  for (const migration of sorted) {
    const checksum = migrationChecksum(migration);
    const existing = applied.get(migration.version);

    if (existing) {
      if (existing.checksum !== checksum) {
        throw new MigrationIntegrityError(
          `Migration ${migration.version} (${migration.name}) was changed after being applied.`,
        );
      }
      continue;
    }

    transaction(db, () => {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)").run(
        migration.version,
        migration.name,
        checksum,
        new Date().toISOString(),
      );
    });
    newlyApplied.push(migration.version);
  }

  const known = new Set(sorted.map((migration) => migration.version));

  for (const version of applied.keys()) {
    if (!known.has(version)) {
      throw new MigrationIntegrityError(
        `Database has migration ${version}, unknown to this backend version (newer database?).`,
      );
    }
  }

  return newlyApplied;
}

export function schemaVersion(db: HistoryDatabase): number {
  const row = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version: number | null };
  return row.version ?? 0;
}

/**
 * Runs ``work`` atomically. ``BEGIN IMMEDIATE`` takes the write lock up front,
 * so two processes never interleave writes; any error rolls back everything.
 * Nested calls join the outer transaction.
 */
export function transaction<T>(db: HistoryDatabase, work: () => T): T {
  if (db.isTransaction) {
    return work();
  }

  db.exec("BEGIN IMMEDIATE");

  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
