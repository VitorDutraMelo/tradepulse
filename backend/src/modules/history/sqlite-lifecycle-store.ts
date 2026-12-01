import type {
  AnalysisDetails,
  AnalysisRecord,
  LifecycleStore,
  TransitionChange,
} from "../iq-gateway/signal-lifecycle";
import { ConcurrentChangeError, TERMINAL_STATES } from "../iq-gateway/signal-lifecycle";
import { transaction, type HistoryDatabase } from "./database";

/**
 * SQLite implementation of the lifecycle store (A.7).
 *
 * - ``analyses`` keeps the record as first published (immutable by trigger).
 * - ``lifecycle_events`` is the append-only audit trail; ``analysis_state`` is
 *   its projection, written in the same transaction.
 * - ``evaluations`` holds at most one evaluation per analysis and methodology.
 */

function json(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function parse<T>(value: unknown): T | null {
  return typeof value === "string" ? (JSON.parse(value) as T) : null;
}

export class SqliteLifecycleStore implements LifecycleStore {
  constructor(
    private readonly db: HistoryDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  insertAnalysis(record: AnalysisRecord, details: AnalysisDetails | null): boolean {
    return transaction(this.db, () => {
      const inserted = this.db
        .prepare(
          `INSERT OR IGNORE INTO analyses (
            analysis_id, strategy_id, strategy_version, symbol, timeframe, candle_id,
            candle_open_time, candle_close_time, direction, initial_state, wait_category,
            failed_conditions, reasons, indicators, indicator_quality, ema200_convergence,
            context_m15, data_quality, diagnostics, data_received_at, analysis_started_at,
            analysis_completed_at, published_at, theoretical_entry_time, theoretical_reference_price,
            observed_quote_price, observed_quote_source_time, theoretical_expiration_time,
            publication_delay_ms, tolerance_ms, timeliness, total_latency_ms, collection_latency_ms,
            processing_latency_ms, attempts, invalid_reason, data_source, account_mode,
            experimental, operational, record_json, recorded_at
          ) VALUES (${new Array(42).fill("?").join(", ")})`,
        )
        .run(
          record.analysisId,
          record.strategyId,
          record.strategyVersion,
          record.symbol,
          record.timeframe,
          record.candleId,
          record.timeline.candleOpenTime,
          record.timeline.candleCloseTime,
          record.direction,
          record.state,
          record.waitCategory,
          JSON.stringify(record.failedConditions),
          JSON.stringify(details?.reasons ?? []),
          json(details?.indicators),
          json(details?.indicatorQuality),
          typeof details?.indicatorQuality?.ema200Convergence === "string"
            ? (details.indicatorQuality.ema200Convergence as string)
            : null,
          json(details?.contextM15),
          json(details?.dataQuality),
          json(details?.diagnostics),
          record.timeline.dataReceivedAt,
          record.timeline.analysisStartedAt,
          record.timeline.analysisCompletedAt,
          record.timeline.publishedAt,
          record.timeline.theoreticalEntryTime,
          record.prices.theoreticalReferencePrice,
          record.prices.observedQuoteAtPublication?.price ?? null,
          record.prices.observedQuoteAtPublication?.sourceTimestamp ?? null,
          record.timeline.theoreticalExpirationTime,
          record.timeliness.publicationDelayMs,
          record.timeliness.toleranceMs,
          record.timeliness.timeliness,
          details?.totalLatencyFromCloseMs ?? null,
          details?.collectionLatencyMs ?? null,
          details?.processingLatencyMs ?? null,
          details?.attempts ?? null,
          record.invalidReason,
          details?.dataSource ?? "unknown",
          "PRACTICE",
          1,
          0,
          JSON.stringify(record),
          new Date(this.now()).toISOString(),
        );

      if (Number(inserted.changes) === 0) {
        return false;
      }

      const first = record.history[0];
      const event = this.db
        .prepare(
          "INSERT INTO lifecycle_events (analysis_id, from_state, to_state, at, reason, recorded_at) VALUES (?, NULL, ?, ?, ?, ?)",
        )
        .run(record.analysisId, first.state, first.at, first.reason, new Date(this.now()).toISOString());

      this.db
        .prepare(
          `INSERT INTO analysis_state (analysis_id, state, evaluation_status, evaluation_json, evaluated_at, invalid_reason, last_event_seq, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.analysisId,
          record.state,
          record.evaluation.status,
          JSON.stringify(record.evaluation),
          record.timeline.evaluatedAt,
          record.invalidReason,
          Number(event.lastInsertRowid),
          new Date(this.now()).toISOString(),
        );

      return true;
    });
  }

  appendTransition(change: TransitionChange): void {
    transaction(this.db, () => {
      const current = this.db
        .prepare("SELECT state FROM analysis_state WHERE analysis_id = ?")
        .get(change.analysisId) as { state: string } | undefined;

      // Optimistic check: another writer may already have moved this record.
      if (!current || current.state !== change.from) {
        throw new ConcurrentChangeError(
          `Concurrent change on ${change.analysisId}: expected ${change.from}, found ${current?.state ?? "nothing"}.`,
        );
      }

      const recordedAt = new Date(this.now()).toISOString();
      const event = this.db
        .prepare(
          "INSERT INTO lifecycle_events (analysis_id, from_state, to_state, at, reason, recorded_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(change.analysisId, change.from, change.entry.state, change.entry.at, change.entry.reason, recordedAt);

      this.db
        .prepare(
          `UPDATE analysis_state SET state = ?, evaluation_status = ?, evaluation_json = ?, evaluated_at = ?,
             invalid_reason = ?, last_event_seq = ?, updated_at = ? WHERE analysis_id = ?`,
        )
        .run(
          change.entry.state,
          change.evaluation.status,
          JSON.stringify(change.evaluation),
          change.evaluatedAt,
          change.invalidReason,
          Number(event.lastInsertRowid),
          recordedAt,
          change.analysisId,
        );

      const evaluation = change.evaluation;

      if (change.entry.state === "EVALUATED") {
        this.db
          .prepare(
            `INSERT INTO evaluations (analysis_id, methodology_version, status, outcome, reference_price, settlement_price,
               settlement_candle_id, settlement_candle_close_time, included_in_statistics, unavailable_reason, data_source,
               evaluated_at, recorded_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            change.analysisId,
            evaluation.methodologyVersion ?? "unspecified",
            evaluation.status,
            evaluation.theoretical?.outcome ?? null,
            evaluation.theoretical?.referencePrice ?? null,
            evaluation.theoretical?.settlementPrice ?? null,
            evaluation.theoretical?.settlementCandleId ?? null,
            evaluation.theoretical?.settlementCandleCloseTime ?? null,
            evaluation.includedInExperimentalStatistics ? 1 : 0,
            evaluation.unavailableReason,
            evaluation.dataSource,
            change.evaluatedAt ?? change.entry.at,
            recordedAt,
          );
      }
    });
  }

  getAnalysis(analysisId: string): AnalysisRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.record_json, s.state, s.evaluation_json, s.evaluated_at, s.invalid_reason
           FROM analyses a JOIN analysis_state s USING (analysis_id) WHERE a.analysis_id = ?`,
      )
      .get(analysisId) as Record<string, unknown> | undefined;

    return row ? this.rebuild(row) : null;
  }

  loadActive(limit: number): AnalysisRecord[] {
    const terminal = [...TERMINAL_STATES].map((state) => `'${state}'`).join(", ");
    const rows = this.db
      .prepare(
        `SELECT a.record_json, s.state, s.evaluation_json, s.evaluated_at, s.invalid_reason
           FROM analyses a JOIN analysis_state s USING (analysis_id)
          WHERE s.state NOT IN (${terminal})
         UNION
         SELECT * FROM (
           SELECT a.record_json, s.state, s.evaluation_json, s.evaluated_at, s.invalid_reason
             FROM analyses a JOIN analysis_state s USING (analysis_id)
            ORDER BY a.candle_close_time DESC LIMIT ?
         )`,
      )
      .all(limit) as Record<string, unknown>[];

    return rows.map((row) => this.rebuild(row));
  }

  /** First-published record + its events + current evaluation. */
  private rebuild(row: Record<string, unknown>): AnalysisRecord {
    const record = parse<AnalysisRecord>(row.record_json)!;
    const events = this.db
      .prepare("SELECT to_state, at, reason FROM lifecycle_events WHERE analysis_id = ? ORDER BY seq")
      .all(record.analysisId) as { to_state: AnalysisRecord["state"]; at: string; reason: string }[];

    record.state = row.state as AnalysisRecord["state"];
    record.history = events.map((event) => ({ state: event.to_state, at: event.at, reason: event.reason }));
    record.evaluation = parse<AnalysisRecord["evaluation"]>(row.evaluation_json)!;
    record.timeline.evaluatedAt = (row.evaluated_at as string | null) ?? null;
    record.invalidReason = (row.invalid_reason as string | null) ?? null;
    return record;
  }

  // ------------------------------------------------------------- settlement log

  recordAttempt(analysisId: string, methodologyVersion: string, result: string, detail: string | null): void {
    this.db
      .prepare(
        "INSERT INTO settlement_attempts (analysis_id, methodology_version, attempted_at, result, detail) VALUES (?, ?, ?, ?, ?)",
      )
      .run(analysisId, methodologyVersion, new Date(this.now()).toISOString(), result, detail);
  }

  attemptCount(analysisId: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS n FROM settlement_attempts WHERE analysis_id = ?")
      .get(analysisId) as { n: number };
    return Number(row.n);
  }

  /** Exceptional correction: the original row is untouched. */
  recordCorrection(analysisId: string, field: string, originalValue: unknown, correctedValue: unknown, justification: string): void {
    this.db
      .prepare(
        "INSERT INTO analysis_corrections (analysis_id, field, original_value, corrected_value, justification, corrected_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(analysisId, field, json(originalValue), json(correctedValue), justification, new Date(this.now()).toISOString());
  }
}
