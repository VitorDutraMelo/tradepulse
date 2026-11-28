import { Router, type Response } from "express";
import { z } from "zod";

import { EXPERIMENTAL_METHODOLOGY } from "../iq-gateway/evaluation-methodology";
import { SUPPORTED_OTC_SYMBOLS } from "../iq-gateway/strategies";
import { schemaVersion, type HistoryDatabase } from "./database";
import { HistoryQueries, MAX_PAGE_SIZE, toCsv, type HistoryFilter } from "./history-queries";
import type { SettlementService } from "./settlement.service";

const isoDate = z
  .string()
  .trim()
  .refine((value) => Number.isFinite(Date.parse(value)), "must be an ISO date");

const filterSchema = z.object({
  symbol: z.string().trim().toUpperCase().pipe(z.enum(SUPPORTED_OTC_SYMBOLS)).optional(),
  timeframe: z.enum(["1m", "5m"]).optional(),
  strategyId: z.string().trim().min(1).max(100).optional(),
  strategyVersion: z.string().trim().min(1).max(50).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  direction: z.enum(["CALL", "PUT", "WAIT"]).optional(),
  state: z
    .enum([
      "WAIT_DATA_INSUFFICIENT",
      "WAIT_TEMPORAL",
      "WAIT_STRATEGY_FILTER",
      "WAIT_UNCLASSIFIED",
      "CANDIDATE_PUBLISHED",
      "CANDIDATE_LATE",
      "AWAITING_EVALUATION",
      "EVALUATED",
      "EXPIRED",
      "INVALID",
    ])
    .optional(),
  result: z
    .enum([
      "FAVORABLE",
      "UNFAVORABLE",
      "DRAW",
      "UNAVAILABLE",
      "THEORETICAL_RESULT",
      "PENDING",
      "EXCLUDED_LATE",
      "EXCLUDED_INVALID",
      "NOT_APPLICABLE",
    ])
    .optional(),
  waitCategory: z.enum(["DATA", "TEMPORAL", "STRATEGY_FILTER", "DELIBERATE_BLOCK"]).optional(),
  failedCondition: z.string().trim().regex(/^[A-Z0-9_]{2,60}$/).optional(),
  dataSource: z.string().trim().min(1).max(100).optional(),
  methodologyVersion: z.string().trim().min(1).max(100).optional(),
});

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
});

function invalid(response: Response, message: string): void {
  response.status(400).json({ error: { code: "INVALID_HISTORY_REQUEST", message } });
}

function parseFilter(query: unknown): HistoryFilter | null {
  const parsed = filterSchema.safeParse(query);
  return parsed.success ? (parsed.data as HistoryFilter) : null;
}

export function createHistoryRouter(db: HistoryDatabase | null, settlement: SettlementService | null): Router {
  const router = Router();
  const queries = db ? new HistoryQueries(db) : null;

  router.use((_request, response, next) => {
    if (!queries) {
      response.status(503).json({
        error: { code: "HISTORY_UNAVAILABLE", message: "The history database is disabled (HISTORY_DB_PATH is empty)." },
      });
      return;
    }
    next();
  });

  router.get("/status", (_request, response) => {
    response.json({
      data: {
        schemaVersion: schemaVersion(db!),
        methodology: EXPERIMENTAL_METHODOLOGY,
        settlement: settlement?.status() ?? { mode: "off" },
      },
    });
  });

  router.get("/methodology", (_request, response) => {
    response.json({ data: EXPERIMENTAL_METHODOLOGY });
  });

  router.get("/analyses", (request, response) => {
    const filter = parseFilter(request.query);
    const page = pageSchema.safeParse(request.query);

    if (!filter || !page.success) {
      invalid(response, `Invalid filters or pagination (pageSize 1-${MAX_PAGE_SIZE}).`);
      return;
    }

    response.json({ data: queries!.list(filter, page.data.page, page.data.pageSize) });
  });

  router.get("/analyses/:analysisId", (request, response) => {
    const detail = queries!.detail(String(request.params.analysisId));

    if (!detail) {
      response.status(404).json({ error: { code: "ANALYSIS_NOT_FOUND", message: "Unknown analysis id." } });
      return;
    }

    response.json({ data: detail });
  });

  router.get("/analyses/:analysisId/events", (request, response) => {
    const events = queries!.events(String(request.params.analysisId));

    if (events.length === 0) {
      response.status(404).json({ error: { code: "ANALYSIS_NOT_FOUND", message: "Unknown analysis id." } });
      return;
    }

    response.json({ data: { events } });
  });

  router.get("/evaluations", (request, response) => {
    const filter = parseFilter(request.query);
    const page = pageSchema.safeParse(request.query);

    if (!filter || !page.success) {
      invalid(response, "Invalid filters or pagination.");
      return;
    }

    response.json({ data: queries!.evaluations(filter, page.data.page, page.data.pageSize) });
  });

  router.get("/metrics", (request, response) => {
    const filter = parseFilter(request.query);

    if (!filter) {
      invalid(response, "Invalid filters.");
      return;
    }

    response.json({ data: queries!.metrics(filter) });
  });

  router.get("/wait-causes", (request, response) => {
    const filter = parseFilter(request.query);

    if (!filter) {
      invalid(response, "Invalid filters.");
      return;
    }

    response.json({ data: queries!.waitCauses(filter) });
  });

  router.get("/export", (request, response) => {
    const filter = parseFilter(request.query);
    const format = z.enum(["csv", "json"]).default("json").safeParse(request.query.format);

    if (!filter || !format.success) {
      invalid(response, "Invalid filters or format (csv or json).");
      return;
    }

    const { rows, truncated } = queries!.exportRows(filter);
    const meta = queries!.exportMetadata(filter, rows.length, truncated);
    const stamp = meta.generatedAt.replace(/[:.]/g, "-");
    response.setHeader("X-TradePulse-Schema-Version", String(meta.schemaVersion));
    response.setHeader("X-TradePulse-Export-Version", String(meta.exportFormatVersion));
    response.setHeader("X-TradePulse-Methodology", meta.methodology.version);
    response.setHeader("Cache-Control", "no-store");

    if (format.data === "csv") {
      response.setHeader("Content-Type", "text/csv; charset=utf-8");
      response.setHeader("Content-Disposition", `attachment; filename="tradepulse-history-${stamp}.csv"`);
      response.send(toCsv(rows, meta));
      return;
    }

    response.setHeader("Content-Disposition", `attachment; filename="tradepulse-history-${stamp}.json"`);
    response.json({ meta, rows });
  });

  return router;
}
