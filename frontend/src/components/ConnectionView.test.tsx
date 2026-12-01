import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ConnectionView } from '../connection';
import { ago, connectionDiagnostic } from '../presentation';
import { ConnectionDetails } from './ConnectionView';

const NOW = Date.parse('2026-12-01T12:00:00Z');

/** SYNTHETIC connection view for rendering tests only. */
function view(overrides: Partial<ConnectionView> = {}): ConnectionView {
  return {
    schema: 'tradepulse.connection/1',
    state: 'CONNECTED_PRACTICE',
    accountMode: 'PRACTICE',
    credentialsConfigured: true,
    credentialSource: 'credential_store',
    connectedSince: '2026-12-01T11:00:00+00:00',
    lastSuccessfulRequestAt: '2026-12-01T11:59:48+00:00',
    lastPracticeCheckAt: '2026-12-01T11:58:00+00:00',
    lastErrorCode: null,
    lastErrorAt: null,
    nextReconnectAt: null,
    consecutiveFailures: 0,
    maxConsecutiveFailures: 10,
    halted: false,
    haltCode: null,
    sessionObservedAt: '2026-12-01T11:59:48.000Z',
    worker: { state: 'READY', starts: 1, crashes: 0, nextRestartAt: null },
    counters: { loginAttempts: 1, loginsSucceeded: 1, loginFailures: 0, reconnects: 0, candleRequests: 42, candleRequestFailures: 0 },
    observedAt: '2026-12-01T12:00:00.000Z',
    ordersSupported: false,
    ...overrides,
  };
}

const render = (input: ConnectionView | null, errorCode: string | null = null, online = true) =>
  renderToStaticMarkup(<ConnectionDetails view={input} errorCode={errorCode} online={online} nowMs={NOW} />);

describe('connectionDiagnostic', () => {
  it.each([
    ['CONNECTED_PRACTICE', 'ok', 'Conectado · PRACTICE'],
    ['DISCONNECTED', 'warn', 'Desconectado'],
    ['CONNECTING', 'info', 'Conectando'],
    ['RECONNECTING', 'warn', 'Reconectando'],
    ['AUTH_FAILED', 'error', 'Erro de autenticação'],
    ['RATE_LIMITED', 'warn', 'Limite de requisições'],
    ['TIMEOUT', 'warn', 'Tempo esgotado'],
    ['CREDENTIALS_MISSING', 'error', 'Credenciais ausentes'],
    ['PRACTICE_NOT_CONFIRMED', 'error', 'PRACTICE não confirmado'],
    ['RECONNECT_LIMIT', 'error', 'Limite de reconexões atingido'],
    ['HALTED', 'error', 'Gateway parado por segurança'],
    ['NOT_STARTED', 'info', 'Sessão ainda não iniciada'],
  ])('%s', (state, tone, label) => {
    expect(connectionDiagnostic({ state }, null, true)).toMatchObject({ kind: state, tone, label });
  });

  it('offline and unreachable backend win; unknown states stay unknown', () => {
    expect(connectionDiagnostic(view(), null, false).kind).toBe('BROWSER_OFFLINE');
    expect(connectionDiagnostic(view(), 'BACKEND_UNREACHABLE', true).kind).toBe('BACKEND_UNREACHABLE');
    expect(connectionDiagnostic(null, null, true).kind).toBe('UNKNOWN');
    expect(connectionDiagnostic({ state: 'SOMETHING_NEW' }, null, true).kind).toBe('UNKNOWN');
  });

  it('only CONNECTED_PRACTICE is healthy (ok tone)', () => {
    const healthy = ['NOT_STARTED', 'DISCONNECTED', 'CONNECTING', 'RECONNECTING', 'AUTH_FAILED', 'RATE_LIMITED', 'TIMEOUT', 'HALTED'].filter(
      (state) => connectionDiagnostic({ state }, null, true).tone === 'ok',
    );
    expect(healthy).toEqual([]);
  });
});

describe('ago', () => {
  it('formats elapsed time and hides missing values', () => {
    expect(ago('2026-12-01T11:59:48Z', NOW)).toBe('há 12 s');
    expect(ago('2026-12-01T11:57:00Z', NOW)).toBe('há 3 min');
    expect(ago(null, NOW)).toBe('—');
    expect(ago('2026-12-01T13:00:00Z', NOW)).toBe('—');
  });
});

describe('ConnectionDetails', () => {
  it('shows a connected PRACTICE session with last update and source', () => {
    const html = render(view());
    expect(html).toContain('data-connection-state="CONNECTED_PRACTICE"');
    expect(html).toContain('Conectado · PRACTICE');
    expect(html).toContain('Gerenciador de Credenciais do Windows');
    expect(html).toContain('há 12 s');
    expect(html).toContain('sem ordens');
  });

  it('shows an authentication error with the owner action and no retry', () => {
    const html = render(view({ state: 'AUTH_FAILED', accountMode: null, halted: true, haltCode: 'IQ_OPTION_AUTH_FAILED', lastErrorCode: 'IQ_OPTION_AUTH_FAILED' }));
    expect(html).toContain('Erro de autenticação');
    expect(html).toContain('nenhuma (parado por segurança)');
    expect(html).toContain('modo não confirmado');
  });

  it('uses dashes for missing values and never invents them', () => {
    const html = render(
      view({ state: 'NOT_STARTED', accountMode: null, credentialsConfigured: null, credentialSource: null, connectedSince: null, lastSuccessfulRequestAt: null, sessionObservedAt: null, consecutiveFailures: null, maxConsecutiveFailures: null }),
    );
    expect(html).toContain('Sessão ainda não iniciada');
    expect(html).not.toContain('PRACTICE</span>');
    expect(html.match(/—/g)?.length ?? 0).toBeGreaterThan(5);
  });

  it('renders only the status when the backend is unreachable', () => {
    const html = render(null, 'BACKEND_UNREACHABLE');
    expect(html).toContain('Backend indisponível');
    expect(html).not.toContain('data-card');
  });

  it('never renders credentials', () => {
    const html = render(view());
    expect(html).not.toMatch(/@|password|hunter|owner/i);
  });
});
