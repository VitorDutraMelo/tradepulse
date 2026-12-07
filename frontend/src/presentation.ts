/**
 * Presentation rules for the dashboard (block A.6).
 *
 * Pure functions: they only translate what the backend published. They never
 * decide that data is current, never invent a value and never restart the
 * validity of an analysis. Unit tested in presentation.test.ts.
 */

import {
  CYCLE_PHASE_LABEL,
  GATEWAY_ERROR_LABEL,
  type LiveTimeframe,
  type LiveView,
} from "./live";

export type Tone = "ok" | "info" | "warn" | "error";

export type ExplanationKind =
  | "UNSUPPORTED_ASSET"
  | "BROWSER_OFFLINE"
  | "BACKEND_UNREACHABLE"
  | "REQUEST_FAILED"
  | "CREDENTIALS_MISSING"
  | "CONNECTION_FAILURE"
  | "AWAITING_FIRST_ANALYSIS"
  | "DATA_STALE"
  | "DATA_INSUFFICIENT"
  | "M15_DATA_INSUFFICIENT"
  | "TEMPORAL"
  | "STRATEGY_NOT_ALIGNED"
  | "NEUTRAL_TREND"
  | "DELIBERATE_BLOCK"
  | "CANDIDATE"
  | "LATE"
  | "EXPIRED"
  | "INVALID"
  | "WAIT_UNCLASSIFIED";

export type Explanation = {
  kind: ExplanationKind;
  tone: Tone;
  title: string;
  detail: string;
  /** Human labels of the rules that failed (from the engine diagnostics). */
  conditions: string[];
};

export const KIND_LABEL: Record<ExplanationKind, string> = {
  UNSUPPORTED_ASSET: "Ativo não suportado",
  BROWSER_OFFLINE: "Sem internet",
  BACKEND_UNREACHABLE: "Backend indisponível",
  REQUEST_FAILED: "Falha na consulta",
  CREDENTIALS_MISSING: "Credenciais ausentes",
  CONNECTION_FAILURE: "Falha de conexão",
  AWAITING_FIRST_ANALYSIS: "Aguardando análise",
  DATA_STALE: "Dados desatualizados",
  DATA_INSUFFICIENT: "Dados insuficientes",
  M15_DATA_INSUFFICIENT: "M15 sem dados suficientes",
  TEMPORAL: "Restrição temporal",
  STRATEGY_NOT_ALIGNED: "Estratégia não alinhada",
  NEUTRAL_TREND: "Tendência M15 neutra",
  DELIBERATE_BLOCK: "Bloqueio deliberado do motor",
  CANDIDATE: "Candidato experimental",
  LATE: "Candidato atrasado",
  EXPIRED: "Expirado",
  INVALID: "Publicação inválida",
  WAIT_UNCLASSIFIED: "WAIT sem causa classificada",
};

export const CONDITION_LABEL: Record<string, string> = {
  M1_NO_CANDLES: "Nenhum candle fechado recebido",
  M1_HISTORY_TOO_SHORT: "Histórico M1 menor que o mínimo (29 candles)",
  M1_CANDLE_TOO_OLD: "Último candle M1 mais antigo que 1 timeframe",
  EMA_SEPARATION_BELOW_MINIMUM: "EMA 9 e EMA 21 próximas demais (< 0,15 ATR)",
  M5_HISTORY_TOO_SHORT: "Menos de 250 candles M5",
  M5_GAP_IN_REQUIRED_WINDOW: "Lacuna nos 250 candles M5 mais recentes",
  M5_INDICATORS_UNAVAILABLE: "Indicadores M5 indisponíveis",
  M5_STATE_STALE: "Dados M5 desatualizados",
  M5_STATE_AWAITING_CONFIRMATION: "Candle M5 mais recente ainda não publicado",
  M15_DATA_INSUFFICIENT: "Contexto M15 sem 250 candles contíguos",
  M15_STATE_STALE: "Dados M15 desatualizados",
  M15_STATE_AWAITING_CONFIRMATION: "Candle M15 mais recente ainda não publicado",
  M15_TREND_NOT_BULLISH: "M15 não confirma tendência de alta",
  M15_TREND_NOT_BEARISH: "M15 não confirma tendência de baixa",
  ATR_NOT_POSITIVE: "ATR 14 não positivo",
  ADX_BELOW_MINIMUM: "ADX 14 abaixo de 20 (filtro de força)",
  EMA200_DISTANCE_BELOW_MINIMUM: "Preço a menos de 0,20 ATR da EMA 200",
  RSI_OUTSIDE_CALL_RANGE: "RSI 14 fora da faixa de CALL",
  RSI_OUTSIDE_PUT_RANGE: "RSI 14 fora da faixa de PUT",
  MACD_NOT_ABOVE_SIGNAL: "MACD não está acima da linha de sinal",
  MACD_NOT_BELOW_SIGNAL: "MACD não está abaixo da linha de sinal",
  MACD_HISTOGRAM_NOT_POSITIVE: "Histograma MACD não positivo",
  MACD_HISTOGRAM_NOT_NEGATIVE: "Histograma MACD não negativo",
  MACD_HISTOGRAM_NOT_RISING: "Histograma MACD não está subindo",
  MACD_HISTOGRAM_NOT_FALLING: "Histograma MACD não está caindo",
  CLOSE_EQUALS_EMA200: "Fechamento igual à EMA 200",
};

export function conditionLabel(id: string): string {
  return CONDITION_LABEL[id] ?? id;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

type SlotInput = {
  symbol: string;
  timeframe: LiveTimeframe;
  view: LiveView | null;
  error: string;
  errorCode: string | null;
  online: boolean;
  m5Assets: readonly string[];
};

function failed(view: LiveView | null): string[] {
  const lifecycle = view?.publication?.lifecycle;

  if (lifecycle?.failedConditions?.length) {
    return lifecycle.failedConditions;
  }

  const analysis = record(view?.publication?.analysis);
  const list = record(analysis.decision).failedConditions ?? analysis.failedConditions;
  return Array.isArray(list) ? (list as string[]) : [];
}

export function explain(input: SlotInput): Explanation {
  const { view } = input;
  const make = (kind: ExplanationKind, tone: Tone, detail: string, conditions: string[] = []): Explanation => ({
    kind,
    tone,
    title: KIND_LABEL[kind],
    detail,
    conditions: conditions.map(conditionLabel),
  });

  if (input.timeframe === "5m" && !input.m5Assets.includes(input.symbol)) {
    return make("UNSUPPORTED_ASSET", "info", `O motor M5 experimental está disponível apenas para ${input.m5Assets.join(", ")}.`);
  }

  if (!input.online) {
    return make("BROWSER_OFFLINE", "error", "O navegador está sem internet: nenhum dado de mercado é exibido como atual.");
  }

  if (input.errorCode === "BACKEND_UNREACHABLE") {
    return make("BACKEND_UNREACHABLE", "error", input.error);
  }

  if (input.error) {
    return make("REQUEST_FAILED", "error", (input.errorCode && GATEWAY_ERROR_LABEL[input.errorCode]) || input.error);
  }

  if (!view) {
    return make("AWAITING_FIRST_ANALYSIS", "info", "Consultando o backend.");
  }

  const publication = view.publication;
  const lastError = view.lastError;

  if (lastError?.code === "IQ_OPTION_CREDENTIALS_MISSING") {
    return make("CREDENTIALS_MISSING", "error", GATEWAY_ERROR_LABEL[lastError.code]);
  }

  if (view.cycle.phase === "CONNECTION_FAILURE" || (lastError && view.dataState !== "CURRENT")) {
    const label = lastError ? GATEWAY_ERROR_LABEL[lastError.code] ?? lastError.message : "";
    const retry = lastError?.retryAt ? ` Nova tentativa prevista pelo backend.` : "";
    return make("CONNECTION_FAILURE", "error", `${label}${retry}`.trim());
  }

  if (!publication) {
    const phase = view.cycle.phase ? CYCLE_PHASE_LABEL[view.cycle.phase] : "Aguardando a primeira análise publicada.";
    return make("AWAITING_FIRST_ANALYSIS", "info", phase);
  }

  if (view.dataState !== "CURRENT") {
    return make(
      "DATA_STALE",
      "warn",
      `A análise exibida é do candle que fechou ${shortTime(publication.candleCloseTime)}; o candle de ${shortTime(view.expectedLatestCloseTime)} ainda não foi publicado.`,
    );
  }

  const signal = publication.signal;
  const lifecycle = publication.lifecycle ?? null;
  const analysis = record(publication.analysis);
  const decision = record(analysis.decision);
  const context = record(analysis.contextM15);
  const conditions = failed(view);

  if (signal.status === "INVALID" || lifecycle?.state === "INVALID") {
    return make("INVALID", "error", lifecycle?.invalidReason ?? "Publicação inconsistente.");
  }

  if (signal.status === "EXPIRED") {
    return make("EXPIRED", "warn", `Candidato ${signal.action} expirou: não é uma oportunidade atual.`);
  }

  if (signal.status === "LATE_NOT_ACTIONABLE") {
    return make(
      "LATE",
      "warn",
      `Candidato ${signal.action} publicado ${formatDelay(signal.publicationDelayMs)} após o fechamento (tolerância ${formatDelay(signal.toleranceMs)}): não é uma oportunidade atual.`,
    );
  }

  if (signal.action !== "WAIT") {
    if (decision.actionBlock || lifecycle?.waitCategory === "DELIBERATE_BLOCK") {
      return make(
        "DELIBERATE_BLOCK",
        "warn",
        `Todas as regras do motor M5 aprovaram um candidato ${signal.action}, mas o motor experimental nunca publica ação (decision.action = WAIT). Exibido apenas como candidato experimental.`,
      );
    }

    return make("CANDIDATE", "ok", `Candidato ${signal.action} experimental dentro da tolerância. Não é um sinal operacional.`);
  }

  const category = lifecycle?.waitCategory ?? (decision.waitCategory as string | undefined) ?? (analysis.waitCategory as string | undefined) ?? null;
  const actionability = decision.actionability as string | undefined;

  if (category === "DATA") {
    return actionability === "M15_CONTEXT_DATA_INSUFFICIENT"
      ? make("M15_DATA_INSUFFICIENT", "warn", "O candidato M5 foi bloqueado porque o contexto M15 não tem dados suficientes. Isso não é uma leitura de tendência.", conditions)
      : make("DATA_INSUFFICIENT", "warn", "Não há dados suficientes para aplicar a estratégia.", conditions);
  }

  if (category === "TEMPORAL") {
    return make("TEMPORAL", "warn", "Os dados não estavam atuais no momento da análise.", conditions);
  }

  if (category === "STRATEGY_FILTER") {
    if (actionability === "M15_CONTEXT_NOT_ALIGNED" && context.trend === "NEUTRAL") {
      return make("NEUTRAL_TREND", "info", "O M5 encontrou um candidato, mas o contexto M15 está neutro.", conditions);
    }

    return make("STRATEGY_NOT_ALIGNED", "info", "As condições da estratégia não foram satisfeitas.", conditions);
  }

  return make("WAIT_UNCLASSIFIED", "info", signal.reasons[0] ?? "WAIT.", conditions);
}

// --------------------------------------------------------------- connection

export type ConnectionKind =
  | "BROWSER_OFFLINE"
  | "BACKEND_UNREACHABLE"
  | "CREDENTIALS_MISSING"
  | "RECONNECTING"
  | "DISCONNECTED"
  | "DATA_DELAYED"
  | "CONNECTED"
  | "UNKNOWN";

export const CONNECTION_LABEL: Record<ConnectionKind, string> = {
  BROWSER_OFFLINE: "Navegador sem internet",
  BACKEND_UNREACHABLE: "Backend indisponível",
  CREDENTIALS_MISSING: "Credenciais PRACTICE ausentes",
  RECONNECTING: "Reconectando à IQ Option",
  DISCONNECTED: "IQ Option desconectada",
  DATA_DELAYED: "Conectado · dados atrasados",
  CONNECTED: "IQ Option PRACTICE conectada",
  UNKNOWN: "Estado da conexão desconhecido",
};

/** Healthy only with positive evidence: session CONNECTED and current data. */
export function connectionStatus(
  views: LiveView[],
  errorCodes: (string | null)[],
  online: boolean,
): { kind: ConnectionKind; healthy: boolean; label: string } {
  const result = (kind: ConnectionKind) => ({ kind, healthy: kind === "CONNECTED", label: CONNECTION_LABEL[kind] });

  if (!online) return result("BROWSER_OFFLINE");
  if (errorCodes.includes("BACKEND_UNREACHABLE")) return result("BACKEND_UNREACHABLE");
  if (views.length === 0) return result("UNKNOWN");

  const gateway = views[0].gateway;
  const codes = [gateway.lastErrorCode, ...views.map((view) => view.lastError?.code ?? null)];
  const session = gateway.sessionState;

  if (session === "CREDENTIALS_MISSING" || codes.includes("IQ_OPTION_CREDENTIALS_MISSING")) {
    return result("CREDENTIALS_MISSING");
  }

  if (
    session === "BACKOFF" ||
    session === "CONNECTING" ||
    gateway.workerState === "RESTART_BACKOFF" ||
    codes.includes("IQ_OPTION_RECONNECT_BACKOFF")
  ) {
    return result("RECONNECTING");
  }

  if (session === "CONNECTED") {
    const delayed = views.some(
      (view) => view.dataState === "STALE" || view.cycle.phase === "CONNECTION_FAILURE" || view.cycle.phase === "SOURCE_DATA_NOT_PUBLISHED",
    );
    return result(delayed ? "DATA_DELAYED" : "CONNECTED");
  }

  return result(session ? "DISCONNECTED" : "UNKNOWN");
}

// --------------------------------------------------------------- M15 context

export type M15Kind = "BULLISH" | "BEARISH" | "NEUTRAL" | "DATA_INSUFFICIENT" | "NOT_CURRENT" | "UNAVAILABLE";

export type M15Context = {
  kind: M15Kind;
  label: string;
  /** A NEUTRAL caused by missing data is not a market conclusion. */
  marketConclusion: boolean;
  structure: string | null;
  latestCloseTime: string | null;
  referenceCloseTime: string | null;
  discardedAfterReference: number;
  contiguousCandles: number | null;
  ema200Convergence: string | null;
};

export function m15Context(analysis: Record<string, unknown> | undefined): M15Context {
  const context = record(analysis?.contextM15);

  if (!analysis || Object.keys(context).length === 0) {
    return {
      kind: "UNAVAILABLE",
      label: "Contexto M15 indisponível",
      marketConclusion: false,
      structure: null,
      latestCloseTime: null,
      referenceCloseTime: null,
      discardedAfterReference: 0,
      contiguousCandles: null,
      ema200Convergence: null,
    };
  }

  const neutralCause = context.neutralCause as string | null | undefined;
  const trend = context.trend as string;
  let kind: M15Kind;

  if (trend === "BULLISH") kind = "BULLISH";
  else if (trend === "BEARISH") kind = "BEARISH";
  else if (neutralCause === "DATA_INSUFFICIENT") kind = "DATA_INSUFFICIENT";
  else if (neutralCause === "DATA_NOT_CURRENT" || context.state !== "UPDATED") kind = "NOT_CURRENT";
  else kind = "NEUTRAL";

  const labels: Record<M15Kind, string> = {
    BULLISH: "Tendência de alta (M15)",
    BEARISH: "Tendência de baixa (M15)",
    NEUTRAL: "Tendência neutra (M15)",
    DATA_INSUFFICIENT: "Dados M15 insuficientes — sem conclusão de mercado",
    NOT_CURRENT: "Dados M15 não atualizados — sem conclusão de mercado",
    UNAVAILABLE: "Contexto M15 indisponível",
  };
  const alignment = record(context.alignment);
  const quality = record(context.dataQuality);

  return {
    kind,
    label: labels[kind],
    marketConclusion: kind === "BULLISH" || kind === "BEARISH" || kind === "NEUTRAL",
    structure: typeof context.structure === "string" ? context.structure : null,
    latestCloseTime: typeof record(context.latestClosedCandle).closeTime === "string" ? (record(context.latestClosedCandle).closeTime as string) : null,
    referenceCloseTime: typeof alignment.referenceCloseTime === "string" ? alignment.referenceCloseTime : null,
    discardedAfterReference: typeof alignment.discardedCandlesClosedAfterReference === "number" ? alignment.discardedCandlesClosedAfterReference : 0,
    contiguousCandles: typeof quality.contiguousTrailingCandles === "number" ? quality.contiguousTrailingCandles : null,
    ema200Convergence: typeof record(context.indicatorQuality).ema200Convergence === "string" ? (record(context.indicatorQuality).ema200Convergence as string) : null,
  };
}

// --------------------------------------------------------------- indicators

export type IndicatorRow = {
  key: string;
  label: string;
  value: number | null;
  digits: number;
  /** Filter present in the code but not part of the approved M5 set (N.8). */
  additionalFilter: boolean;
  note: string | null;
};

const INDICATOR_SPEC: Record<LiveTimeframe, Omit<IndicatorRow, "value" | "note">[]> = {
  "1m": [
    { key: "ema9", label: "EMA 9", digits: 6, additionalFilter: false },
    { key: "ema21", label: "EMA 21", digits: 6, additionalFilter: false },
    { key: "rsi14", label: "RSI 14", digits: 2, additionalFilter: false },
    { key: "adx14", label: "ADX 14", digits: 2, additionalFilter: false },
    { key: "atr14", label: "ATR 14", digits: 6, additionalFilter: false },
  ],
  "5m": [
    { key: "ema200", label: "EMA 200", digits: 6, additionalFilter: false },
    { key: "rsi14", label: "RSI 14", digits: 2, additionalFilter: false },
    { key: "macd", label: "MACD", digits: 6, additionalFilter: false },
    { key: "macdSignal", label: "Sinal MACD", digits: 6, additionalFilter: false },
    { key: "macdHistogram", label: "Histograma MACD", digits: 6, additionalFilter: false },
    { key: "adx14", label: "ADX 14", digits: 2, additionalFilter: true },
    { key: "atr14", label: "ATR 14", digits: 6, additionalFilter: true },
  ],
};

export function indicatorRows(timeframe: LiveTimeframe, analysis: Record<string, unknown> | undefined): IndicatorRow[] {
  const indicators = record(analysis?.indicators);
  const quality = record(analysis?.indicatorQuality);
  const convergence = quality.ema200Convergence as string | undefined;
  const seedWeight = quality.ema200SeedWeight as number | null | undefined;

  return INDICATOR_SPEC[timeframe].map((spec) => {
    const raw = indicators[spec.key];
    const value = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
    let note: string | null = spec.additionalFilter ? "Filtro adicional · pendente de aprovação (N.8)" : null;

    if (spec.key === "ema200" && convergence === "WARMING_UP") {
      note = `Em aquecimento · semente ${typeof seedWeight === "number" ? `${(seedWeight * 100).toFixed(1)}%` : "?"} · experimental`;
    } else if (spec.key === "ema200" && convergence === "CONVERGED") {
      note = "Convergida";
    }

    return { ...spec, value, note };
  });
}

export function ema200WarmingUp(analysis: Record<string, unknown> | undefined): boolean {
  const own = record(analysis?.indicatorQuality).ema200Convergence;
  const m15 = record(record(analysis?.contextM15).indicatorQuality).ema200Convergence;
  return own === "WARMING_UP" || m15 === "WARMING_UP";
}

// --------------------------------------------------------------- time

/** Seconds until a backend-provided instant; never restarted by the client. */
export function secondsUntil(iso: string | null | undefined, nowMs: number): number | null {
  const target = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(target) ? Math.round((target - nowMs) / 1000) : null;
}

export function formatDelay(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

export function shortTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime())
    ? "—"
    : parsed.toLocaleTimeString("pt-BR", { timeZone: "UTC", hour12: false }) + " UTC";
}

/** Whether the chart shows the candle the analysis used (A.6). */
export type ChartSync = "SYNCED" | "CHART_AHEAD" | "CHART_BEHIND" | "UNKNOWN";

export function chartSync(chartLatestOpen: string | null, analysisCandleOpen: string | null): ChartSync {
  if (!chartLatestOpen || !analysisCandleOpen) return "UNKNOWN";
  const chart = Date.parse(chartLatestOpen);
  const analysis = Date.parse(analysisCandleOpen);
  if (!Number.isFinite(chart) || !Number.isFinite(analysis)) return "UNKNOWN";
  return chart === analysis ? "SYNCED" : chart > analysis ? "CHART_AHEAD" : "CHART_BEHIND";
}

// --------------------------------------------------------------- history (A.7)

export const OUTCOME_LABEL: Record<string, string> = {
  FAVORABLE: 'Teórico favorável',
  UNFAVORABLE: 'Teórico desfavorável',
  DRAW: 'Empate teórico',
};

export const EVALUATION_LABEL: Record<string, string> = {
  NOT_APPLICABLE: 'Não se aplica (WAIT)',
  PENDING: 'Aguardando avaliação',
  THEORETICAL_RESULT: 'Resultado teórico',
  UNAVAILABLE: 'Resultado indisponível',
  EXCLUDED_LATE: 'Excluído: atrasado',
  EXCLUDED_INVALID: 'Excluído: inválido',
};

/** Result column of the history: the outcome when there is one, else the honest status. */
export function historyResult(item: { evaluationStatus: string; theoreticalOutcome: string | null }): { label: string; tone: Tone } {
  if (item.theoreticalOutcome) {
    return {
      label: OUTCOME_LABEL[item.theoreticalOutcome] ?? item.theoreticalOutcome,
      tone: item.theoreticalOutcome === 'FAVORABLE' ? 'ok' : item.theoreticalOutcome === 'UNFAVORABLE' ? 'error' : 'info',
    };
  }

  return {
    label: EVALUATION_LABEL[item.evaluationStatus] ?? item.evaluationStatus,
    tone: item.evaluationStatus === 'UNAVAILABLE' || item.evaluationStatus.startsWith('EXCLUDED') ? 'warn' : 'info',
  };
}

/**
 * Experimental favorable rate: always with its denominator. An empty sample
 * is "unavailable", never 0%.
 */
export function formatRate(rate: {
  value: number | null;
  numerator: number;
  denominator: number;
  wilson95: { low: number; high: number } | null;
}): { headline: string; detail: string; available: boolean } {
  if (rate.value === null || rate.denominator === 0) {
    return {
      headline: 'Indisponível',
      detail: 'Nenhum candidato no prazo com resultado teórico nesta amostra.',
      available: false,
    };
  }

  const percent = (value: number) => `${(value * 100).toFixed(1).replace('.', ',')}%`;
  const interval = rate.wilson95 ? ` · IC 95% (Wilson) ${percent(rate.wilson95.low)}–${percent(rate.wilson95.high)}` : '';

  return {
    headline: percent(rate.value),
    detail: `${rate.numerator} favoráveis de ${rate.denominator} avaliados${interval}`,
    available: true,
  };
}

/** Small samples are flagged so a number is not over-read. */
export function sampleWarning(evaluated: number): string | null {
  if (evaluated === 0) return null;
  if (evaluated < 30) return `Amostra muito pequena (${evaluated} avaliados): não permite conclusões.`;
  if (evaluated < 300) return `Amostra pequena (${evaluated} avaliados): apenas descritivo.`;
  return null;
}

// --------------------------------------------------- connection diagnostics

export type DiagnosticKind =
  | "BROWSER_OFFLINE"
  | "BACKEND_UNREACHABLE"
  | "NOT_STARTED"
  | "DISCONNECTED"
  | "CONNECTING"
  | "CONNECTED_PRACTICE"
  | "RECONNECTING"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "CREDENTIALS_MISSING"
  | "PRACTICE_NOT_CONFIRMED"
  | "RECONNECT_LIMIT"
  | "HALTED"
  | "UNKNOWN";

export type Diagnostic = {
  kind: DiagnosticKind;
  tone: Tone;
  label: string;
  detail: string;
  /** What the owner can do; null when nothing is needed. */
  action: string | null;
};

const RESTART = "Reinicie o backend depois de corrigir a causa: a sessão não tenta de novo sozinha.";

const DIAGNOSTICS: Record<DiagnosticKind, Omit<Diagnostic, "kind">> = {
  BROWSER_OFFLINE: { tone: "error", label: "Navegador sem internet", detail: "O painel não consegue falar com o backend local.", action: null },
  BACKEND_UNREACHABLE: { tone: "error", label: "Backend indisponível", detail: "O backend local não respondeu.", action: "Inicie o backend: scripts/start-backend (ou npm run dev em backend/)." },
  NOT_STARTED: { tone: "info", label: "Sessão ainda não iniciada", detail: "O backend conecta à IQ Option PRACTICE na primeira análise pedida pelo painel.", action: "Abra o Painel de análises para iniciar a sessão." },
  DISCONNECTED: { tone: "warn", label: "Desconectado", detail: "Não há sessão ativa no momento. A próxima análise reconecta.", action: null },
  CONNECTING: { tone: "info", label: "Conectando", detail: "Login e confirmação do modo PRACTICE em andamento.", action: null },
  CONNECTED_PRACTICE: { tone: "ok", label: "Conectado · PRACTICE", detail: "Sessão ativa e modo PRACTICE confirmado. A sessão é reutilizada.", action: null },
  RECONNECTING: { tone: "warn", label: "Reconectando", detail: "A conexão caiu. A próxima tentativa respeita o intervalo progressivo.", action: null },
  AUTH_FAILED: { tone: "error", label: "Erro de autenticação", detail: "A IQ Option recusou o login. Ele não é repetido automaticamente, para não bloquear a conta.", action: `Confira as credenciais no Gerenciador de Credenciais do Windows. ${RESTART}` },
  RATE_LIMITED: { tone: "warn", label: "Limite de requisições", detail: "A IQ Option pediu para reduzir o ritmo. A próxima tentativa espera mais.", action: null },
  TIMEOUT: { tone: "warn", label: "Tempo esgotado", detail: "A IQ Option não respondeu a tempo. A sessão foi substituída com intervalo controlado.", action: null },
  CREDENTIALS_MISSING: { tone: "error", label: "Credenciais ausentes", detail: "Nenhuma credencial PRACTICE no terminal do backend nem no Gerenciador de Credenciais do Windows.", action: "Salve uma vez: python -m app.cli.manage_iq_option_credentials set (em quant-engine/) e reinicie o backend." },
  PRACTICE_NOT_CONFIRMED: { tone: "error", label: "PRACTICE não confirmado", detail: "O modo PRACTICE não foi confirmado. A sessão foi encerrada e nenhum dado é lido.", action: RESTART },
  RECONNECT_LIMIT: { tone: "error", label: "Limite de reconexões atingido", detail: "Falhas seguidas demais. As tentativas automáticas pararam.", action: RESTART },
  HALTED: { tone: "error", label: "Gateway parado por segurança", detail: "O processo da IQ Option foi reiniciado vezes demais sem sucesso e parou.", action: RESTART },
  UNKNOWN: { tone: "info", label: "Estado desconhecido", detail: "Ainda não há resposta do backend.", action: null },
};

/** Pure mapping of the backend connection view to what the panel shows. */
export function connectionDiagnostic(
  view: { state: string } | null,
  errorCode: string | null,
  online: boolean,
): Diagnostic {
  let kind: DiagnosticKind;

  if (!online) kind = "BROWSER_OFFLINE";
  else if (errorCode === "BACKEND_UNREACHABLE") kind = "BACKEND_UNREACHABLE";
  else if (view === null) kind = "UNKNOWN";
  else kind = view.state in DIAGNOSTICS ? (view.state as DiagnosticKind) : "UNKNOWN";

  return { kind, ...DIAGNOSTICS[kind] };
}

export const CREDENTIAL_SOURCE_LABEL: Record<string, string> = {
  credential_store: "Gerenciador de Credenciais do Windows",
  environment: "Variáveis do terminal do backend",
  missing: "Nenhuma",
};

/** "há 12 s" / "há 3 min"; "—" when absent or in the future by more than 5 s. */
export function ago(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "—";
  const ms = nowMs - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < -5000) return "—";
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `há ${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  return `há ${Math.round(minutes / 60)} h`;
}

// ------------------------------------------------------------ strategy board

export const STRATEGY_STATUS_VIEW: Record<string, { label: string; tone: Tone; detail: string }> = {
  VALIDADA: { label: "VALIDADA", tone: "ok", detail: "Todos os critérios pré-registrados atendidos com dados reais (resultado teórico)." },
  EXPERIMENTAL: { label: "EXPERIMENTAL", tone: "warn", detail: "Há amostra real suficiente, mas pelo menos um critério não foi atendido." },
  INCONCLUSIVA: { label: "INCONCLUSIVA", tone: "warn", detail: "Dados reais insuficientes para concluir. Não é um resultado positivo." },
  BLOQUEADA: { label: "BLOQUEADA", tone: "error", detail: "Sem dados reais válidos para avaliar a estratégia." },
};

export function strategyStatusView(status: string | null | undefined) {
  return STRATEGY_STATUS_VIEW[status ?? ""] ?? STRATEGY_STATUS_VIEW.BLOQUEADA;
}

export const VERDICT_LABEL: Record<string, string> = {
  INSUFICIENTE: "Amostra insuficiente",
  ESTAVEL: "Estável",
  INSTAVEL: "Instável",
  PICO_SUSPEITO: "Pico de parâmetro suspeito",
};

export const DATABASE_STATE_LABEL: Record<string, string> = {
  MISSING: "Nenhum banco de backtest encontrado.",
  NO_REAL_RUN: "Há banco de backtest, mas nenhum backtest com candles reais desta versão.",
  AVAILABLE: "Último backtest real desta versão.",
  UNREADABLE: "O banco de backtest não pôde ser lido.",
};

/** Percentage with one decimal; "—" when absent (never 0% for no data). */
export function pct(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? "—" : `${(value * 100).toFixed(1)}%`;
}

export function interval(value: { low: number; high: number } | null | undefined): string {
  return value ? `${pct(value.low)} – ${pct(value.high)}` : "—";
}

/** Theoretical stake units, signed, 2 decimals; "—" when absent. */
export function units(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const fixed = value.toFixed(2);
  return value > 0 ? `+${fixed}` : fixed;
}

/** Drawdown magnitude in theoretical units (no sign); "—" when absent. */
export function drawdown(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? "—" : Math.abs(value).toFixed(2);
}

// ---------------------------------------------------- local operation (diagnostics)

export type CheckStateView = { label: string; tone: Tone; symbol: string };

export const CHECK_STATE_VIEW: Record<string, CheckStateView> = {
  OK: { label: "ok", tone: "ok", symbol: "✓" },
  IN_PROGRESS: { label: "em andamento", tone: "info", symbol: "…" },
  PENDING: { label: "pendente", tone: "warn", symbol: "○" },
  BLOCKED: { label: "bloqueado", tone: "error", symbol: "✕" },
  UNKNOWN: { label: "desconhecido", tone: "info", symbol: "?" },
};

export function checkStateView(state: string | null | undefined): CheckStateView {
  return CHECK_STATE_VIEW[state ?? ""] ?? CHECK_STATE_VIEW.UNKNOWN;
}

export const PYTHON_STATE_LABEL: Record<string, string> = {
  CONFIGURED: "Configurado",
  MISSING_EXECUTABLE: "Executável Python não encontrado",
  MISSING_DIRECTORY: "Pasta quant-engine não encontrada",
};

export const COLLECTION_STATE_LABEL: Record<string, string> = {
  NONE: "Nenhuma coleta",
  IN_PROGRESS: "Em andamento",
  STOPPED: "Parada (retomável)",
  COMPLETED: "Concluída",
  ABORTED: "Interrompida",
  UNREADABLE: "Ilegível",
};

export type OperationNoticeKind =
  | "BROWSER_OFFLINE"
  | "BACKEND_DOWN"
  | "PYTHON_MISSING"
  | "NO_CONNECTION"
  | "COLLECTING"
  | "NO_REAL_DATA"
  | "BACKTEST_INCONCLUSIVE"
  | "STRATEGY_BLOCKED"
  | "CRITERIA_FAILED"
  | "SYNCED_FOLDER";

export type OperationNotice = { kind: OperationNoticeKind; tone: Tone; label: string; detail: string };

type DiagnosticsLike = {
  pythonEngine: { state: string };
  connection: { state: string };
  storage: { backtestDatabase: string; historyInSyncedFolder: boolean };
  collection: { state: string; detail: string };
  strategy: { status: string; reasons: string[]; holdoutEvaluated: number | null; minimumSample: number | null };
};

/**
 * Every state the owner must notice, in display order. Pure: built only from
 * the backend diagnostics. Never says "validated" or "positive" without the
 * backend's own VALIDADA status, and never shows market data.
 */
export function operationNotices(
  diagnostics: DiagnosticsLike | null,
  errorCode: string | null,
  online: boolean,
): OperationNotice[] {
  if (!online) {
    return [{ kind: "BROWSER_OFFLINE", tone: "error", label: "Navegador sem internet", detail: "O painel não consegue falar com o backend local." }];
  }
  if (errorCode === "BACKEND_UNREACHABLE") {
    return [
      {
        kind: "BACKEND_DOWN",
        tone: "error",
        label: "Backend fora do ar",
        detail: "O backend local não respondeu. Inicie-o com scripts/start-backend (ou npm run dev em backend/).",
      },
    ];
  }
  if (!diagnostics) return [];

  const notices: OperationNotice[] = [];
  const add = (kind: OperationNoticeKind, tone: Tone, label: string, detail: string) => notices.push({ kind, tone, label, detail });

  if (diagnostics.pythonEngine.state !== "CONFIGURED") {
    add("PYTHON_MISSING", "error", "Motor Python indisponível", `${PYTHON_STATE_LABEL[diagnostics.pythonEngine.state] ?? "Motor Python ausente"}: ajuste QUANT_ENGINE_PYTHON no terminal do backend.`);
  }
  if (diagnostics.connection.state !== "CONNECTED_PRACTICE") {
    add("NO_CONNECTION", "warn", "Sem conexão PRACTICE", "Nenhuma sessão IQ Option PRACTICE confirmada agora. Nenhuma direção é exibida sem dados atuais.");
  }
  if (diagnostics.collection.state === "IN_PROGRESS") {
    add("COLLECTING", "info", "Coleta em andamento", `${diagnostics.collection.detail} O backtest só pode ser rodado depois que ela terminar.`);
  }
  if (diagnostics.storage.backtestDatabase !== "AVAILABLE") {
    add("NO_REAL_DATA", "warn", "Sem dados reais", "Ainda não há backtest com candles reais da IQ Option PRACTICE para esta versão da estratégia.");
  }
  const { status, holdoutEvaluated, minimumSample, reasons } = diagnostics.strategy;
  if (status === "INCONCLUSIVA") {
    const sample = holdoutEvaluated !== null && minimumSample !== null ? ` (${holdoutEvaluated} de ${minimumSample} avaliados no teste)` : "";
    add("BACKTEST_INCONCLUSIVE", "warn", "Backtest inconclusivo", `Amostra real insuficiente${sample}. Não é um resultado positivo.`);
  } else if (status === "BLOQUEADA") {
    add("STRATEGY_BLOCKED", "error", "Estratégia bloqueada", reasons[0] ?? "Sem dados reais válidos para avaliar a estratégia.");
  } else if (status === "EXPERIMENTAL") {
    add("CRITERIA_FAILED", "warn", "Critérios não atendidos", reasons[0] ?? "Pelo menos um critério pré-registrado não foi atendido.");
  }
  if (diagnostics.storage.historyInSyncedFolder) {
    add("SYNCED_FOLDER", "warn", "Banco em pasta sincronizada", "HISTORY_DB_PATH está em OneDrive/Dropbox: use uma pasta local (ex.: %LOCALAPPDATA%\\TradePulse).");
  }
  return notices;
}

/** "1 h 05 min" / "42 s"; "—" when absent. */
export function uptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
