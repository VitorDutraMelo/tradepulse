import { Router } from "express";

import { buildStrategyBoard } from "./strategy-board";

/** GET /api/v1/strategy-board — read-only; no IQ Option access. */
export function createStrategyBoardRouter(backtestDbPath: string): Router {
  const router = Router();

  router.get("/", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json({ data: buildStrategyBoard(backtestDbPath) });
  });

  return router;
}
