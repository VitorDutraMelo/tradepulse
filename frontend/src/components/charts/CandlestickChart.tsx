import { useEffect, useMemo, useState } from "react";

import { chartSync, type ChartSync } from "../../presentation";
import {
  getIqOptionDemoCandles,
  IqCandleRequestError,
  type CandleTimeframe,
  type IqCandle,
  type IqCandleResult,
} from "./iqHistory";

type Props = {
  symbol: string;
  timeframe: CandleTimeframe;
  /** Open time of the candle used by the published analysis (A.6). */
  referenceOpenTime?: string | null;
};

type ChartState = {
  status: "loading" | "ready" | "empty" | "unavailable" | "error";
  data: IqCandleResult | null;
  message: string;
  /** When the backend last answered successfully (local clock). */
  readAt: number | null;
};

const INITIAL: ChartState = { status: "loading", data: null, message: "", readAt: null };
const INTERVAL_MS: Record<CandleTimeframe, number> = { "1m": 60_000, "5m": 300_000 };
const CANDLE_LIMIT = 60;

const SYNC_LABEL: Record<ChartSync, string> = {
  SYNCED: "Gráfico e análise no mesmo candle",
  CHART_AHEAD: "Gráfico já mostra um candle mais novo que a análise",
  CHART_BEHIND: "Gráfico ainda não recebeu o candle da análise",
  UNKNOWN: "Sincronização com a análise indisponível",
};

function utcLabel(timestamp: string): string {
  return (
    new Date(timestamp).toLocaleString("pt-BR", {
      timeZone: "UTC",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }) + " UTC"
  );
}

/**
 * Geometry on a real time axis (A.6): each candle sits at its own open time,
 * so a hole in the series shows as an empty slot instead of being squeezed
 * away. Nothing is drawn for the missing intervals.
 */
export function chartGeometry(candles: IqCandle[], timeframe: CandleTimeframe) {
  if (candles.length === 0) return null;

  const interval = INTERVAL_MS[timeframe];
  const first = Date.parse(candles[0].timestamp);
  const last = Date.parse(candles[candles.length - 1].timestamp);
  const slots = Math.round((last - first) / interval) + 1;
  const high = Math.max(...candles.map((candle) => candle.high));
  const low = Math.min(...candles.map((candle) => candle.low));
  const spread = Math.max(high - low, Math.abs(high) * 0.000001);
  const min = low - spread * 0.08;
  const max = high + spread * 0.08;
  const width = 900;
  const height = 320;
  const left = 14;
  const right = 74;
  const top = 16;
  const bottom = 30;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const step = plotWidth / slots;

  return {
    width,
    height,
    left,
    right,
    min,
    max,
    step,
    slots,
    missingSlots: slots - candles.length,
    bodyWidth: Math.max(2, step * 0.58),
    y: (price: number) => top + ((max - price) / (max - min)) * plotHeight,
    x: (timestamp: string) => left + step * Math.round((Date.parse(timestamp) - first) / interval) + step / 2,
  };
}

export default function CandlestickChart({ symbol, timeframe, referenceOpenTime = null }: Props) {
  const [state, setState] = useState<ChartState>(INITIAL);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;

    setState(INITIAL);

    const load = async () => {
      if (inFlight || controller.signal.aborted) return;

      inFlight = true;

      try {
        const result = await getIqOptionDemoCandles(symbol, timeframe, CANDLE_LIMIT, controller.signal);

        if (!controller.signal.aborted) {
          setState({
            status: result.candles.length > 0 ? "ready" : "empty",
            data: result,
            message: "",
            readAt: Date.now(),
          });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          // On a disconnection the old candles are not kept on screen as if
          // they were current: the chart switches to an explicit error state.
          setState({
            status: error instanceof IqCandleRequestError && error.kind === "unavailable" ? "unavailable" : "error",
            data: null,
            message: error instanceof Error ? error.message : "Erro ao carregar candles.",
            readAt: null,
          });
        }
      } finally {
        inFlight = false;
      }
    };

    void load();

    // Candles come from the backend candle cache (one IQ read per closed
    // candle), so a short refresh shows a new close within seconds.
    const interval = window.setInterval(() => void load(), 10_000);

    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [symbol, timeframe]);

  const candles = state.data?.candles ?? [];
  const geometry = useMemo(() => chartGeometry(candles, timeframe), [candles, timeframe]);

  if (state.status === "loading") {
    return (
      <div className="tp-chart-empty" role="status">
        Carregando candles IQ Option PRACTICE...
      </div>
    );
  }

  if (state.status !== "ready" || !geometry) {
    const title =
      state.status === "empty"
        ? "Nenhum candle fechado disponível"
        : state.status === "unavailable"
          ? "Ativo indisponível ou mercado fechado"
          : "Gráfico indisponível";

    return (
      <div className="tp-chart-empty" role="status">
        <strong>{title}</strong>
        <p>{state.message || `Sem candles fechados para ${symbol} (${timeframe.toUpperCase()}).`}</p>
        <p>
          IQ Option PRACTICE · {symbol} · {timeframe.toUpperCase()} · nenhum candle exibido
        </p>
      </div>
    );
  }

  const g = geometry;
  const latest = candles[candles.length - 1];
  const sync = chartSync(latest.timestamp, referenceOpenTime);

  return (
    <div className="tp-real-chart">
      <div className="tp-chart-caption">
        <span>
          IQ Option PRACTICE · {symbol} · {timeframe.toUpperCase()} · {candles.length} candles fechados
        </span>
        <span>Último fechado: abertura {utcLabel(latest.timestamp)}</span>
      </div>

      <svg
        viewBox={`0 0 ${g.width} ${g.height}`}
        role="img"
        aria-label={`Gráfico IQ Option PRACTICE de ${symbol}, ${timeframe}, ${candles.length} candles fechados`}
        preserveAspectRatio="xMidYMid meet"
      >
        {[0, 1, 2, 3, 4].map((index) => {
          const price = g.min + ((g.max - g.min) * (4 - index)) / 4;
          const y = g.y(price);

          return (
            <g key={index}>
              <line x1={g.left} y1={y} x2={g.width - g.right} y2={y} stroke="#28373c" strokeWidth="1" strokeDasharray="3 5" />
              <text x={g.width - g.right + 8} y={y + 4} fill="#94a5ad" fontSize="11">
                {price.toFixed(symbol.includes("JPY") ? 3 : 5)}
              </text>
            </g>
          );
        })}

        {candles.map((candle: IqCandle) => {
          const x = g.x(candle.timestamp);
          const color = candle.close >= candle.open ? "#19f477" : "#f06470";
          const openY = g.y(candle.open);
          const closeY = g.y(candle.close);
          const isReference = candle.timestamp === referenceOpenTime ||
            (referenceOpenTime !== null && Date.parse(candle.timestamp) === Date.parse(referenceOpenTime));

          return (
            <g key={candle.timestamp} data-reference={isReference ? "true" : undefined}>
              {isReference && (
                <rect
                  x={x - g.step / 2}
                  y={8}
                  width={g.step}
                  height={g.height - 30}
                  fill="#19f477"
                  opacity="0.08"
                  stroke="#19f477"
                  strokeOpacity="0.35"
                  strokeDasharray="2 3"
                />
              )}
              <line x1={x} y1={g.y(candle.high)} x2={x} y2={g.y(candle.low)} stroke={color} strokeWidth="1.5" />
              <rect
                x={x - g.bodyWidth / 2}
                y={Math.min(openY, closeY)}
                width={g.bodyWidth}
                height={Math.max(1.5, Math.abs(openY - closeY))}
                fill={color}
                rx="1"
              />
            </g>
          );
        })}
      </svg>

      <p className={`tp-chart-note tp-sync-${sync.toLowerCase()}`}>
        {SYNC_LABEL[sync]}
        {sync !== "UNKNOWN" && " · candle da análise destacado"}
        {g.missingSlots > 0 && ` · ${g.missingSlots} intervalo(s) sem candle na fonte (não preenchidos)`}
        {" · somente candles fechados; o candle em formação não é desenhado"}
        {state.readAt && ` · lido às ${new Date(state.readAt).toLocaleTimeString("pt-BR", { timeZone: "UTC", hour12: false })} UTC`}
      </p>
    </div>
  );
}
