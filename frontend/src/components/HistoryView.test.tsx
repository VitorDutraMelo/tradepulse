import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { HistoryItem, Metrics } from '../history';
import { exportUrl, historyQuery } from '../history';
import { formatRate, historyResult, sampleWarning } from '../presentation';
import { HistoryTable, timeframeLabel } from './HistoryView';
import { MetricsGroups } from './MetricsView';

/** SYNTHETIC rows for rendering tests only. */
function item(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    analysisId: 'm1@1.1.0:EURUSD-OTC:1m:1',
    strategyId: 'm1-trend-ema9-21-rsi-adx-atr',
    strategyVersion: '1.1.0',
    symbol: 'EURUSD-OTC',
    timeframe: '1m',
    candleOpenTime: '2026-11-28T11:59:00.000Z',
    candleCloseTime: '2026-11-28T12:00:00.000Z',
    publishedAt: '2026-11-28T12:00:01.500Z',
    direction: 'CALL',
    state: 'EVALUATED',
    waitCategory: null,
    failedConditions: [],
    reason: 'EMA 9 is above EMA 21.',
    theoreticalReferencePrice: 1.1,
    observedQuotePrice: null,
    theoreticalExpirationTime: '2026-11-28T12:01:00.000Z',
    publicationDelayMs: 1500,
    toleranceMs: 10000,
    timeliness: 'ON_TIME',
    evaluationStatus: 'THEORETICAL_RESULT',
    theoreticalOutcome: 'FAVORABLE',
    methodologyVersion: 'exp-close-to-close-1candle@1',
    settlementPrice: 1.2,
    dataSource: 'iq_option_demo',
    ema200Convergence: null,
    ...overrides,
  };
}

function group(evaluated: number, favorable: number, version = '1.1.0'): Metrics['groups'][number] {
  return {
    strategyId: 'm1-trend-ema9-21-rsi-adx-atr',
    strategyVersion: version,
    methodologyVersion: 'exp-close-to-close-1candle@1',
    period: { firstCandleClose: '2026-11-28T12:00:00.000Z', lastCandleClose: '2026-11-28T13:00:00.000Z' },
    sample: { totalAnalyses: 20, call: 5, put: 3, wait: 12, candidatesPublished: 6, candidatesLate: 2, candidatesInvalid: 0, awaitingEvaluation: 6 - evaluated },
    results: { favorable, unfavorable: evaluated - favorable, draws: 0, unavailable: 0, evaluated },
    experimentalFavorableRate: {
      value: evaluated ? favorable / evaluated : null,
      numerator: favorable,
      denominator: evaluated,
      wilson95: evaluated ? { low: 0.1, high: 0.9 } : null,
      definition: 'x',
      excluded: { wait: 12, late: 2, invalid: 0, unavailable: 0, pending: 6 - evaluated },
      note: '',
    },
    latency: { count: 20, mean: 1600, median: 1500, p90: 2000, p95: 2500, p99: 3000, max: 3000 },
    waitCauses: { totalWait: 12, byCategory: { STRATEGY_FILTER: 12 }, byFailedCondition: { ADX_BELOW_MINIMUM: 9 } },
  };
}

describe('history presentation', () => {
  it('labels theoretical results and honest statuses', () => {
    expect(historyResult(item())).toEqual({ label: 'Teórico favorável', tone: 'ok' });
    expect(historyResult(item({ theoreticalOutcome: 'DRAW' })).label).toBe('Empate teórico');
    expect(historyResult(item({ theoreticalOutcome: null, evaluationStatus: 'UNAVAILABLE' }))).toEqual({ label: 'Resultado indisponível', tone: 'warn' });
    expect(historyResult(item({ theoreticalOutcome: null, evaluationStatus: 'EXCLUDED_LATE' })).label).toBe('Excluído: atrasado');
    expect(historyResult(item({ theoreticalOutcome: null, evaluationStatus: 'NOT_APPLICABLE' })).label).toBe('Não se aplica (WAIT)');
  });

  it('never shows 0% for an empty sample and always shows the denominator', () => {
    expect(formatRate({ value: null, numerator: 0, denominator: 0, wilson95: null })).toMatchObject({ headline: 'Indisponível', available: false });
    const rate = formatRate({ value: 0.25, numerator: 1, denominator: 4, wilson95: { low: 0.05, high: 0.7 } });
    expect(rate.headline).toBe('25,0%');
    expect(rate.detail).toContain('1 favoráveis de 4 avaliados');
    expect(rate.detail).toContain('IC 95%');
  });

  it('warns about small samples', () => {
    expect(sampleWarning(0)).toBeNull();
    expect(sampleWarning(12)).toMatch(/muito pequena/);
    expect(sampleWarning(120)).toMatch(/pequena/);
    expect(sampleWarning(500)).toBeNull();
  });

  it('builds query strings without empty filters and export links with the format', () => {
    expect(historyQuery({ symbol: 'EURUSD-OTC', direction: '', state: undefined }, { page: 2 })).toBe('symbol=EURUSD-OTC&page=2');
    expect(exportUrl('csv', { direction: 'WAIT' })).toMatch(/\/history\/export\?direction=WAIT&format=csv$/);
  });
});

describe('HistoryTable', () => {
  it('labels timeframes like the dashboard', () => {
    expect([timeframeLabel('1m'), timeframeLabel('5m'), timeframeLabel('1h')]).toEqual(['M1', 'M5', 'H1']);
  });

  it('shows an honest empty state', () => {
    const html = renderToStaticMarkup(<HistoryTable page={{ items: [], page: 1, pageSize: 25, total: 0, totalPages: 1 }} />);
    expect(html).toContain('Nenhuma análise registrada');
    expect(html).toContain('Nenhum dado é');
  });

  it('shows date, asset, direction, state, motive, price, expiration, theoretical result and latency', () => {
    const html = renderToStaticMarkup(
      <HistoryTable
        page={{
          items: [item(), item({ analysisId: 'w', direction: 'WAIT', state: 'WAIT_STRATEGY_FILTER', failedConditions: ['ADX_BELOW_MINIMUM'], theoreticalOutcome: null, evaluationStatus: 'NOT_APPLICABLE', theoreticalReferencePrice: null })],
          page: 1, pageSize: 25, total: 2, totalPages: 1,
        }}
      />,
    );

    for (const text of ['EURUSD-OTC', 'M1', 'CALL', 'Avaliado (teórico)', 'Teórico favorável', '1.5 s', 'ADX 14 abaixo de 20 (filtro de força)', 'Não se aplica (WAIT)']) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/WIN|LOSS|lucro|comprar|executar ordem/i);
  });
});

describe('MetricsGroups', () => {
  it('shows an honest empty state without statistics', () => {
    const html = renderToStaticMarkup(<MetricsGroups metrics={{ kind: 'DESCRIPTIVE_NOT_STATISTICAL_VALIDATION', methodology: { version: 'm' }, groups: [] }} />);
    expect(html).toContain('Sem dados registrados');
    expect(html).not.toContain('%');
  });

  it('separates strategy versions and shows sample, exclusions and latency', () => {
    const html = renderToStaticMarkup(
      <MetricsGroups metrics={{ kind: 'DESCRIPTIVE_NOT_STATISTICAL_VALIDATION', methodology: { version: 'm' }, groups: [group(4, 1), group(0, 0, '1.2.0')] }} />,
    );

    expect(html).toContain('data-group="m1-trend-ema9-21-rsi-adx-atr@1.1.0"');
    expect(html).toContain('data-group="m1-trend-ema9-21-rsi-adx-atr@1.2.0"');
    expect(html).toContain('25,0%');
    expect(html).toContain('1 favoráveis de 4 avaliados');
    expect(html).toContain('Amostra muito pequena');
    expect(html).toContain('data-rate="unavailable"');
    expect(html).toContain('atrasados 2');
    expect(html).toContain('ADX 14 abaixo de 20');
    expect(html).toContain('<strong>Indisponível</strong>');
    expect(html).not.toContain('<strong>0,0%</strong>');
  });
});
