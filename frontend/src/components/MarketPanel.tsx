import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock3,
  FlaskConical,
  GitBranch,
  History,
  ShieldCheck,
} from 'lucide-react';

import { number, timeUTC } from '../api';
import CandlestickChart from './charts/CandlestickChart';
import {
  CYCLE_PHASE_LABEL,
  DATA_STATE_LABEL,
  EVALUATION_STATUS_LABEL,
  LIFECYCLE_STATE_LABEL,
  SIGNAL_STATUS_LABEL,
  formatMs,
  getLifecycle,
  type LifecycleRecord,
  type LiveResult,
  type LiveTimeframe,
} from '../live';
import {
  ema200WarmingUp,
  explain,
  indicatorRows,
  m15Context,
  secondsUntil,
  shortTime,
} from '../presentation';

export const ASSETS = [
  'EURUSD-OTC',
  'GBPUSD-OTC',
  'USDJPY-OTC',
  'EURJPY-OTC',
  'EURGBP-OTC',
  'AUDUSD-OTC',
  'USDCAD-OTC',
  'AUDCAD-OTC',
];

/** The experimental M5 engine is limited to GBPUSD-OTC (decision N.10). */
export const M5_ENGINE_ASSETS = ['GBPUSD-OTC'];

export type Slot = {
  symbol: string;
  timeframe: LiveTimeframe;
  result: LiveResult | null;
  error: string;
  errorCode: string | null;
  loading: boolean;
  updated: number | null;
};

type Props = {
  slot: Slot;
  index: number;
  now: number;
  online: boolean;
  onConfigure: (change: Partial<Pick<Slot, 'symbol' | 'timeframe'>>) => void;
  /** Disabled in static rendering tests. */
  showChart?: boolean;
  history?: LifecycleRecord[] | null;
};

function countdown(seconds: number | null, past: string): string {
  if (seconds === null) return '—';
  if (seconds <= 0) return past;
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

function useLifecycleHistory(symbol: string, timeframe: LiveTimeframe, enabled: boolean, refreshKey: string | null) {
  const [records, setRecords] = useState<LifecycleRecord[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    getLifecycle(symbol, timeframe, 6, controller.signal)
      .then((list) => setRecords(list))
      .catch(() => {
        if (!controller.signal.aborted) setRecords(null);
      });
    return () => controller.abort();
  }, [symbol, timeframe, enabled, refreshKey]);

  return records;
}

export default function MarketPanel({ slot, index, now, online, onConfigure, showChart = true, history }: Props) {
  const view = slot.result?.view ?? null;
  const publication = view?.publication ?? null;
  const signal = publication?.signal;
  const timing = publication?.timing;
  const lifecycle = publication?.lifecycle ?? null;
  const analysis = publication?.analysis;
  const current = view?.dataState === 'CURRENT' && !slot.error && online;
  const status = signal?.status;
  const showAction = current && (status === 'EXPERIMENTAL_CANDIDATE' || status === 'WAIT');
  const action = showAction ? signal!.action : 'WAIT';
  const m5Unavailable = slot.timeframe === '5m' && !M5_ENGINE_ASSETS.includes(slot.symbol);
  const explanation = explain({
    symbol: slot.symbol,
    timeframe: slot.timeframe,
    view,
    error: slot.error,
    errorCode: slot.errorCode,
    online,
    m5Assets: M5_ENGINE_ASSETS,
  });
  const rows = indicatorRows(slot.timeframe, analysis);
  const warming = ema200WarmingUp(analysis);
  const context = slot.timeframe === '5m' ? m15Context(analysis) : null;
  const fetched = useLifecycleHistory(
    slot.symbol,
    slot.timeframe,
    history === undefined && !m5Unavailable && online,
    `${lifecycle?.analysisId ?? ''}:${lifecycle?.state ?? ''}`,
  );
  const recent = history === undefined ? fetched : history;
  const expiresIn = secondsUntil(signal?.theoreticalExpirationTime, now);
  const toleranceEnd =
    publication && signal ? new Date(Date.parse(publication.candleCloseTime) + signal.toleranceMs).toISOString() : null;
  const nextClose = secondsUntil(view?.nextCloseTime, now);

  return (
    <article className="tp-market" data-explanation={explanation.kind}>
      <div className="tp-market-top">
        <div>
          <span className="tp-eyebrow">MERCADO / {index + 1}</span>
          <h3>
            {slot.symbol.replace('-OTC', '')} <span>OTC</span>
          </h3>
        </div>

        <span className={`tp-status ${current ? 'ok' : ''}`}>
          {!online
            ? 'Offline'
            : slot.loading && !view
              ? 'Consultando'
              : slot.error
                ? 'Indisponível'
                : view
                  ? DATA_STATE_LABEL[view.dataState]
                  : 'Sem dados'}
        </span>
      </div>

      <div className="tp-selectors">
        <label>
          Ativo
          <select value={slot.symbol} onChange={(event) => onConfigure({ symbol: event.target.value })}>
            {ASSETS.map((asset) => (
              <option key={asset} value={asset}>
                {asset}
              </option>
            ))}
          </select>
        </label>

        <label>
          Período
          <select
            value={slot.timeframe}
            onChange={(event) => onConfigure({ timeframe: event.target.value as LiveTimeframe })}
          >
            <option value="1m">M1</option>
            <option value="5m">M5 (experimental)</option>
          </select>
        </label>
      </div>

      <div className="tp-strategy-line">
        <span className="tp-badge">
          {view?.strategy.label ?? (slot.timeframe === '5m' ? 'Motor M5 experimental' : 'Estratégia M1')}
        </span>
        {view && <span className="tp-badge muted">v{view.strategy.version}</span>}
        {(view?.strategy.experimentalEngine || slot.timeframe === '5m') && (
          <span className="tp-badge warn">
            <FlaskConical size={12} /> Motor experimental
          </span>
        )}
        {warming && (
          <span className="tp-badge warn" data-testid="warming">
            <AlertTriangle size={12} /> EMA 200 em aquecimento · experimental
          </span>
        )}
        <span className="tp-badge muted">Metodologia provisória · não operacional</span>
      </div>

      <div className="tp-primary">
        <section className="tp-chart">
          <div className="tp-section-head">
            <span>
              <BarChart3 size={16} />
              Gráfico de candles
            </span>
            <span className="tp-muted">IQ OPTION · {slot.timeframe.toUpperCase()}</span>
          </div>

          {showChart ? (
            online ? (
              <CandlestickChart
                symbol={slot.symbol}
                timeframe={slot.timeframe}
                referenceOpenTime={publication?.candleOpenTime ?? null}
              />
            ) : (
              <div className="tp-chart-empty" role="status">
                <strong>Sem internet</strong>
                <p>Os candles não são exibidos enquanto o navegador estiver offline.</p>
              </div>
            )
          ) : null}
        </section>

        <section className={`tp-signal ${showAction ? action.toLowerCase() : 'wait'}`}>
          <span className="tp-eyebrow">
            {slot.timeframe === '5m' ? 'CANDIDATO DO MOTOR M5' : 'SINAL DA ANÁLISE'}
          </span>

          <div className="tp-action">{slot.loading && !view ? '...' : showAction ? action : '—'}</div>

          <div className={`tp-explanation tone-${explanation.tone}`} data-kind={explanation.kind}>
            <strong>{explanation.title}</strong>
            <span>{explanation.detail}</span>
            {explanation.conditions.length > 0 && (
              <ul>
                {explanation.conditions.map((condition) => (
                  <li key={condition}>{condition}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="tp-lifecycle-line">
            <span className="tp-badge muted" title="Estado do ciclo de vida da análise">
              <GitBranch size={12} /> {lifecycle ? LIFECYCLE_STATE_LABEL[lifecycle.state] : status ? SIGNAL_STATUS_LABEL[status] : 'Sem análise'}
            </span>
            {view?.cycle.phase && (
              <span className="tp-badge muted" title="O que o backend está fazendo agora">
                <Clock3 size={12} /> {CYCLE_PHASE_LABEL[view.cycle.phase]}
              </span>
            )}
          </div>

          <div className="tp-signal-details">
            <div>
              <span>Preço teórico (fech. candle ref.)</span>
              <strong>{publication ? number(signal?.theoreticalReferencePrice) : '—'}</strong>
            </div>
            <div>
              <span>Preço observado na publicação</span>
              <strong>{publication ? number(signal?.observedQuoteAtPublication?.price) : '—'}</strong>
            </div>
            <div>
              <span>Entrada teórica (não realizada)</span>
              <strong>{publication ? timeUTC(signal?.theoreticalEntryTime) : '—'}</strong>
            </div>
            <div>
              <span>Expiração teórica</span>
              <strong>
                {publication && signal?.theoreticalExpirationTime
                  ? `${timeUTC(signal.theoreticalExpirationTime)} · ${countdown(expiresIn, 'expirada')}`
                  : '—'}
              </strong>
            </div>
            <div>
              <span>Publicado · atraso · tolerância</span>
              <strong>
                {publication
                  ? `${timeUTC(publication.publishedAt)} · ${formatMs(signal?.publicationDelayMs)} · ${formatMs(signal?.toleranceMs)} (${signal?.timeliness === 'ON_TIME' ? 'no prazo' : 'atrasado'})`
                  : '—'}
              </strong>
            </div>
            <div>
              <span>Janela da tolerância</span>
              <strong>{toleranceEnd ? `até ${shortTime(toleranceEnd)}` : '—'}</strong>
            </div>
          </div>

          <div className="tp-signal-footer">
            <ShieldCheck size={15} />
            Somente análise · Sem execução · PRACTICE
          </div>
        </section>
      </div>

      <section className="tp-indicators">
        <div className="tp-section-head">
          <span>
            <Activity size={16} />
            Indicadores usados pela estratégia
          </span>
          <span className="tp-muted">
            {publication
              ? `Candle ${timeUTC(publication.candleOpenTime)} → ${timeUTC(publication.candleCloseTime)}`
              : 'Último candle fechado'}
          </span>
        </div>

        <div className="tp-indicator-grid">
          {rows.map((item) => (
            <div className={`tp-indicator ${current ? '' : 'tp-dim'}`} key={item.key} data-indicator={item.key}>
              <span>{item.label}</span>
              <strong>{publication && item.value !== null ? number(item.value, item.digits) : '—'}</strong>
              {item.note && <small className={item.additionalFilter ? 'tp-note-filter' : 'tp-note'}>{item.note}</small>}
            </div>
          ))}
        </div>
      </section>

      {context && (
        <section className={`tp-context kind-${context.kind.toLowerCase()}`} data-m15={context.kind}>
          <div className="tp-section-head">
            <span>
              <BarChart3 size={16} />
              Contexto M15 usado pelo motor M5
            </span>
            <span className="tp-muted">
              {context.latestCloseTime ? `Último M15 fechado ${shortTime(context.latestCloseTime)}` : '—'}
            </span>
          </div>
          <strong>{context.label}</strong>
          <p className="tp-muted">
            {context.marketConclusion
              ? `Estrutura ${context.structure ?? '—'} · candles contíguos ${context.contiguousCandles ?? '—'} · EMA 200 ${context.ema200Convergence === 'WARMING_UP' ? 'em aquecimento' : context.ema200Convergence === 'CONVERGED' ? 'convergida' : '—'}`
              : 'Sem dados suficientes ou atualizados: isso não é uma leitura de tendência.'}
            {context.referenceCloseTime && ` · alinhado ao fechamento M5 de ${shortTime(context.referenceCloseTime)}`}
            {context.discardedAfterReference > 0 && ` · ${context.discardedAfterReference} candle(s) M15 posterior(es) descartado(s)`}
          </p>
        </section>
      )}

      <div className="tp-lower">
        <section className="tp-reasons">
          <div className="tp-section-head">
            <span>
              <CheckCircle2 size={16} />
              Motivos do motor
            </span>
          </div>

          {publication && signal?.reasons.length ? (
            <ul className={current ? '' : 'tp-dim'}>
              {signal.reasons.map((reason, position) => (
                <li key={position}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p className="tp-muted">{explanation.detail || 'Motivos disponíveis após uma análise publicada.'}</p>
          )}
        </section>

        <section className="tp-meta">
          <div className="tp-section-head">
            <span>
              <Clock3 size={16} />
              Dados, horários e latência
            </span>
          </div>

          <dl>
            <div>
              <dt>Atualidade</dt>
              <dd>{view ? DATA_STATE_LABEL[view.dataState] : '—'}</dd>
            </div>
            <div>
              <dt>Análise (id)</dt>
              <dd className="tp-wrap">{publication?.analysisId ?? publication?.candleId ?? '—'}</dd>
            </div>
            <div>
              <dt>Próximo fechamento</dt>
              <dd>{view ? `${timeUTC(view.nextCloseTime)} · ${countdown(nextClose, 'agora')}` : '—'}</dd>
            </div>
            <div>
              <dt>Dados recebidos</dt>
              <dd>{timeUTC(timing?.dataReceivedAt)}</dd>
            </div>
            <div>
              <dt>Análise concluída</dt>
              <dd>{timeUTC(timing?.analysisCompletedAt)}</dd>
            </div>
            <div>
              <dt>Latência coleta / proc. / total</dt>
              <dd>
                {timing
                  ? `${formatMs(timing.collectionLatencyMs)} / ${formatMs(timing.processingLatencyMs)} / ${formatMs(timing.totalLatencyFromCloseMs)}`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Tentativas · cache</dt>
              <dd>{timing ? `${timing.attempts} · ${timing.cacheHit ? 'sim' : 'não'}` : '—'}</dd>
            </div>
            <div>
              <dt>Conta · sessão</dt>
              <dd>{view ? `${view.gateway.accountMode ?? '—'} · ${view.gateway.sessionState ?? '—'}` : '—'}</dd>
            </div>
            <div>
              <dt>Avaliação</dt>
              <dd>{lifecycle ? EVALUATION_STATUS_LABEL[lifecycle.evaluation.status] : '—'}</dd>
            </div>
            <div>
              <dt>Consulta ao backend</dt>
              <dd>{slot.updated ? timeUTC(new Date(slot.updated).toISOString()) : '—'}</dd>
            </div>
          </dl>
        </section>
      </div>

      <details className="tp-history">
        <summary>
          <History size={14} /> Ciclo de vida e análises recentes
        </summary>
        {lifecycle && (
          <ol className="tp-timeline">
            {lifecycle.history.map((entry, position) => (
              <li key={position}>
                <strong>{LIFECYCLE_STATE_LABEL[entry.state]}</strong> · {shortTime(entry.at)} · {entry.reason}
              </li>
            ))}
          </ol>
        )}
        {recent && recent.length > 0 ? (
          <div className="tp-history-table">
            <table>
              <thead>
                <tr>
                  <th>Candle (abertura)</th>
                  <th>Direção</th>
                  <th>Estado</th>
                  <th>Atraso</th>
                  <th>Avaliação</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((item) => (
                  <tr key={item.analysisId}>
                    <td>{shortTime(item.timeline.candleOpenTime)}</td>
                    <td>{item.direction}</td>
                    <td>{LIFECYCLE_STATE_LABEL[item.state]}</td>
                    <td>{formatMs(item.timeliness.publicationDelayMs)}</td>
                    <td>{EVALUATION_STATUS_LABEL[item.evaluation.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="tp-muted">Registros do backend local (memória + log de eventos). Histórico completo e métricas no bloco A.7.</p>
          </div>
        ) : (
          <p className="tp-muted">Nenhum registro de ciclo de vida disponível.</p>
        )}
      </details>

      <details className="tp-json">
        <summary>Ver resposta técnica JSON</summary>
        <pre>{slot.result ? JSON.stringify(slot.result.raw, null, 2) : 'Sem resposta disponível.'}</pre>
      </details>
    </article>
  );
}
