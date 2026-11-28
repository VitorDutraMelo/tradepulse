import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

type Listener = (event: any) => void;

function loadWorker() {
  const listeners: Record<string, Listener> = {};
  const self = {
    location: { origin: 'http://127.0.0.1:5173' },
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
    skipWaiting: () => undefined,
    clients: { claim: () => undefined },
  };
  const caches = { open: async () => ({ addAll: async () => undefined, put: async () => undefined }), match: async () => undefined, keys: async () => [] };
  const source = readFileSync(path.resolve(__dirname, '../public/sw.js'), 'utf8');
  new Function('self', 'caches', 'fetch', source)(self, caches, async () => new Response('ok'));
  return listeners;
}

function fetchEvent(url: string, mode = 'cors') {
  const event = { request: { url, method: 'GET', mode }, respondWith: (value: unknown) => (event.responded = value), responded: undefined as unknown };
  return event;
}

describe('service worker', () => {
  it('never answers API or market-data requests', () => {
    const { fetch } = loadWorker();

    for (const url of [
      'http://127.0.0.1:3001/api/v1/iq-option/demo/live?symbol=EURUSD-OTC&timeframe=1m',
      'http://127.0.0.1:5173/api/v1/iq-option/demo/candles',
      'https://example.com/asset.js',
    ]) {
      const event = fetchEvent(url);
      fetch(event);
      expect(event.responded).toBeUndefined();
    }
  });

  it('serves the shell and hashed assets so the interface opens offline', () => {
    const { fetch } = loadWorker();
    const navigation = fetchEvent('http://127.0.0.1:5173/', 'navigate');
    const asset = fetchEvent('http://127.0.0.1:5173/assets/index-abc.js');

    fetch(navigation);
    fetch(asset);
    expect(navigation.responded).toBeInstanceOf(Promise);
    expect(asset.responded).toBeInstanceOf(Promise);
  });
});
