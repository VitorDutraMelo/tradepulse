/**
 * Node <-> Python backtest integration (A.8.1/A.8.2). Runs the real Python
 * replay, synthetic generator and collector (with a FAKE page source). No
 * network, no IQ Option. Skipped when quant-engine/.venv is missing.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { importDataset, openBacktestDatabase } from "./backtest-database";
import { parseDataset } from "./dataset";
import { runBacktest } from "./engine";
import { defaultProtocol } from "./protocol";
import { runReplay } from "./replay-runner";

const quantEngine = path.resolve(__dirname, "../../../../quant-engine");
const python = path.join(quantEngine, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const temp = () => mkdtempSync(path.join(os.tmpdir(), "tp-bt-int-"));

function py(args: string[], input?: string): string {
  return execFileSync(python, args, { cwd: quantEngine, input, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
}

function synthetic(directory: string, timeframe: string, count: number, end: string, seed: number, symbol: string) {
  const file = path.join(directory, `${timeframe}.jsonl`);
  py(["-m", "app.backtest.synthetic", "--symbol", symbol, "--timeframe", timeframe, "--count", String(count), "--end", end, "--seed", String(seed), "--out", file]);
  return parseDataset(readFileSync(file, "utf8"));
}

describe.skipIf(!existsSync(python))("backtest Node <-> Python (integration)", () => {
  const replay = (request: Parameters<typeof runReplay>[0]) => runReplay(request, { pythonExecutable: python, workingDirectory: quantEngine });

  it("parses the production M1 payloads with the live contract", async () => {
    const dataset = synthetic(temp(), "1m", 160, "2026-11-30T00:00:00Z", 3, "EURUSD-OTC");
    const decisions = await replay({ strategy: "M1", symbol: "EURUSD-OTC", series: { "1m": dataset.candles } });

    expect(decisions).toHaveLength(160);
    expect(decisions[0].extracted.waitCategory).toBe("DATA"); // first candles: not enough history
    expect(decisions.every((d) => d.decisionTimeMs > d.extracted.candleCloseMs)).toBe(true);
  });

  it("runs an end-to-end SYNTHETIC M5 backtest and refuses to conclude", async () => {
    const directory = temp();
    const m5 = synthetic(directory, "5m", 420, "2026-11-30T00:00:00Z", 21, "GBPUSD-OTC");
    const m15 = synthetic(directory, "15m", 300, "2026-11-29T23:45:00Z", 22, "GBPUSD-OTC");
    const db = openBacktestDatabase(":memory:");
    importDataset(db, m5);
    importDataset(db, m15);
    const { result, report } = await runBacktest(db, { protocol: defaultProtocol("M5"), datasetIds: [m5.datasetId, m15.datasetId], replay });

    expect(result.strategy).toMatchObject({ id: "m5-ema200-rsi14-macd-m15", version: "0.1.0-experimental" });
    expect(result.summaries.all.strategy.decisions).toBe(420);
    expect(result.hypotheses.every((h) => h.conclusion === "SEM_CONCLUSAO_DADOS_NAO_REAIS")).toBe(true);
    expect(report).toContain("NÃO REPRESENTAM DESEMPENHO REAL");
  }, 60_000);

  it("Python and TypeScript apply the same candle rules", () => {
    const records = [
      { openTime: "2026-11-30T00:00:00Z", open: 1.2, high: 1.3, low: 1.1, close: 1.25, volume: 0 },
      { openTime: "2026-11-30T00:01:30Z", open: 1.2, high: 1.3, low: 1.1, close: 1.25, volume: 0 },
      { openTime: "2026-11-30T00:02:00Z", open: 1.2, high: 1.21, low: 1.1, close: 1.25, volume: 0 },
      { openTime: "2026-11-30T00:03:00Z", open: -1, high: 1.3, low: 1.1, close: 1.25, volume: 0 },
      { openTime: "2026-11-30T00:04:00Z", open: 1.2, high: 1.3, low: 1.1, close: 1.25, volume: -1 },
      { openTime: "2026-11-30T00:05:00", open: 1.2, high: 1.3, low: 1.1, close: 1.25, volume: 0 },
      { openTime: "2026-11-30T00:06:00Z", open: 1.2, high: 1.3, low: 1.1, close: 1.25, volume: 0 },
      { openTime: "2026-11-30T00:06:00Z", open: 1.2, high: 1.3, low: 1.1, close: 1.26, volume: 0 },
    ];
    const pythonResult = JSON.parse(
      py(
        ["-c", "import json,sys;from app.backtest.candles import validate_series as v;r=v(json.load(sys.stdin),'1m');print(json.dumps({'n':len(r.candles),'rejected':r.rejected}))"],
        JSON.stringify(records),
      ),
    );
    const header = JSON.stringify({ type: "manifest", schema: "tradepulse.backtest.dataset/1", sourceKind: "TEST", source: "test:parity", symbol: "EURUSD-OTC", timeframe: "1m", accountMode: null, collectedAt: null });
    const ts = parseDataset([header, ...records.map((record) => JSON.stringify({ type: "candle", ...record }))].join("\n"));

    expect(ts.candles.length).toBe(pythonResult.n);
    expect(ts.rejected).toEqual(pythonResult.rejected);
  });

  it("accepts the collector's dataset file as REAL PRACTICE data (fake source, no network)", () => {
    const directory = temp();
    const out = path.join(directory, "collected.jsonl");
    const script = `
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from app.backtest.history_collector import CollectorConfig, HistoryCollector
from app.backtest.synthetic import random_walk
end = datetime(2026, 11, 30, 12, tzinfo=UTC)
candles = random_walk("5m", 120, end - timedelta(minutes=5), 4, skip=(60,))
class Fake:
    def fetch_page(self, symbol, timeframe, count, end_time):
        return [c for c in candles if c.timestamp + timedelta(minutes=5) <= end_time][-count:]
c = HistoryCollector(Fake(), CollectorConfig(symbol="GBPUSD-OTC", timeframe="5m", end=end, page_size=50, min_interval_seconds=0.5), Path(sys.argv[1]), clock=lambda: end + timedelta(hours=1), sleep=lambda s: None)
c.finalize(c.run(), Path(sys.argv[2]))
`;
    py(["-c", script, directory, out]);
    const dataset = parseDataset(readFileSync(out, "utf8"));

    expect(dataset.manifest).toMatchObject({ sourceKind: "REAL", source: "iq_option_demo", accountMode: "PRACTICE" });
    expect(dataset.datasetId).toMatch(/^ds:/);
    expect(dataset.candles).toHaveLength(119);
    expect(dataset.gaps).toEqual([expect.objectContaining({ missingCandles: 1 })]);
  });
});
