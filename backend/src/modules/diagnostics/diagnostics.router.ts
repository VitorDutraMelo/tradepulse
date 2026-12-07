import { Router } from "express";

import type { Diagnostics } from "./diagnostics";

/** GET /api/v1/diagnostics — read-only; never starts the worker or contacts IQ Option. */
export function createDiagnosticsRouter(read: () => Diagnostics): Router {
  const router = Router();

  router.get("/", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json({ data: read() });
  });

  return router;
}
