import type { BacktestResult } from "./engine";

/** Markdown report of a backtest run (A.8.1). */

const CONCLUSION_LABEL: Record<string, string> = {
  SIGNIFICATIVO: "SIGNIFICATIVO (sob hipótese de payout e regra de empate não confirmada)",
  NAO_SIGNIFICATIVO: "NÃO SIGNIFICATIVO",
  INCONCLUSIVO: "INCONCLUSIVO (amostra abaixo do mínimo)",
  BLOQUEADO_QUALIDADE: "BLOQUEADO (qualidade dos dados)",
  SEM_CONCLUSAO_DADOS_NAO_REAIS: "SEM CONCLUSÃO (dados não reais)",
};

const percent = (value: number | null | undefined) => (value === null || value === undefined ? "—" : `${(value * 100).toFixed(1)}%`);
const number = (value: number | null | undefined, digits = 4) => (value === null || value === undefined ? "—" : value.toFixed(digits));

export function renderReport(result: BacktestResult): string {
  const synthetic = result.sourceKind !== "REAL";
  const lines: string[] = [];
  const banner = synthetic
    ? "> ⚠️ **DADOS SINTÉTICOS / DE TESTE — NÃO REPRESENTAM DESEMPENHO REAL.** Nenhuma conclusão estatística é tirada deste relatório."
    : "> Candles reais da IQ Option PRACTICE. Resultados **teóricos** sob um **cenário** de payout e uma regra de empate **não confirmada**: não são operações executadas nem lucro.";

  lines.push(`# Backtest ${result.strategy.key} — ${result.strategy.id} v${result.strategy.version}`, "", banner, "");
  lines.push(`- Execução: \`${result.runId}\``);
  lines.push(`- Gerado em: ${result.generatedAt}`);
  lines.push(`- Origem dos dados: **${result.sourceKind}**`);
  lines.push(`- Metodologia: \`${result.methodology.version}\` (experimental)`);
  lines.push(`- Protocolo: \`${result.protocolHash}\` (pré-registrado)`);
  lines.push(`- Afirmação de rentabilidade: **não permitida** — ${result.profitabilityClaim.reasons.join(" ")}`, "");

  lines.push("## Conjuntos de dados", "", "| Conjunto | Origem | TF | Candles | Período | Lacunas | Rejeitados |", "|---|---|---|---|---|---|---|");
  for (const dataset of result.datasets) {
    lines.push(
      `| \`${dataset.datasetId.slice(0, 22)}…\` | ${dataset.source} | ${dataset.timeframe} | ${dataset.candles} | ${dataset.firstOpenTime} → ${dataset.lastOpenTime} | ${dataset.gaps} (${percent(dataset.gapFraction)}) | ${JSON.stringify(dataset.rejected)} |`,
    );
  }

  lines.push("", "## Partição cronológica", "");
  lines.push(`- Período final reservado (teste): ${percent(result.partition.holdoutFraction)} — começa em ${result.partition.holdoutStartsAt ?? "—"}`);
  lines.push(`- Decisões: desenvolvimento ${result.partition.developmentDecisions} · teste ${result.partition.holdoutDecisions}`);
  lines.push(`- Amostra mínima no teste: **${result.minimumSample.evaluatedRequired}** avaliados (${result.minimumSample.basis})`);
  lines.push(`- Qualidade: ${result.quality.blocked ? `**bloqueada** — ${result.quality.reasons.join("; ")}` : "dentro dos limites"}`, "");

  for (const [name, label] of [["holdout", "Período de teste"], ["development", "Desenvolvimento"]] as const) {
    const block = result.summaries[name];
    lines.push(`## ${label}`, "", "| Braço | Avaliados | Favoráveis | Desfavoráveis | Empates | Indisponíveis | Taxa | IC 95% (Wilson) | Taxa sem empates |", "|---|---|---|---|---|---|---|---|---|");
    const arms = [["Estratégia", block.strategy], ...Object.entries(block.baselines).map(([key, value]) => [key, value])] as const;
    for (const [arm, summary] of arms) {
      const s = summary as (typeof block)["strategy"];
      lines.push(
        `| ${arm} | ${s.evaluated} | ${s.favorable} | ${s.unfavorable} | ${s.draws} | ${s.unavailable} | ${percent(s.rate)} | ${s.wilson95 ? `${percent(s.wilson95.low)}–${percent(s.wilson95.high)}` : "—"} | ${percent(s.rateExcludingDraws)} |`,
      );
    }
    const s = block.strategy;
    lines.push("", `Decisões ${s.decisions}: CALL ${s.call} · PUT ${s.put} · WAIT ${s.wait} ${JSON.stringify(s.waitByCategory)} · inválidas ${s.invalid} · fim dos dados ${s.endOfData}`, "");
  }

  lines.push("## Ponto de equilíbrio e valor esperado teórico (sensibilidade)", "", "| Payout (cenário) | Equilíbrio | Empate | Valor esperado teste | Valor esperado total | Principal |", "|---|---|---|---|---|---|");
  for (const row of result.expectedValueSensitivity) {
    lines.push(`| ${row.payout} | ${percent(result.breakEven[String(row.payout)])} | ${row.drawModel} (não confirmado) | ${number(row.holdoutStrategy)} | ${number(row.allStrategy)} | ${row.primary ? "sim" : ""} |`);
  }

  lines.push("", "## Hipóteses (período de teste, correção de Holm)", "", "| Hipótese | Teste | n | Sucessos | Referência | p | p ajustado | Conclusão |", "|---|---|---|---|---|---|---|---|");
  for (const hypothesis of result.hypotheses) {
    lines.push(
      `| ${hypothesis.id} | ${hypothesis.test} | ${hypothesis.n} | ${hypothesis.successes} | ${typeof hypothesis.reference === "number" ? percent(hypothesis.reference) : hypothesis.reference} | ${number(hypothesis.pValue)} | ${number(hypothesis.holmAdjustedP)} | ${CONCLUSION_LABEL[hypothesis.conclusion]} |`,
    );
  }

  const r = result.robustness;
  const units = (value: number | null | undefined) => number(value, 2);
  lines.push("", `## Estado da estratégia: **${result.strategyStatus.status}**`, "");
  for (const reason of result.strategyStatus.reasons) lines.push(`- ${reason}`);

  lines.push("", `## Risco teórico (payout ${r.payout}, empate ${r.drawModel}, unidades de stake teóricas)`, "", "| Recorte | Avaliados | Acumulado | Valor esperado | Drawdown máximo | Maior sequência desfavorável |", "|---|---|---|---|---|---|");
  for (const [label, risk] of [["Total", r.risk.all], ["Período de teste", r.risk.holdout]] as const) {
    lines.push(`| ${label} | ${risk.evaluated} | ${units(risk.cumulativeUnits)} | ${number(risk.expectedValuePerDecision)} | ${units(risk.maxDrawdownUnits)} | ${risk.longestLosingStreak ?? "—"} |`);
  }

  lines.push("", "## Bootstrap em blocos (risco e drawdown)", "");
  if (r.bootstrap.status === "COMPUTED") {
    const b = r.bootstrap;
    lines.push(`- Blocos móveis de ${b.blockLength}, ${b.iterations} reamostragens, semente ${b.seed}, n = ${b.evaluated}`);
    lines.push(`- Acumulado: p5 ${units(b.finalUnits.p05)} · mediana ${units(b.finalUnits.p50)} · p95 ${units(b.finalUnits.p95)} · P(acumulado < 0) ${percent(b.probabilityFinalBelowZero)}`);
    lines.push(`- Drawdown máximo: mediana ${units(b.maxDrawdownUnits.p50)} · p95 ${units(b.maxDrawdownUnits.p95)} · p99 ${units(b.maxDrawdownUnits.p99)}`);
  } else {
    lines.push(`- Amostra insuficiente: ${r.bootstrap.evaluated} avaliados (mínimo ${r.bootstrap.required}).`);
  }

  lines.push("", `## Walk-forward: **${r.walkForward.verdict}**`, "", r.walkForward.note, "", "| Janela | De | Até | Avaliados | Taxa | IC 95% | Valor esperado | Suficiente |", "|---|---|---|---|---|---|---|---|");
  for (const window of r.walkForward.windows) {
    const s = window.summary;
    lines.push(`| ${window.index + 1} | ${window.from} | ${window.to} | ${s.evaluated} | ${percent(s.rate)} | ${s.wilson95 ? `${percent(s.wilson95.low)}–${percent(s.wilson95.high)}` : "—"} | ${number(window.expectedValue)} | ${window.sufficient ? "sim" : "não"} |`);
  }

  lines.push("", `## Sensibilidade dos limites: **${r.sensitivity?.verdict ?? "não calculada"}**`, "");
  if (r.sensitivity) {
    lines.push(r.sensitivity.note, "", "| Variante | Candidatos | Avaliados | Taxa | IC 95% | Valor esperado |", "|---|---|---|---|---|---|");
    for (const row of r.sensitivity.rows) {
      const s = row.summary;
      lines.push(`| ${row.production ? `**${row.label}**` : row.label} | ${s.candidates} | ${s.evaluated} | ${percent(s.rate)} | ${s.wilson95 ? `${percent(s.wilson95.low)}–${percent(s.wilson95.high)}` : "—"} | ${number(row.expectedValue)} |`);
    }
  }

  lines.push("", "---", "", result.dataNotice, "");
  return lines.join("\n");
}
