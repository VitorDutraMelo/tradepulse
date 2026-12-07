import type { ArmSummary, EvaluatedItem } from "./engine";
import { summarize } from "./engine";
import type { Protocol } from "./protocol";
import { seededRandom } from "./statistics";

/**
 * Robustness diagnostics of ONE fixed, versioned strategy (A.8):
 * walk-forward over consecutive time windows, sensitivity to the approved
 * thresholds (no parameter is adopted from it), block bootstrap of the
 * theoretical return sequence (risk and drawdown) and the strategy status.
 *
 * Every number is theoretical (payout scenario, unconfirmed draw rule). An
 * insufficient sample is reported as such and never counts as positive.
 */

export type M5Thresholds = {
  adx_min: number;
  ema200_distance_atr_min: number;
  rsi_call_low: number;
  rsi_call_high: number;
  rsi_put_low: number;
  rsi_put_high: number;
};

/** Must match quant-engine PRODUCTION_THRESHOLDS (parity test). */
export const M5_PRODUCTION_THRESHOLDS: M5Thresholds = {
  adx_min: 20,
  ema200_distance_atr_min: 0.2,
  rsi_call_low: 55,
  rsi_call_high: 68,
  rsi_put_low: 32,
  rsi_put_high: 45,
};

export type SensitivityVariant = { id: string; label: string; thresholds: M5Thresholds };

/** One-at-a-time neighbours of the production values (pre-registered). */
export const M5_SENSITIVITY_VARIANTS: readonly SensitivityVariant[] = [
  { id: "ADX_18", label: "ADX mínimo 18", thresholds: { ...M5_PRODUCTION_THRESHOLDS, adx_min: 18 } },
  { id: "ADX_22", label: "ADX mínimo 22", thresholds: { ...M5_PRODUCTION_THRESHOLDS, adx_min: 22 } },
  { id: "DIST_0.15", label: "Distância EMA 200 ≥ 0,15 ATR", thresholds: { ...M5_PRODUCTION_THRESHOLDS, ema200_distance_atr_min: 0.15 } },
  { id: "DIST_0.25", label: "Distância EMA 200 ≥ 0,25 ATR", thresholds: { ...M5_PRODUCTION_THRESHOLDS, ema200_distance_atr_min: 0.25 } },
  {
    id: "RSI_WIDER",
    label: "Faixas de RSI 2 pontos mais largas",
    thresholds: { ...M5_PRODUCTION_THRESHOLDS, rsi_call_low: 53, rsi_call_high: 70, rsi_put_low: 30, rsi_put_high: 47 },
  },
  {
    id: "RSI_NARROWER",
    label: "Faixas de RSI 2 pontos mais estreitas",
    thresholds: { ...M5_PRODUCTION_THRESHOLDS, rsi_call_low: 57, rsi_call_high: 66, rsi_put_low: 34, rsi_put_high: 43 },
  },
];

export const ROBUSTNESS_SETTINGS = {
  walkForwardWindows: 5,
  minEvaluatedPerWindow: 30,
  minSufficientWindows: 3,
  minEvaluatedForSensitivity: 100,
  /** A neighbour whose rate falls by more than this (absolute) marks a peak. */
  sensitivityMaxRateDrop: 0.05,
  bootstrapIterations: 2000,
  minEvaluatedForBootstrap: 30,
} as const;

type Outcome = Pick<EvaluatedItem, "outcome" | "candleCloseMs">;

export function theoreticalReturns(items: readonly Outcome[], payout: number, drawModel: "REFUND" | "LOSS"): number[] {
  const draw = drawModel === "LOSS" ? -1 : 0;
  return items
    .filter((item) => item.outcome !== null)
    .sort((a, b) => a.candleCloseMs - b.candleCloseMs)
    .map((item) => (item.outcome === "FAVORABLE" ? payout : item.outcome === "UNFAVORABLE" ? -1 : draw));
}

/** Max peak-to-trough decline of the cumulative theoretical units (>= 0). */
export function maxDrawdown(returns: readonly number[]): number {
  let cumulative = 0;
  let peak = 0;
  let worst = 0;
  for (const value of returns) {
    cumulative += value;
    peak = Math.max(peak, cumulative);
    worst = Math.max(worst, peak - cumulative);
  }
  return worst;
}

export function longestLosingStreak(returns: readonly number[]): number {
  let current = 0;
  let longest = 0;
  for (const value of returns) {
    current = value < 0 ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}

export type RiskMetrics = {
  evaluated: number;
  cumulativeUnits: number | null;
  expectedValuePerDecision: number | null;
  maxDrawdownUnits: number | null;
  longestLosingStreak: number | null;
};

export function riskMetrics(returns: readonly number[]): RiskMetrics {
  if (returns.length === 0) {
    return { evaluated: 0, cumulativeUnits: null, expectedValuePerDecision: null, maxDrawdownUnits: null, longestLosingStreak: null };
  }
  const total = returns.reduce((sum, value) => sum + value, 0);
  return {
    evaluated: returns.length,
    cumulativeUnits: total,
    expectedValuePerDecision: total / returns.length,
    maxDrawdownUnits: maxDrawdown(returns),
    longestLosingStreak: longestLosingStreak(returns),
  };
}

function quantile(sorted: readonly number[], q: number): number {
  const position = (sorted.length - 1) * q;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

export type BootstrapResult =
  | { status: "INSUFFICIENT_SAMPLE"; evaluated: number; required: number }
  | {
      status: "COMPUTED";
      method: "MOVING_BLOCK";
      evaluated: number;
      blockLength: number;
      iterations: number;
      seed: number;
      finalUnits: { p05: number; p50: number; p95: number };
      maxDrawdownUnits: { p50: number; p95: number; p99: number };
      probabilityFinalBelowZero: number;
    };

/**
 * Moving-block bootstrap: keeps short-range dependence between consecutive
 * results (blocks of ~n^(1/3)), deterministic with the protocol seed.
 */
export function blockBootstrap(
  returns: readonly number[],
  options: { iterations?: number; seed: number; blockLength?: number },
): BootstrapResult {
  const n = returns.length;
  const required = ROBUSTNESS_SETTINGS.minEvaluatedForBootstrap;
  if (n < required) return { status: "INSUFFICIENT_SAMPLE", evaluated: n, required };

  const iterations = options.iterations ?? ROBUSTNESS_SETTINGS.bootstrapIterations;
  const blockLength = Math.max(1, Math.min(n, options.blockLength ?? Math.round(Math.cbrt(n))));
  const random = seededRandom(options.seed);
  const finals: number[] = [];
  const drawdowns: number[] = [];
  const sample = new Array<number>(n);

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let filled = 0;
    while (filled < n) {
      const start = Math.floor(random() * (n - blockLength + 1));
      for (let offset = 0; offset < blockLength && filled < n; offset += 1) sample[filled++] = returns[start + offset];
    }
    finals.push(sample.reduce((sum, value) => sum + value, 0));
    drawdowns.push(maxDrawdown(sample));
  }

  finals.sort((a, b) => a - b);
  drawdowns.sort((a, b) => a - b);

  return {
    status: "COMPUTED",
    method: "MOVING_BLOCK",
    evaluated: n,
    blockLength,
    iterations,
    seed: options.seed,
    finalUnits: { p05: quantile(finals, 0.05), p50: quantile(finals, 0.5), p95: quantile(finals, 0.95) },
    maxDrawdownUnits: { p50: quantile(drawdowns, 0.5), p95: quantile(drawdowns, 0.95), p99: quantile(drawdowns, 0.99) },
    probabilityFinalBelowZero: finals.filter((value) => value < 0).length / iterations,
  };
}

export type WalkForwardWindow = {
  index: number;
  from: string;
  to: string;
  summary: ArmSummary;
  expectedValue: number | null;
  sufficient: boolean;
};

export type WalkForwardResult = {
  windows: WalkForwardWindow[];
  sufficientWindows: number;
  positiveWindows: number;
  verdict: "INSUFICIENTE" | "ESTAVEL" | "INSTAVEL";
  note: string;
};

/**
 * Fixed rule evaluated on consecutive, non-overlapping time windows: every
 * window is out of sample for a strategy that is never refitted.
 */
export function walkForward(items: readonly EvaluatedItem[], protocol: Protocol): WalkForwardResult {
  const settings = ROBUSTNESS_SETTINGS;
  const sorted = [...items].sort((a, b) => a.candleCloseMs - b.candleCloseMs);
  const windows: WalkForwardWindow[] = [];

  if (sorted.length > 0) {
    const first = sorted[0].candleCloseMs;
    const last = sorted[sorted.length - 1].candleCloseMs;
    const span = Math.max(1, last - first);
    for (let index = 0; index < settings.walkForwardWindows; index += 1) {
      const from = first + (span * index) / settings.walkForwardWindows;
      const to = first + (span * (index + 1)) / settings.walkForwardWindows;
      const inWindow = sorted.filter((item) =>
        index === settings.walkForwardWindows - 1 ? item.candleCloseMs >= from && item.candleCloseMs <= to : item.candleCloseMs >= from && item.candleCloseMs < to,
      );
      const summary = summarize(inWindow);
      const returns = theoreticalReturns(inWindow, protocol.payout.primary, protocol.drawRule.primaryModel);
      windows.push({
        index,
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        summary,
        expectedValue: returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : null,
        sufficient: summary.evaluated >= settings.minEvaluatedPerWindow,
      });
    }
  }

  const sufficient = windows.filter((window) => window.sufficient);
  const positive = sufficient.filter((window) => (window.expectedValue ?? 0) > 0);
  const verdict =
    sufficient.length < settings.minSufficientWindows ? "INSUFICIENTE" : positive.length === sufficient.length ? "ESTAVEL" : "INSTAVEL";

  return {
    windows,
    sufficientWindows: sufficient.length,
    positiveWindows: positive.length,
    verdict,
    note: `${settings.walkForwardWindows} janelas consecutivas; janela suficiente com ≥ ${settings.minEvaluatedPerWindow} avaliados; estável só se todas as janelas suficientes (mín. ${settings.minSufficientWindows}) tiverem valor esperado teórico > 0.`,
  };
}

export type SensitivityRow = {
  id: string;
  label: string;
  thresholds: M5Thresholds;
  production: boolean;
  summary: ArmSummary;
  expectedValue: number | null;
};

export type SensitivityResult = {
  partition: "DEVELOPMENT";
  rows: SensitivityRow[];
  verdict: "INSUFICIENTE" | "ESTAVEL" | "PICO_SUSPEITO";
  note: string;
};

/**
 * Judged on the DEVELOPMENT partition only (the reserved test period never
 * guides a parameter). A peak = the production values look good only because
 * a neighbour a little away is clearly worse or flips the expected value.
 */
export function sensitivity(
  production: readonly EvaluatedItem[],
  variants: readonly { variant: SensitivityVariant; items: readonly EvaluatedItem[] }[],
  protocol: Protocol,
): SensitivityResult {
  const row = (id: string, label: string, thresholds: M5Thresholds, isProduction: boolean, items: readonly EvaluatedItem[]): SensitivityRow => {
    const development = items.filter((item) => item.partition === "DEVELOPMENT");
    const returns = theoreticalReturns(development, protocol.payout.primary, protocol.drawRule.primaryModel);
    return {
      id,
      label,
      thresholds,
      production: isProduction,
      summary: summarize(development),
      expectedValue: returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : null,
    };
  };

  const base = row("PRODUCTION", "Valores aprovados (produção)", M5_PRODUCTION_THRESHOLDS, true, production);
  const neighbours = variants.map(({ variant, items }) => row(variant.id, variant.label, variant.thresholds, false, items));
  const min = ROBUSTNESS_SETTINGS.minEvaluatedForSensitivity;
  let verdict: SensitivityResult["verdict"];

  if (base.summary.evaluated < min || neighbours.some((neighbour) => neighbour.summary.evaluated < min)) {
    verdict = "INSUFICIENTE";
  } else {
    const peak = neighbours.some(
      (neighbour) =>
        (base.summary.rate ?? 0) - (neighbour.summary.rate ?? 0) > ROBUSTNESS_SETTINGS.sensitivityMaxRateDrop ||
        Math.sign(neighbour.expectedValue ?? 0) !== Math.sign(base.expectedValue ?? 0),
    );
    verdict = peak ? "PICO_SUSPEITO" : "ESTAVEL";
  }

  return {
    partition: "DEVELOPMENT",
    rows: [base, ...neighbours],
    verdict,
    note: `Vizinhos um a um dos limites aprovados, só no período de desenvolvimento, cada um com ≥ ${min} avaliados. Pico suspeito: um vizinho cai mais de ${(ROBUSTNESS_SETTINGS.sensitivityMaxRateDrop * 100).toFixed(0)} pp ou inverte o sinal do valor esperado. Nenhum parâmetro é adotado daqui.`,
  };
}

export type StrategyStatus = "VALIDADA" | "EXPERIMENTAL" | "INCONCLUSIVA" | "BLOQUEADA";

export function strategyStatus(input: {
  sourceKind: string | null;
  qualityBlocked: boolean;
  qualityReasons: readonly string[];
  holdoutEvaluated: number;
  minimumSample: number;
  breakEvenConclusion: string | null;
  walkForward: WalkForwardResult["verdict"] | null;
  sensitivity: SensitivityResult["verdict"] | null;
  bootstrap: BootstrapResult | null;
}): { status: StrategyStatus; reasons: string[] } {
  if (input.sourceKind === null) return { status: "BLOQUEADA", reasons: ["Nenhum backtest com candles reais da IQ Option PRACTICE."] };
  if (input.sourceKind !== "REAL") return { status: "BLOQUEADA", reasons: ["Dados não reais nunca validam uma estratégia."] };
  if (input.qualityBlocked) return { status: "BLOQUEADA", reasons: [...input.qualityReasons] };
  if (input.holdoutEvaluated < input.minimumSample) {
    return {
      status: "INCONCLUSIVA",
      reasons: [`Período de teste com ${input.holdoutEvaluated} avaliados; mínimo ${input.minimumSample}. Amostra insuficiente não é resultado positivo.`],
    };
  }

  const missing: string[] = [];
  if (input.breakEvenConclusion !== "SIGNIFICATIVO") missing.push("Taxa no período de teste não supera o ponto de equilíbrio com significância (Holm).");
  if (input.walkForward !== "ESTAVEL") missing.push(`Walk-forward: ${input.walkForward ?? "não calculado"}.`);
  if (input.sensitivity !== "ESTAVEL") missing.push(`Sensibilidade: ${input.sensitivity ?? "não calculada"}.`);
  if (!input.bootstrap || input.bootstrap.status !== "COMPUTED" || input.bootstrap.finalUnits.p05 <= 0) {
    missing.push("Bootstrap em blocos: percentil 5% do resultado teórico acumulado não é positivo.");
  }

  return missing.length === 0
    ? { status: "VALIDADA", reasons: ["Todos os critérios pré-registrados foram atendidos (resultado teórico; payout é cenário; empate não confirmado)."] }
    : { status: "EXPERIMENTAL", reasons: missing };
}
