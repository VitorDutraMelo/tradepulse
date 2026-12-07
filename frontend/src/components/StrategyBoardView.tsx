import { useEffect, useState } from 'react';
import { Database, FlaskConical, Gauge, ListChecks, ShieldAlert, Sigma } from 'lucide-react';

import { timeUTC } from '../api';
import { LiveRequestError } from '../live';
import {
  DATABASE_STATE_LABEL,
  drawdown,
  interval,
  pct,
  strategyStatusView,
  units,
  VERDICT_LABEL,
} from '../presentation';
import { getDiagnostics, type Diagnostics } from '../diagnostics';
import { getStrategyBoard, type ArmSummary, type StrategyBoard } from '../strategyBoard';
import { OperationNotices } from './DiagnosticsView';

const dash = (value: number | string | null | undefined) => (value === null || value === undefined ? '—' : String(value));
const p = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value.toFixed(4));

function Counts({ summary, minimum }: { summary: ArmSummary; minimum?: number }) {
  return (
    <dl className="tp-metric-list">
      <div><dt>Decisões (CALL · PUT · WAIT)</dt><dd>{summary.decisions} ({summary.call} · {summary.put} · {summary.wait})</dd></div>
      <div><dt>Candidatos</dt><dd>{summary.candidates}</dd></div>
      <div><dt>Avaliados{minimum ? ` (mínimo ${minimum})` : ''}</dt><dd>{summary.evaluated}</dd></div>
      <div><dt>Indisponíveis</dt><dd>{summary.unavailable} {summary.unavailableFraction !== null ? `(${pct(summary.unavailableFraction)})` : ''}</dd></div>
      <div><dt>Excluídos (inválidos · fim dos dados · n/a)</dt><dd>{summary.invalid} · {summary.endOfData} · {summary.notApplicable}</dd></div>
      <div><dt>Favoráveis · desfavoráveis · empates</dt><dd>{summary.favorable} · {summary.unfavorable} · {summary.draws}</dd></div>
      <div><dt>Taxa favorável</dt><dd>{summary.evaluated ? `${pct(summary.rate)} de ${summary.evaluated}` : '—'}</dd></div>
      <div><dt>IC 95% (Wilson)</dt><dd>{interval(summary.wilson95)}</dd></div>
    </dl>
  );
}

export function StrategyBoardDetails({ board }: { board: StrategyBoard }) {
  const status = strategyStatusView(board.status.status);
  const bt = board.backtest;
  const r = bt?.robustness ?? null;

  return (
    <>
      <div className={`tp-explanation tone-${status.tone}`} data-strategy-status={board.status.status} role="status">
        <strong>Estado: {status.label}</strong>
        <p>{status.detail}</p>
        <ul>
          {board.status.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </div>

      <div className="tp-metrics-grid">
        <article className="tp-metric-card" data-card="rules">
          <div className="tp-section-head">
            <span><ListChecks size={16} /> Regras</span>
            <span className="tp-badge muted">v{board.strategy.version}</span>
          </div>
          <p className="tp-muted">
            {board.strategy.symbol} · sinal {board.strategy.signalTimeframe.toUpperCase()} · contexto {board.strategy.contextTimeframe.toUpperCase()} ·{' '}
            {board.strategy.indicators.join(', ')} · somente candles fechados
          </p>
          <ul className="tp-rule-list">
            {board.strategy.rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          <p className="tp-muted">
            Avaliação {board.strategy.evaluation.methodologyVersion}: entrada no {board.strategy.evaluation.entry}; expiração no {board.strategy.evaluation.expiration}.
          </p>
        </article>

        <article className="tp-metric-card" data-card="data">
          <div className="tp-section-head">
            <span><Database size={16} /> Dados</span>
            <span className={`tp-badge ${bt ? '' : 'muted'}`}>{bt ? bt.sourceKind : 'sem dados reais'}</span>
          </div>
          <p className="tp-muted">{DATABASE_STATE_LABEL[board.databaseState]}</p>
          {bt ? (
            <dl className="tp-metric-list">
              {bt.datasets.map((dataset) => (
                <div key={dataset.timeframe}>
                  <dt>{dataset.timeframe.toUpperCase()} · {dataset.candles} candles</dt>
                  <dd>{timeUTC(dataset.firstOpenTime)} → {timeUTC(dataset.lastOpenTime)} · lacunas {dataset.gaps} ({pct(dataset.gapFraction)})</dd>
                </div>
              ))}
              <div><dt>Qualidade</dt><dd>{bt.quality.blocked ? `bloqueada: ${bt.quality.reasons.join('; ')}` : 'dentro dos limites'}</dd></div>
              <div><dt>Período de teste reservado</dt><dd>{pct(bt.partition.holdoutFraction)} · desde {timeUTC(bt.partition.holdoutStartsAt)}</dd></div>
              <div><dt>Execução</dt><dd>{timeUTC(bt.createdAt)}</dd></div>
            </dl>
          ) : (
            <p className="tp-muted">Nenhum candle real coletado ainda. Nenhuma métrica é exibida sem dados reais.</p>
          )}
        </article>
      </div>

      {bt && (
        <>
          <div className="tp-metrics-grid">
            <article className="tp-metric-card" data-card="holdout">
              <div className="tp-section-head"><span><Sigma size={16} /> Período de teste</span></div>
              <Counts summary={bt.holdout} minimum={bt.minimumSample.evaluatedRequired} />
              {bt.hypotheses.map((h) => (
                <p className="tp-muted" key={h.id}>
                  {h.id}: n {h.n} · p {p(h.pValue)} · Holm {p(h.holmAdjustedP)} · {h.conclusion}
                </p>
              ))}
            </article>
            <article className="tp-metric-card" data-card="all">
              <div className="tp-section-head"><span><Sigma size={16} /> Período completo (descritivo)</span></div>
              <Counts summary={bt.all} />
            </article>
          </div>

          {r && (
            <>
              <div className="tp-metrics-grid">
                <article className="tp-metric-card" data-card="risk">
                  <div className="tp-section-head">
                    <span><ShieldAlert size={16} /> Risco e drawdown</span>
                    <span className="tp-badge muted">payout {r.payout} · empate {r.drawModel}</span>
                  </div>
                  <dl className="tp-metric-list">
                    <div><dt>Acumulado teórico (total · teste)</dt><dd>{units(r.risk.all.cumulativeUnits)} · {units(r.risk.holdout.cumulativeUnits)}</dd></div>
                    <div><dt>Valor esperado por avaliação</dt><dd>{p(r.risk.all.expectedValuePerDecision)}</dd></div>
                    <div><dt>Drawdown máximo observado</dt><dd>{drawdown(r.risk.all.maxDrawdownUnits)}</dd></div>
                    <div><dt>Maior sequência desfavorável</dt><dd>{dash(r.risk.all.longestLosingStreak)}</dd></div>
                  </dl>
                  <h4>Bootstrap em blocos</h4>
                  {r.bootstrap.status === 'COMPUTED' ? (
                    <dl className="tp-metric-list">
                      <div><dt>Acumulado p5 · mediana · p95</dt><dd>{units(r.bootstrap.finalUnits.p05)} · {units(r.bootstrap.finalUnits.p50)} · {units(r.bootstrap.finalUnits.p95)}</dd></div>
                      <div><dt>Drawdown mediana · p95 · p99</dt><dd>{drawdown(r.bootstrap.maxDrawdownUnits.p50)} · {drawdown(r.bootstrap.maxDrawdownUnits.p95)} · {drawdown(r.bootstrap.maxDrawdownUnits.p99)}</dd></div>
                      <div><dt>P(acumulado &lt; 0)</dt><dd>{pct(r.bootstrap.probabilityFinalBelowZero)}</dd></div>
                      <div><dt>Blocos · reamostragens</dt><dd>{r.bootstrap.blockLength} · {r.bootstrap.iterations}</dd></div>
                    </dl>
                  ) : (
                    <p className="tp-muted">Amostra insuficiente: {r.bootstrap.evaluated} avaliados (mínimo {r.bootstrap.required}).</p>
                  )}
                  <p className="tp-muted">Unidades de stake teóricas: não são operações nem lucro.</p>
                </article>

                <article className="tp-metric-card" data-card="walk-forward">
                  <div className="tp-section-head">
                    <span><Gauge size={16} /> Walk-forward</span>
                    <span className="tp-badge muted">{VERDICT_LABEL[r.walkForward.verdict]}</span>
                  </div>
                  <div className="tp-history-table">
                    <table>
                      <thead><tr><th>Janela</th><th>Avaliados</th><th>Taxa</th><th>IC 95%</th><th>VE</th></tr></thead>
                      <tbody>
                        {r.walkForward.windows.map((w) => (
                          <tr key={w.index} className={w.sufficient ? '' : 'tp-dim'}>
                            <td>{w.index + 1} · {timeUTC(w.from)}</td>
                            <td>{w.summary.evaluated}</td>
                            <td>{pct(w.summary.rate)}</td>
                            <td>{interval(w.summary.wilson95)}</td>
                            <td>{p(w.expectedValue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="tp-muted">{r.walkForward.note}</p>
                </article>
              </div>

              <article className="tp-metric-card" data-card="sensitivity">
                <div className="tp-section-head">
                  <span><FlaskConical size={16} /> Sensibilidade dos limites</span>
                  <span className="tp-badge muted">{r.sensitivity ? VERDICT_LABEL[r.sensitivity.verdict] : 'não calculada'}</span>
                </div>
                {r.sensitivity && (
                  <>
                    <div className="tp-history-table">
                      <table>
                        <thead><tr><th>Variante</th><th>Candidatos</th><th>Avaliados</th><th>Taxa</th><th>IC 95%</th><th>VE</th></tr></thead>
                        <tbody>
                          {r.sensitivity.rows.map((row) => (
                            <tr key={row.id}>
                              <td>{row.production ? <strong>{row.label}</strong> : row.label}</td>
                              <td>{row.summary.candidates}</td>
                              <td>{row.summary.evaluated}</td>
                              <td>{pct(row.summary.rate)}</td>
                              <td>{interval(row.summary.wilson95)}</td>
                              <td>{p(row.expectedValue)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="tp-muted">{r.sensitivity.note}</p>
                  </>
                )}
              </article>
            </>
          )}
        </>
      )}

      <p className="tp-muted" data-notices>
        {board.notices.join(' ')}
      </p>
    </>
  );
}

export default function StrategyBoardView({ online }: { online: boolean }) {
  const [board, setBoard] = useState<StrategyBoard | null>(null);
  const [error, setError] = useState('');
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    // Local diagnostics only (no IQ request): data, collection and status notices.
    getDiagnostics(controller.signal)
      .then(setDiagnostics)
      .catch(() => setDiagnostics(null));
    getStrategyBoard(controller.signal)
      .then((data) => {
        setBoard(data);
        setError('');
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setErrorCode(reason instanceof LiveRequestError ? reason.code ?? 'ERROR' : 'ERROR');
        setError(reason instanceof LiveRequestError && reason.code === 'BACKEND_UNREACHABLE' ? 'Backend indisponível.' : 'Não foi possível ler o Strategy Board.');
      });
    return () => controller.abort();
  }, [online]);

  return (
    <section className="tp-section-view" data-view="strategy">
      <div className="tp-view-head">
        <div>
          <span className="tp-eyebrow">STRATEGY BOARD</span>
          <h2>{board ? board.strategy.label : 'Estratégia M5'}</h2>
          <p className="tp-muted">
            Uma estratégia versionada e as evidências de backtest com candles reais da IQ Option PRACTICE. Resultados teóricos; nenhuma ordem é enviada.
          </p>
        </div>
      </div>
      <OperationNotices diagnostics={diagnostics} errorCode={errorCode} online={online} omit={['STRATEGY_BLOCKED', 'CRITERIA_FAILED']} />
      {online && error && errorCode !== 'BACKEND_UNREACHABLE' && <div className="tp-empty tone-error"><strong>{error}</strong></div>}
      {board && <StrategyBoardDetails board={board} />}
    </section>
  );
}
