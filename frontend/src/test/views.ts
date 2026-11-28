/**
 * SYNTHETIC live views for frontend tests only. They imitate the backend
 * contract; they are not market data and are never shown in the app.
 */
import type { LifecycleRecord, LiveView } from '../live';

export const CLOSE = '2026-11-28T12:05:00.000Z';
export const OPEN = '2026-11-28T12:00:00.000Z';

type Overrides = {
  timeframe?: '1m' | '5m';
  symbol?: string;
  dataState?: LiveView['dataState'];
  phase?: NonNullable<LiveView['cycle']['phase']>;
  session?: string | null;
  lastError?: LiveView['lastError'];
  action?: 'CALL' | 'PUT' | 'WAIT';
  status?: NonNullable<LiveView['publication']>['signal']['status'];
  analysis?: Record<string, unknown>;
  lifecycle?: Partial<LifecycleRecord> | null;
  publication?: boolean;
};

export function makeView(overrides: Overrides = {}): LiveView {
  const timeframe = overrides.timeframe ?? '5m';
  const symbol = overrides.symbol ?? 'GBPUSD-OTC';
  const action = overrides.action ?? 'WAIT';
  const lifecycle: LifecycleRecord | null =
    overrides.lifecycle === null
      ? null
      : {
          analysisId: `m5-ema200-rsi14-macd-m15@0.1.0-experimental:${symbol}:${timeframe}:1795694400`,
          strategyId: 'm5-ema200-rsi14-macd-m15',
          strategyVersion: '0.1.0-experimental',
          symbol,
          timeframe,
          candleId: `${symbol}:${timeframe}:1795694400`,
          direction: action,
          state: action === 'WAIT' ? 'WAIT_STRATEGY_FILTER' : 'CANDIDATE_PUBLISHED',
          experimental: true,
          operational: false,
          current: true,
          waitCategory: action === 'WAIT' ? 'STRATEGY_FILTER' : null,
          failedConditions: action === 'WAIT' ? ['RSI_OUTSIDE_CALL_RANGE'] : [],
          invalidReason: null,
          timeline: {
            candleOpenTime: OPEN,
            candleCloseTime: CLOSE,
            dataReceivedAt: '2026-11-28T12:05:01.000Z',
            analysisStartedAt: '2026-11-28T12:05:01.100Z',
            analysisCompletedAt: '2026-11-28T12:05:01.300Z',
            publishedAt: '2026-11-28T12:05:01.400Z',
            theoreticalEntryTime: CLOSE,
            theoreticalExpirationTime: '2026-11-28T12:10:00.000Z',
            evaluatedAt: null,
          },
          prices: { theoreticalReferencePrice: 1.27, observedQuoteAtPublication: null },
          timeliness: { publicationDelayMs: 1400, toleranceMs: 30000, timeliness: 'ON_TIME' },
          evaluation: {
            status: action === 'WAIT' ? 'NOT_APPLICABLE' : 'PENDING',
            countsAsExecutedOperation: false,
            includedInExperimentalStatistics: false,
            theoretical: null,
            unavailableReason: null,
          },
          history: [{ state: action === 'WAIT' ? 'WAIT_STRATEGY_FILTER' : 'CANDIDATE_PUBLISHED', at: '2026-11-28T12:05:01.400Z', reason: 'test' }],
          ...overrides.lifecycle,
        };

  return {
    strategy: {
      id: 'm5-ema200-rsi14-macd-m15',
      version: '0.1.0-experimental',
      label: 'M5 — EMA 200 · RSI 14 · MACD 12/26/9 · contexto M15 (experimental)',
      timeframe,
      experimentalEngine: timeframe === '5m',
      methodology: 'PROVISIONAL_NOT_APPROVED',
      operational: false,
    },
    symbol,
    timeframe,
    observedAt: '2026-11-28T12:05:05.000Z',
    expectedLatestCloseTime: CLOSE,
    nextCloseTime: '2026-11-28T12:10:00.000Z',
    dataState: overrides.dataState ?? 'CURRENT',
    cycle: { phase: overrides.phase ?? 'AWAITING_CANDLE_CLOSE', running: false, forCandleClose: null, attempts: 0 },
    lastError: overrides.lastError ?? null,
    gateway: {
      workerState: 'READY',
      sessionState: overrides.session === undefined ? 'CONNECTED' : overrides.session,
      accountMode: 'PRACTICE',
      lastErrorCode: null,
      nextReconnectAt: null,
    },
    publication:
      overrides.publication === false
        ? null
        : {
            analysisId: lifecycle?.analysisId,
            lifecycle,
            candleId: `${symbol}:${timeframe}:1795694400`,
            candleOpenTime: OPEN,
            candleCloseTime: CLOSE,
            publishedAt: '2026-11-28T12:05:01.400Z',
            timing: {
              dataReceivedAt: '2026-11-28T12:05:01.000Z',
              analysisStartedAt: '2026-11-28T12:05:01.100Z',
              analysisCompletedAt: '2026-11-28T12:05:01.300Z',
              publishedAt: '2026-11-28T12:05:01.400Z',
              collectionLatencyMs: 900,
              processingLatencyMs: 200,
              totalLatencyFromCloseMs: 1400,
              attempts: 1,
              cacheHit: false,
              serverClockOffsetMs: 0,
            },
            signal: {
              action,
              engineAction: 'WAIT',
              status: overrides.status ?? (action === 'WAIT' ? 'WAIT' : 'EXPERIMENTAL_CANDIDATE'),
              operational: false,
              timeliness: 'ON_TIME',
              publicationDelayMs: 1400,
              toleranceMs: 30000,
              theoreticalEntryTime: CLOSE,
              theoreticalExpirationTime: '2026-11-28T12:10:00.000Z',
              theoreticalReferencePrice: 1.27,
              observedQuoteAtPublication: null,
              reasons: ['RSI 14 is 47.99; CALL requires 55.00 to 68.00.'],
            },
            analysis: overrides.analysis ?? {
              indicators: { ema200: 1.2651, rsi14: 47.99, macd: null, macdSignal: null, macdHistogram: null, adx14: 22.1, atr14: 0.0005 },
              indicatorQuality: { ema200Convergence: 'CONVERGED', ema200SeedWeight: 0.0003 },
              decision: { action: 'WAIT', actionability: 'NO_CANDIDATE', waitCategory: 'STRATEGY_FILTER', failedConditions: ['RSI_OUTSIDE_CALL_RANGE'] },
              contextM15: {
                state: 'UPDATED',
                trend: 'NEUTRAL',
                neutralCause: 'CONDITIONS_NOT_MET',
                structure: 'MIXED',
                latestClosedCandle: { closeTime: '2026-11-28T12:00:00+00:00' },
                alignment: { referenceCloseTime: '2026-11-28T12:05:00+00:00', discardedCandlesClosedAfterReference: 0 },
                dataQuality: { contiguousTrailingCandles: 999 },
                indicatorQuality: { ema200Convergence: 'CONVERGED' },
              },
            },
          },
  };
}
