import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { importDataset, openBacktestDatabase } from "../backtest/backtest-database";
import { parseDataset, type DatasetCandle } from "../backtest/dataset";
import { runBacktest } from "../backtest/engine";
import { defaultProtocol } from "../backtest/protocol";
import type { ReplayDecision, ReplayRequest } from "../backtest/replay-runner";
import { datasetFile, walk } from "../backtest/test-fixtures";
import { buildStrategyBoard, M5_BOARD_STRATEGY } from "./strategy-board";
import { createStrategyBoardRouter } from "./strategy-board.router";

const FIVE = 5 * 60_000;
const FIFTEEN = 15 * 60_000;
const START = Date.parse("2026-11-20T00:00:00Z");
const temp = () => path.join(mkdtempSync(path.join(os.tmpdir(), "tp-board-")), "backtest.sqlite");

/** TEST fixture labelled with a REAL manifest ONLY to exercise the REAL code path in a test. */
function fixtureDatasets(sourceKind: "REAL" | "TEST") {
  const manifest =
    sourceKind === "REAL"
      ? { sourceKind, source: "iq_option_demo", accountMode: "PRACTICE", collectedAt: "2026-11-30T00:00:00Z", symbol: "GBPUSD-OTC" }
      : { sourceKind, source: "test:board", symbol: "GBPUSD-OTC" };
  const m5 = parseDataset(datasetFile(walk(200, FIVE, 3, START), { ...manifest, timeframe: "5m" }));
  const m15 = parseDataset(datasetFile(walk(100, FIFTEEN, 4, START - 50 * FIFTEEN), { ...manifest, timeframe: "15m" }));
  return { m5, m15 };
}

/** Fake replay: a CALL candidate on every 4th candle (never market behaviour). */
function fakeReplay(candles: DatasetCandle[]) {
  return async (_request: ReplayRequest): Promise<ReplayDecision[]> =>
    candles.map((candle, index) => {
      const close = candle.openMs + FIVE;
      const action = index % 4 === 0 ? "CALL" : "WAIT";
      return {
        decisionTimeMs: close + 1000,
        payload: {},
        extracted: {
          candleOpenMs: candle.openMs,
          candleCloseMs: close,
          action,
          engineAction: "WAIT",
          reasons: ["fixture"],
          waitCategory: action === "WAIT" ? "STRATEGY_FILTER" : "DELIBERATE_BLOCK",
          failedConditions: [],
          referencePrice: candle.close,
          entryMs: close,
          expirationMs: close + FIVE,
        },
      };
    });
}

async function seed(location: string, sourceKind: "REAL" | "TEST") {
  const db = openBacktestDatabase(location);
  const { m5, m15 } = fixtureDatasets(sourceKind);
  importDataset(db, m5);
  importDataset(db, m15);
  await runBacktest(db, {
    protocol: defaultProtocol("M5"),
    datasetIds: [m5.datasetId, m15.datasetId],
    replay: fakeReplay(m5.candles),
    authorizeRealBacktest: sourceKind === "REAL",
  });
  db.close();
}

describe("Strategy Board", () => {
  it("describes the one versioned strategy with its approved thresholds", () => {
    const board = buildStrategyBoard(temp());
    expect(board.strategy).toMatchObject({ id: "m5-ema200-rsi14-macd-m15", symbol: "GBPUSD-OTC", signalTimeframe: "5m", contextTimeframe: "15m" });
    expect(board.strategy.indicators).toEqual(["EMA 200", "RSI 14", "MACD 12/26/9", "ADX 14", "ATR 14"]);
    expect(board.strategy.rules.join(" ")).toContain("ADX 14 ≥ 20");
  });

  it("is BLOQUEADA without a database and never creates the file", () => {
    const location = temp();
    const board = buildStrategyBoard(location);
    expect(board).toMatchObject({ databaseState: "MISSING", backtest: null, status: { status: "BLOQUEADA" } });
    expect(existsSync(location)).toBe(false);
  });

  it("ignores non-real runs: they never feed the board", async () => {
    const location = temp();
    await seed(location, "TEST");
    const board = buildStrategyBoard(location);
    expect(board).toMatchObject({ databaseState: "NO_REAL_RUN", backtest: null, status: { status: "BLOQUEADA" } });
  });

  it("shows a real run; a small sample stays INCONCLUSIVA", async () => {
    const location = temp();
    await seed(location, "REAL");
    const board = buildStrategyBoard(location);
    expect(board.databaseState).toBe("AVAILABLE");
    expect(board.backtest).toMatchObject({ sourceKind: "REAL", resultSchema: "tradepulse.backtest.result/2" });
    expect(board.backtest!.robustness!.walkForward.windows).toHaveLength(5);
    expect(board.backtest!.robustness!.sensitivity!.rows).toHaveLength(7);
    expect(board.status.status).toBe("INCONCLUSIVA");
    expect(board.backtest!.profitabilityClaim.allowed).toBe(false);
  });

  it("reports an unreadable file without throwing", () => {
    const location = path.join(mkdtempSync(path.join(os.tmpdir(), "tp-board-")), "not-a-db.sqlite");
    writeFileSync(location, "garbage");
    expect(buildStrategyBoard(location)).toMatchObject({ databaseState: "UNREADABLE", status: { status: "BLOQUEADA" } });
  });

  it("GET /api/v1/strategy-board is read-only", async () => {
    const server = express();
    server.use("/api/v1/strategy-board", createStrategyBoardRouter(temp()));
    const response = await request(server).get("/api/v1/strategy-board");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.data).toMatchObject({ schema: "tradepulse.strategy-board/1", strategy: { version: M5_BOARD_STRATEGY.version } });
    for (const method of ["post", "put", "delete"] as const) {
      expect((await request(server)[method]("/api/v1/strategy-board")).status).toBe(404);
    }
  });
});
