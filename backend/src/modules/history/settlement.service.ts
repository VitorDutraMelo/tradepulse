import { iqOptionDemoCandlesResponseSchema } from "../iq-option-demo-analysis/iq-option-demo-candles.schema";
import { EXPERIMENTAL_METHODOLOGY } from "../iq-gateway/evaluation-methodology";
import { GatewayError, type GatewayWorker } from "../iq-gateway/gateway-worker";
import { silentLogger, type Logger } from "../iq-gateway/logger";
import {
  ConcurrentChangeError,
  type AnalysisLifecycleRegistry,
  type AnalysisRecord,
} from "../iq-gateway/signal-lifecycle";
import { parseIso, timeframeMs } from "../iq-gateway/timeframes";
import type { SqliteLifecycleStore } from "./sqlite-lifecycle-store";

/**
 * Experimental automatic settlement (A.7).
 *
 * Looks for on-time candidates in AWAITING_EVALUATION, reads the entry candle
 * through the shared IQ gateway (same session and candle cache, no extra
 * login) and records a THEORETICAL result under the experimental methodology,
 * or UNAVAILABLE when the candle cannot be obtained. Never executes an order,
 * never evaluates before the expiration, never evaluates twice.
 */

export type SettlementMode = "experimental" | "off";

export type SettlementOptions = {
  mode?: SettlementMode;
  intervalMs?: number;
  /** Wait after the expiration before the first attempt (the source publishes late). */
  graceMs?: number;
  /** Retry delays between attempts for one candidate. */
  retryScheduleMs?: readonly number[];
  /** Source answered, newer candles exist, but the entry candle is missing for this long → UNAVAILABLE. */
  missingCandleTimeoutMs?: number;
  /** Any reason (source down, backend off) for this long after the expiration → UNAVAILABLE. */
  maxPendingMs?: number;
  now?: () => number;
  logger?: Logger;
};

type Outcome = "SETTLED" | "CANDLE_NOT_AVAILABLE" | "SOURCE_ERROR" | "UNAVAILABLE" | "SKIPPED";

const MAX_CANDLES = 999;

export class SettlementService {
  readonly mode: SettlementMode;
  private readonly intervalMs: number;
  private readonly graceMs: number;
  private readonly retryScheduleMs: readonly number[];
  private readonly missingCandleTimeoutMs: number;
  private readonly maxPendingMs: number;
  private readonly now: () => number;
  private readonly log: Logger;
  private readonly nextAttemptAt = new Map<string, number>();
  private readonly attempts = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly gateway: Pick<GatewayWorker, "request">,
    private readonly registry: AnalysisLifecycleRegistry,
    private readonly store: SqliteLifecycleStore | null,
    options: SettlementOptions = {},
  ) {
    this.mode = options.mode ?? "experimental";
    this.intervalMs = options.intervalMs ?? 15_000;
    this.graceMs = options.graceMs ?? 3_000;
    this.retryScheduleMs = options.retryScheduleMs ?? [5_000, 10_000, 30_000, 60_000, 120_000, 300_000];
    this.missingCandleTimeoutMs = options.missingCandleTimeoutMs ?? 10 * 60_000;
    this.maxPendingMs = options.maxPendingMs ?? 24 * 60 * 60_000;
    this.now = options.now ?? Date.now;
    this.log = options.logger ?? silentLogger;
  }

  start(): void {
    if (this.mode === "off" || this.timer || this.stopped) return;

    const loop = () => {
      this.timer = setTimeout(async () => {
        await this.runOnce().catch((error) =>
          this.log("warn", "settlement_cycle_failed", { error: error instanceof Error ? error.message : String(error) }),
        );
        if (!this.stopped) loop();
      }, this.intervalMs);
    };

    // Pending candidates restored after a restart are tried right away.
    void this.runOnce().finally(() => {
      if (!this.stopped) loop();
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  status(): Record<string, unknown> {
    return {
      mode: this.mode,
      methodologyVersion: EXPERIMENTAL_METHODOLOGY.version,
      pending: this.registry.list({ limit: 100_000 }).filter((record) => record.state === "AWAITING_EVALUATION").length,
      label: "EXPERIMENTAL_THEORETICAL_EVALUATION",
    };
  }

  /** One pass over every due candidate; sequential, never overlapping. */
  runOnce(): Promise<void> {
    if (this.mode === "off") return Promise.resolve();
    if (this.running) return this.running;

    this.running = (async () => {
      this.registry.refresh(this.now());
      const due = this.registry
        .list({ limit: 100_000 })
        .filter((record) => record.state === "AWAITING_EVALUATION")
        .sort((a, b) => Date.parse(a.timeline.candleCloseTime) - Date.parse(b.timeline.candleCloseTime));

      for (const record of due) {
        if (this.stopped) break;

        // One record's failure never blocks the others in the same pass.
        try {
          await this.settle(record);
        } catch (error) {
          if (error instanceof ConcurrentChangeError) {
            // Settled by another process; memory is now in sync.
            this.forget(record.analysisId);
            continue;
          }

          this.log("warn", "settlement_record_failed", {
            analysisId: record.analysisId,
            error: error instanceof Error ? error.message : String(error),
          });
          this.backoff(record.analysisId, this.now());
        }
      }
    })().finally(() => {
      this.running = null;
    });

    return this.running;
  }

  /** Attempts one candidate. Exposed for tests. */
  async settle(record: AnalysisRecord): Promise<Outcome> {
    const nowMs = this.now();
    const entryMs = parseIso(record.timeline.theoreticalEntryTime);
    const expirationMs = parseIso(record.timeline.theoreticalExpirationTime);

    if (record.state !== "AWAITING_EVALUATION" || entryMs === null || expirationMs === null) {
      return "SKIPPED";
    }

    if (nowMs < expirationMs + this.graceMs || nowMs < (this.nextAttemptAt.get(record.analysisId) ?? 0)) {
      return "SKIPPED";
    }

    const interval = timeframeMs(record.timeframe);
    const needed = Math.ceil((nowMs - entryMs) / interval) + 2;

    if (needed > MAX_CANDLES) {
      return this.unavailable(record, nowMs, "Entry candle is older than the history the source returns (999 candles).");
    }

    let candles: { timestamp: string; close: number }[];

    try {
      const response = await this.gateway.request(
        "candles",
        { symbol: record.symbol, timeframe: record.timeframe, limit: Math.max(needed, 5) },
        { key: `settlement:${record.symbol}:${record.timeframe}` },
      );
      candles = iqOptionDemoCandlesResponseSchema.parse(response.result).candles;
    } catch (error) {
      const detail = error instanceof GatewayError ? error.code : error instanceof Error ? error.message : String(error);
      this.note(record, "SOURCE_ERROR", detail);

      if (nowMs - expirationMs > this.maxPendingMs) {
        return this.unavailable(record, nowMs, `Settlement timed out after source errors (${detail}).`);
      }

      this.backoff(record.analysisId, nowMs);
      return "SOURCE_ERROR";
    }

    const fetchedAtMs = this.now();
    const entry = candles.find((candle) => Date.parse(candle.timestamp) === entryMs);

    if (entry && entryMs + interval <= fetchedAtMs) {
      this.registry.evaluate(record.analysisId, { openMs: entryMs, close: entry.close, closeMs: entryMs + interval }, fetchedAtMs, undefined, {
        methodologyVersion: EXPERIMENTAL_METHODOLOGY.version,
        dataSource: "iq_option_demo:closed_candles",
      });
      this.note(record, "SETTLED", `entry candle close ${entry.close}`);
      this.forget(record.analysisId);
      return "SETTLED";
    }

    const newest = candles.length ? Math.max(...candles.map((candle) => Date.parse(candle.timestamp))) : null;
    const sourceSkippedEntry = newest !== null && newest > entryMs && !entry;

    if (sourceSkippedEntry && nowMs - expirationMs > this.missingCandleTimeoutMs) {
      return this.unavailable(record, nowMs, "The source series has no candle for the entry interval (gap).");
    }

    if (nowMs - expirationMs > this.maxPendingMs) {
      return this.unavailable(record, nowMs, "Settlement candle not published by the source before the timeout.");
    }

    this.note(record, "CANDLE_NOT_AVAILABLE", sourceSkippedEntry ? "newer candles exist; entry candle missing" : "entry candle not published yet");
    this.backoff(record.analysisId, nowMs);
    return "CANDLE_NOT_AVAILABLE";
  }

  private unavailable(record: AnalysisRecord, nowMs: number, reason: string): Outcome {
    this.registry.evaluate(record.analysisId, null, nowMs, reason, {
      methodologyVersion: EXPERIMENTAL_METHODOLOGY.version,
      dataSource: "iq_option_demo:closed_candles",
    });
    this.note(record, "UNAVAILABLE", reason);
    this.forget(record.analysisId);
    return "UNAVAILABLE";
  }

  private note(record: AnalysisRecord, result: Exclude<Outcome, "SKIPPED">, detail: string): void {
    this.store?.recordAttempt(record.analysisId, EXPERIMENTAL_METHODOLOGY.version, result, detail);
    this.log(result === "SETTLED" ? "info" : "warn", "settlement_attempt", {
      analysisId: record.analysisId,
      result,
      detail,
    });
  }

  private backoff(analysisId: string, nowMs: number): void {
    const count = (this.attempts.get(analysisId) ?? 0) + 1;
    this.attempts.set(analysisId, count);
    const delay = this.retryScheduleMs[Math.min(count - 1, this.retryScheduleMs.length - 1)];
    this.nextAttemptAt.set(analysisId, nowMs + delay);
  }

  private forget(analysisId: string): void {
    this.attempts.delete(analysisId);
    this.nextAttemptAt.delete(analysisId);
  }
}
