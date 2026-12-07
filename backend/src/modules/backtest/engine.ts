import { createHash } from "node:crypto";

import { EXPERIMENTAL_METHODOLOGY, theoreticalOutcome, type TheoreticalOutcome } from "../iq-gateway/evaluation-methodology";
import { transaction } from "../history/database";
import { datasetCandles, getDataset, type BacktestDatabase, type StoredDataset } from "./backtest-database";
import { TIMEFRAME_MS, type DatasetCandle } from "./dataset";
import { protocolHash, protocolSchema, type Baseline, type Protocol } from "./protocol";
import { strategyDefinition, type ReplayDecision, type ReplayRequest } from "./replay-runner";
import { renderReport } from "./report";
import {
  blockBootstrap,
  M5_SENSITIVITY_VARIANTS,
  riskMetrics,
  sensitivity,
  strategyStatus,
  theoreticalReturns,
  walkForward,
  type SensitivityVariant,
} from "./robustness";
import { binomialUpperTail, breakEven, holm, minimumSample, seededRandom, twoProportionUpper, wilson } from "./statistics";

/**
 * Backtest engine (A.8.1). Evaluation uses the A.7 methodology module; the
 * decisions come from the production strategies through the replay. Results
 * are THEORETICAL; nothing here is an executed operation or a profit.
 */

export const RESULT_SCHEMA = "tradepulse.backtest.result/2";

export type ItemStatus = "NOT_APPLICABLE" | "INVALID" | "END_OF_DATA" | "UNAVAILABLE" | "THEORETICAL_RESULT";

type Evaluation = { status: ItemStatus; outcome: TheoreticalOutcome | null; settlementPrice: number | null; reason: string | null };

export type EvaluatedItem = Evaluation & {
  candleOpenMs: number;
  candleCloseMs: number;
  decisionTimeMs: number;
  direction: "CALL" | "PUT" | "WAIT";
  waitCategory: string | null;
  failedConditions: string[];
  referencePrice: number | null;
  partition: "DEVELOPMENT" | "HOLDOUT";
  baselines: Partial<Record<Baseline, Evaluation & { direction: "CALL" | "PUT" | null }>>;
};

export type ArmSummary = {
  decisions: number;
  call: number;
  put: number;
  wait: number;
  waitByCategory: Record<string, number>;
  candidates: number;
  invalid: number;
  endOfData: number;
  notApplicable: number;
  unavailable: number;
  favorable: number;
  unfavorable: number;
  draws: number;
  evaluated: number;
  rate: number | null;
  rateExcludingDraws: number | null;
  wilson95: { low: number; high: number } | null;
  unavailableFraction: number | null;
};

export type Conclusion =
  | "SIGNIFICATIVO"
  | "NAO_SIGNIFICATIVO"
  | "INCONCLUSIVO"
  | "BLOQUEADO_QUALIDADE"
  | "SEM_CONCLUSAO_DADOS_NAO_REAIS";

export type Hypothesis = {
  id: string;
  description: string;
  test: "EXACT_BINOMIAL_ONE_SIDED" | "TWO_PROPORTION_Z_ONE_SIDED";
  n: number;
  successes: number;
  reference: number | string;
  pValue: number | null;
  holmAdjustedP: number | null;
  conclusion: Conclusion;
};

export class BacktestBlockedError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BacktestBlockedError";
  }
}

function evaluate(
  direction: "CALL" | "PUT",
  referencePrice: number,
  entryMs: number,
  candles: Map<number, DatasetCandle>,
): Evaluation {
  const settlement = candles.get(entryMs);
  if (!settlement) return { status: "UNAVAILABLE", outcome: null, settlementPrice: null, reason: "Entry candle missing in the dataset (gap)." };
  return {
    status: "THEORETICAL_RESULT",
    outcome: theoreticalOutcome(direction, referencePrice, settlement.close),
    settlementPrice: settlement.close,
    reason: null,
  };
}

/** Evaluates every decision; never invents a price; WAIT is never evaluated. */
export function evaluateDecisions(
  decisions: readonly ReplayDecision[],
  decisionCandles: readonly DatasetCandle[],
  intervalMs: number,
  protocol: Protocol,
): EvaluatedItem[] {
  const byOpen = new Map(decisionCandles.map((candle) => [candle.openMs, candle]));
  const lastCloseMs = decisionCandles[decisionCandles.length - 1].openMs + intervalMs;
  const sorted = [...decisions].sort((a, b) => a.extracted.candleCloseMs - b.extracted.candleCloseMs);
  const firstClose = sorted[0]?.extracted.candleCloseMs ?? 0;
  const lastClose = sorted[sorted.length - 1]?.extracted.candleCloseMs ?? 0;
  const boundary = firstClose + (1 - protocol.holdoutFraction) * (lastClose - firstClose);
  const random = seededRandom(protocol.randomSeed);

  return sorted.map((decision) => {
    const e = decision.extracted;
    const base = {
      candleOpenMs: e.candleOpenMs,
      candleCloseMs: e.candleCloseMs,
      decisionTimeMs: decision.decisionTimeMs,
      direction: e.action,
      waitCategory: e.waitCategory,
      failedConditions: e.failedConditions,
      referencePrice: e.referencePrice,
      partition: (e.candleCloseMs >= boundary && sorted.length > 1 ? "HOLDOUT" : "DEVELOPMENT") as EvaluatedItem["partition"],
      baselines: {} as EvaluatedItem["baselines"],
    };

    if (e.action === "WAIT") {
      return { ...base, status: "NOT_APPLICABLE" as const, outcome: null, settlementPrice: null, reason: null };
    }

    if (e.referencePrice === null || !Number.isFinite(e.referencePrice) || e.entryMs !== e.candleCloseMs || e.expirationMs !== (e.entryMs ?? 0) + intervalMs) {
      return { ...base, status: "INVALID" as const, outcome: null, settlementPrice: null, reason: "Inconsistent entry, expiration or reference price." };
    }

    if (e.expirationMs > lastCloseMs) {
      return { ...base, status: "END_OF_DATA" as const, outcome: null, settlementPrice: null, reason: "Expiration after the end of the dataset." };
    }

    const own = evaluate(e.action, e.referencePrice, e.entryMs, byOpen);

    // Naive references on exactly the same candles and the same settlement.
    for (const baseline of protocol.baselines) {
      let direction: "CALL" | "PUT" | null;
      if (baseline === "ALWAYS_CALL") direction = "CALL";
      else if (baseline === "ALWAYS_PUT") direction = "PUT";
      else if (baseline === "RANDOM") direction = random() < 0.5 ? "CALL" : "PUT";
      else {
        const reference = byOpen.get(e.candleOpenMs);
        direction = !reference || reference.close === reference.open ? null : reference.close > reference.open ? "CALL" : "PUT";
      }
      base.baselines[baseline] =
        direction === null
          ? { direction, status: "NOT_APPLICABLE", outcome: null, settlementPrice: null, reason: "Doji or missing reference candle." }
          : { direction, ...evaluate(direction, e.referencePrice, e.entryMs, byOpen) };
    }

    return { ...base, ...own };
  });
}

export function summarize(items: readonly (Evaluation & { direction: string | null; waitCategory?: string | null })[]): ArmSummary {
  const count = (predicate: (item: (typeof items)[number]) => boolean) => items.filter(predicate).length;
  const favorable = count((item) => item.outcome === "FAVORABLE");
  const unfavorable = count((item) => item.outcome === "UNFAVORABLE");
  const draws = count((item) => item.outcome === "DRAW");
  const unavailable = count((item) => item.status === "UNAVAILABLE");
  const evaluated = favorable + unfavorable + draws;
  const waitByCategory: Record<string, number> = {};

  for (const item of items) {
    if (item.direction === "WAIT") {
      const key = item.waitCategory ?? "UNCLASSIFIED";
      waitByCategory[key] = (waitByCategory[key] ?? 0) + 1;
    }
  }

  return {
    decisions: items.length,
    call: count((item) => item.direction === "CALL"),
    put: count((item) => item.direction === "PUT"),
    wait: count((item) => item.direction === "WAIT"),
    waitByCategory,
    candidates: count((item) => item.direction === "CALL" || item.direction === "PUT"),
    invalid: count((item) => item.status === "INVALID"),
    endOfData: count((item) => item.status === "END_OF_DATA"),
    notApplicable: count((item) => item.status === "NOT_APPLICABLE" && item.direction !== "WAIT"),
    unavailable,
    favorable,
    unfavorable,
    draws,
    evaluated,
    rate: evaluated > 0 ? favorable / evaluated : null,
    rateExcludingDraws: favorable + unfavorable > 0 ? favorable / (favorable + unfavorable) : null,
    wilson95: evaluated > 0 ? wilson(favorable, evaluated) : null,
    unavailableFraction: evaluated + unavailable > 0 ? unavailable / (evaluated + unavailable) : null,
  };
}

/** Theoretical expected value per unit stake; a sensitivity, never a profit. */
export function expectedValue(summary: ArmSummary, payout: number, drawModel: "REFUND" | "LOSS"): number | null {
  if (summary.evaluated === 0) return null;
  const drawValue = drawModel === "LOSS" ? -1 : 0;
  return (summary.favorable * payout - summary.unfavorable + summary.draws * drawValue) / summary.evaluated;
}

function armSummaries(items: readonly EvaluatedItem[], protocol: Protocol) {
  const strategy = summarize(items);
  const baselines = Object.fromEntries(
    protocol.baselines.map((baseline) => [
      baseline,
      summarize(items.filter((item) => item.baselines[baseline]).map((item) => ({ ...item.baselines[baseline]!, waitCategory: null }))),
    ]),
  ) as Record<Baseline, ArmSummary>;
  return { strategy, baselines };
}

export function hypotheses(
  holdout: ReturnType<typeof armSummaries>,
  protocol: Protocol,
  context: { sourceKind: string; qualityBlocked: boolean; minimumSample: number },
): Hypothesis[] {
  const s = holdout.strategy;
  const p0 = breakEven(protocol.payout.primary);
  const list: Omit<Hypothesis, "holmAdjustedP" | "conclusion">[] = [
    {
      id: "H_BREAK_EVEN",
      description: `Favourable rate above the break-even of the ${protocol.payout.primary} payout scenario`,
      test: "EXACT_BINOMIAL_ONE_SIDED",
      n: s.evaluated,
      successes: s.favorable,
      reference: p0,
      pValue: s.evaluated > 0 ? binomialUpperTail(s.favorable, s.evaluated, p0) : null,
    },
    ...protocol.baselines.map((baseline) => {
      const b = holdout.baselines[baseline];
      const test = twoProportionUpper(s.favorable, s.evaluated, b.favorable, b.evaluated);
      return {
        id: `H_VS_${baseline}`,
        description: `Favourable rate above the ${baseline} reference on the same candles`,
        test: "TWO_PROPORTION_Z_ONE_SIDED" as const,
        n: s.evaluated,
        successes: s.favorable,
        reference: baseline,
        pValue: test ? test.p : null,
      };
    }),
  ];

  const computed = list.filter((item) => item.pValue !== null);
  const adjusted = holm(computed.map((item) => item.pValue!));

  return list.map((item) => {
    const index = computed.indexOf(item);
    const holmAdjustedP = index >= 0 ? adjusted[index] : null;
    let conclusion: Conclusion;
    if (context.sourceKind !== "REAL") conclusion = "SEM_CONCLUSAO_DADOS_NAO_REAIS";
    else if (context.qualityBlocked) conclusion = "BLOQUEADO_QUALIDADE";
    else if (item.n < context.minimumSample || holmAdjustedP === null) conclusion = "INCONCLUSIVO";
    else conclusion = holmAdjustedP < protocol.alpha ? "SIGNIFICATIVO" : "NAO_SIGNIFICATIVO";
    return { ...item, holmAdjustedP, conclusion };
  });
}

export type BacktestResult = ReturnType<typeof buildResult>;

function buildResult(input: {
  runId: string;
  protocol: Protocol;
  datasets: StoredDataset[];
  items: EvaluatedItem[];
  variants: { variant: SensitivityVariant; items: EvaluatedItem[] }[] | null;
  generatedAt: string;
}) {
  const { protocol, datasets, items } = input;
  const definition = strategyDefinition(protocol.strategy);
  const sourceKind = datasets[0].sourceKind;
  const development = armSummaries(items.filter((item) => item.partition === "DEVELOPMENT"), protocol);
  const holdout = armSummaries(items.filter((item) => item.partition === "HOLDOUT"), protocol);
  const all = armSummaries(items, protocol);
  const minSample = minimumSample(breakEven(protocol.payout.primary), protocol.minimumEffect, protocol.alpha, protocol.power);
  const qualityReasons: string[] = [];
  const holdoutUnavailable = holdout.strategy.unavailableFraction ?? 0;
  if (holdoutUnavailable > protocol.maxUnavailableFraction) qualityReasons.push(`Unavailable candidates ${(holdoutUnavailable * 100).toFixed(1)}% > ${(protocol.maxUnavailableFraction * 100).toFixed(0)}%`);
  for (const dataset of datasets) {
    if (dataset.gapFraction > protocol.maxGapFraction) qualityReasons.push(`Dataset ${dataset.timeframe} gaps ${(dataset.gapFraction * 100).toFixed(1)}% > ${(protocol.maxGapFraction * 100).toFixed(0)}%`);
  }
  const holdoutItems = items.filter((item) => item.partition === "HOLDOUT");
  const payouts = [protocol.payout.primary, ...protocol.payout.sensitivity];
  const hypothesisList = hypotheses(holdout, protocol, { sourceKind, qualityBlocked: qualityReasons.length > 0, minimumSample: minSample });
  const primaryReturns = (subset: readonly EvaluatedItem[]) => theoreticalReturns(subset, protocol.payout.primary, protocol.drawRule.primaryModel);
  const walk = walkForward(items, protocol);
  const sensitivityResult = input.variants ? sensitivity(items, input.variants, protocol) : null;
  const bootstrap = blockBootstrap(primaryReturns(items), { seed: protocol.randomSeed });
  const status = strategyStatus({
    sourceKind,
    qualityBlocked: qualityReasons.length > 0,
    qualityReasons,
    holdoutEvaluated: holdout.strategy.evaluated,
    minimumSample: minSample,
    breakEvenConclusion: hypothesisList.find((item) => item.id === "H_BREAK_EVEN")?.conclusion ?? null,
    walkForward: walk.verdict,
    sensitivity: sensitivityResult?.verdict ?? null,
    bootstrap,
  });

  return {
    schema: RESULT_SCHEMA,
    runId: input.runId,
    generatedAt: input.generatedAt,
    sourceKind,
    dataNotice:
      sourceKind === "REAL"
        ? "IQ Option PRACTICE candles. Theoretical results under a payout SCENARIO and an UNCONFIRMED draw rule: not executed operations, not profit."
        : "SYNTHETIC / TEST DATA — DOES NOT REPRESENT REAL PERFORMANCE. No statistical conclusion is drawn.",
    strategy: { id: definition.id, version: definition.version, key: protocol.strategy },
    methodology: EXPERIMENTAL_METHODOLOGY,
    protocol,
    protocolHash: protocolHash(protocol),
    datasets: datasets.map((dataset) => ({
      datasetId: dataset.datasetId,
      sourceKind: dataset.sourceKind,
      source: dataset.source,
      symbol: dataset.symbol,
      timeframe: dataset.timeframe,
      candles: dataset.candleCount,
      firstOpenTime: dataset.firstOpenTime,
      lastOpenTime: dataset.lastOpenTime,
      gapFraction: dataset.gapFraction,
      gaps: dataset.gaps.length,
      rejected: dataset.rejected,
    })),
    partition: {
      holdoutFraction: protocol.holdoutFraction,
      holdoutStartsAt: holdoutItems.length ? new Date(holdoutItems[0].candleCloseMs).toISOString() : null,
      developmentDecisions: items.length - holdoutItems.length,
      holdoutDecisions: holdoutItems.length,
    },
    minimumSample: { evaluatedRequired: minSample, basis: `p0 = break-even(${protocol.payout.primary}), +${protocol.minimumEffect}, alpha ${protocol.alpha}, power ${protocol.power}` },
    quality: { blocked: qualityReasons.length > 0, reasons: qualityReasons },
    summaries: { development, holdout, all },
    breakEven: Object.fromEntries(payouts.map((payout) => [String(payout), breakEven(payout)])),
    expectedValueSensitivity: payouts.flatMap((payout) =>
      (["REFUND", "LOSS"] as const).map((drawModel) => ({
        payout,
        payoutKind: "THEORETICAL_SCENARIO",
        drawModel,
        drawRuleConfirmed: false,
        primary: payout === protocol.payout.primary && drawModel === protocol.drawRule.primaryModel,
        holdoutStrategy: expectedValue(holdout.strategy, payout, drawModel),
        allStrategy: expectedValue(all.strategy, payout, drawModel),
      })),
    ),
    hypotheses: hypothesisList,
    robustness: {
      payout: protocol.payout.primary,
      drawModel: protocol.drawRule.primaryModel,
      unit: "THEORETICAL_STAKE_UNITS",
      risk: { all: riskMetrics(primaryReturns(items)), holdout: riskMetrics(primaryReturns(holdoutItems)) },
      walkForward: walk,
      sensitivity: sensitivityResult,
      bootstrap,
    },
    strategyStatus: status,
    profitabilityClaim: {
      allowed: false,
      reasons: [
        "The payout is a theoretical scenario, not the historical payout.",
        "The IQ Option draw rule is not confirmed (hypothesis).",
        ...(sourceKind === "REAL" ? [] : ["The data is not real."]),
      ],
    },
  };
}

export type RunOptions = {
  protocol: Protocol;
  datasetIds: string[];
  replay: (request: ReplayRequest) => Promise<ReplayDecision[]>;
  /** A.8.3 lock: backtests on REAL data need an explicit authorisation. */
  authorizeRealBacktest?: boolean;
  /** M5 only: replay the pre-registered threshold neighbours (default true). */
  sensitivity?: boolean;
  now?: () => Date;
};

export async function runBacktest(db: BacktestDatabase, options: RunOptions): Promise<{ status: "CREATED" | "ALREADY_RUN"; result: BacktestResult; report: string }> {
  const protocol = protocolSchema.parse(options.protocol);
  const datasets = options.datasetIds.map((id) => {
    const dataset = getDataset(db, id);
    if (!dataset) throw new BacktestBlockedError("DATASET_NOT_FOUND", `Unknown dataset ${id}.`);
    return dataset;
  });

  const kinds = new Set(datasets.map((dataset) => dataset.sourceKind));
  if (kinds.size !== 1) throw new BacktestBlockedError("MIXED_SOURCE_KINDS", "A run cannot mix REAL, SYNTHETIC and TEST datasets.");
  if (kinds.has("REAL") && !options.authorizeRealBacktest) {
    throw new BacktestBlockedError("REAL_BACKTEST_NOT_AUTHORIZED", "Backtests on real data are blocked (A.8.3) until the owner authorises them.");
  }
  if (new Set(datasets.map((dataset) => dataset.symbol)).size !== 1) throw new BacktestBlockedError("MIXED_SYMBOLS", "All datasets must be the same symbol.");

  const byTimeframe = new Map(datasets.map((dataset) => [dataset.timeframe, dataset]));
  const required = protocol.strategy === "M1" ? ["1m"] : ["5m", "15m"];
  if (datasets.length !== required.length || !required.every((timeframe) => byTimeframe.has(timeframe as never))) {
    throw new BacktestBlockedError("WRONG_DATASETS", `${protocol.strategy} needs exactly ${required.join(" + ")} datasets.`);
  }

  const sortedIds = [...options.datasetIds].sort().join(",");
  const hash = protocolHash(protocol);
  const runId = `run:${createHash("sha256").update(`${hash}\n${sortedIds}`).digest("hex")}`;
  const existing = db.prepare("SELECT results_json, report_markdown FROM runs WHERE run_id = ?").get(runId) as { results_json: string; report_markdown: string } | undefined;
  if (existing) {
    // The reserved test period is opened once: the stored result is returned.
    return { status: "ALREADY_RUN", result: JSON.parse(existing.results_json), report: existing.report_markdown };
  }

  if (kinds.has("REAL")) {
    // Real data: the reserved period is opened ONCE, whatever the protocol.
    // Changing a protocol detail after seeing a result would be data snooping.
    const opened = db.prepare("SELECT run_id FROM runs WHERE dataset_ids = ?").get(sortedIds) as { run_id: string } | undefined;
    if (opened) {
      throw new BacktestBlockedError("HOLDOUT_ALREADY_OPENED", `These real datasets were already evaluated by ${opened.run_id}.`);
    }
  }

  const series = Object.fromEntries(required.map((timeframe) => [timeframe, datasetCandles(db, byTimeframe.get(timeframe as never)!.datasetId)]));
  const decisionTimeframe = required[0] as "1m" | "5m";
  const decisions = await options.replay({ strategy: protocol.strategy, symbol: datasets[0].symbol, series });
  if (decisions.length === 0) throw new BacktestBlockedError("NO_DECISIONS", "The replay produced no decision.");

  const items = evaluateDecisions(decisions, series[decisionTimeframe], TIMEFRAME_MS[decisionTimeframe], protocol);

  // Sensitivity: the SAME production function with neighbouring thresholds.
  // Diagnostic only; the strategy, its version and its decisions are unchanged.
  let variants: { variant: SensitivityVariant; items: EvaluatedItem[] }[] | null = null;
  if (protocol.strategy === "M5" && options.sensitivity !== false) {
    variants = [];
    for (const variant of M5_SENSITIVITY_VARIANTS) {
      const variantDecisions = await options.replay({ strategy: protocol.strategy, symbol: datasets[0].symbol, series, thresholds: variant.thresholds });
      variants.push({ variant, items: evaluateDecisions(variantDecisions, series[decisionTimeframe], TIMEFRAME_MS[decisionTimeframe], protocol) });
    }
  }

  const result = buildResult({ runId, protocol, datasets, items, variants, generatedAt: (options.now ?? (() => new Date()))().toISOString() });
  const report = renderReport(result);

  transaction(db, () => {
    db.prepare(
      `INSERT INTO runs (run_id, protocol_hash, protocol_json, strategy_id, strategy_version, dataset_ids, source_kind, results_json, report_markdown, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(runId, hash, JSON.stringify(protocol), result.strategy.id, result.strategy.version, sortedIds, result.sourceKind, JSON.stringify(result), report, result.generatedAt);
    const byOpen = new Map(decisions.map((decision) => [decision.extracted.candleOpenMs, decision]));
    const insert = db.prepare("INSERT INTO run_decisions (run_id, candle_open_time_ms, decision_json, evaluation_json) VALUES (?, ?, ?, ?)");
    for (const item of items) {
      const decision = byOpen.get(item.candleOpenMs)!;
      insert.run(runId, item.candleOpenMs, JSON.stringify({ decisionTimeMs: decision.decisionTimeMs, extracted: decision.extracted }), JSON.stringify(item));
    }
  });

  return { status: "CREATED", result, report };
}
