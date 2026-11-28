import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { AnalysisRecord, Evaluation, LifecycleState } from "../iq-gateway/signal-lifecycle";
import { transaction, type HistoryDatabase } from "./database";
import type { SqliteLifecycleStore } from "./sqlite-lifecycle-store";

/**
 * One-way, idempotent import of the A.5 lifecycle event log into SQLite (A.7).
 *
 * - The JSON-lines file is only read; it is never modified or deleted.
 * - The import is recorded with the file's SHA-256: the same content is never
 *   imported twice. A file that grew is imported again; analyses and events
 *   already present are skipped by the database constraints.
 * - Everything happens in one transaction: either the whole file is imported
 *   or nothing is.
 */

export type ImportResult = {
  sourcePath: string;
  sha256: string | null;
  status: "IMPORTED" | "ALREADY_IMPORTED" | "SOURCE_MISSING";
  lines: number;
  analysesImported: number;
  eventsImported: number;
  skipped: number;
};

type StoreEvent =
  | { type: "created"; record: AnalysisRecord }
  | { type: "transition"; analysisId: string; to: LifecycleState; at: string; reason: string; evaluation?: Evaluation };

/** Records written before A.7 have no methodology fields: explicit nulls. */
function withMethodologyFields(evaluation: Evaluation): Evaluation {
  return { ...evaluation, methodologyVersion: evaluation.methodologyVersion ?? null, dataSource: evaluation.dataSource ?? null };
}

export async function importLifecycleJsonl(
  db: HistoryDatabase,
  store: SqliteLifecycleStore,
  sourcePath: string,
): Promise<ImportResult> {
  let content: string;

  try {
    content = await readFile(sourcePath, "utf8");
  } catch {
    return { sourcePath, sha256: null, status: "SOURCE_MISSING", lines: 0, analysesImported: 0, eventsImported: 0, skipped: 0 };
  }

  const sha256 = createHash("sha256").update(content).digest("hex");
  const lines = content.split("\n").filter((line) => line.trim());
  const previous = db.prepare("SELECT * FROM imports WHERE sha256 = ?").get(sha256) as Record<string, unknown> | undefined;

  if (previous) {
    return {
      sourcePath,
      sha256,
      status: "ALREADY_IMPORTED",
      lines: lines.length,
      analysesImported: Number(previous.analyses_imported),
      eventsImported: Number(previous.events_imported),
      skipped: Number(previous.skipped),
    };
  }

  let analyses = 0;
  let events = 0;
  let skipped = 0;

  transaction(db, () => {
    for (const line of lines) {
      let event: StoreEvent;

      try {
        event = JSON.parse(line) as StoreEvent;
      } catch {
        skipped += 1;
        continue;
      }

      if (event.type === "created" && event.record?.analysisId) {
        const record = event.record;
        // Older records have no methodology fields: keep them explicit nulls.
        record.evaluation = withMethodologyFields(record.evaluation);
        const inserted = store.insertAnalysis(record, {
          reasons: [],
          indicators: null,
          indicatorQuality: null,
          contextM15: null,
          dataQuality: null,
          diagnostics: null,
          totalLatencyFromCloseMs: null,
          collectionLatencyMs: null,
          processingLatencyMs: null,
          attempts: null,
          dataSource: "migrated:lifecycle.jsonl",
          accountMode: "PRACTICE",
        });
        if (inserted) analyses += 1;
        else skipped += 1;
        continue;
      }

      if (event.type === "transition") {
        const current = db
          .prepare("SELECT state, evaluation_json, evaluated_at, invalid_reason FROM analysis_state WHERE analysis_id = ?")
          .get(event.analysisId) as Record<string, unknown> | undefined;

        if (!current || current.state === event.to) {
          skipped += 1;
          continue;
        }

        try {
          const previousEvaluation = JSON.parse(String(current.evaluation_json)) as Evaluation;
          const evaluation: Evaluation =
            event.evaluation ??
            ({
              ...previousEvaluation,
              status: event.to === "AWAITING_EVALUATION" ? "PENDING" : event.to === "EXPIRED" ? "EXCLUDED_LATE" : event.to === "INVALID" ? "EXCLUDED_INVALID" : previousEvaluation.status,
            } as Evaluation);
          store.appendTransition({
            analysisId: event.analysisId,
            from: current.state as LifecycleState,
            entry: { state: event.to, at: event.at, reason: event.reason },
            evaluation: withMethodologyFields(evaluation),
            evaluatedAt: event.to === "EVALUATED" ? event.at : ((current.evaluated_at as string | null) ?? null),
            invalidReason: event.to === "INVALID" ? event.reason : ((current.invalid_reason as string | null) ?? null),
          });
          events += 1;
        } catch {
          skipped += 1;
        }
        continue;
      }

      skipped += 1;
    }

    db.prepare(
      "INSERT INTO imports (source_path, sha256, lines, analyses_imported, events_imported, skipped, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(sourcePath, sha256, lines.length, analyses, events, skipped, new Date().toISOString());
  });

  return { sourcePath, sha256, status: "IMPORTED", lines: lines.length, analysesImported: analyses, eventsImported: events, skipped };
}
