import { useEffect, useState } from 'react';
import { Download, History, X } from 'lucide-react';

import { number, timeUTC } from '../api';
import {
  exportUrl,
  getHistoryDetail,
  listHistory,
  type HistoryDetail,
  type HistoryFilters,
  type HistoryPage,
} from '../history';
import { LIFECYCLE_STATE_LABEL, formatMs, type LifecycleState } from '../live';
import { EVALUATION_LABEL, conditionLabel, historyResult, m15Context } from '../presentation';
import { ASSETS } from './MarketPanel';

const PAGE_SIZE = 25;

/** '1m' → 'M1', '5m' → 'M5' (same labels as the dashboard). */
export function timeframeLabel(timeframe: string): string {
  const match = /^(\d+)([mh])$/.exec(timeframe);
  return match ? `${match[2] === 'h' ? 'H' : 'M'}${match[1]}` : timeframe;
}

const STATES = Object.keys(LIFECYCLE_STATE_LABEL) as LifecycleState[];

export function HistoryTable({
  page,
  onOpen,
}: {
  page: HistoryPage;
  onOpen?: (analysisId: string) => void;
}) {
  if (page.total === 0) {
    return (
      <div className="tp-empty" data-empty="history">
        <strong>Nenhuma análise registrada</strong>
        <p>
          O histórico é preenchido pelo backend a cada candle fechado analisado na conta PRACTICE. Nenhum dado é
          inventado para preencher esta tela.
        </p>
      </div>
    );
  }

  return (
    <div className="tp-history-table tp-history-full">
      <table>
        <thead>
          <tr>
            <th>Candle (fech.)</th>
            <th>Ativo</th>
            <th>TF</th>
            <th>Direção</th>
            <th>Estado</th>
            <th>Motivo</th>
            <th>Preço ref.</th>
            <th>Expiração</th>
            <th>Resultado teórico</th>
            <th>Atraso</th>
          </tr>
        </thead>
        <tbody>
          {page.items.map((item) => {
            const result = historyResult(item);
            const motive =
              item.direction === 'WAIT'
                ? item.failedConditions.length
                  ? conditionLabel(item.failedConditions[0])
                  : (item.reason ?? item.waitCategory ?? '—')
                : (item.reason ?? '—');

            return (
              <tr key={item.analysisId} data-analysis={item.analysisId}>
                <td>
                  {onOpen ? (
                    <button className="tp-link" onClick={() => onOpen(item.analysisId)}>
                      {timeUTC(item.candleCloseTime)}
                    </button>
                  ) : (
                    timeUTC(item.candleCloseTime)
                  )}
                </td>
                <td>{item.symbol}</td>
                <td>{timeframeLabel(item.timeframe)}</td>
                <td className={`tp-dir ${item.direction.toLowerCase()}`}>{item.direction}</td>
                <td>{LIFECYCLE_STATE_LABEL[item.state as LifecycleState] ?? item.state}</td>
                <td className="tp-motive" title={item.reason ?? ''}>{motive}</td>
                <td>{item.theoreticalReferencePrice === null ? '—' : number(item.theoreticalReferencePrice)}</td>
                <td>{item.theoreticalExpirationTime ? timeUTC(item.theoreticalExpirationTime) : '—'}</td>
                <td className={`tone-${result.tone}`}>{result.label}</td>
                <td>
                  {formatMs(item.publicationDelayMs)}
                  {item.timeliness === 'LATE' ? ' (atrasado)' : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function HistoryDetailPanel({ detail, onClose }: { detail: HistoryDetail; onClose?: () => void }) {
  const context = m15Context(detail.contextM15 ? { contextM15: detail.contextM15 } : undefined);
  const indicators = Object.entries(detail.indicators ?? {});

  return (
    <section className="tp-detail" data-detail={detail.analysisId}>
      <div className="tp-section-head">
        <span>
          <History size={16} /> {detail.symbol} · {timeframeLabel(detail.timeframe)} · {detail.direction}
        </span>
        {onClose && (
          <button className="tp-icon-button" onClick={onClose} title="Fechar detalhes">
            <X size={15} />
          </button>
        )}
      </div>
      <p className="tp-muted tp-wrap">{detail.analysisId}</p>
      <p className="tp-muted">
        {detail.strategyId} v{detail.strategyVersion} · origem {detail.dataSource} · experimental, não operacional
      </p>

      <div className="tp-detail-grid">
        <div>
          <h4>Indicadores registrados</h4>
          {indicators.length ? (
            <dl>
              {indicators.map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{typeof value === 'number' ? number(value) : '—'}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="tp-muted">Não registrados.</p>
          )}
          {detail.indicatorQuality?.ema200Convergence === 'WARMING_UP' && (
            <p className="tp-note-filter">EMA 200 em aquecimento (experimental).</p>
          )}
        </div>

        <div>
          <h4>Contexto M15</h4>
          <p>{detail.contextM15 ? context.label : 'Não se aplica ou não registrado.'}</p>
          {detail.contextM15 && !context.marketConclusion && <p className="tp-muted">Sem conclusão de mercado.</p>}
          <h4>Diagnóstico</h4>
          <p>{detail.waitCategory ?? '—'}</p>
          <ul>
            {detail.failedConditions.map((condition) => (
              <li key={condition}>{conditionLabel(condition)}</li>
            ))}
          </ul>
          {detail.invalidReason && <p className="tp-note-filter">Inválida: {detail.invalidReason}</p>}
        </div>

        <div>
          <h4>Horários</h4>
          <dl>
            {(
              [
                ['Coleta', detail.timeline.dataReceivedAt],
                ['Análise', detail.timeline.analysisCompletedAt],
                ['Publicação', detail.timeline.publishedAt],
                ['Entrada teórica', detail.timeline.theoreticalEntryTime],
                ['Expiração', detail.timeline.theoreticalExpirationTime],
                ['Avaliação', detail.timeline.evaluatedAt],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value ? timeUTC(value) : '—'}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          <h4>Avaliação experimental</h4>
          <p>{detail.evaluation ? (EVALUATION_LABEL[detail.evaluation.status] ?? detail.evaluation.status) : '—'}</p>
          {detail.evaluation?.theoretical && (
            <p>
              {historyResult({ evaluationStatus: detail.evaluation.status, theoreticalOutcome: detail.evaluation.theoretical.outcome }).label}:
              referência {number(detail.evaluation.theoretical.referencePrice)} → liquidação{' '}
              {number(detail.evaluation.theoretical.settlementPrice)}
            </p>
          )}
          {detail.evaluation?.unavailableReason && <p className="tp-muted">{detail.evaluation.unavailableReason}</p>}
          <p className="tp-muted">Metodologia: {detail.evaluation?.methodologyVersion ?? '—'} · resultado teórico, nenhuma ordem executada.</p>
        </div>
      </div>

      <h4>Eventos do ciclo de vida</h4>
      <ol className="tp-timeline">
        {detail.events.map((event) => (
          <li key={event.seq}>
            <strong>{LIFECYCLE_STATE_LABEL[event.to_state as LifecycleState] ?? event.to_state}</strong> · {timeUTC(event.at)} · {event.reason}
          </li>
        ))}
      </ol>
      {detail.settlementAttempts.length > 0 && (
        <>
          <h4>Tentativas de liquidação</h4>
          <ol className="tp-timeline">
            {detail.settlementAttempts.map((attempt, index) => (
              <li key={index}>
                {timeUTC(attempt.attempted_at)} · {attempt.result}
                {attempt.detail ? ` · ${attempt.detail}` : ''}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

export default function HistoryView({ online }: { online: boolean }) {
  const [filters, setFilters] = useState<HistoryFilters>({});
  const [pageNumber, setPageNumber] = useState(1);
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<HistoryDetail | null>(null);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    setLoading(true);
    listHistory(filters, pageNumber, PAGE_SIZE, controller.signal)
      .then((data) => {
        setPage(data);
        setError('');
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filters, pageNumber, online]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    getHistoryDetail(selected, controller.signal)
      .then(setDetail)
      .catch(() => setDetail(null));
    return () => controller.abort();
  }, [selected]);

  const change = (key: keyof HistoryFilters, value: string) => {
    setPageNumber(1);
    setFilters((previous) => ({ ...previous, [key]: value || undefined }));
  };

  return (
    <section className="tp-section-view" data-view="history">
      <div className="tp-view-head">
        <div>
          <span className="tp-eyebrow">HISTÓRICO</span>
          <h2>Análises registradas</h2>
          <p className="tp-muted">Registros imutáveis do banco local. Resultados teóricos e experimentais: nenhuma ordem é executada.</p>
        </div>
        <div className="tp-tools">
          <a className="tp-icon-button" href={exportUrl('csv', filters)} download>
            <Download size={16} /> <span>CSV</span>
          </a>
          <a className="tp-icon-button" href={exportUrl('json', filters)} download>
            <Download size={16} /> <span>JSON</span>
          </a>
        </div>
      </div>

      <div className="tp-filters">
        <label>
          Ativo
          <select value={filters.symbol ?? ''} onChange={(event) => change('symbol', event.target.value)}>
            <option value="">Todos</option>
            {ASSETS.map((asset) => (
              <option key={asset}>{asset}</option>
            ))}
          </select>
        </label>
        <label>
          Período
          <select value={filters.timeframe ?? ''} onChange={(event) => change('timeframe', event.target.value)}>
            <option value="">Todos</option>
            <option value="1m">M1</option>
            <option value="5m">M5</option>
          </select>
        </label>
        <label>
          Direção
          <select value={filters.direction ?? ''} onChange={(event) => change('direction', event.target.value)}>
            <option value="">Todas</option>
            <option>CALL</option>
            <option>PUT</option>
            <option>WAIT</option>
          </select>
        </label>
        <label>
          Estado
          <select value={filters.state ?? ''} onChange={(event) => change('state', event.target.value)}>
            <option value="">Todos</option>
            {STATES.map((state) => (
              <option key={state} value={state}>
                {LIFECYCLE_STATE_LABEL[state]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Resultado
          <select value={filters.result ?? ''} onChange={(event) => change('result', event.target.value)}>
            <option value="">Todos</option>
            <option value="FAVORABLE">Teórico favorável</option>
            <option value="UNFAVORABLE">Teórico desfavorável</option>
            <option value="DRAW">Empate teórico</option>
            <option value="UNAVAILABLE">Indisponível</option>
            <option value="PENDING">Aguardando avaliação</option>
            <option value="EXCLUDED_LATE">Atrasado</option>
            <option value="EXCLUDED_INVALID">Inválido</option>
          </select>
        </label>
        <label>
          Causa do WAIT
          <select value={filters.waitCategory ?? ''} onChange={(event) => change('waitCategory', event.target.value)}>
            <option value="">Todas</option>
            <option value="DATA">Dados</option>
            <option value="TEMPORAL">Temporal</option>
            <option value="STRATEGY_FILTER">Filtros da estratégia</option>
          </select>
        </label>
        <label>
          Desde (UTC)
          <input type="date" value={filters.from?.slice(0, 10) ?? ''} onChange={(event) => change('from', event.target.value ? `${event.target.value}T00:00:00Z` : '')} />
        </label>
      </div>

      {!online ? (
        <div className="tp-empty">
          <strong>Sem internet</strong>
          <p>O histórico fica disponível quando a conexão voltar.</p>
        </div>
      ) : error ? (
        <div className="tp-empty tone-error">
          <strong>Histórico indisponível</strong>
          <p>{error}</p>
        </div>
      ) : page ? (
        <>
          <HistoryTable page={page} onOpen={setSelected} />
          <div className="tp-pager">
            <button className="tp-icon-button" disabled={page.page <= 1 || loading} onClick={() => setPageNumber(page.page - 1)}>
              Anterior
            </button>
            <span>
              Página {page.page} de {page.totalPages} · {page.total} registros
            </span>
            <button className="tp-icon-button" disabled={page.page >= page.totalPages || loading} onClick={() => setPageNumber(page.page + 1)}>
              Próxima
            </button>
          </div>
        </>
      ) : (
        <p className="tp-muted">Carregando histórico…</p>
      )}

      {detail && <HistoryDetailPanel detail={detail} onClose={() => setSelected(null)} />}
    </section>
  );
}
