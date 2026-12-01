/** SYNTHETIC inputs for history tests only (not market data). */
import type { AnalysisDetails, RegisterInput } from "../iq-gateway/signal-lifecycle";

export const MINUTE = 60_000;
export const CLOSE = Date.parse("2026-11-28T12:00:00Z");

export function details(overrides: Partial<AnalysisDetails> = {}): AnalysisDetails {
  return {
    reasons: ["rule evaluation"],
    indicators: { ema9: 1.1, ema21: 1.09, rsi14: 55, adx14: 25, atr14: 0.001 },
    indicatorQuality: null,
    contextM15: null,
    dataQuality: null,
    diagnostics: { actionability: null },
    totalLatencyFromCloseMs: 1500,
    collectionLatencyMs: 900,
    processingLatencyMs: 200,
    attempts: 1,
    // Never the real source name: synthetic rows must be unmistakable.
    dataSource: "synthetic:test",
    accountMode: "PRACTICE",
    ...overrides,
  };
}

export function input(overrides: Partial<RegisterInput> & { closeMs?: number } = {}): RegisterInput {
  const closeMs = overrides.closeMs ?? CLOSE;
  const timeframe = overrides.timeframe ?? "1m";
  const interval = timeframe === "5m" ? 5 * MINUTE : MINUTE;
  const { closeMs: _ignored, ...rest } = overrides;

  return {
    strategyId: "m1-trend-ema9-21-rsi-adx-atr",
    strategyVersion: "1.1.0",
    symbol: "EURUSD-OTC",
    timeframe,
    candleOpenMs: closeMs - interval,
    candleCloseMs: closeMs,
    direction: "CALL",
    waitCategory: null,
    failedConditions: [],
    publishedAtMs: closeMs + 1_500,
    toleranceMs: timeframe === "5m" ? 30_000 : 10_000,
    dataReceivedAt: new Date(closeMs + 900).toISOString(),
    analysisStartedAt: new Date(closeMs + 1_000).toISOString(),
    analysisCompletedAt: new Date(closeMs + 1_200).toISOString(),
    entryMs: closeMs,
    expirationMs: closeMs + interval,
    referencePrice: 1.1,
    observedQuote: { price: 1.1002, sourceTimestamp: null },
    details: details(),
    ...rest,
  };
}

export function waitInput(category: string, conditions: string[], overrides: Partial<RegisterInput> & { closeMs?: number } = {}) {
  return input({ direction: "WAIT", waitCategory: category, failedConditions: conditions, referencePrice: null, ...overrides });
}
