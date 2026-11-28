import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisLifecycleRegistry } from "../iq-gateway/signal-lifecycle";
import { openHistoryDatabase } from "./database";
import { importLifecycleJsonl } from "./jsonl-import";
import { SqliteLifecycleStore } from "./sqlite-lifecycle-store";
import { CLOSE, MINUTE, input, waitInput } from "./test-helpers";

/** Writes an A.5-style JSON-lines log (in-memory registry with storePath). */
async function legacyLog() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tp-import-"));
  const storePath = path.join(directory, "lifecycle.jsonl");
  const registry = new AnalysisLifecycleRegistry({ storePath });
  registry.register(input());
  registry.register(input({ symbol: "GBPUSD-OTC", publishedAtMs: CLOSE + 40_000 }));
  registry.register(waitInput("DATA", ["M1_HISTORY_TOO_SHORT"], { symbol: "USDJPY-OTC" }));
  registry.refresh(CLOSE + MINUTE);
  await registry.flush();
  return storePath;
}

function target() {
  const db = openHistoryDatabase(":memory:");
  return { db, store: new SqliteLifecycleStore(db) };
}

const sha = async (file: string) => createHash("sha256").update(await readFile(file)).digest("hex");

describe("A.5 JSON-lines import", () => {
  it("imports analyses and transitions and leaves the file untouched", async () => {
    const file = await legacyLog();
    const before = await sha(file);
    const { db, store } = target();
    const result = await importLifecycleJsonl(db, store, file);

    expect(result).toMatchObject({ status: "IMPORTED", lines: 5, analysesImported: 3, eventsImported: 2, skipped: 0 });
    expect(await sha(file)).toBe(before);
    expect(db.prepare("SELECT state FROM analysis_state ORDER BY state").all().map((row: any) => row.state)).toEqual([
      "AWAITING_EVALUATION",
      "EXPIRED",
      "WAIT_DATA_INSUFFICIENT",
    ]);
    expect((db.prepare("SELECT DISTINCT data_source FROM analyses").get() as any).data_source).toBe("migrated:lifecycle.jsonl");
  });

  it("is idempotent and verifiable by content hash", async () => {
    const file = await legacyLog();
    const { db, store } = target();
    await importLifecycleJsonl(db, store, file);
    const again = await importLifecycleJsonl(db, store, file);

    expect(again.status).toBe("ALREADY_IMPORTED");
    expect(again.sha256).toBe(await sha(file));
    expect((db.prepare("SELECT COUNT(*) AS n FROM analyses").get() as any).n).toBe(3);
    expect((db.prepare("SELECT COUNT(*) AS n FROM lifecycle_events").get() as any).n).toBe(5);
  });

  it("imports only what is new when the file grew, and skips malformed lines", async () => {
    const file = await legacyLog();
    const { db, store } = target();
    await importLifecycleJsonl(db, store, file);
    await writeFile(file, `${await readFile(file, "utf8")}not json\n`);
    const grown = await importLifecycleJsonl(db, store, file);

    expect(grown).toMatchObject({ status: "IMPORTED", analysesImported: 0, eventsImported: 0 });
    expect(grown.skipped).toBe(6);
    expect((db.prepare("SELECT COUNT(*) AS n FROM analyses").get() as any).n).toBe(3);
  });

  it("does not duplicate analyses already recorded live", async () => {
    const file = await legacyLog();
    const { db, store } = target();
    new AnalysisLifecycleRegistry({ store }).register(input());
    const result = await importLifecycleJsonl(db, store, file);

    expect(result.analysesImported).toBe(2);
    expect((db.prepare("SELECT COUNT(*) AS n FROM analyses").get() as any).n).toBe(3);
  });

  it("reports a missing source without failing", async () => {
    const { db, store } = target();
    expect((await importLifecycleJsonl(db, store, path.join(os.tmpdir(), "nope.jsonl"))).status).toBe("SOURCE_MISSING");
  });
});
