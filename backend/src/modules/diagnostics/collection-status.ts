import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Read-only status of the historical candle collection (A.8.3), taken from
 * the files the Python collector leaves in its work/output folder:
 *   - `<SYMBOL>-<tf>-<mode>.state.json` (resumable cursor, counts only);
 *   - `plan-summary.json` (written once the M5 plan finishes or aborts).
 * Candle files are never opened here; only counters are reported, never paths.
 */

export const COLLECTION_STATES = ["NONE", "IN_PROGRESS", "STOPPED", "COMPLETED", "ABORTED", "UNREADABLE"] as const;
export type CollectionState = (typeof COLLECTION_STATES)[number];

export type CollectionStatus = {
  state: CollectionState;
  /** Newest modification time of the files read (ISO), or null. */
  updatedAt: string | null;
  steps: {
    name: string;
    finished: boolean;
    stopReason: string | null;
    requests: number | null;
    candlesReceived: number | null;
    updatedAt: string;
  }[];
  planStatus: string | null;
  detail: string;
};

/** A state file not touched for this long is no longer "in progress". */
export const COLLECTION_ACTIVE_WINDOW_MS = 10 * 60_000;

const STATE_SUFFIX = ".state.json";

type FileEntry = { name: string; full: string; mtimeMs: number };

function listFiles(directory: string): FileEntry[] {
  const found: FileEntry[] = [];
  const visit = (folder: string, depth: number) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory() && depth < 1) visit(full, depth + 1);
      else if (entry.isFile() && (entry.name.endsWith(STATE_SUFFIX) || entry.name === "plan-summary.json")) {
        found.push({ name: entry.name, full, mtimeMs: statSync(full).mtimeMs });
      }
    }
  };
  visit(directory, 0);
  return found;
}

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function readCollectionStatus(directory: string | null, nowMs: number): CollectionStatus {
  const empty = (state: CollectionState, detail: string): CollectionStatus => ({
    state,
    updatedAt: null,
    steps: [],
    planStatus: null,
    detail,
  });

  if (!directory) return empty("NONE", "Pasta de coleta não configurada (COLLECTION_DIR).");

  let files: FileEntry[];
  try {
    files = listFiles(directory);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return empty("NONE", "Nenhuma coleta histórica encontrada.");
    return empty("UNREADABLE", "A pasta de coleta não pôde ser lida.");
  }
  if (files.length === 0) return empty("NONE", "Nenhuma coleta histórica encontrada.");

  try {
    const steps = files
      .filter((file) => file.name.endsWith(STATE_SUFFIX))
      .map((file) => {
        const data = JSON.parse(readFileSync(file.full, "utf-8")) as Record<string, unknown>;
        return {
          name: file.name.slice(0, -STATE_SUFFIX.length),
          finished: data.finished === true,
          stopReason: typeof data.stopReason === "string" ? data.stopReason : null,
          requests: num(data.requests),
          candlesReceived: num(data.candlesReceived),
          updatedAt: new Date(file.mtimeMs).toISOString(),
          mtimeMs: file.mtimeMs,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const plans = files
      .filter((file) => file.name === "plan-summary.json")
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    const plan = plans[0]
      ? (JSON.parse(readFileSync(plans[0].full, "utf-8")) as Record<string, unknown>)
      : null;
    const planStatus = plan && typeof plan.status === "string" ? plan.status : null;
    const newest = Math.max(...files.map((file) => file.mtimeMs));
    const publicSteps = steps.map(({ mtimeMs: _ignored, ...step }) => step);
    const base = { updatedAt: new Date(newest).toISOString(), steps: publicSteps, planStatus };

    const active = steps.some(
      (step) => !step.finished && step.stopReason === null && nowMs - step.mtimeMs <= COLLECTION_ACTIVE_WINDOW_MS,
    );
    if (active) return { ...base, state: "IN_PROGRESS", detail: "Coleta histórica em andamento." };
    if (planStatus === "COMPLETED") return { ...base, state: "COMPLETED", detail: "Plano de coleta M5 concluído." };
    if (planStatus !== null && planStatus.startsWith("ABORTED")) {
      return { ...base, state: "ABORTED", detail: `Plano de coleta interrompido (${planStatus}).` };
    }
    if (steps.some((step) => !step.finished)) {
      const reason = steps.find((step) => !step.finished && step.stopReason)?.stopReason;
      return {
        ...base,
        state: "STOPPED",
        detail: reason ? `Coleta parada (${reason}); pode ser retomada.` : "Coleta parada sem atividade recente; pode ser retomada.",
      };
    }
    return { ...base, state: "COMPLETED", detail: "Etapas de coleta concluídas." };
  } catch {
    return empty("UNREADABLE", "Arquivo de estado da coleta ilegível.");
  }
}
