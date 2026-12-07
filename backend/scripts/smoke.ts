/**
 * Smoke test against a RUNNING local backend (npm run smoke).
 *
 * Only GET requests to read-only endpoints (plus write attempts that must be
 * refused). Nothing here starts the IQ Option worker, logs in or sends an
 * order; no credential is read or printed. Exit code 0 = all checks passed.
 *
 *   SMOKE_BASE_URL=http://127.0.0.1:3001 npm run smoke
 */
const BASE = (process.env.SMOKE_BASE_URL ?? "http://127.0.0.1:3001").replace(/\/$/, "");

type Check = { name: string; run: () => Promise<string> };

async function get(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const response = await fetch(`${BASE}${path}`, { ...init, signal: AbortSignal.timeout(5000) });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const checks: Check[] = [
  {
    name: "health",
    run: async () => {
      const { status, body } = await get("/api/v1/health");
      expect(status === 200 && body?.status === "ok", `health returned ${status}`);
      return `worker ${body.iqGateway?.workerState ?? "—"}`;
    },
  },
  {
    name: "connection",
    run: async () => {
      const { status, body } = await get("/api/v1/iq-option/demo/connection");
      expect(status === 200 && body?.data?.schema === "tradepulse.connection/1", `connection returned ${status}`);
      expect(body.data.ordersSupported === false, "ordersSupported must be false");
      expect(body.data.accountMode === null || body.data.accountMode === "PRACTICE", "account mode must be PRACTICE or unknown");
      return `${body.data.state}${body.data.accountMode ? " · PRACTICE" : ""}`;
    },
  },
  {
    name: "strategy-board",
    run: async () => {
      const { status, body } = await get("/api/v1/strategy-board");
      expect(status === 200 && body?.data?.schema === "tradepulse.strategy-board/1", `strategy-board returned ${status}`);
      return `${body.data.status.status} · banco ${body.data.databaseState}`;
    },
  },
  {
    name: "diagnostics",
    run: async () => {
      const { status, body } = await get("/api/v1/diagnostics");
      expect(status === 200 && body?.data?.schema === "tradepulse.diagnostics/1", `diagnostics returned ${status}`);
      return body.data.validation.blockingReason ?? "validação completa";
    },
  },
  {
    name: "unknown route → 404",
    run: async () => {
      const { status } = await get("/api/v1/does-not-exist");
      expect(status === 404, `expected 404, got ${status}`);
      return "404";
    },
  },
  {
    name: "write refused → 404",
    run: async () => {
      const { status } = await get("/api/v1/diagnostics", { method: "POST" });
      expect(status === 404, `expected 404, got ${status}`);
      return "404";
    },
  },
  {
    name: "invalid live request → 400",
    run: async () => {
      const { status, body } = await get("/api/v1/iq-option/demo/live?symbol=BTCUSD&timeframe=1m");
      expect(status === 400 && body?.error?.code === "INVALID_LIVE_REQUEST", `expected 400, got ${status}`);
      return "400";
    },
  },
  {
    name: "no REAL route → 404",
    run: async () => {
      const { status } = await get("/api/v1/iq-option/real/status");
      expect(status === 404, `expected 404, got ${status}`);
      return "404";
    },
  },
];

async function main(): Promise<void> {
  console.log(`TradePulse smoke → ${BASE}`);
  let failed = 0;
  for (const check of checks) {
    try {
      console.log(`  OK    ${check.name}: ${await check.run()}`);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.log(`  FALHA ${check.name}: ${message}`);
    }
  }
  if (failed > 0) {
    console.log(`${failed} verificação(ões) falharam. O backend está rodando? (npm run dev)`);
    process.exit(1);
  }
  console.log("Todas as verificações passaram.");
}

void main();
