import { EXPERIMENTAL_METHODOLOGY } from "../iq-gateway/evaluation-methodology";
import { schemaVersion, type HistoryDatabase } from "./database";

/**
 * Read-only queries over the history database (A.7). Descriptive numbers
 * only: nothing here is a statistical validation of a strategy.
 */

export const EXPORT_FORMAT_VERSION = 1;
export const MAX_PAGE_SIZE = 200;
export const MAX_EXPORT_ROWS = 50_000;

export type HistoryFilter = {
  symbol?: string;
  timeframe?: string;
  strategyId?: string;
  strategyVersion?: string;
  /** Inclusive, on the reference candle close time (ISO). */
  from?: string;
  /** Exclusive, on the reference candle close time (ISO). */
  to?: string;
  direction?: "CALL" | "PUT" | "WAIT";
  state?: string;
  /** FAVORABLE | UNFAVORABLE | DRAW (theoretical) or an evaluation status. */
  result?: string;
  waitCategory?: string;
  failedCondition?: string;
  dataSource?: string;
  methodologyVersion?: string;
};

const OUTCOMES = new Set(["FAVORABLE", "UNFAVORABLE", "DRAW"]);

function where(filter: HistoryFilter): { sql: string; params: (string | number)[] } {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  const add = (clause: string, value: string | number) => {
    clauses.push(clause);
    params.push(value);
  };

  if (filter.symbol) add("a.symbol = ?", filter.symbol);
  if (filter.timeframe) add("a.timeframe = ?", filter.timeframe);
  if (filter.strategyId) add("a.strategy_id = ?", filter.strategyId);
  if (filter.strategyVersion) add("a.strategy_version = ?", filter.strategyVersion);
  if (filter.from) add("a.candle_close_time >= ?", new Date(filter.from).toISOString());
  if (filter.to) add("a.candle_close_time < ?", new Date(filter.to).toISOString());
  if (filter.direction) add("a.direction = ?", filter.direction);
  if (filter.state) add("s.state = ?", filter.state);
  if (filter.waitCategory) add("a.wait_category = ?", filter.waitCategory);
  if (filter.failedCondition) {
    add("EXISTS (SELECT 1 FROM json_each(a.failed_conditions) j WHERE j.value = ?)", filter.failedCondition);
  }
  if (filter.dataSource) add("a.data_source = ?", filter.dataSource);
  if (filter.methodologyVersion) add("e.methodology_version = ?", filter.methodologyVersion);
  if (filter.result) {
    if (OUTCOMES.has(filter.result)) add("e.outcome = ?", filter.result);
    else add("s.evaluation_status = ?", filter.result);
  }

  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

/** Evaluations are joined on the requested methodology (default: current). */
function evaluationJoin(filter: HistoryFilter): { sql: string; params: string[] } {
  return {
    sql: "LEFT JOIN evaluations e ON e.analysis_id = a.analysis_id AND e.methodology_version = ?",
    params: [filter.methodologyVersion ?? EXPERIMENTAL_METHODOLOGY.version],
  };
}

const SUMMARY_COLUMNS = `
  a.analysis_id, a.strategy_id, a.strategy_version, a.symbol, a.timeframe, a.candle_id,
  a.candle_open_time, a.candle_close_time, a.published_at, a.direction, s.state, a.wait_category,
  a.failed_conditions, a.reasons, a.theoretical_reference_price, a.observed_quote_price,
  a.theoretical_entry_time, a.theoretical_expiration_time, a.publication_delay_ms, a.tolerance_ms,
  a.timeliness, a.total_latency_ms, a.collection_latency_ms, a.processing_latency_ms,
  a.ema200_convergence, a.data_source, s.evaluation_status, e.outcome, e.methodology_version,
  e.settlement_price, e.settlement_candle_id, e.evaluated_at, e.included_in_statistics`;

export type HistoryItem = ReturnType<typeof toItem>;

function toItem(row: Record<string, unknown>) {
  const reasons = JSON.parse(String(row.reasons ?? "[]")) as string[];

  return {
    analysisId: row.analysis_id as string,
    strategyId: row.strategy_id as string,
    strategyVersion: row.strategy_version as string,
    symbol: row.symbol as string,
    timeframe: row.timeframe as string,
    candleId: row.candle_id as string,
    candleOpenTime: row.candle_open_time as string,
    candleCloseTime: row.candle_close_time as string,
    publishedAt: row.published_at as string,
    direction: row.direction as "CALL" | "PUT" | "WAIT",
    state: row.state as string,
    waitCategory: (row.wait_category as string | null) ?? null,
    failedConditions: JSON.parse(String(row.failed_conditions ?? "[]")) as string[],
    reason: reasons[0] ?? null,
    theoreticalReferencePrice: (row.theoretical_reference_price as number | null) ?? null,
    observedQuotePrice: (row.observed_quote_price as number | null) ?? null,
    theoreticalEntryTime: (row.theoretical_entry_time as string | null) ?? null,
    theoreticalExpirationTime: (row.theoretical_expiration_time as string | null) ?? null,
    publicationDelayMs: Number(row.publication_delay_ms),
    toleranceMs: Number(row.tolerance_ms),
    timeliness: row.timeliness as "ON_TIME" | "LATE",
    totalLatencyMs: (row.total_latency_ms as number | null) ?? null,
    collectionLatencyMs: (row.collection_latency_ms as number | null) ?? null,
    processingLatencyMs: (row.processing_latency_ms as number | null) ?? null,
    ema200Convergence: (row.ema200_convergence as string | null) ?? null,
    dataSource: row.data_source as string,
    evaluationStatus: row.evaluation_status as string,
    theoreticalOutcome: (row.outcome as string | null) ?? null,
    methodologyVersion: (row.methodology_version as string | null) ?? null,
    settlementPrice: (row.settlement_price as number | null) ?? null,
    settlementCandleId: (row.settlement_candle_id as string | null) ?? null,
    evaluatedAt: (row.evaluated_at as string | null) ?? null,
    includedInExperimentalStatistics: row.included_in_statistics === 1,
    experimental: true as const,
    operational: false as const,
  };
}

export class HistoryQueries {
  constructor(private readonly db: HistoryDatabase) {}

  list(filter: HistoryFilter, page = 1, pageSize = 50) {
    const size = Math.min(Math.max(1, Math.floor(pageSize)), MAX_PAGE_SIZE);
    const current = Math.max(1, Math.floor(page));
    const join = evaluationJoin(filter);
    const condition = where(filter);
    const base = `FROM analyses a JOIN analysis_state s USING (analysis_id) ${join.sql} ${condition.sql}`;
    const params = [...join.params, ...condition.params];
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...params) as { n: number }).n);
    const rows = this.db
      .prepare(`SELECT ${SUMMARY_COLUMNS} ${base} ORDER BY a.candle_close_time DESC, a.analysis_id LIMIT ? OFFSET ?`)
      .all(...params, size, (current - 1) * size) as Record<string, unknown>[];

    return {
      items: rows.map(toItem),
      page: current,
      pageSize: size,
      total,
      totalPages: Math.max(1, Math.ceil(total / size)),
    };
  }

  detail(analysisId: string) {
    const row = this.db
      .prepare(
        `SELECT a.*, s.state, s.evaluation_status, s.evaluation_json, s.evaluated_at AS state_evaluated_at
           FROM analyses a JOIN analysis_state s USING (analysis_id) WHERE a.analysis_id = ?`,
      )
      .get(analysisId) as Record<string, unknown> | undefined;

    if (!row) return null;

    const parsed = (value: unknown) => (typeof value === "string" ? JSON.parse(value) : null);

    return {
      analysisId,
      strategyId: row.strategy_id,
      strategyVersion: row.strategy_version,
      symbol: row.symbol,
      timeframe: row.timeframe,
      candleId: row.candle_id,
      direction: row.direction,
      state: row.state,
      initialState: row.initial_state,
      waitCategory: row.wait_category ?? null,
      failedConditions: parsed(row.failed_conditions) ?? [],
      reasons: parsed(row.reasons) ?? [],
      indicators: parsed(row.indicators),
      indicatorQuality: parsed(row.indicator_quality),
      contextM15: parsed(row.context_m15),
      dataQuality: parsed(row.data_quality),
      diagnostics: parsed(row.diagnostics),
      timeline: {
        candleOpenTime: row.candle_open_time,
        candleCloseTime: row.candle_close_time,
        dataReceivedAt: row.data_received_at ?? null,
        analysisStartedAt: row.analysis_started_at ?? null,
        analysisCompletedAt: row.analysis_completed_at ?? null,
        publishedAt: row.published_at,
        theoreticalEntryTime: row.theoretical_entry_time ?? null,
        theoreticalExpirationTime: row.theoretical_expiration_time ?? null,
        evaluatedAt: row.state_evaluated_at ?? null,
      },
      prices: {
        theoreticalReferencePrice: row.theoretical_reference_price ?? null,
        observedQuoteAtPublication: row.observed_quote_price ?? null,
        observedQuoteSourceTime: row.observed_quote_source_time ?? null,
      },
      latency: {
        publicationDelayMs: row.publication_delay_ms,
        toleranceMs: row.tolerance_ms,
        timeliness: row.timeliness,
        totalLatencyFromCloseMs: row.total_latency_ms ?? null,
        collectionLatencyMs: row.collection_latency_ms ?? null,
        processingLatencyMs: row.processing_latency_ms ?? null,
        attempts: row.attempts ?? null,
      },
      invalidReason: row.invalid_reason ?? null,
      dataSource: row.data_source,
      accountMode: row.account_mode,
      experimental: true,
      operational: false,
      evaluation: parsed(row.evaluation_json),
      events: this.events(analysisId),
      evaluations: this.db
        .prepare("SELECT * FROM evaluations WHERE analysis_id = ? ORDER BY evaluation_id")
        .all(analysisId),
      settlementAttempts: this.db
        .prepare("SELECT attempted_at, result, detail, methodology_version FROM settlement_attempts WHERE analysis_id = ? ORDER BY attempt_id")
        .all(analysisId),
      corrections: this.db
        .prepare("SELECT field, original_value, corrected_value, justification, corrected_at FROM analysis_corrections WHERE analysis_id = ? ORDER BY correction_id")
        .all(analysisId),
    };
  }

  events(analysisId: string) {
    return this.db
      .prepare("SELECT seq, from_state, to_state, at, reason, recorded_at FROM lifecycle_events WHERE analysis_id = ? ORDER BY seq")
      .all(analysisId) as Record<string, unknown>[];
  }

  evaluations(filter: HistoryFilter, page = 1, pageSize = 50) {
    const size = Math.min(Math.max(1, Math.floor(pageSize)), MAX_PAGE_SIZE);
    const current = Math.max(1, Math.floor(page));
    const condition = where(filter);
    const base = `FROM evaluations e JOIN analyses a USING (analysis_id) JOIN analysis_state s USING (analysis_id) ${condition.sql}`;
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...condition.params) as { n: number }).n);
    const rows = this.db
      .prepare(
        `SELECT e.*, a.symbol, a.timeframe, a.strategy_id, a.strategy_version, a.direction, a.timeliness ${base}
         ORDER BY e.evaluated_at DESC, e.evaluation_id DESC LIMIT ? OFFSET ?`,
      )
      .all(...condition.params, size, (current - 1) * size);

    return { items: rows, page: current, pageSize: size, total, totalPages: Math.max(1, Math.ceil(total / size)) };
  }

  /** Descriptive metrics, one group per strategy + version (never mixed). */
  metrics(filter: HistoryFilter) {
    const methodologyVersion = filter.methodologyVersion ?? EXPERIMENTAL_METHODOLOGY.version;
    const scoped = { ...filter, methodologyVersion: undefined, result: undefined };
    const join = evaluationJoin({ methodologyVersion });
    const condition = where(scoped);
    const params = [...join.params, ...condition.params];
    const rows = this.db
      .prepare(
        `SELECT a.strategy_id, a.strategy_version,
            COUNT(*) AS total,
            SUM(a.direction = 'CALL') AS calls,
            SUM(a.direction = 'PUT') AS puts,
            SUM(a.direction = 'WAIT') AS waits,
            SUM(a.initial_state = 'CANDIDATE_PUBLISHED') AS published,
            SUM(a.initial_state = 'CANDIDATE_LATE') AS late,
            SUM(a.initial_state = 'INVALID') AS invalid,
            SUM(s.evaluation_status = 'PENDING') AS pending,
            SUM(e.outcome = 'FAVORABLE' AND e.included_in_statistics = 1) AS favorable,
            SUM(e.outcome = 'UNFAVORABLE' AND e.included_in_statistics = 1) AS unfavorable,
            SUM(e.outcome = 'DRAW' AND e.included_in_statistics = 1) AS draws,
            SUM(e.status = 'UNAVAILABLE') AS unavailable,
            MIN(a.candle_close_time) AS first_candle,
            MAX(a.candle_close_time) AS last_candle
         FROM analyses a JOIN analysis_state s USING (analysis_id) ${join.sql} ${condition.sql}
         GROUP BY a.strategy_id, a.strategy_version ORDER BY a.strategy_id, a.strategy_version`,
      )
      .all(...params) as Record<string, number | string | null>[];

    return {
      kind: "DESCRIPTIVE_NOT_STATISTICAL_VALIDATION",
      methodology: EXPERIMENTAL_METHODOLOGY.version === methodologyVersion ? EXPERIMENTAL_METHODOLOGY : { version: methodologyVersion },
      groups: rows.map((row) => {
        const n = (key: string) => Number(row[key] ?? 0);
        const favorable = n("favorable");
        const unfavorable = n("unfavorable");
        const draws = n("draws");
        const denominator = favorable + unfavorable + draws;
        const groupFilter = { ...scoped, strategyId: String(row.strategy_id), strategyVersion: String(row.strategy_version) };

        return {
          strategyId: row.strategy_id,
          strategyVersion: row.strategy_version,
          methodologyVersion,
          period: { firstCandleClose: row.first_candle, lastCandleClose: row.last_candle },
          sample: {
            totalAnalyses: n("total"),
            call: n("calls"),
            put: n("puts"),
            wait: n("waits"),
            candidatesPublished: n("published"),
            candidatesLate: n("late"),
            candidatesInvalid: n("invalid"),
            awaitingEvaluation: n("pending"),
          },
          results: {
            favorable,
            unfavorable,
            draws,
            unavailable: n("unavailable"),
            evaluated: denominator,
          },
          experimentalFavorableRate: {
            value: denominator > 0 ? favorable / denominator : null,
            numerator: favorable,
            denominator,
            wilson95: denominator > 0 ? wilson(favorable, denominator) : null,
            definition:
              "FAVORABLE / (FAVORABLE + UNFAVORABLE + DRAW) among on-time candidates with a theoretical result.",
            excluded: {
              wait: n("waits"),
              late: n("late"),
              invalid: n("invalid"),
              unavailable: n("unavailable"),
              pending: n("pending"),
            },
            note:
              denominator > 0
                ? "Descriptive only. Theoretical comparison, not executed operations, not profit, not a statistical validation."
                : "No evaluated candidate in this sample: the rate is unavailable (not 0%).",
          },
          latency: this.latency(groupFilter),
          waitCauses: this.waitCauses(groupFilter),
        };
      }),
    };
  }

  latency(filter: HistoryFilter) {
    const condition = where(filter);
    const values = (
      this.db
        .prepare(
          `SELECT a.publication_delay_ms AS v FROM analyses a JOIN analysis_state s USING (analysis_id)
           ${condition.sql} ORDER BY a.publication_delay_ms`,
        )
        .all(...condition.params) as { v: number }[]
    ).map((row) => Number(row.v));

    return {
      measure: "publication delay: published_at − reference candle close (ms)",
      count: values.length,
      mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
      median: percentile(values, 50),
      p90: percentile(values, 90),
      p95: percentile(values, 95),
      p99: percentile(values, 99),
      max: values.length ? values[values.length - 1] : null,
    };
  }

  waitCauses(filter: HistoryFilter) {
    const condition = where({ ...filter, direction: "WAIT" });
    const categories = this.db
      .prepare(
        `SELECT COALESCE(a.wait_category, 'UNCLASSIFIED') AS category, COUNT(*) AS n
           FROM analyses a JOIN analysis_state s USING (analysis_id) ${condition.sql}
          GROUP BY category ORDER BY n DESC`,
      )
      .all(...condition.params) as { category: string; n: number }[];
    const conditions = this.db
      .prepare(
        `SELECT j.value AS condition, COUNT(*) AS n
           FROM analyses a JOIN analysis_state s USING (analysis_id), json_each(a.failed_conditions) j
           ${condition.sql} GROUP BY j.value ORDER BY n DESC`,
      )
      .all(...condition.params) as { condition: string; n: number }[];

    return {
      totalWait: categories.reduce((sum, row) => sum + Number(row.n), 0),
      byCategory: Object.fromEntries(categories.map((row) => [row.category, Number(row.n)])),
      byFailedCondition: Object.fromEntries(conditions.map((row) => [row.condition, Number(row.n)])),
    };
  }

  /** Rows for export, without pagination (bounded). */
  exportRows(filter: HistoryFilter) {
    const join = evaluationJoin(filter);
    const condition = where(filter);
    const rows = this.db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS}, a.indicators, a.indicator_quality, a.context_m15, a.data_quality
           FROM analyses a JOIN analysis_state s USING (analysis_id) ${join.sql} ${condition.sql}
          ORDER BY a.candle_close_time, a.analysis_id LIMIT ?`,
      )
      .all(...join.params, ...condition.params, MAX_EXPORT_ROWS + 1) as Record<string, unknown>[];

    return {
      truncated: rows.length > MAX_EXPORT_ROWS,
      rows: rows.slice(0, MAX_EXPORT_ROWS).map((row) => ({
        ...toItem(row),
        indicators: typeof row.indicators === "string" ? JSON.parse(row.indicators) : null,
        indicatorQuality: typeof row.indicator_quality === "string" ? JSON.parse(row.indicator_quality) : null,
        contextM15: typeof row.context_m15 === "string" ? JSON.parse(row.context_m15) : null,
        dataQuality: typeof row.data_quality === "string" ? JSON.parse(row.data_quality) : null,
      })),
    };
  }

  exportMetadata(filter: HistoryFilter, rowCount: number, truncated: boolean) {
    return {
      exportFormatVersion: EXPORT_FORMAT_VERSION,
      schemaVersion: schemaVersion(this.db),
      methodology: EXPERIMENTAL_METHODOLOGY,
      generatedAt: new Date().toISOString(),
      filters: filter,
      rowCount,
      truncated,
      notice:
        "PRACTICE account only. Theoretical, experimental results; no order was executed. Not a statistical validation.",
    };
  }
}

export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

/** Wilson score interval (95%), a descriptive uncertainty band. */
export function wilson(successes: number, total: number): { low: number; high: number } {
  const z = 1.959963984540054;
  const p = successes / total;
  const denominator = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return { low: (centre - margin) / denominator, high: (centre + margin) / denominator };
}

const CSV_COLUMNS = [
  "analysisId", "strategyId", "strategyVersion", "symbol", "timeframe", "candleId", "candleOpenTime",
  "candleCloseTime", "publishedAt", "direction", "state", "waitCategory", "failedConditions", "reason",
  "theoreticalReferencePrice", "observedQuotePrice", "theoreticalEntryTime", "theoreticalExpirationTime",
  "publicationDelayMs", "toleranceMs", "timeliness", "totalLatencyMs", "collectionLatencyMs",
  "processingLatencyMs", "ema200Convergence", "dataSource", "evaluationStatus", "theoreticalOutcome",
  "methodologyVersion", "settlementPrice", "settlementCandleId", "evaluatedAt",
  "includedInExperimentalStatistics", "indicators", "indicatorQuality", "contextM15", "dataQuality",
] as const;

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: Record<string, unknown>[], meta: { schemaVersion: number; exportFormatVersion: number; methodology: { version: string } }): string {
  const header = [...CSV_COLUMNS, "schemaVersion", "exportFormatVersion", "currentMethodologyVersion"];
  const lines = rows.map((row) =>
    [
      ...CSV_COLUMNS.map((column) => csvCell(row[column])),
      meta.schemaVersion,
      meta.exportFormatVersion,
      meta.methodology.version,
    ].join(","),
  );
  return [header.join(","), ...lines].join("\r\n") + "\r\n";
}
