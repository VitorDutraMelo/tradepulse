import path from "node:path";

import { app, type AppServices } from "./app";
import { syncedFolderWarning } from "./modules/history/database";
import { importLifecycleJsonl } from "./modules/history/jsonl-import";
import { env } from "./config/env";
import { jsonLogger } from "./modules/iq-gateway/logger";

const services = app.locals.services as AppServices;

// A.5/A.7: import the A.5 JSON-lines log into SQLite (idempotent, the file is
// only read), restore lifecycle records, then resume pending settlements.
async function restoreHistory(): Promise<void> {
  const syncWarning = env.HISTORY_DB_PATH ? syncedFolderWarning(env.HISTORY_DB_PATH) : null;

  if (syncWarning) {
    jsonLogger("warn", "history_db_in_synchronised_folder", { warning: syncWarning });
  }

  if (services.historyDb && services.historyStore && env.LIFECYCLE_STORE_PATH) {
    const result = await importLifecycleJsonl(services.historyDb, services.historyStore, env.LIFECYCLE_STORE_PATH);
    jsonLogger("info", "lifecycle_jsonl_import", { ...result, sourcePath: path.basename(result.sourcePath) });
  }

  const loaded = await services.liveAnalysis.lifecycle.load();
  jsonLogger("info", "lifecycle_store_loaded", loaded);
  services.settlement?.start();
}

void restoreHistory().catch((error) => {
  jsonLogger("error", "history_restore_failed", { error: error instanceof Error ? error.message : String(error) });
});

const server = app.listen(env.PORT, env.HOST, () => {
  jsonLogger("info", "api_started", {
    url: `http://${env.HOST.includes(":") ? `[${env.HOST}]` : env.HOST}:${env.PORT}`,
    bind: "loopback-only",
  });
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  jsonLogger("info", "api_stopping", { signal });

  services.settlement?.stop();
  services.liveAnalysis.stop();
  await services.liveAnalysis.lifecycle.flush();
  services.historyDb?.close();
  await services.gatewayWorker.shutdown();

  server.close(() => {
    process.exit(0);
  });

  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
