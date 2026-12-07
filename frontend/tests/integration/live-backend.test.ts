/**
 * Frontend ↔ backend integration (A.6).
 *
 * Runs the real Express app and LiveAnalysisService from backend/ with a fake
 * IQ gateway that returns the REAL Python engine payload produced on
 * SYNTHETIC candles (backend/.../__fixtures__/m5-signal-a3.synthetic.json).
 * The frontend client and presentation rules then read it over HTTP.
 * No IQ Option connection is made.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const BACKEND = path.resolve(__dirname, '../../../backend/src');
const fixture = JSON.parse(
  readFileSync(path.join(BACKEND, 'modules/iq-option-demo-analysis/__fixtures__/m5-signal-a3.synthetic.json'), 'utf8'),
);
const CLOSE_MS = Date.parse(fixture.latestClosedCandle.closeTime);

let server: import('node:http').Server;
let live: any;
let client: typeof import('../../src/live');
let presentation: typeof import('../../src/presentation');
let history: typeof import('../../src/history');
let diagnostics: typeof import('../../src/diagnostics');
let strategyBoard: typeof import('../../src/strategyBoard');

function fakeGateway(online: () => boolean) {
  return {
    async request() {
      if (!online()) {
        const { GatewayError } = await import(path.join(BACKEND, 'modules/iq-gateway/gateway-worker'));
        throw new GatewayError('IQ_OPTION_UNAVAILABLE', 'socket closed');
      }
      const at = new Date(CLOSE_MS + 1500).toISOString();
      return {
        result: structuredClone(fixture),
        meta: {
          analysisStartedAt: at,
          analysisCompletedAt: at,
          fetches: [{ timeframe: '5m', requestedAt: at, receivedAt: at, collectionDurationMs: 800, cacheHit: false, observedQuote: null }],
          session: { state: 'CONNECTED', accountMode: 'PRACTICE', serverClockOffsetMs: 0 },
        },
        dispatchedAt: Date.now(),
        respondedAt: Date.now(),
      };
    },
    status: () => ({ workerState: 'READY', session: { state: online() ? 'CONNECTED' : 'BACKOFF', accountMode: 'PRACTICE' }, lastErrorCode: null, nextRestartAt: null }),
    shutdown: async () => undefined,
  };
}

let online = true;
let nowMs = CLOSE_MS + 2000;

async function readView() {
  const controller = new AbortController();
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const result = await client.getLive('GBPUSD-OTC', '5m', controller.signal);
    if (result.view.publication || result.view.lastError) return result.view;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('no publication');
}

beforeAll(async () => {
  if (!backendReady) return;
  process.env.NODE_ENV = 'test';
  const { LiveAnalysisService } = await import(path.join(BACKEND, 'modules/iq-gateway/live-analysis.service'));
  const { createApp } = await import(path.join(BACKEND, 'app'));
  const { openHistoryDatabase } = await import(path.join(BACKEND, 'modules/history/database'));
  const { SqliteLifecycleStore } = await import(path.join(BACKEND, 'modules/history/sqlite-lifecycle-store'));
  const { AnalysisLifecycleRegistry } = await import(path.join(BACKEND, 'modules/iq-gateway/signal-lifecycle'));
  const gateway = fakeGateway(() => online);
  // A.7: the real SQLite history (in memory) behind the real registry.
  const historyDb = openHistoryDatabase(':memory:');
  const lifecycle = new AnalysisLifecycleRegistry({ store: new SqliteLifecycleStore(historyDb) });
  live = new LiveAnalysisService(gateway, { now: () => nowMs, publicationLogPath: null, retryScheduleMs: [10], lifecycle });
  const app = createApp({
    gatewayWorker: gateway as never,
    liveAnalysis: live,
    historyDb,
    backtestDbPath: path.join(BACKEND, '__no_backtest_db__.sqlite'),
    collectionDir: null,
  });
  server = await new Promise((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started));
  });
  vi.stubEnv('VITE_API_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  client = await import('../../src/live');
  presentation = await import('../../src/presentation');
  history = await import('../../src/history');
  diagnostics = await import('../../src/diagnostics');
  strategyBoard = await import('../../src/strategyBoard');
});

afterAll(() => {
  live?.stop();
  server?.close();
  vi.unstubAllEnvs();
});

// Needs `npm ci` in backend/ (skipped otherwise, like the backend's own worker test).
const backendReady = existsSync(path.resolve(BACKEND, '../node_modules/express'));

describe.skipIf(!backendReady)('frontend reading the real backend', () => {
  it('parses the live view with lifecycle, phase and engine diagnostics', async () => {
    const view = await readView();

    expect(view.symbol).toBe('GBPUSD-OTC');
    expect(view.dataState).toBe('CURRENT');
    expect(view.publication!.analysisId).toMatch(/^m5-ema200-rsi14-macd-m15@0\.1\.0-experimental:GBPUSD-OTC:5m:/);
    expect(view.publication!.lifecycle).toMatchObject({ state: 'WAIT_STRATEGY_FILTER', direction: 'WAIT', operational: false });
    expect(view.cycle.phase).toBe('AWAITING_CANDLE_CLOSE');

    const explanation = presentation.explain({
      symbol: 'GBPUSD-OTC', timeframe: '5m', view, error: '', errorCode: null, online: true, m5Assets: ['GBPUSD-OTC'],
    });
    expect(explanation.kind).toBe('STRATEGY_NOT_ALIGNED');
    expect(explanation.conditions).toContain('RSI 14 fora da faixa de CALL');
    expect(presentation.m15Context(view.publication!.analysis).kind).toBe('DATA_INSUFFICIENT');
    expect(presentation.connectionStatus([view], [null], true).healthy).toBe(true);
  });

  it('lists the same analysis once in the lifecycle endpoint after repeated reads', async () => {
    await readView();
    await readView();
    const records = await client.getLifecycle('GBPUSD-OTC', '5m', 10, new AbortController().signal);

    expect(records).toHaveLength(1);
    expect(records[0].history).toHaveLength(1);
  });

  it('reads the persisted analysis through the history API (A.7)', async () => {
    await readView();
    const signal = new AbortController().signal;
    const page = await history.listHistory({ symbol: 'GBPUSD-OTC' }, 1, 25, signal);

    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ direction: 'WAIT', state: 'WAIT_STRATEGY_FILTER', dataSource: 'iq_option_demo' });

    const detail = await history.getHistoryDetail(page.items[0].analysisId, signal);
    expect(detail.indicators).toMatchObject({ ema200: fixture.indicators.ema200 });
    expect(detail.contextM15).toMatchObject({ neutralCause: 'DATA_INSUFFICIENT' });
    expect(detail.events.map((event) => event.to_state)).toEqual(['WAIT_STRATEGY_FILTER']);

    const metrics = await history.getMetrics({}, signal);
    expect(metrics.groups[0].experimentalFavorableRate.value).toBeNull();
    expect(presentation.formatRate(metrics.groups[0].experimentalFavorableRate).headline).toBe('Indisponível');

    const csv = await fetch(history.exportUrl('csv', {}));
    expect(Number(csv.headers.get('x-tradepulse-schema-version'))).toBeGreaterThanOrEqual(2); // migration 2 (A.7 review)
    expect((await csv.text()).split('\r\n')[0]).toContain('methodologyVersion');
  });

  it('reads the local diagnostics and the blocked Strategy Board (no real data)', async () => {
    const signal = new AbortController().signal;
    const data = await diagnostics.getDiagnostics(signal);
    expect(data.schema).toBe('tradepulse.diagnostics/1');
    expect(data.storage.backtestDatabase).toBe('MISSING');
    expect(data.strategy.status).toBe('BLOQUEADA');
    expect(data.validation.complete).toBe(false);
    const kinds = presentation.operationNotices(data, null, true).map((notice) => notice.kind);
    expect(kinds).toEqual(expect.arrayContaining(['NO_REAL_DATA', 'STRATEGY_BLOCKED']));

    const board = await strategyBoard.getStrategyBoard(signal);
    expect(board.backtest).toBeNull();
    expect(board.status.status).toBe('BLOQUEADA');
  });

  it('never shows the old analysis as current after a disconnection', async () => {
    online = false;
    nowMs = CLOSE_MS + 5 * 60_000 + 3000; // next M5 boundary passed
    const controller = new AbortController();
    await client.getLive('GBPUSD-OTC', '5m', controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const { view } = await client.getLive('GBPUSD-OTC', '5m', controller.signal);

    expect(view.dataState).not.toBe('CURRENT');
    expect(view.publication!.signal.status).toBe('NOT_CURRENT');
    expect(view.cycle.phase).toBe('CONNECTION_FAILURE');
    expect(presentation.connectionStatus([view], [null], true).healthy).toBe(false);
  });

  it('reports an unreachable backend', async () => {
    server.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(client.getLive('GBPUSD-OTC', '5m', new AbortController().signal)).rejects.toMatchObject({ code: 'BACKEND_UNREACHABLE' });
    await expect(diagnostics.getDiagnostics(new AbortController().signal)).rejects.toMatchObject({ code: 'BACKEND_UNREACHABLE' });
  });
});
