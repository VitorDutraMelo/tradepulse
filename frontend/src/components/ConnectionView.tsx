import { KeyRound, PlugZap, ShieldCheck } from 'lucide-react';

import { timeUTC } from '../api';
import type { ConnectionView as View } from '../connection';
import { ago, connectionDiagnostic, CREDENTIAL_SOURCE_LABEL } from '../presentation';

const dash = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value));
const utc = (iso: string | null) => (iso ? timeUTC(iso) : '—');

export function ConnectionDetails({ view, errorCode, online, nowMs }: { view: View | null; errorCode: string | null; online: boolean; nowMs: number }) {
  const diagnostic = connectionDiagnostic(view, errorCode, online);

  return (
    <>
      <div className={`tp-explanation tone-${diagnostic.tone}`} data-connection-state={diagnostic.kind} role="status">
        <strong>{diagnostic.label}</strong>
        <p>{diagnostic.detail}</p>
        {diagnostic.action && <p className="tp-muted">{diagnostic.action}</p>}
      </div>

      {view && (
        <div className="tp-metrics-grid">
          <article className="tp-metric-card" data-card="session">
            <div className="tp-section-head">
              <span>
                <PlugZap size={16} /> Sessão
              </span>
              <span className={`tp-badge ${view.accountMode === 'PRACTICE' ? '' : 'muted'}`}>{view.accountMode ?? 'modo não confirmado'}</span>
            </div>
            <dl className="tp-metric-list">
              <div><dt>Conectada desde</dt><dd>{utc(view.connectedSince)}</dd></div>
              <div><dt>Última leitura de candles</dt><dd>{view.lastSuccessfulRequestAt ? `${utc(view.lastSuccessfulRequestAt)} · ${ago(view.lastSuccessfulRequestAt, nowMs)}` : '—'}</dd></div>
              <div><dt>Última confirmação PRACTICE</dt><dd>{utc(view.lastPracticeCheckAt)}</dd></div>
              <div><dt>Último erro</dt><dd>{dash(view.lastErrorCode)} {view.lastErrorAt ? `· ${utc(view.lastErrorAt)}` : ''}</dd></div>
              <div><dt>Próxima tentativa</dt><dd>{view.halted ? 'nenhuma (parado por segurança)' : utc(view.nextReconnectAt)}</dd></div>
              <div><dt>Falhas seguidas</dt><dd>{dash(view.consecutiveFailures)} / {dash(view.maxConsecutiveFailures)}</dd></div>
            </dl>
          </article>

          <article className="tp-metric-card" data-card="credentials">
            <div className="tp-section-head">
              <span>
                <KeyRound size={16} /> Credenciais
              </span>
            </div>
            <dl className="tp-metric-list">
              <div><dt>Configuradas</dt><dd>{view.credentialsConfigured === null ? '—' : view.credentialsConfigured ? 'sim' : 'não'}</dd></div>
              <div><dt>Origem</dt><dd>{view.credentialSource ? CREDENTIAL_SOURCE_LABEL[view.credentialSource] : '—'}</dd></div>
            </dl>
            <p className="tp-muted">O painel nunca recebe nem guarda e-mail ou senha: só a origem e se existem.</p>
          </article>

          <article className="tp-metric-card" data-card="activity">
            <div className="tp-section-head">
              <span>
                <ShieldCheck size={16} /> Atividade
              </span>
              <span className="tp-badge muted">sem ordens</span>
            </div>
            <dl className="tp-metric-list">
              <div><dt>Logins (tentados · aceitos · recusados)</dt><dd>{dash(view.counters.loginAttempts)} · {dash(view.counters.loginsSucceeded)} · {dash(view.counters.loginFailures)}</dd></div>
              <div><dt>Reconexões</dt><dd>{dash(view.counters.reconnects)}</dd></div>
              <div><dt>Leituras de candles (falhas)</dt><dd>{dash(view.counters.candleRequests)} ({dash(view.counters.candleRequestFailures)})</dd></div>
              <div><dt>Processo (inícios · quedas)</dt><dd>{view.worker.starts} · {view.worker.crashes}</dd></div>
              <div><dt>Estado do processo</dt><dd>{view.worker.state}</dd></div>
              <div><dt>Atualizado pelo backend</dt><dd>{view.sessionObservedAt ? `${utc(view.sessionObservedAt)} · ${ago(view.sessionObservedAt, nowMs)}` : '—'}</dd></div>
            </dl>
          </article>
        </div>
      )}
    </>
  );
}
