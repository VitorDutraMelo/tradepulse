import { describe, expect, it } from 'vitest';

import {
  chartSync,
  connectionStatus,
  ema200WarmingUp,
  explain,
  indicatorRows,
  m15Context,
  secondsUntil,
} from './presentation';
import { makeView } from './test/views';

const base = { symbol: 'GBPUSD-OTC', timeframe: '5m' as const, error: '', errorCode: null, online: true, m5Assets: ['GBPUSD-OTC'] };

function decisionAnalysis(decision: Record<string, unknown>, context: Record<string, unknown> = {}) {
  return { indicators: {}, decision, contextM15: { state: 'UPDATED', trend: 'NEUTRAL', ...context } };
}

describe('explain', () => {
  it('flags an unsupported M5 asset before anything else', () => {
    expect(explain({ ...base, symbol: 'EURUSD-OTC', view: null }).kind).toBe('UNSUPPORTED_ASSET');
  });

  it('reports a browser without internet and an unreachable backend', () => {
    expect(explain({ ...base, view: makeView(), online: false }).kind).toBe('BROWSER_OFFLINE');
    expect(explain({ ...base, view: null, error: 'down', errorCode: 'BACKEND_UNREACHABLE' }).kind).toBe('BACKEND_UNREACHABLE');
  });

  it('reports missing credentials and connection failures', () => {
    const credentials = makeView({ publication: false, lastError: { code: 'IQ_OPTION_CREDENTIALS_MISSING', message: 'x', at: '', retryAt: null } });
    const failure = makeView({ dataState: 'STALE', phase: 'CONNECTION_FAILURE', lastError: { code: 'IQ_OPTION_UNAVAILABLE', message: 'socket', at: '', retryAt: null } });

    expect(explain({ ...base, view: credentials }).kind).toBe('CREDENTIALS_MISSING');
    expect(explain({ ...base, view: failure })).toMatchObject({ kind: 'CONNECTION_FAILURE', tone: 'error' });
  });

  it('never explains an old analysis as current', () => {
    const view = makeView({ dataState: 'AWAITING_NEW_CANDLE', action: 'CALL' });
    expect(explain({ ...base, view }).kind).toBe('DATA_STALE');
  });

  it('separates data, temporal, strategy, neutral M15 and missing M15 data', () => {
    const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
      [{ waitCategory: 'DATA', actionability: 'DATA_INSUFFICIENT', failedConditions: ['M5_GAP_IN_REQUIRED_WINDOW'] }, {}, 'DATA_INSUFFICIENT'],
      [{ waitCategory: 'DATA', actionability: 'M15_CONTEXT_DATA_INSUFFICIENT' }, { neutralCause: 'DATA_INSUFFICIENT' }, 'M15_DATA_INSUFFICIENT'],
      [{ waitCategory: 'TEMPORAL', actionability: 'DATA_NOT_CURRENT' }, {}, 'TEMPORAL'],
      [{ waitCategory: 'STRATEGY_FILTER', actionability: 'NO_CANDIDATE' }, {}, 'STRATEGY_NOT_ALIGNED'],
      [{ waitCategory: 'STRATEGY_FILTER', actionability: 'M15_CONTEXT_NOT_ALIGNED' }, { neutralCause: 'CONDITIONS_NOT_MET' }, 'NEUTRAL_TREND'],
      [{}, {}, 'WAIT_UNCLASSIFIED'],
    ];

    for (const [decision, context, kind] of cases) {
      const view = makeView({ lifecycle: null, analysis: decisionAnalysis(decision, context) });
      expect(explain({ ...base, view }).kind).toBe(kind);
    }
  });

  it('lists the failed rules in plain language', () => {
    const result = explain({ ...base, view: makeView() });
    expect(result.conditions).toEqual(['RSI 14 fora da faixa de CALL']);
  });

  it('shows the deliberate block of the M5 engine for an approved candidate', () => {
    const view = makeView({
      action: 'CALL',
      lifecycle: { waitCategory: 'DELIBERATE_BLOCK' },
      analysis: decisionAnalysis({ actionBlock: 'EXPERIMENTAL_ENGINE_ACTION_FIXED_TO_WAIT', waitCategory: 'DELIBERATE_BLOCK' }),
    });
    expect(explain({ ...base, view })).toMatchObject({ kind: 'DELIBERATE_BLOCK', tone: 'warn' });
  });

  it('labels late, expired and invalid candidates as not current opportunities', () => {
    expect(explain({ ...base, view: makeView({ action: 'PUT', status: 'LATE_NOT_ACTIONABLE' }) }).kind).toBe('LATE');
    expect(explain({ ...base, view: makeView({ action: 'PUT', status: 'EXPIRED' }) }).kind).toBe('EXPIRED');
    expect(explain({ ...base, view: makeView({ action: 'PUT', status: 'INVALID', lifecycle: { state: 'INVALID', invalidReason: 'bad' } }) }).kind).toBe('INVALID');
  });

  it('describes an M1 candidate within the tolerance as experimental', () => {
    const view = makeView({ timeframe: '1m', symbol: 'EURUSD-OTC', action: 'CALL', analysis: { indicators: {} } });
    expect(explain({ ...base, symbol: 'EURUSD-OTC', timeframe: '1m', view }).kind).toBe('CANDIDATE');
  });
});

describe('connectionStatus', () => {
  it('is healthy only with a connected session and current data', () => {
    expect(connectionStatus([makeView()], [null], true)).toMatchObject({ kind: 'CONNECTED', healthy: true });
  });

  it.each([
    [[makeView()], [null], false, 'BROWSER_OFFLINE'],
    [[], ['BACKEND_UNREACHABLE'], true, 'BACKEND_UNREACHABLE'],
    [[], [null], true, 'UNKNOWN'],
    [[makeView({ session: 'CREDENTIALS_MISSING' })], [null], true, 'CREDENTIALS_MISSING'],
    [[makeView({ session: 'BACKOFF' })], [null], true, 'RECONNECTING'],
    [[makeView({ session: 'DISCONNECTED' })], [null], true, 'DISCONNECTED'],
    [[makeView({ dataState: 'STALE' })], [null], true, 'DATA_DELAYED'],
  ] as const)('never claims health without evidence (%#)', (views, codes, online, kind) => {
    const status = connectionStatus([...views], [...codes], online);
    expect(status.kind).toBe(kind);
    expect(status.healthy).toBe(false);
  });
});

describe('m15Context', () => {
  it('reports trends as market conclusions', () => {
    expect(m15Context({ contextM15: { state: 'UPDATED', trend: 'BULLISH' } })).toMatchObject({ kind: 'BULLISH', marketConclusion: true });
    expect(m15Context({ contextM15: { state: 'UPDATED', trend: 'BEARISH' } }).kind).toBe('BEARISH');
    expect(m15Context({ contextM15: { state: 'UPDATED', trend: 'NEUTRAL', neutralCause: 'CONDITIONS_NOT_MET' } })).toMatchObject({ kind: 'NEUTRAL', marketConclusion: true });
  });

  it('never presents a NEUTRAL caused by missing data as a market conclusion', () => {
    expect(m15Context({ contextM15: { state: 'UPDATED', trend: 'NEUTRAL', neutralCause: 'DATA_INSUFFICIENT' } })).toMatchObject({ kind: 'DATA_INSUFFICIENT', marketConclusion: false });
    expect(m15Context({ contextM15: { state: 'STALE', trend: 'NEUTRAL', neutralCause: 'DATA_NOT_CURRENT' } })).toMatchObject({ kind: 'NOT_CURRENT', marketConclusion: false });
    expect(m15Context({}).kind).toBe('UNAVAILABLE');
  });

  it('exposes the temporal reference of the context', () => {
    const context = m15Context(makeView().publication!.analysis);
    expect(context.referenceCloseTime).toBe('2026-11-28T12:05:00+00:00');
    expect(context.latestCloseTime).toBe('2026-11-28T12:00:00+00:00');
  });
});

describe('indicatorRows', () => {
  it('shows the M1 indicator set without additional filters', () => {
    const rows = indicatorRows('1m', { indicators: { ema9: 1, ema21: 2, rsi14: 50, adx14: 20, atr14: 0.1 } });
    expect(rows.map((row) => row.key)).toEqual(['ema9', 'ema21', 'rsi14', 'adx14', 'atr14']);
    expect(rows.every((row) => !row.additionalFilter)).toBe(true);
  });

  it('identifies ADX/ATR as additional M5 filters and never invents missing values', () => {
    const rows = indicatorRows('5m', { indicators: { ema200: 1.2, macd: null } });
    expect(rows.find((row) => row.key === 'adx14')!.additionalFilter).toBe(true);
    expect(rows.find((row) => row.key === 'macd')!.value).toBeNull();
    expect(rows.find((row) => row.key === 'rsi14')!.value).toBeNull();
  });

  it('marks a warming-up EMA 200 as experimental', () => {
    const analysis = { indicators: { ema200: 1.2 }, indicatorQuality: { ema200Convergence: 'WARMING_UP', ema200SeedWeight: 0.55 } };
    expect(indicatorRows('5m', analysis)[0].note).toContain('aquecimento');
    expect(ema200WarmingUp(analysis)).toBe(true);
    expect(ema200WarmingUp({ contextM15: { indicatorQuality: { ema200Convergence: 'WARMING_UP' } } })).toBe(true);
    expect(ema200WarmingUp(makeView().publication!.analysis)).toBe(false);
  });
});

describe('time helpers', () => {
  it('counts down to a backend instant without restarting it', () => {
    const expiration = '2026-11-28T12:10:00.000Z';
    expect(secondsUntil(expiration, Date.parse('2026-11-28T12:09:30Z'))).toBe(30);
    expect(secondsUntil(expiration, Date.parse('2026-11-28T12:11:00Z'))).toBe(-60);
    expect(secondsUntil(null, 0)).toBeNull();
  });

  it('compares the chart candle with the analysis candle', () => {
    expect(chartSync('2026-11-28T12:00:00Z', '2026-11-28T12:00:00.000Z')).toBe('SYNCED');
    expect(chartSync('2026-11-28T12:05:00Z', '2026-11-28T12:00:00Z')).toBe('CHART_AHEAD');
    expect(chartSync('2026-11-28T11:55:00Z', '2026-11-28T12:00:00Z')).toBe('CHART_BEHIND');
    expect(chartSync(null, '2026-11-28T12:00:00Z')).toBe('UNKNOWN');
  });
});
