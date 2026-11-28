import { useEffect, useState } from 'react';
import { BarChart3, FlaskConical } from 'lucide-react';

import { timeUTC } from '../api';
import { getMetrics, type HistoryFilters, type Metrics } from '../history';
import { formatMs } from '../live';
import { conditionLabel, formatRate, sampleWarning } from '../presentation';
import { ASSETS } from './MarketPanel';

export function MetricsGroups({ metrics }: { metrics: Metrics }) {
  if (metrics.groups.length === 0) {
    return (
      <div className="tp-empty" data-empty="metrics">
        <strong>Sem dados registrados</strong>
        <p>
          Nenhuma análise foi registrada para os filtros escolhidos. Nenhuma estatística é exibida sem dados reais.
        </p>
      </div>
    );
  }

  return (
    <div className="tp-metrics-grid">
      {metrics.groups.map((group) => {
        const rate = formatRate(group.experimentalFavorableRate);
        const warning = sampleWarning(group.results.evaluated);
        const causes = Object.entries(group.waitCauses.byFailedCondition).slice(0, 5);

        return (
          <article className="tp-metric-card" key={`${group.strategyId}@${group.strategyVersion}`} data-group={`${group.strategyId}@${group.strategyVersion}`}>
            <div className="tp-section-head">
              <span>
                <BarChart3 size={16} /> {group.strategyId}
              </span>
              <span className="tp-badge muted">v{group.strategyVersion}</span>
            </div>
            <p className="tp-muted">
              {group.period.firstCandleClose ? `${timeUTC(group.period.firstCandleClose)} → ${timeUTC(group.period.lastCandleClose)}` : '—'}
            </p>

            <div className="tp-metric-rate" data-rate={rate.available ? 'available' : 'unavailable'}>
              <span className="tp-eyebrow">TAXA TEÓRICA FAVORÁVEL (EXPERIMENTAL)</span>
              <strong>{rate.headline}</strong>
              <small>{rate.detail}</small>
              {warning && <small className="tp-note-filter">{warning}</small>}
              <small className="tp-muted">
                Excluídos: WAIT {group.experimentalFavorableRate.excluded.wait} · atrasados {group.experimentalFavorableRate.excluded.late} ·
                inválidos {group.experimentalFavorableRate.excluded.invalid} · indisponíveis {group.experimentalFavorableRate.excluded.unavailable} ·
                pendentes {group.experimentalFavorableRate.excluded.pending}
              </small>
            </div>

            <dl className="tp-metric-list">
              <div><dt>Análises (amostra)</dt><dd>{group.sample.totalAnalyses}</dd></div>
              <div><dt>CALL · PUT · WAIT</dt><dd>{group.sample.call} · {group.sample.put} · {group.sample.wait}</dd></div>
              <div><dt>Candidatos no prazo</dt><dd>{group.sample.candidatesPublished}</dd></div>
              <div><dt>Atrasados · inválidos</dt><dd>{group.sample.candidatesLate} · {group.sample.candidatesInvalid}</dd></div>
              <div><dt>Aguardando avaliação</dt><dd>{group.sample.awaitingEvaluation}</dd></div>
              <div><dt>Favorável · desfavorável · empate</dt><dd>{group.results.favorable} · {group.results.unfavorable} · {group.results.draws}</dd></div>
              <div><dt>Resultados indisponíveis</dt><dd>{group.results.unavailable}</dd></div>
              <div>
                <dt>Atraso de publicação (média · mediana · p95)</dt>
                <dd>{formatMs(group.latency.mean)} · {formatMs(group.latency.median)} · {formatMs(group.latency.p95)}</dd>
              </div>
            </dl>

            <h4>Causas de WAIT ({group.waitCauses.totalWait})</h4>
            {causes.length ? (
              <ul className="tp-causes">
                {causes.map(([condition, count]) => (
                  <li key={condition}>
                    <span>{conditionLabel(condition)}</span>
                    <strong>{count}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="tp-muted">Nenhum WAIT registrado.</p>
            )}
            <p className="tp-muted">Metodologia {group.methodologyVersion}</p>
          </article>
        );
      })}
    </div>
  );
}

export default function MetricsView({ online }: { online: boolean }) {
  const [filters, setFilters] = useState<HistoryFilters>({});
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    getMetrics(filters, controller.signal)
      .then((data) => {
        setMetrics(data);
        setError('');
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [filters, online]);

  return (
    <section className="tp-section-view" data-view="metrics">
      <div className="tp-view-head">
        <div>
          <span className="tp-eyebrow">DESEMPENHO EXPERIMENTAL</span>
          <h2>Métricas descritivas</h2>
          <p className="tp-muted">
            <FlaskConical size={13} /> Resultados teóricos por estratégia e versão. Não são operações executadas, não são lucro e não
            constituem validação estatística.
          </p>
        </div>
      </div>

      <div className="tp-filters">
        <label>
          Ativo
          <select value={filters.symbol ?? ''} onChange={(event) => setFilters((previous) => ({ ...previous, symbol: event.target.value || undefined }))}>
            <option value="">Todos</option>
            {ASSETS.map((asset) => (
              <option key={asset}>{asset}</option>
            ))}
          </select>
        </label>
        <label>
          Período
          <select value={filters.timeframe ?? ''} onChange={(event) => setFilters((previous) => ({ ...previous, timeframe: event.target.value || undefined }))}>
            <option value="">Todos</option>
            <option value="1m">M1</option>
            <option value="5m">M5</option>
          </select>
        </label>
      </div>

      {!online ? (
        <div className="tp-empty"><strong>Sem internet</strong><p>As métricas ficam disponíveis quando a conexão voltar.</p></div>
      ) : error ? (
        <div className="tp-empty tone-error"><strong>Métricas indisponíveis</strong><p>{error}</p></div>
      ) : metrics ? (
        <>
          <p className="tp-muted">Metodologia {metrics.methodology.version} · {metrics.methodology.status ?? 'EXPERIMENTAL'}</p>
          <MetricsGroups metrics={metrics} />
        </>
      ) : (
        <p className="tp-muted">Carregando métricas…</p>
      )}
    </section>
  );
}
