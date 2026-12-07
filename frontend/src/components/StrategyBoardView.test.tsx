import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { interval, pct, strategyStatusView, units } from '../presentation';
import type { ArmSummary, StrategyBoard } from '../strategyBoard';
import { StrategyBoardDetails } from './StrategyBoardView';

/** SYNTHETIC fixtures for rendering tests only (never market data). */
const summary = (overrides: Partial<ArmSummary> = {}): ArmSummary => ({
  decisions: 1000,
  call: 30,
  put: 25,
  wait: 945,
  candidates: 55,
  invalid: 0,
  endOfData: 1,
  notApplicable: 0,
  unavailable: 2,
  favorable: 28,
  unfavorable: 22,
  draws: 2,
  evaluated: 52,
  rate: 28 / 52,
  rateExcludingDraws: 28 / 50,
  wilson95: { low: 0.4, high: 0.67 },
  unavailableFraction: 2 / 54,
  ...overrides,
});

const strategy: StrategyBoard['strategy'] = {
  id: 'm5-ema200-rsi14-macd-m15',
  version: '0.1.0-experimental',
  label: 'M5 — EMA 200 · RSI 14 · MACD 12/26/9 · contexto M15 (experimental)',
  symbol: 'GBPUSD-OTC',
  signalTimeframe: '5m',
  contextTimeframe: '15m',
  indicators: ['EMA 200', 'RSI 14', 'MACD 12/26/9', 'ADX 14', 'ATR 14'],
  closedCandlesOnly: true,
  rules: ['CALL candidato: regra sintética de teste.'],
  evaluation: { methodologyVersion: 'exp-close-to-close-1candle@1', entry: 'fechamento', expiration: '1 candle' },
};

const empty: StrategyBoard = {
  schema: 'tradepulse.strategy-board/1',
  strategy,
  status: { status: 'BLOQUEADA', reasons: ['Nenhum backtest com candles reais da IQ Option PRACTICE.'] },
  backtest: null,
  databaseState: 'MISSING',
  notices: ['Resultados teóricos: não são operações executadas nem lucro.'],
};

const withRun: StrategyBoard = {
  ...empty,
  status: { status: 'INCONCLUSIVA', reasons: ['Período de teste com 52 avaliados; mínimo 609.'] },
  databaseState: 'AVAILABLE',
  backtest: {
    runId: 'run:synthetic',
    createdAt: '2026-12-07T10:00:00Z',
    sourceKind: 'REAL',
    datasets: [{ timeframe: '5m', candles: 20000, firstOpenTime: '2026-10-01T00:00:00Z', lastOpenTime: '2026-12-06T00:00:00Z', gapFraction: 0.01, gaps: 3, rejected: {}, source: 'iq_option_demo' }],
    partition: { holdoutFraction: 0.3, holdoutStartsAt: '2026-11-20T00:00:00Z', developmentDecisions: 700, holdoutDecisions: 300 },
    minimumSample: { evaluatedRequired: 609 },
    quality: { blocked: false, reasons: [] },
    holdout: summary(),
    all: summary({ evaluated: 150 }),
    hypotheses: [{ id: 'H_BREAK_EVEN', n: 52, pValue: 0.4, holmAdjustedP: 0.9, conclusion: 'INCONCLUSIVO' }],
    robustness: {
      payout: 0.85,
      drawModel: 'REFUND',
      risk: {
        all: { evaluated: 150, cumulativeUnits: -3.5, expectedValuePerDecision: -0.023, maxDrawdownUnits: 9, longestLosingStreak: 6 },
        holdout: { evaluated: 52, cumulativeUnits: 1.8, expectedValuePerDecision: 0.03, maxDrawdownUnits: 4, longestLosingStreak: 3 },
      },
      walkForward: {
        verdict: 'INSUFICIENTE',
        note: 'nota',
        windows: [{ index: 0, from: '2026-10-01T00:00:00Z', to: '2026-10-14T00:00:00Z', summary: summary({ evaluated: 10 }), expectedValue: 0.1, sufficient: false }],
      },
      sensitivity: {
        verdict: 'PICO_SUSPEITO',
        note: 'nota',
        rows: [
          { id: 'PRODUCTION', label: 'Valores aprovados (produção)', production: true, summary: summary(), expectedValue: 0.02 },
          { id: 'ADX_22', label: 'ADX mínimo 22', production: false, summary: summary(), expectedValue: -0.1 },
        ],
      },
      bootstrap: { status: 'INSUFFICIENT_SAMPLE', evaluated: 20, required: 30 },
    },
    profitabilityClaim: { allowed: false, reasons: ['payout'] },
  },
};

describe('strategy board presentation', () => {
  it('maps every status and defaults to BLOQUEADA', () => {
    expect(strategyStatusView('VALIDADA').tone).toBe('ok');
    expect(strategyStatusView('EXPERIMENTAL').tone).toBe('warn');
    expect(strategyStatusView('INCONCLUSIVA').detail).toContain('Não é um resultado positivo');
    expect(strategyStatusView(undefined).label).toBe('BLOQUEADA');
  });

  it('formats percentages, intervals and units without inventing values', () => {
    expect(pct(null)).toBe('—');
    expect(pct(0.5384)).toBe('53.8%');
    expect(interval(null)).toBe('—');
    expect(units(1.5)).toBe('+1.50');
    expect(units(-2)).toBe('-2.00');
    expect(units(undefined)).toBe('—');
  });
});

describe('StrategyBoardDetails', () => {
  it('without real data shows BLOQUEADA and no metric', () => {
    const html = renderToStaticMarkup(<StrategyBoardDetails board={empty} />);
    expect(html).toContain('data-strategy-status="BLOQUEADA"');
    expect(html).toContain('Nenhum candle real coletado ainda');
    expect(html).not.toContain('data-card="holdout"');
    expect(html).not.toContain('data-card="risk"');
    expect(html).toContain('v0.1.0-experimental');
    expect(html).toContain('ADX 14');
  });

  it('with a run shows counts, interval, risk, walk-forward and sensitivity', () => {
    const html = renderToStaticMarkup(<StrategyBoardDetails board={withRun} />);
    expect(html).toContain('data-strategy-status="INCONCLUSIVA"');
    expect(html).toContain('Avaliados (mínimo 609)');
    expect(html).toContain('40.0% – 67.0%');
    expect(html).toContain('28 · 22 · 2');
    expect(html).toContain('-3.50');
    expect(html).toContain('<dd>9.00</dd>');
    expect(html).not.toContain('+9.00');
    expect(html).toContain('Amostra insuficiente: 20 avaliados (mínimo 30).');
    expect(html).toContain('Pico de parâmetro suspeito');
    expect(html).toContain('Valores aprovados (produção)');
    expect(html).not.toMatch(/lucro garantido|comprar|vender/i);
  });
});
