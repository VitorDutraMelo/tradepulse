import type { ConnectionView } from "../iq-gateway/connection-status";
import type { StrategyBoard } from "../strategy-board/strategy-board";
import type { CollectionStatus } from "./collection-status";

/**
 * Local diagnostics (operação local confiável): one read-only view of what
 * is running and what is still missing to validate the strategy. Built only
 * from state the backend already holds or reads from local files; it never
 * starts the worker, never logs in and never sends anything to IQ Option.
 * No path, credential or personal value is included — only states and counts.
 */

export const DIAGNOSTICS_SCHEMA = "tradepulse.diagnostics/1";

export type CheckState = "OK" | "PENDING" | "IN_PROGRESS" | "BLOCKED" | "UNKNOWN";

export type ValidationStep = {
  id:
    | "backend"
    | "pythonEngine"
    | "credentials"
    | "practice"
    | "realCandles"
    | "collection"
    | "realBacktest"
    | "sample"
    | "criteria";
  label: string;
  state: CheckState;
  detail: string;
};

export type Diagnostics = {
  schema: typeof DIAGNOSTICS_SCHEMA;
  observedAt: string;
  backend: { state: "OK"; startedAt: string; uptimeSeconds: number; nodeVersion: string; mode: string };
  pythonEngine: {
    state: "CONFIGURED" | "MISSING_EXECUTABLE" | "MISSING_DIRECTORY";
    executableFound: boolean;
    workingDirectoryFound: boolean;
    workerState: ConnectionView["worker"]["state"];
  };
  connection: Pick<
    ConnectionView,
    | "state"
    | "accountMode"
    | "credentialsConfigured"
    | "credentialSource"
    | "lastSuccessfulRequestAt"
    | "lastPracticeCheckAt"
    | "lastErrorCode"
    | "haltCode"
    | "halted"
  > & { candleRequests: number | null };
  storage: {
    history: "ENABLED" | "DISABLED";
    historyInSyncedFolder: boolean;
    backtestDatabase: StrategyBoard["databaseState"];
  };
  collection: CollectionStatus;
  strategy: {
    id: string;
    version: string;
    symbol: string;
    status: StrategyBoard["status"]["status"];
    reasons: string[];
    holdoutEvaluated: number | null;
    minimumSample: number | null;
  };
  validation: { steps: ValidationStep[]; complete: boolean; blockingReason: string | null };
  ordersSupported: false;
};

export type DiagnosticsInput = {
  nowMs: number;
  startedAtMs: number;
  nodeVersion: string;
  mode: string;
  python: { executableFound: boolean; workingDirectoryFound: boolean };
  connection: ConnectionView;
  history: { enabled: boolean; inSyncedFolder: boolean };
  board: StrategyBoard;
  collection: CollectionStatus;
};

const HALT_STATES = new Set(["AUTH_FAILED", "PRACTICE_NOT_CONFIRMED", "RECONNECT_LIMIT", "HALTED"]);

export function buildDiagnostics(input: DiagnosticsInput): Diagnostics {
  const { connection, board, collection } = input;
  const pythonState = !input.python.executableFound
    ? "MISSING_EXECUTABLE"
    : !input.python.workingDirectoryFound
      ? "MISSING_DIRECTORY"
      : "CONFIGURED";
  const holdoutEvaluated = board.backtest?.holdout.evaluated ?? null;
  const minimumSample = board.backtest?.minimumSample.evaluatedRequired ?? null;

  const steps = validationSteps(input, pythonState, holdoutEvaluated, minimumSample);
  const firstOpen = steps.find((step) => step.state !== "OK") ?? null;

  return {
    schema: DIAGNOSTICS_SCHEMA,
    observedAt: new Date(input.nowMs).toISOString(),
    backend: {
      state: "OK",
      startedAt: new Date(input.startedAtMs).toISOString(),
      uptimeSeconds: Math.max(0, Math.round((input.nowMs - input.startedAtMs) / 1000)),
      nodeVersion: input.nodeVersion,
      mode: input.mode,
    },
    pythonEngine: {
      state: pythonState,
      executableFound: input.python.executableFound,
      workingDirectoryFound: input.python.workingDirectoryFound,
      workerState: connection.worker.state,
    },
    connection: {
      state: connection.state,
      accountMode: connection.accountMode,
      credentialsConfigured: connection.credentialsConfigured,
      credentialSource: connection.credentialSource,
      lastSuccessfulRequestAt: connection.lastSuccessfulRequestAt,
      lastPracticeCheckAt: connection.lastPracticeCheckAt,
      lastErrorCode: connection.lastErrorCode,
      haltCode: connection.haltCode,
      halted: connection.halted,
      candleRequests: connection.counters.candleRequests,
    },
    storage: {
      history: input.history.enabled ? "ENABLED" : "DISABLED",
      historyInSyncedFolder: input.history.inSyncedFolder,
      backtestDatabase: board.databaseState,
    },
    collection,
    strategy: {
      id: board.strategy.id,
      version: board.strategy.version,
      symbol: board.strategy.symbol,
      status: board.status.status,
      reasons: board.status.reasons,
      holdoutEvaluated,
      minimumSample,
    },
    validation: {
      steps,
      complete: firstOpen === null,
      blockingReason: firstOpen ? `${firstOpen.label}: ${firstOpen.detail}` : null,
    },
    ordersSupported: false,
  };
}

function validationSteps(
  input: DiagnosticsInput,
  pythonState: Diagnostics["pythonEngine"]["state"],
  holdoutEvaluated: number | null,
  minimumSample: number | null,
): ValidationStep[] {
  const { connection, board, collection } = input;
  const step = (id: ValidationStep["id"], label: string, state: CheckState, detail: string): ValidationStep => ({
    id,
    label,
    state,
    detail,
  });

  const python =
    pythonState === "CONFIGURED"
      ? step("pythonEngine", "Motor Python", "OK", "Executável e pasta do quant-engine encontrados.")
      : step(
          "pythonEngine",
          "Motor Python",
          "BLOCKED",
          pythonState === "MISSING_EXECUTABLE"
            ? "Executável Python não encontrado (QUANT_ENGINE_PYTHON)."
            : "Pasta do quant-engine não encontrada (QUANT_ENGINE_WORKING_DIRECTORY).",
        );

  const credentials =
    connection.state === "CREDENTIALS_MISSING" || connection.credentialsConfigured === false
      ? step("credentials", "Credenciais PRACTICE", "BLOCKED", "Nenhuma credencial encontrada no Gerenciador de Credenciais nem no ambiente.")
      : connection.credentialsConfigured === true
        ? step("credentials", "Credenciais PRACTICE", "OK", `Origem: ${connection.credentialSource === "environment" ? "variáveis de ambiente" : "Gerenciador de Credenciais"} (valores nunca exibidos).`)
        : step("credentials", "Credenciais PRACTICE", "UNKNOWN", "Conhecido somente depois que o gateway inicia (primeira leitura da IQ Option).");

  const practice =
    connection.state === "CONNECTED_PRACTICE"
      ? step("practice", "Conta PRACTICE", "OK", "Sessão conectada e PRACTICE confirmado.")
      : HALT_STATES.has(connection.state) || connection.state === "CREDENTIALS_MISSING"
        ? step("practice", "Conta PRACTICE", "BLOCKED", `Sessão parada (${connection.haltCode ?? connection.state}); reinicie o backend após corrigir.`)
        : connection.state === "CONNECTING" || connection.state === "RECONNECTING"
          ? step("practice", "Conta PRACTICE", "IN_PROGRESS", "Conectando à IQ Option PRACTICE.")
          : step("practice", "Conta PRACTICE", "PENDING", "Sem sessão PRACTICE confirmada neste backend.");

  const candles =
    connection.lastSuccessfulRequestAt !== null && (connection.counters.candleRequests ?? 0) > 0
      ? step("realCandles", "Candles reais", "OK", "Leitura de candles PRACTICE bem-sucedida nesta sessão.")
      : step("realCandles", "Candles reais", "PENDING", "Nenhuma leitura real de candles nesta sessão do backend.");

  const collectionStep =
    collection.state === "COMPLETED"
      ? step("collection", "Coleta histórica", "OK", collection.detail)
      : collection.state === "IN_PROGRESS"
        ? step("collection", "Coleta histórica", "IN_PROGRESS", collection.detail)
        : collection.state === "NONE"
          ? step("collection", "Coleta histórica", "PENDING", "Coleta real ainda não executada (exige autorização do proprietário).")
          : step("collection", "Coleta histórica", "BLOCKED", collection.detail);

  const backtest =
    board.databaseState === "AVAILABLE"
      ? step("realBacktest", "Backtest real", "OK", "Há backtest sobre candles REAIS desta versão.")
      : board.databaseState === "UNREADABLE"
        ? step("realBacktest", "Backtest real", "BLOCKED", "Banco de backtest ilegível.")
        : step("realBacktest", "Backtest real", "PENDING", board.databaseState === "MISSING" ? "Banco de backtest ainda não criado." : "Nenhum backtest REAL desta versão.");

  const sample =
    holdoutEvaluated === null || minimumSample === null
      ? step("sample", "Amostra mínima", "PENDING", "Sem backtest real: amostra indisponível.")
      : holdoutEvaluated >= minimumSample
        ? step("sample", "Amostra mínima", "OK", `${holdoutEvaluated} de ${minimumSample} avaliados no teste.`)
        : step("sample", "Amostra mínima", "PENDING", `${holdoutEvaluated} de ${minimumSample} avaliados no teste: inconclusivo.`);

  const status = board.status.status;
  const criteria =
    status === "VALIDADA"
      ? step("criteria", "Critérios estatísticos", "OK", "Todos os critérios atendidos (validação estatística, não garantia de lucro).")
      : status === "EXPERIMENTAL"
        ? step("criteria", "Critérios estatísticos", "BLOCKED", board.status.reasons[0] ?? "Critérios não atendidos.")
        : step("criteria", "Critérios estatísticos", "PENDING", status === "INCONCLUSIVA" ? "Amostra insuficiente para concluir." : "Estratégia bloqueada até existirem dados reais.");

  return [
    step("backend", "Backend", "OK", "API local respondendo."),
    python,
    credentials,
    practice,
    candles,
    collectionStep,
    backtest,
    sample,
    criteria,
  ];
}
