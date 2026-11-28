import { z } from "zod";

const utcTimestampSchema = z.string().min(1);

const closedCandleSchema = z.object({
  timestamp: utcTimestampSchema,
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number(),
  closed: z.literal(true),
  closeTime: utcTimestampSchema,
});

const trackingSchema = z.object({
  recordId: z.string().min(1).nullable(),
  status: z.enum([
    "NOT_APPLICABLE",
    "UNAVAILABLE",
    "PENDING",
    "WIN",
    "LOSS",
    "DRAW",
  ]),
  settledAt: utcTimestampSchema.nullable(),
  settlementPrice: z.number().nullable(),
});

// A.3/A.4 additions: optional so records written before A.3 still validate.
const seriesGapSchema = z.object({
  previousOpenTime: utcTimestampSchema,
  nextOpenTime: utcTimestampSchema,
  kind: z.enum(["MISSING_CANDLES", "DUPLICATE_OR_UNORDERED", "MISALIGNED_TIMESTAMP"]),
  missingCandles: z.number().int().min(0),
  origin: z.literal("SOURCE_SERIES_GAP"),
});

const dataQualitySchema = z.object({
  requiredClosedCandles: z.literal(250),
  receivedClosedCandles: z.number().int().min(0),
  candlesContiguous: z.boolean(),
  requestedClosedCandles: z.number().int().min(0).optional(),
  contiguousTrailingCandles: z.number().int().min(0).optional(),
  analysisWindowCandles: z.number().int().min(0).optional(),
  gapCount: z.number().int().min(0).optional(),
  missingCandlesInGaps: z.number().int().min(0).optional(),
  gaps: z.array(seriesGapSchema).optional(),
});

const indicatorQualitySchema = z.object({
  ema200WindowCandles: z.number().int().min(0),
  ema200SeedWeight: z.number().min(0).max(1).nullable(),
  ema200Convergence: z.enum(["CONVERGED", "WARMING_UP", "UNAVAILABLE"]),
  ema200ConvergedMaxSeedWeight: z.number(),
});

const contextM15Schema = z.object({
  state: z.enum(["UPDATED", "AWAITING_CONFIRMATION", "STALE"]),
  trend: z.enum(["BULLISH", "BEARISH", "NEUTRAL"]),
  timeframe: z.literal("15m"),
  latestClosedCandle: closedCandleSchema,
  expectedLatestCloseTime: utcTimestampSchema,
  ema200: z.number().nullable(),
  ema200ThreeCandlesAgo: z.number().nullable(),
  structure: z.enum([
    "HIGHER_HIGH_HIGHER_LOW",
    "LOWER_HIGH_LOWER_LOW",
    "MIXED",
    "UNCONFIRMED",
  ]),
  dataQuality: dataQualitySchema,
  neutralCause: z
    .enum(["DATA_INSUFFICIENT", "DATA_NOT_CURRENT", "CONDITIONS_NOT_MET"])
    .nullable()
    .optional(),
  conditions: z.record(z.string(), z.boolean().nullable()).optional(),
  swings: z
    .object({
      radius: z.number().int().min(1),
      confirmedHighs: z.number().int().min(0),
      confirmedLows: z.number().int().min(0),
      lastHighs: z.array(closedCandleSchema),
      lastLows: z.array(closedCandleSchema),
    })
    .optional(),
  alignment: z
    .object({
      referenceCloseTime: utcTimestampSchema.nullable(),
      usableUntil: utcTimestampSchema,
      discardedCandlesClosedAfterReference: z.number().int().min(0),
    })
    .optional(),
  indicatorQuality: indicatorQualitySchema.optional(),
  reasons: z.array(z.string().min(1)).min(1),
  timing: z.object({
    sourceCandleCloseTime: utcTimestampSchema,
    observedClosedCandleAgeSeconds: z.number().min(0),
    providerCallStartedAt: utcTimestampSchema,
    providerCallCompletedAt: utcTimestampSchema,
    providerCallDurationMs: z.number().min(0),
    providerCallScope: z.literal(
      "IQ Option connection, M15 candle retrieval and provider parsing",
    ),
  }),
});

export const iqOptionDemoM5SignalRequestSchema = z.object({
  symbol: z.literal("GBPUSD-OTC").default("GBPUSD-OTC"),
});

export const iqOptionDemoM5SignalResponseSchema = z.object({
  source: z.literal("iq_option_demo"),
  venue: z.literal("iq"),
  accountMode: z.literal("PRACTICE"),
  symbol: z.literal("GBPUSD-OTC"),
  timeframe: z.literal("5m"),
  state: z.enum(["UPDATED", "AWAITING_CONFIRMATION", "STALE"]),
  latestClosedCandle: closedCandleSchema,
  expectedLatestCloseTime: utcTimestampSchema,
  indicators: z.object({
    ema200: z.number().nullable(),
    rsi14: z.number().nullable(),
    macd: z.number().nullable(),
    macdSignal: z.number().nullable(),
    macdHistogram: z.number().nullable(),
    previousMacdHistogram: z.number().nullable(),
    adx14: z.number().nullable(),
    atr14: z.number().nullable(),
  }),
  indicatorQuality: indicatorQualitySchema.optional(),
  dataQuality: dataQualitySchema,
  decision: z.object({
    action: z.literal("WAIT"),
    actionBlock: z.literal("EXPERIMENTAL_ENGINE_ACTION_FIXED_TO_WAIT").optional(),
    waitCategory: z
      .enum(["DATA", "TEMPORAL", "STRATEGY_FILTER", "DELIBERATE_BLOCK"])
      .optional(),
    failedConditions: z.array(z.string().min(1)).optional(),
    candidateAction: z.enum(["CALL", "PUT", "WAIT"]),
    m5CandidateAction: z.enum(["CALL", "PUT", "WAIT"]).optional(),
    actionability: z.enum([
      "NOT_ACTIONABLE_LATE",
      "NO_CANDIDATE",
      "DATA_NOT_CURRENT",
      "DATA_INSUFFICIENT",
      "M15_CONTEXT_DATA_INSUFFICIENT",
      "M15_CONTEXT_NOT_CURRENT",
      "M15_CONTEXT_NOT_ALIGNED",
    ]),
    theoreticalEntryTime: utcTimestampSchema,
    theoreticalExpirationTime: utcTimestampSchema,
    reasons: z.array(z.string().min(1)).min(1),
  }),
  contextM15: contextM15Schema.optional(),
  tracking: trackingSchema.optional(),
  timing: z.object({
    clockSource: z.literal("application_utc_clock"),
    iqCandleAvailabilityAt: z.null(),
    iqCandleAvailabilityMeasurement: z.literal(
      "NOT_AVAILABLE_FROM_IQ_OPTION_API",
    ),
    sourceCandleCloseTime: utcTimestampSchema,
    observedClosedCandleAgeSeconds: z.number().min(0),
    python: z.object({
      analysisStartedAt: utcTimestampSchema,
      providerCallStartedAt: utcTimestampSchema,
      providerCallCompletedAt: utcTimestampSchema,
      payloadBuiltAt: utcTimestampSchema,
      providerCallDurationMs: z.number().min(0),
      payloadProcessingDurationMs: z.number().min(0),
      totalDurationMs: z.number().min(0),
      providerCallScope: z.literal(
        "IQ Option connection, candle retrieval and provider parsing",
      ),
    }),
  }),
});

export type IqOptionDemoM5SignalRequest = z.infer<
  typeof iqOptionDemoM5SignalRequestSchema
>;

export type IqOptionDemoM5SignalResponse = z.infer<
  typeof iqOptionDemoM5SignalResponseSchema
>;
