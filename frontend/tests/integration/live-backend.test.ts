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
  const gateway = fakeGateway(() => online);
  live = new LiveAnalysisService(gateway, { now: () => nowMs, publicationLogPath: null, retryScheduleMs: [10] });
  const app = createApp({ gatewayWorker: gateway as never, liveAnalysis: live });
  server = await new Promise((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started));
  });
  vi.stubEnv('VITE_API_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  client = await import('../../src/live');
  presentation = await import('../../src/presentation');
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
  });
});
