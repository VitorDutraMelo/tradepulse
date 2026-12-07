import { useEffect, useState } from 'react';
import { Cpu, Database, Download, ListChecks, PlugZap, Server } from 'lucide-react';

import { timeUTC } from '../api';
import { getConnection, type ConnectionView as Connection } from '../connection';
import { getDiagnostics, type Diagnostics } from '../diagnostics';
import { LiveRequestError } from '../live';
import {
  ago,
  checkStateView,
  COLLECTION_STATE_LABEL,
  connectionDiagnostic,
  CREDENTIAL_SOURCE_LABEL,
  DATABASE_STATE_LABEL,
  operationNotices,
  type OperationNoticeKind,
  PYTHON_STATE_LABEL,
  strategyStatusView,
  uptime,
} from '../presentation';
import { ConnectionDetails } from './ConnectionView';

/** Local, read-only state only: polling never reaches IQ Option. */
const POLL_MS = 5000;

const dash = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value));

export function OperationNotices({
  diagnostics,
  errorCode,
  online,
  omit = [],
}: {
  diagnostics: Diagnostics | null;
  errorCode: string | null;
  online: boolean;
  /** Notices the hosting view already shows in its own way. */
  omit?: OperationNoticeKind[];
}) {
  const notices = operationNotices(diagnostics, errorCode, online).filter((notice) => !omit.includes(notice.kind));
  if (notices.length === 0) return null;
  return (
    <div className="tp-notice-list" role="status">
      {notices.map((notice) => (
        <div key={notice.kind} className={`tp-explanation tone-${notice.tone}`} data-notice={notice.kind}>
          <strong>{notice.label}</strong>
          <p>{notice.detail}</p>
        </div>
      ))}
    </div>
  );
}

export function DiagnosticsDetails({
  diagnostics,
  connection,
  errorCode,
  online,
  nowMs,
}: {
  diagnostics: Diagnostics | null;
  connection: Connection | null;
  errorCode: string | null;
  online: boolean;
  nowMs: number;
}) {
  const backendDown = errorCode === 'BACKEND_UNREACHABLE' || !online;
  const d = backendDown ? null : diagnostics;
  const session = connectionDiagnostic(d ? { state: d.connection.state } : null, errorCode, online);
  const strategy = d ? strategyStatusView(d.strategy.status) : null;

  return (
    <>
      <OperationNotices diagnostics={d} errorCode={errorCode} online={online} />

      <div className="tp-metrics-grid" data-diagnostics-overview>
        <article className="tp-metric-card" data-card="backend">
          <div className="tp-section-head">
            <span><Server size={16} /> Backend</span>
            <span className={`tp-badge ${d ? '' : 'muted'}`}>{d ? 'no ar' : backendDown ? 'fora do ar' : '—'}</span>
          </div>
          <dl className="tp-metric-list">
            <div><dt>Ativo há</dt><dd>{d ? uptime(d.backend.uptimeSeconds) : '—'}</dd></div>
            <div><dt>Node · modo</dt><dd>{d ? `${d.backend.nodeVersion} · ${d.backend.mode}` : '—'}</dd></div>
            <div><dt>Histórico (SQLite)</dt><dd>{d ? (d.storage.history === 'ENABLED' ? 'ativo' : 'desativado') : '—'}</dd></div>
          </dl>
        </article>

        <article className="tp-metric-card" data-card="python">
          <div className="tp-section-head">
            <span><Cpu size={16} /> Motor Python</span>
            <span className={`tp-badge ${d?.pythonEngine.state === 'CONFIGURED' ? '' : 'muted'}`}>{d ? PYTHON_STATE_LABEL[d.pythonEngine.state] ?? d.pythonEngine.state : '—'}</span>
          </div>
          <dl className="tp-metric-list">
            <div><dt>Executável</dt><dd>{d ? (d.pythonEngine.executableFound ? 'encontrado' : 'não encontrado') : '—'}</dd></div>
            <div><dt>Pasta quant-engine</dt><dd>{d ? (d.pythonEngine.workingDirectoryFound ? 'encontrada' : 'não encontrada') : '—'}</dd></div>
            <div><dt>Processo do gateway</dt><dd>{dash(d?.pythonEngine.workerState)}</dd></div>
          </dl>
        </article>

        <article className="tp-metric-card" data-card="iq">
          <div className="tp-section-head">
            <span><PlugZap size={16} /> IQ Option</span>
            <span className={`tp-badge ${d?.connection.accountMode === 'PRACTICE' ? '' : 'muted'}`}>{d?.connection.accountMode ?? 'PRACTICE não confirmado'}</span>
          </div>
          <dl className="tp-metric-list">
            <div><dt>Conexão</dt><dd data-connection-state={session.kind}>{session.label}</dd></div>
            <div><dt>Origem das credenciais</dt><dd>{d?.connection.credentialSource ? CREDENTIAL_SOURCE_LABEL[d.connection.credentialSource] : '—'}</dd></div>
            <div><dt>Última leitura de candles</dt><dd>{d?.connection.lastSuccessfulRequestAt ? `${timeUTC(d.connection.lastSuccessfulRequestAt)} · ${ago(d.connection.lastSuccessfulRequestAt, nowMs)}` : '—'}</dd></div>
            <div><dt>Motivo do bloqueio</dt><dd>{dash(d?.connection.haltCode ?? d?.connection.lastErrorCode)}</dd></div>
          </dl>
          <p className="tp-muted">Só a origem das credenciais é exibida; e-mail e senha nunca chegam ao painel.</p>
        </article>

        <article className="tp-metric-card" data-card="collection">
          <div className="tp-section-head">
            <span><Download size={16} /> Coleta histórica</span>
            <span className={`tp-badge ${d?.collection.state === 'COMPLETED' ? '' : d?.collection.state === 'IN_PROGRESS' ? 'warn' : 'muted'}`}>
              {d ? COLLECTION_STATE_LABEL[d.collection.state] ?? d.collection.state : '—'}
            </span>
          </div>
          <p className="tp-muted">{d?.collection.detail ?? '—'}</p>
          {d && d.collection.steps.length > 0 && (
            <dl className="tp-metric-list">
              {d.collection.steps.map((step) => (
                <div key={step.name}>
                  <dt>{step.name}</dt>
                  <dd>{step.finished ? 'concluída' : step.stopReason ?? 'aberta'} · {dash(step.requests)} req · {dash(step.candlesReceived)} candles</dd>
                </div>
              ))}
            </dl>
          )}
        </article>

        <article className="tp-metric-card" data-card="strategy">
          <div className="tp-section-head">
            <span><Database size={16} /> Estratégia</span>
            <span className={`tp-badge ${strategy?.tone === 'ok' ? '' : strategy?.tone === 'warn' ? 'warn' : 'muted'}`}>{strategy?.label ?? '—'}</span>
          </div>
          <dl className="tp-metric-list">
            <div><dt>Versão</dt><dd>{d ? `${d.strategy.id}@${d.strategy.version}` : '—'}</dd></div>
            <div><dt>Ativo</dt><dd>{dash(d?.strategy.symbol)}</dd></div>
            <div><dt>Backtest</dt><dd>{d ? DATABASE_STATE_LABEL[d.storage.backtestDatabase] : '—'}</dd></div>
            <div><dt>Avaliados no teste</dt><dd>{d && d.strategy.holdoutEvaluated !== null ? `${d.strategy.holdoutEvaluated} de ${d.strategy.minimumSample ?? '—'}` : '—'}</dd></div>
          </dl>
        </article>
      </div>

      <article className="tp-metric-card tp-checklist-card" data-card="validation">
        <div className="tp-section-head">
          <span><ListChecks size={16} /> O que falta para validar a estratégia</span>
          <span className={`tp-badge ${d?.validation.complete ? '' : 'muted'}`}>{d ? (d.validation.complete ? 'completo' : 'incompleto') : '—'}</span>
        </div>
        {d ? (
          <>
            {d.validation.blockingReason && (
              <p className="tp-muted" data-blocking-reason>
                Próximo bloqueio: <strong>{d.validation.blockingReason}</strong>
              </p>
            )}
            <ol className="tp-check-list">
              {d.validation.steps.map((step) => {
                const view = checkStateView(step.state);
                return (
                  <li key={step.id} className={`tone-${view.tone}`} data-step={step.id} data-state={step.state}>
                    <span className="tp-check-mark" aria-hidden="true">{view.symbol}</span>
                    <span>
                      <strong>{step.label}</strong> <span className="tp-check-state">{view.label}</span>
                      <br />
                      <span className="tp-muted">{step.detail}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <p className="tp-muted">Sem resposta do backend: estado desconhecido.</p>
        )}
      </article>

      {!backendDown && connection && (
        <>
          <h3 className="tp-subhead">Sessão IQ Option PRACTICE</h3>
          <ConnectionDetails view={connection} errorCode={null} online={online} nowMs={nowMs} />
        </>
      )}
    </>
  );
}

export default function DiagnosticsView({ online }: { online: boolean }) {
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!online) return;
    let controller = new AbortController();

    const load = () => {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      Promise.all([getDiagnostics(signal), getConnection(signal)])
        .then(([nextDiagnostics, nextConnection]) => {
          setDiagnostics(nextDiagnostics);
          setConnection(nextConnection);
          setErrorCode(null);
          setNowMs(Date.now());
        })
        .catch((reason: unknown) => {
          if (signal.aborted) return;
          setErrorCode(reason instanceof LiveRequestError ? reason.code ?? 'ERROR' : 'ERROR');
          setNowMs(Date.now());
        });
    };

    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [online]);

  return (
    <section className="tp-section-view" data-view="diagnostics">
      <div className="tp-view-head">
        <div>
          <span className="tp-eyebrow">DIAGNÓSTICO LOCAL</span>
          <h2>Operação local</h2>
          <p className="tp-muted">
            Backend, motor Python, sessão IQ Option PRACTICE, coleta e estratégia. Esta tela só lê o estado local do backend: não faz login, não consulta
            a IQ Option e não envia ordens.
          </p>
        </div>
      </div>
      {errorCode && errorCode !== 'BACKEND_UNREACHABLE' && (
        <div className="tp-empty tone-error"><strong>Não foi possível ler o diagnóstico ({errorCode}).</strong></div>
      )}
      <DiagnosticsDetails diagnostics={diagnostics} connection={connection} errorCode={errorCode} online={online} nowMs={nowMs} />
    </section>
  );
}
