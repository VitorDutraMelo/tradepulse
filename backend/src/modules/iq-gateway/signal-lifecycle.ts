import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

import {
  EXPERIMENTAL_METHODOLOGY,
  theoreticalOutcome,
  type TheoreticalOutcome,
} from "./evaluation-methodology";
import { candleId, iso, parseIso, timeframeMs, type GatewayTimeframe } from "./timeframes";

export { theoreticalOutcome };

/**
 * Signal lifecycle (block A.5).
 *
 * Every published analysis becomes one record identified by
 * strategy + version + symbol + timeframe + reference candle. A record is
 * created once (idempotent), its publication facts are frozen at creation and
 * its state only moves forward through the transitions below. Records can be
 * persisted as an append-only JSON-lines event log, so a backend restart
 * neither duplicates an analysis nor re-dates its publication.
 *
 * Direction (CALL / PUT / WAIT) and lifecycle state are separate fields.
 * Nothing here is an order: candidates are experimental, never operational.
 */

export type Direction = "CALL" | "PUT" | "WAIT";
export type WaitCategory = "DATA" | "TEMPORAL" | "STRATEGY_FILTER" | "DELIBERATE_BLOCK";

export type LifecycleState =
  | "WAIT_DATA_INSUFFICIENT"
  | "WAIT_TEMPORAL"
  | "WAIT_STRATEGY_FILTER"
  | "WAIT_UNCLASSIFIED"
  | "CANDIDATE_PUBLISHED"
  | "CANDIDATE_LATE"
  | "AWAITING_EVALUATION"
  | "EVALUATED"
  | "EXPIRED"
  | "INVALID";

/** Allowed forward transitions. Anything else is rejected. */
export const LIFECYCLE_TRANSITIONS: Readonly<Record<LifecycleState, readonly LifecycleState[]>> = {
  WAIT_DATA_INSUFFICIENT: [],
  WAIT_TEMPORAL: [],
  WAIT_STRATEGY_FILTER: [],
  WAIT_UNCLASSIFIED: [],
  // On time: at expiration it waits for the settlement candle.
  CANDIDATE_PUBLISHED: ["AWAITING_EVALUATION", "INVALID"],
  // Late: never evaluated as an opportunity; it simply expires.
  CANDIDATE_LATE: ["EXPIRED", "INVALID"],
  AWAITING_EVALUATION: ["EVALUATED", "INVALID"],
  EVALUATED: [],
  EXPIRED: [],
  INVALID: [],
};

export const TERMINAL_STATES: ReadonlySet<LifecycleState> = new Set(
  (Object.keys(LIFECYCLE_TRANSITIONS) as LifecycleState[]).filter(
    (state) => LIFECYCLE_TRANSITIONS[state].length === 0,
  ),
);

export type EvaluationStatus =
  | "NOT_APPLICABLE"
  | "PENDING"
  | "THEORETICAL_RESULT"
  | "UNAVAILABLE"
  | "EXCLUDED_LATE"
  | "EXCLUDED_INVALID";

/**
 * Contract prepared for block A.7. ``theoretical`` compares the theoretical
 * reference price with the close of the entry candle; ``observed`` is always
 * unavailable because TradePulse never executes an order. Late and invalid
 * candidates are excluded from any statistic.
 */
export type Evaluation = {
  status: EvaluationStatus;
  methodology: "PROVISIONAL_NOT_APPROVED";
  /** A.7: explicit methodology version (null until an evaluation is attempted). */
  methodologyVersion: string | null;
  countsAsExecutedOperation: false;
  includedInExperimentalStatistics: boolean;
  theoretical: null | {
    referencePrice: number;
    settlementPrice: number;
    settlementCandleId: string;
    settlementCandleCloseTime: string | null;
    outcome: TheoreticalOutcome;
  };
  observed: { available: false; reason: "NO_ORDER_IS_EVER_EXECUTED" };
  unavailableReason: string | null;
  /** Where the settlement candle came from (null when not evaluated). */
  dataSource: string | null;
};

/**
 * Extra facts stored with an analysis in the history database (A.7). Never
 * changed after creation. Missing values stay null.
 */
export type AnalysisDetails = {
  reasons: string[];
  indicators: Record<string, unknown> | null;
  indicatorQuality: Record<string, unknown> | null;
  contextM15: Record<string, unknown> | null;
  dataQuality: Record<string, unknown> | null;
  diagnostics: Record<string, unknown> | null;
  totalLatencyFromCloseMs: number | null;
  collectionLatencyMs: number | null;
  processingLatencyMs: number | null;
  attempts: number | null;
  dataSource: string;
  accountMode: "PRACTICE";
};

/** Persistence used by the registry (A.7: SQLite; tests may use memory). */
export interface LifecycleStore {
  /** Returns false when the analysis id already exists (nothing written). */
  insertAnalysis(record: AnalysisRecord, details: AnalysisDetails | null): boolean;
  getAnalysis(analysisId: string): AnalysisRecord | null;
  appendTransition(change: TransitionChange): void;
  /** Non-terminal records plus the most recent ones, for the in-memory cache. */
  loadActive(limit: number): AnalysisRecord[];
}

export type TransitionChange = {
  analysisId: string;
  from: LifecycleState;
  entry: HistoryEntry;
  evaluation: Evaluation;
  evaluatedAt: string | null;
  invalidReason: string | null;
};

export type HistoryEntry = { state: LifecycleState; at: string; reason: string };

export type AnalysisRecord = {
  analysisId: string;
  strategyId: string;
  strategyVersion: string;
  symbol: string;
  timeframe: GatewayTimeframe;
  candleId: string;
  direction: Direction;
  state: LifecycleState;
  experimental: true;
  operational: false;
  waitCategory: WaitCategory | null;
  failedConditions: string[];
  invalidReason: string | null;
  timeline: {
    candleOpenTime: string;
    candleCloseTime: string;
    dataReceivedAt: string | null;
    analysisStartedAt: string | null;
    analysisCompletedAt: string | null;
    publishedAt: string;
    theoreticalEntryTime: string | null;
    theoreticalEntryKind: "REFERENCE_CANDLE_CLOSE";
    theoreticalExpirationTime: string | null;
    evaluatedAt: string | null;
  };
  prices: {
    theoreticalReferencePrice: number | null;
    theoreticalReferencePriceKind: "REFERENCE_CANDLE_CLOSE";
    observedQuoteAtPublication: { price: number; sourceTimestamp: string | null } | null;
  };
  timeliness: {
    publicationDelayMs: number;
    toleranceMs: number;
    toleranceKind: "PROVISIONAL_EXPERIMENTAL";
    timeliness: "ON_TIME" | "LATE";
  };
  evaluation: Evaluation;
  history: HistoryEntry[];
};

export type RegisterInput = {
  strategyId: string;
  strategyVersion: string;
  symbol: string;
  timeframe: GatewayTimeframe;
  candleOpenMs: number;
  candleCloseMs: number;
  direction: Direction;
  waitCategory: string | null;
  failedConditions: string[];
  publishedAtMs: number;
  toleranceMs: number;
  dataReceivedAt: string | null;
  analysisStartedAt: string | null;
  analysisCompletedAt: string | null;
  entryMs: number | null;
  expirationMs: number | null;
  referencePrice: number | null;
  observedQuote: Record<string, unknown> | null;
  details?: AnalysisDetails | null;
};

export class InvalidTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTransitionError";
  }
}

/**
 * The store already holds a newer state for this analysis (another process
 * moved it). The registry resynchronises its memory copy from the store.
 */
export class ConcurrentChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConcurrentChangeError";
  }
}

export function analysisIdOf(
  strategyId: string,
  strategyVersion: string,
  symbol: string,
  timeframe: GatewayTimeframe,
  candleOpenMs: number,
): string {
  return `${strategyId}@${strategyVersion}:${candleId(symbol, timeframe, candleOpenMs)}`;
}

const WAIT_STATE_BY_CATEGORY: Record<string, LifecycleState> = {
  DATA: "WAIT_DATA_INSUFFICIENT",
  TEMPORAL: "WAIT_TEMPORAL",
  STRATEGY_FILTER: "WAIT_STRATEGY_FILTER",
};

function baseEvaluation(status: EvaluationStatus, reason: string | null = null): Evaluation {
  return {
    status,
    methodology: "PROVISIONAL_NOT_APPROVED",
    methodologyVersion: null,
    countsAsExecutedOperation: false,
    includedInExperimentalStatistics: false,
    theoretical: null,
    observed: { available: false, reason: "NO_ORDER_IS_EVER_EXECUTED" },
    unavailableReason: reason,
    dataSource: null,
  };
}

/** Structural problems that make a publication unusable. */
function invalidReasonOf(input: RegisterInput): string | null {
  const interval = timeframeMs(input.timeframe);

  if (input.candleCloseMs - input.candleOpenMs !== interval) {
    return "Reference candle does not span exactly one timeframe.";
  }

  if (input.publishedAtMs < input.candleCloseMs) {
    return "Publication precedes the close of its reference candle.";
  }

  if (input.direction === "WAIT") {
    return null;
  }

  if (input.referencePrice === null || !Number.isFinite(input.referencePrice)) {
    return "Candidate has no theoretical reference price.";
  }

  if (input.entryMs !== input.candleCloseMs) {
    return "Theoretical entry is not the reference candle close (ADR-0003).";
  }

  if (input.expirationMs === null || input.expirationMs <= input.entryMs) {
    return "Theoretical expiration is missing or not after the entry.";
  }

  return null;
}

function buildRecord(input: RegisterInput): AnalysisRecord {
  const delayMs = input.publishedAtMs - input.candleCloseMs;
  const timeliness = delayMs <= input.toleranceMs ? "ON_TIME" : "LATE";
  const invalidReason = invalidReasonOf(input);
  const waitCategory = (
    ["DATA", "TEMPORAL", "STRATEGY_FILTER", "DELIBERATE_BLOCK"].includes(String(input.waitCategory))
      ? input.waitCategory
      : null
  ) as WaitCategory | null;

  let state: LifecycleState;
  let evaluation: Evaluation;
  let reason: string;

  if (invalidReason !== null) {
    state = "INVALID";
    evaluation = baseEvaluation("EXCLUDED_INVALID", invalidReason);
    reason = invalidReason;
  } else if (input.direction === "WAIT") {
    state = (waitCategory && WAIT_STATE_BY_CATEGORY[waitCategory]) || "WAIT_UNCLASSIFIED";
    evaluation = baseEvaluation("NOT_APPLICABLE");
    reason = waitCategory ? `WAIT (${waitCategory}).` : "WAIT without a classified cause.";
  } else if (timeliness === "LATE") {
    state = "CANDIDATE_LATE";
    evaluation = baseEvaluation("EXCLUDED_LATE", "Published after the provisional tolerance.");
    reason = `Published ${delayMs} ms after close; tolerance ${input.toleranceMs} ms.`;
  } else {
    state = "CANDIDATE_PUBLISHED";
    evaluation = baseEvaluation("PENDING");
    reason = `Published ${delayMs} ms after close, within ${input.toleranceMs} ms.`;
  }

  const quote = input.observedQuote;
  const quotePrice = quote && typeof quote.price === "number" ? quote.price : null;

  return {
    analysisId: analysisIdOf(
      input.strategyId,
      input.strategyVersion,
      input.symbol,
      input.timeframe,
      input.candleOpenMs,
    ),
    strategyId: input.strategyId,
    strategyVersion: input.strategyVersion,
    symbol: input.symbol,
    timeframe: input.timeframe,
    candleId: candleId(input.symbol, input.timeframe, input.candleOpenMs),
    direction: input.direction,
    state,
    experimental: true,
    operational: false,
    waitCategory,
    failedConditions: [...input.failedConditions],
    invalidReason,
    timeline: {
      candleOpenTime: iso(input.candleOpenMs)!,
      candleCloseTime: iso(input.candleCloseMs)!,
      dataReceivedAt: input.dataReceivedAt,
      analysisStartedAt: input.analysisStartedAt,
      analysisCompletedAt: input.analysisCompletedAt,
      publishedAt: iso(input.publishedAtMs)!,
      theoreticalEntryTime: iso(input.entryMs),
      theoreticalEntryKind: "REFERENCE_CANDLE_CLOSE",
      theoreticalExpirationTime: iso(input.expirationMs),
      evaluatedAt: null,
    },
    prices: {
      theoreticalReferencePrice: input.referencePrice,
      theoreticalReferencePriceKind: "REFERENCE_CANDLE_CLOSE",
      observedQuoteAtPublication:
        quotePrice !== null
          ? {
              price: quotePrice,
              sourceTimestamp: typeof quote?.sourceTimestamp === "string" ? quote.sourceTimestamp : null,
            }
          : null,
    },
    timeliness: {
      publicationDelayMs: delayMs,
      toleranceMs: input.toleranceMs,
      toleranceKind: "PROVISIONAL_EXPERIMENTAL",
      timeliness,
    },
    evaluation,
    history: [{ state, at: iso(input.publishedAtMs)!, reason }],
  };
}

type StoreEvent =
  | { type: "created"; record: AnalysisRecord }
  | {
      type: "transition";
      analysisId: string;
      to: LifecycleState;
      at: string;
      reason: string;
      evaluation?: Evaluation;
    };

export type LifecycleRegistryOptions = {
  /** Append-only JSON-lines event log. ``null`` keeps records in memory only. */
  storePath?: string | null;
  /** A.7: transactional store (SQLite). When set, the JSON-lines log is not written. */
  store?: LifecycleStore | null;
  maxRecords?: number;
  onPersistError?: (error: unknown) => void;
};

export class AnalysisLifecycleRegistry {
  private readonly records = new Map<string, AnalysisRecord>();
  private readonly storePath: string | null;
  private readonly store: LifecycleStore | null;
  private readonly maxRecords: number;
  private readonly onPersistError: (error: unknown) => void;
  private writes: Promise<void> = Promise.resolve();

  constructor(options: LifecycleRegistryOptions = {}) {
    this.store = options.store ?? null;
    this.storePath = this.store ? null : (options.storePath ?? null);
    this.maxRecords = options.maxRecords ?? 2000;
    this.onPersistError = options.onPersistError ?? (() => undefined);
  }

  /** Replays the event log. Malformed or inconsistent events are skipped. */
  async load(): Promise<{ records: number; skippedEvents: number }> {
    if (this.store) {
      for (const record of this.store.loadActive(this.maxRecords)) {
        this.records.set(record.analysisId, record);
      }

      return { records: this.records.size, skippedEvents: 0 };
    }

    if (!this.storePath) {
      return { records: 0, skippedEvents: 0 };
    }

    let content: string;

    try {
      content = await readFile(this.storePath, "utf8");
    } catch {
      return { records: 0, skippedEvents: 0 };
    }

    let skipped = 0;

    for (const line of content.split("\n")) {
      if (!line.trim()) continue;

      try {
        const event = JSON.parse(line) as StoreEvent;

        if (event.type === "created" && !this.records.has(event.record.analysisId)) {
          this.records.set(event.record.analysisId, event.record);
        } else if (event.type === "transition") {
          this.commitTransition(this.planTransition(event.analysisId, event.to, event.at, event.reason, event.evaluation));
        } else {
          skipped += 1;
        }
      } catch {
        skipped += 1;
      }
    }

    this.trim();
    return { records: this.records.size, skippedEvents: skipped };
  }

  /** Waits until every pending event is written (tests and shutdown). */
  flush(): Promise<void> {
    return this.writes;
  }

  /**
   * Idempotent: the first publication of an analysis id wins. A repeated
   * registration (re-read, re-analysis after a restart) returns the
   * existing record untouched.
   */
  register(input: RegisterInput): { record: AnalysisRecord; created: boolean } {
    const id = analysisIdOf(
      input.strategyId,
      input.strategyVersion,
      input.symbol,
      input.timeframe,
      input.candleOpenMs,
    );
    const existing = this.records.get(id);

    if (existing) {
      return { record: existing, created: false };
    }

    const record = buildRecord(input);

    if (this.store) {
      // The database decides (UNIQUE analysis_id): a record evicted from
      // memory or written by another process is never duplicated.
      if (!this.store.insertAnalysis(record, input.details ?? null)) {
        const stored = this.store.getAnalysis(id);

        if (stored) {
          this.records.set(id, stored);
          return { record: stored, created: false };
        }
      }
    }

    this.records.set(id, record);
    this.persist({ type: "created", record });
    this.trim();
    return { record, created: true };
  }

  get(analysisId: string): AnalysisRecord | undefined {
    return this.records.get(analysisId);
  }

  list(filter: { symbol?: string; timeframe?: GatewayTimeframe; limit?: number } = {}): AnalysisRecord[] {
    return [...this.records.values()]
      .filter((record) => !filter.symbol || record.symbol === filter.symbol)
      .filter((record) => !filter.timeframe || record.timeframe === filter.timeframe)
      .sort((a, b) => Date.parse(b.timeline.candleCloseTime) - Date.parse(a.timeline.candleCloseTime))
      .slice(0, filter.limit ?? 50);
  }

  /** Time-driven transitions; returns the ids that changed. */
  refresh(nowMs: number): string[] {
    const changed: string[] = [];

    for (const record of this.records.values()) {
      const expirationMs = parseIso(record.timeline.theoreticalExpirationTime);

      if (expirationMs === null || nowMs < expirationMs) continue;

      // Never dated before the previous entry (a very late publication).
      const lastMs = Date.parse(record.history[record.history.length - 1].at);
      const atMs = Math.max(expirationMs, lastMs);

      try {
        if (record.state === "CANDIDATE_PUBLISHED") {
          this.transition(record.analysisId, "AWAITING_EVALUATION", atMs, "Theoretical expiration reached.");
          changed.push(record.analysisId);
        } else if (record.state === "CANDIDATE_LATE") {
          this.transition(record.analysisId, "EXPIRED", atMs, "Late candidate reached its expiration.");
          changed.push(record.analysisId);
        }
      } catch (error) {
        // Another process already moved it: memory was resynchronised from
        // the store; a time-driven refresh never fails a read because of it.
        if (!(error instanceof ConcurrentChangeError)) throw error;
      }
    }

    return changed;
  }

  transition(
    analysisId: string,
    to: LifecycleState,
    atMs: number,
    reason: string,
    evaluation?: Evaluation,
  ): AnalysisRecord {
    const at = iso(atMs);

    if (at === null) {
      throw new InvalidTransitionError("Transition time is invalid.");
    }

    const plan = this.planTransition(analysisId, to, at, reason, evaluation);
    // Database first: if the write fails, memory is left untouched.
    try {
      this.store?.appendTransition(plan.change);
    } catch (error) {
      if (error instanceof ConcurrentChangeError) this.resync(analysisId);
      throw error;
    }
    const record = this.commitTransition(plan);
    this.persist({ type: "transition", analysisId, to, at, reason, evaluation });
    return record;
  }

  /**
   * Theoretical evaluation (contract for A.7): the settlement candle must be
   * the entry candle, already closed. The result is theoretical only.
   */
  evaluate(
    analysisId: string,
    settlement: { openMs: number; close: number; closeMs?: number } | null,
    atMs: number,
    unavailableReason = "Settlement candle not available from the source.",
    options: { methodologyVersion?: string; dataSource?: string } = {},
  ): AnalysisRecord {
    const methodologyVersion = options.methodologyVersion ?? EXPERIMENTAL_METHODOLOGY.version;
    const dataSource = options.dataSource ?? null;
    const record = this.requireRecord(analysisId);

    if (record.state !== "AWAITING_EVALUATION") {
      throw new InvalidTransitionError(`${analysisId} is ${record.state}, not AWAITING_EVALUATION.`);
    }

    const entryMs = parseIso(record.timeline.theoreticalEntryTime)!;
    const expirationMs = parseIso(record.timeline.theoreticalExpirationTime)!;

    if (atMs < expirationMs) {
      throw new InvalidTransitionError("A candidate cannot be evaluated before its expiration.");
    }

    if (settlement === null) {
      return this.transition(analysisId, "EVALUATED", atMs, unavailableReason, {
        ...baseEvaluation("UNAVAILABLE", unavailableReason),
        methodologyVersion,
        dataSource,
      });
    }

    if (settlement.openMs !== entryMs) {
      throw new InvalidTransitionError("Settlement candle is not the entry candle.");
    }

    // The settlement candle closes at the expiration and must be closed when
    // the evaluation happens (no information from the future).
    const settlementCloseMs = settlement.closeMs ?? settlement.openMs + timeframeMs(record.timeframe);

    if (settlementCloseMs !== expirationMs || settlementCloseMs > atMs) {
      throw new InvalidTransitionError("Settlement candle is not closed at the theoretical expiration.");
    }

    const direction = record.direction as "CALL" | "PUT";
    const referencePrice = record.prices.theoreticalReferencePrice!;
    const evaluation: Evaluation = {
      ...baseEvaluation("THEORETICAL_RESULT"),
      methodologyVersion,
      dataSource,
      includedInExperimentalStatistics: record.timeliness.timeliness === "ON_TIME",
      theoretical: {
        referencePrice,
        settlementPrice: settlement.close,
        settlementCandleId: candleId(record.symbol, record.timeframe, settlement.openMs),
        settlementCandleCloseTime: iso(settlementCloseMs),
        outcome: theoreticalOutcome(direction, referencePrice, settlement.close),
      },
    };

    return this.transition(analysisId, "EVALUATED", atMs, "Theoretical comparison with the entry candle close.", evaluation);
  }

  // ------------------------------------------------------------------ internals

  /** Replaces the memory copy with the stored one (same object identity). */
  private resync(analysisId: string): void {
    const stored = this.store?.getAnalysis(analysisId);
    const current = this.records.get(analysisId);

    if (stored && current) {
      Object.assign(current, stored);
    }
  }

  private requireRecord(analysisId: string): AnalysisRecord {
    const record = this.records.get(analysisId);

    if (!record) {
      throw new InvalidTransitionError(`Unknown analysis ${analysisId}.`);
    }

    return record;
  }

  /** Validates a transition and computes its effects without changing anything. */
  private planTransition(
    analysisId: string,
    to: LifecycleState,
    at: string,
    reason: string,
    evaluation?: Evaluation,
  ): { record: AnalysisRecord; change: TransitionChange } {
    const record = this.requireRecord(analysisId);

    if (!LIFECYCLE_TRANSITIONS[record.state].includes(to)) {
      throw new InvalidTransitionError(`${record.state} → ${to} is not an allowed transition.`);
    }

    const last = record.history[record.history.length - 1];

    if (Date.parse(at) < Date.parse(last.at)) {
      throw new InvalidTransitionError("A transition cannot be dated before the previous one.");
    }

    let nextEvaluation = record.evaluation;
    let evaluatedAt = record.timeline.evaluatedAt;
    let invalidReason = record.invalidReason;

    if (to === "AWAITING_EVALUATION") {
      nextEvaluation = baseEvaluation("PENDING");
    } else if (to === "EXPIRED") {
      nextEvaluation = baseEvaluation("EXCLUDED_LATE", "Published after the provisional tolerance.");
    } else if (to === "INVALID") {
      invalidReason = reason;
      nextEvaluation = baseEvaluation("EXCLUDED_INVALID", reason);
    } else if (to === "EVALUATED") {
      if (!evaluation) {
        throw new InvalidTransitionError("EVALUATED requires an evaluation.");
      }

      nextEvaluation = evaluation;
      evaluatedAt = at;
    }

    return {
      record,
      change: {
        analysisId,
        from: record.state,
        entry: { state: to, at, reason },
        evaluation: nextEvaluation,
        evaluatedAt,
        invalidReason,
      },
    };
  }

  private commitTransition(plan: { record: AnalysisRecord; change: TransitionChange }): AnalysisRecord {
    const { record, change } = plan;
    record.state = change.entry.state;
    record.history.push(change.entry);
    record.evaluation = change.evaluation;
    record.timeline.evaluatedAt = change.evaluatedAt;
    record.invalidReason = change.invalidReason;
    return record;
  }

  private persist(event: StoreEvent): void {
    if (!this.storePath) return;

    const target = this.storePath;
    const line = `${JSON.stringify(event)}\n`;
    this.writes = this.writes
      .then(async () => {
        await mkdir(path.dirname(target), { recursive: true });
        await appendFile(target, line, "utf8");
      })
      .catch((error) => this.onPersistError(error));
  }

  private trim(): void {
    if (this.records.size <= this.maxRecords) return;

    // Pending records are never evicted: settlement needs them.
    const oldest = [...this.records.values()].filter((record) => TERMINAL_STATES.has(record.state)).sort(
      (a, b) => Date.parse(a.timeline.candleCloseTime) - Date.parse(b.timeline.candleCloseTime),
    );

    for (const record of oldest.slice(0, this.records.size - this.maxRecords)) {
      this.records.delete(record.analysisId);
    }
  }
}
