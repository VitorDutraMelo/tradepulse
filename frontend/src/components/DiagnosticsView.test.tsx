import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { Diagnostics } from '../diagnostics';
import { checkStateView, operationNotices, uptime } from '../presentation';
import { DiagnosticsDetails, OperationNotices } from './DiagnosticsView';

const NOW = Date.parse('2026-12-07T12:00:00Z');

type Steps = Diagnostics['validation']['steps'];
const STEP_IDS = ['backend', 'pythonEngine', 'credentials', 'practice', 'realCandles', 'collection', 'realBacktest', 'sample', 'criteria'];

/** SYNTHETIC diagnostics for rendering tests only (never real data). */
function diagnostics(overrides: Partial<Diagnostics> = {}, steps?: Partial<Record<string, Steps[number]['state']>>): Diagnostics {
  const validationSteps: Steps = STEP_IDS.map((id) => ({ id, label: id, state: steps?.[id] ?? (id === 'backend' ? 'OK' : 'PENDING'), detail: `detalhe ${id}` }));
  const firstOpen = validationSteps.find((step) => step.state !== 'OK');
  return {
    schema: 'tradepulse.diagnostics/1',
    observedAt: '2026-12-07T12:00:00.000Z',
    backend: { state: 'OK', startedAt: '2026-12-07T11:00:00.000Z', uptimeSeconds: 3900, nodeVersion: 'v24.0.0', mode: 'development' },
    pythonEngine: { state: 'CONFIGURED', executableFound: true, workingDirectoryFound: true, workerState: 'STOPPED' },
    connection: {
      state: 'NOT_STARTED',
      accountMode: null,
      credentialsConfigured: null,
      credentialSource: null,
      lastSuccessfulRequestAt: null,
      lastPracticeCheckAt: null,
      lastErrorCode: null,
      haltCode: null,
      halted: false,
      candleRequests: null,
    },
    storage: { history: 'ENABLED', historyInSyncedFolder: false, backtestDatabase: 'MISSING' },
    collection: { state: 'NONE', updatedAt: null, steps: [], planStatus: null, detail: 'Nenhuma coleta histórica encontrada.' },
    strategy: {
      id: 'm5-ema200-rsi14-macd-m15',
      version: '0.1.0-experimental',
      symbol: 'GBPUSD-OTC',
      status: 'BLOQUEADA',
      reasons: ['Nenhum backtest com candles reais da IQ Option PRACTICE.'],
      holdoutEvaluated: null,
      minimumSample: null,
    },
    validation: { steps: validationSteps, complete: !firstOpen, blockingReason: firstOpen ? `${firstOpen.label}: ${firstOpen.detail}` : null },
    ordersSupported: false,
    ...overrides,
  };
}

const kinds = (input: Diagnostics | null, errorCode: string | null = null, online = true) =>
  operationNotices(input, errorCode, online).map((notice) => notice.kind);

describe('operationNotices', () => {
  it('shows only the outage when the browser or the backend is down', () => {
    expect(kinds(diagnostics(), null, false)).toEqual(['BROWSER_OFFLINE']);
    expect(kinds(null, 'BACKEND_UNREACHABLE')).toEqual(['BACKEND_DOWN']);
    expect(kinds(null)).toEqual([]);
  });

  it('a fresh install: no connection, no real data, strategy blocked', () => {
    expect(kinds(diagnostics())).toEqual(['NO_CONNECTION', 'NO_REAL_DATA', 'STRATEGY_BLOCKED']);
  });

  it('collection in progress', () => {
    const input = diagnostics({ collection: { state: 'IN_PROGRESS', updatedAt: null, steps: [], planStatus: null, detail: 'Coleta histórica em andamento.' } });
    const notice = operationNotices(input, null, true).find((item) => item.kind === 'COLLECTING');
    expect(notice).toMatchObject({ label: 'Coleta em andamento', tone: 'info' });
  });

  it('inconclusive backtest is never presented as positive', () => {
    const input = diagnostics({
      storage: { history: 'ENABLED', historyInSyncedFolder: false, backtestDatabase: 'AVAILABLE' },
      strategy: { ...diagnostics().strategy, status: 'INCONCLUSIVA', holdoutEvaluated: 120, minimumSample: 609 },
    });
    const notice = operationNotices(input, null, true).find((item) => item.kind === 'BACKTEST_INCONCLUSIVE');
    expect(notice?.detail).toContain('120 de 609');
    expect(notice?.detail).toContain('Não é um resultado positivo');
    expect(kinds(input)).not.toContain('NO_REAL_DATA');
  });

  it('python missing, failed criteria and a synced folder', () => {
    const input = diagnostics({
      pythonEngine: { state: 'MISSING_EXECUTABLE', executableFound: false, workingDirectoryFound: true, workerState: 'STOPPED' },
      storage: { history: 'ENABLED', historyInSyncedFolder: true, backtestDatabase: 'AVAILABLE' },
      strategy: { ...diagnostics().strategy, status: 'EXPERIMENTAL', reasons: ['walk-forward instável'] },
    });
    expect(kinds(input)).toEqual(['PYTHON_MISSING', 'NO_CONNECTION', 'CRITERIA_FAILED', 'SYNCED_FOLDER']);
  });

  it('a connected, validated state has no notice', () => {
    const input = diagnostics({
      connection: { ...diagnostics().connection, state: 'CONNECTED_PRACTICE', accountMode: 'PRACTICE' },
      storage: { history: 'ENABLED', historyInSyncedFolder: false, backtestDatabase: 'AVAILABLE' },
      strategy: { ...diagnostics().strategy, status: 'VALIDADA', reasons: [] },
    });
    expect(kinds(input)).toEqual([]);
  });
});

describe('small formatters', () => {
  it('uptime and check states', () => {
    expect(uptime(null)).toBe('—');
    expect(uptime(42)).toBe('42 s');
    expect(uptime(3900)).toBe('1 h 05 min');
    expect(checkStateView('BLOCKED')).toMatchObject({ tone: 'error', symbol: '✕' });
    expect(checkStateView('nonsense').label).toBe('desconhecido');
  });
});

const render = (input: Diagnostics | null, errorCode: string | null = null, online = true) =>
  renderToStaticMarkup(<DiagnosticsDetails diagnostics={input} connection={null} errorCode={errorCode} online={online} nowMs={NOW} />);

describe('DiagnosticsDetails', () => {
  it('renders every component, the checklist and the next blocking reason', () => {
    const html = render(diagnostics());
    for (const card of ['backend', 'python', 'iq', 'collection', 'strategy', 'validation']) expect(html).toContain(`data-card="${card}"`);
    for (const id of STEP_IDS) expect(html).toContain(`data-step="${id}"`);
    expect(html).toContain('Próximo bloqueio');
    expect(html).toContain('PRACTICE não confirmado');
    expect(html).toContain('1 h 05 min');
    expect(html).toContain('data-notice="STRATEGY_BLOCKED"');
  });

  it('shows the credential source, never a value', () => {
    const html = render(diagnostics({ connection: { ...diagnostics().connection, state: 'CONNECTED_PRACTICE', accountMode: 'PRACTICE', credentialSource: 'credential_store', credentialsConfigured: true } }));
    expect(html).toContain('Gerenciador de Credenciais do Windows');
    expect(html).toContain('>PRACTICE<');
    expect(html).not.toMatch(/[\w.]+@[\w-]+\.[a-z]{2,}|senha:|password/i);
  });

  it('with the backend down: no stale data, every value is —', () => {
    const html = render(diagnostics({ connection: { ...diagnostics().connection, state: 'CONNECTED_PRACTICE', accountMode: 'PRACTICE' } }), 'BACKEND_UNREACHABLE');
    expect(html).toContain('Backend fora do ar');
    expect(html).toContain('fora do ar');
    expect(html).not.toContain('>PRACTICE<');
    expect(html).toContain('Sem resposta do backend');
  });

  it('renders collection steps with counts only', () => {
    const html = render(
      diagnostics({
        collection: {
          state: 'IN_PROGRESS',
          updatedAt: '2026-12-07T11:59:00.000Z',
          steps: [{ name: 'GBPUSD-OTC-5m-collect', finished: false, stopReason: null, requests: 3, candlesReceived: 2400, updatedAt: '2026-12-07T11:59:00.000Z' }],
          planStatus: null,
          detail: 'Coleta histórica em andamento.',
        },
      }),
    );
    expect(html).toContain('GBPUSD-OTC-5m-collect');
    expect(html).toContain('2400 candles');
    expect(html).toContain('data-notice="COLLECTING"');
  });

  it('OperationNotices can omit what the host view already shows', () => {
    const html = renderToStaticMarkup(<OperationNotices diagnostics={diagnostics()} errorCode={null} online omit={['STRATEGY_BLOCKED']} />);
    expect(html).toContain('data-notice="NO_REAL_DATA"');
    expect(html).not.toContain('STRATEGY_BLOCKED');
  });

  it('OperationNotices renders nothing when there is nothing to report', () => {
    expect(renderToStaticMarkup(<OperationNotices diagnostics={null} errorCode={null} online />)).toBe('');
  });
});
