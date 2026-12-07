import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  ClipboardCheck,
  History,
  LayoutDashboard,
  Pause,
  PlugZap,
  Play,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
  Clock3,
} from 'lucide-react';

import { timeUTC } from './api';
import DiagnosticsView from './components/DiagnosticsView';
import HistoryView from './components/HistoryView';
import MarketPanel, { ASSETS, type Slot } from './components/MarketPanel';
import MetricsView from './components/MetricsView';
import StrategyBoardView from './components/StrategyBoardView';
import { getLive, LiveRequestError, type LiveView } from './live';
import { connectionStatus } from './presentation';

import './style.css';

/**
 * Reads only the local backend, which publishes once per closed candle.
 * A short interval lets the panel show a new candle seconds after it closes
 * without causing any extra IQ Option request.
 */
const LIVE_POLL_MS = 2000;
const REQUEST_TIMEOUT_MS = 15000;

const initial = (symbol: string): Slot => ({
  symbol,
  timeframe: '1m',
  result: null,
  error: '',
  errorCode: null,
  loading: false,
  updated: null,
});

type Section = 'dashboard' | 'strategy' | 'history' | 'metrics' | 'diagnostics';

const NAV: { id: Section; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Painel', icon: LayoutDashboard },
  { id: 'strategy', label: 'Estratégia', icon: ClipboardCheck },
  { id: 'history', label: 'Histórico', icon: History },
  { id: 'metrics', label: 'Desempenho', icon: BarChart3 },
  { id: 'diagnostics', label: 'Diagnóstico', icon: PlugZap },
];

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  return online;
}

export default function App() {
  const [count, setCount] = useState<1 | 2 | 4>(1);

  const [slots, setSlots] = useState<Slot[]>([
    initial(ASSETS[0]),
    initial(ASSETS[1]),
    initial(ASSETS[2]),
    initial(ASSETS[3]),
  ]);

  const [auto, setAuto] = useState(true);
  const [section, setSection] = useState<Section>('dashboard');
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(Date.now());
  const online = useOnline();

  const slotsRef = useRef(slots);
  const countRef = useRef(count);
  const generation = useRef(0);
  const running = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  slotsRef.current = slots;
  countRef.current = count;

  const update = useCallback((index: number, change: Partial<Slot>) => {
    setSlots((previous) =>
      previous.map((slot, i) => (i === index ? { ...slot, ...change } : slot)),
    );
  }, []);

  const configure = (index: number, change: Partial<Pick<Slot, 'symbol' | 'timeframe'>>) => {
    generation.current++;
    controller.current?.abort();

    setSlots((previous) =>
      previous.map((slot, i) =>
        i === index
          ? { ...slot, ...change, result: null, error: '', errorCode: null, loading: false, updated: null }
          : slot,
      ),
    );

    setTick((t) => t + 1);
  };

  const changeCount = (next: 1 | 2 | 4) => {
    generation.current++;
    controller.current?.abort();
    setCount(next);
    setTick((t) => t + 1);
  };

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
      generation.current++;
      controller.current?.abort();
    };
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    // Live polling only runs while the dashboard is visible.
    if (!auto || section !== 'dashboard') return;
    const interval = window.setInterval(() => setTick((t) => t + 1), LIVE_POLL_MS);
    return () => window.clearInterval(interval);
  }, [auto, section]);

  useEffect(() => {
    if (running.current) return;

    const currentGeneration = generation.current;

    const run = async () => {
      running.current = true;

      try {
        for (let i = 0; i < countRef.current; i++) {
          if (!mounted.current || generation.current !== currentGeneration) break;

          const { symbol, timeframe } = slotsRef.current[i];
          const abort = new AbortController();
          controller.current = abort;
          update(i, { loading: true });

          const timeout = window.setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);

          try {
            const result = await getLive(symbol, timeframe, abort.signal);

            if (mounted.current && generation.current === currentGeneration) {
              update(i, { result, error: '', errorCode: null, updated: Date.now() });
            }
          } catch (error) {
            if (mounted.current && generation.current === currentGeneration) {
              update(i, {
                result: null,
                errorCode: error instanceof LiveRequestError ? error.code : null,
                error: abort.signal.aborted
                  ? 'Tempo limite ou consulta cancelada.'
                  : error instanceof Error
                    ? error.message
                    : 'Falha na consulta.',
              });
            }
          } finally {
            window.clearTimeout(timeout);
            if (mounted.current && generation.current === currentGeneration) {
              update(i, { loading: false });
            }
          }
        }
      } finally {
        running.current = false;
        controller.current = null;

        if (mounted.current && generation.current !== currentGeneration) {
          setTick((t) => t + 1);
        }
      }
    };

    void run();
  }, [tick, update]);

  const visible = slots.slice(0, count);
  const views = visible.map((slot) => slot.result?.view).filter((view): view is LiveView => !!view);
  const connection = connectionStatus(views, visible.map((slot) => slot.errorCode), online);
  const gateway = views[0]?.gateway;

  return (
    <div className="tp-shell">
      <aside className="tp-sidebar">
        <div className="tp-brand">
          <span className="tp-logo">
            <Activity size={23} />
          </span>

          <span>
            Trade<span className="tp-accent">Pulse</span>
            <small>MARKET INTELLIGENCE</small>
          </span>
        </div>

        <div className="tp-side-label">WORKSPACE</div>

        {NAV.map((item) => (
          <button
            key={item.id}
            className={section === item.id ? 'tp-side-active' : 'tp-side-item'}
            onClick={() => setSection(item.id)}
            aria-current={section === item.id ? 'page' : undefined}
          >
            <item.icon size={18} />
            {item.label}
          </button>
        ))}

        <div className="tp-side-label tp-side-bottom">AMBIENTE</div>

        <div className="tp-side-note">
          <ShieldCheck size={17} />
          IQ Option · PRACTICE
        </div>

        <p className="tp-side-disclaimer">
          Análise informativa e experimental. Nenhuma ordem é executada.
        </p>
      </aside>

      <div className="tp-content">
        <header className="tp-header">
          <div className="tp-mobile-brand">
            <Activity size={20} />
            Trade<span className="tp-accent">Pulse</span>
          </div>

          <div className="tp-header-title">
            <span className="tp-eyebrow">TRADEPULSE / WORKSPACE</span>
            <h1>Market Overview</h1>
            <p>Análise técnica · IQ Option DEMO</p>
          </div>

          <div className="tp-header-right">
            <span
              className={`tp-api-connection ${connection.healthy ? 'online' : connection.kind === 'UNKNOWN' ? 'unknown' : 'offline'}`}
              title={connection.label}
              aria-label={`Estado da conexão: ${connection.label}`}
              data-connection={connection.kind}
            >
              {connection.healthy ? <Wifi size={19} /> : <WifiOff size={19} />}
              <span className="tp-connection-label">{connection.label}</span>
            </span>

            <span className="tp-clock">
              <Clock3 size={15} />
              {new Date(now).toLocaleTimeString('pt-BR', { timeZone: 'UTC', hour12: false })} UTC
            </span>
          </div>
        </header>

        <main className="tp-main">
          <nav className="tp-nav-tabs" aria-label="Seções">
            {NAV.map((item) => (
              <button
                key={item.id}
                className={section === item.id ? 'selected' : ''}
                onClick={() => setSection(item.id)}
                aria-current={section === item.id ? 'page' : undefined}
              >
                <item.icon size={15} /> {item.label}
              </button>
            ))}
          </nav>

          {section === 'strategy' && <StrategyBoardView online={online} />}
          {section === 'history' && <HistoryView online={online} />}
          {section === 'metrics' && <MetricsView online={online} />}
          {section === 'diagnostics' && <DiagnosticsView online={online} />}

          {section === 'dashboard' && (
          <>
          <div className="tp-toolbar">
            <div>
              <span className="tp-eyebrow">PAINEL DE ANÁLISES</span>
              <h2>Visão de mercado</h2>
              <p className="tp-connection-line">
                Sessão IQ: <strong>{gateway?.sessionState ?? '—'}</strong>
                {' · '}Conta: <strong>{gateway?.accountMode ?? '—'}</strong>
                {' · '}Worker: <strong>{gateway?.workerState ?? '—'}</strong>
                {gateway?.nextReconnectAt ? ` · nova tentativa ${timeUTC(gateway.nextReconnectAt)}` : ''}
              </p>
            </div>

            <div className="tp-tools">
              <div className="tp-segment" aria-label="Quantidade de painéis">
                {([1, 2, 4] as const).map((n) => (
                  <button key={n} className={count === n ? 'selected' : ''} onClick={() => changeCount(n)}>
                    {n} {n === 1 ? 'painel' : 'painéis'}
                  </button>
                ))}
              </div>

              <button
                className="tp-icon-button"
                title={auto ? 'Pausar atualizações' : 'Retomar atualizações'}
                onClick={() => setAuto((v) => !v)}
              >
                {auto ? <Pause size={17} /> : <Play size={17} />}
                <span>{auto ? 'Auto' : 'Pausado'}</span>
              </button>

              <button
                className="tp-icon-button"
                title="Atualizar agora"
                onClick={() => {
                  generation.current++;
                  controller.current?.abort();
                  setTick((t) => t + 1);
                }}
              >
                <RefreshCw size={17} />
                <span>Atualizar</span>
              </button>
            </div>
          </div>

          {!online && (
            <div className="tp-offline-banner" role="alert">
              <WifiOff size={16} /> Navegador sem internet. A interface continua aberta, mas nenhum dado de mercado é
              exibido como atual até a conexão voltar.
            </div>
          )}

          <div className={`tp-grid tp-grid-${count}`}>
            {visible.map((slot, i) => (
              <MarketPanel
                key={i}
                slot={slot}
                index={i}
                now={now}
                online={online}
                onConfigure={(change) => configure(i, change)}
              />
            ))}
          </div>
          </>
          )}
        </main>
      </div>
    </div>
  );
}
