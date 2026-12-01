/**
 * Versioned schema migrations for the history database (A.7).
 *
 * Rules: a migration is never edited after release. Its SHA-256 is stored in
 * ``schema_migrations`` and verified at every start, so an edited migration
 * stops the backend instead of silently diverging. New changes are new
 * migrations with a higher version.
 */

export type Migration = { version: number; name: string; sql: string };

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "history_core",
    sql: `
CREATE TABLE analyses (
  analysis_id TEXT PRIMARY KEY,
  strategy_id TEXT NOT NULL,
  strategy_version TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL CHECK (timeframe IN ('1m', '5m', '15m', '1h')),
  candle_id TEXT NOT NULL,
  candle_open_time TEXT NOT NULL,
  candle_close_time TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('CALL', 'PUT', 'WAIT')),
  initial_state TEXT NOT NULL,
  wait_category TEXT,
  failed_conditions TEXT NOT NULL DEFAULT '[]',
  reasons TEXT NOT NULL DEFAULT '[]',
  indicators TEXT,
  indicator_quality TEXT,
  ema200_convergence TEXT,
  context_m15 TEXT,
  data_quality TEXT,
  diagnostics TEXT,
  data_received_at TEXT,
  analysis_started_at TEXT,
  analysis_completed_at TEXT,
  published_at TEXT NOT NULL,
  theoretical_entry_time TEXT,
  theoretical_reference_price REAL,
  observed_quote_price REAL,
  observed_quote_source_time TEXT,
  theoretical_expiration_time TEXT,
  publication_delay_ms INTEGER NOT NULL,
  tolerance_ms INTEGER NOT NULL,
  timeliness TEXT NOT NULL CHECK (timeliness IN ('ON_TIME', 'LATE')),
  total_latency_ms REAL,
  collection_latency_ms REAL,
  processing_latency_ms REAL,
  attempts INTEGER,
  invalid_reason TEXT,
  data_source TEXT NOT NULL,
  account_mode TEXT NOT NULL CHECK (account_mode = 'PRACTICE'),
  experimental INTEGER NOT NULL CHECK (experimental = 1),
  operational INTEGER NOT NULL CHECK (operational = 0),
  record_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

CREATE INDEX idx_analyses_pair_time ON analyses (symbol, timeframe, candle_close_time);
CREATE INDEX idx_analyses_strategy ON analyses (strategy_id, strategy_version, candle_close_time);
CREATE INDEX idx_analyses_direction ON analyses (direction);
CREATE INDEX idx_analyses_wait_category ON analyses (wait_category);
CREATE INDEX idx_analyses_close_time ON analyses (candle_close_time);

-- Published facts are immutable: corrections go to analysis_corrections.
CREATE TRIGGER analyses_no_update BEFORE UPDATE ON analyses
BEGIN SELECT RAISE(ABORT, 'analyses are immutable; record a correction instead'); END;
CREATE TRIGGER analyses_no_delete BEFORE DELETE ON analyses
BEGIN SELECT RAISE(ABORT, 'analyses cannot be deleted'); END;

-- Append-only audit trail of every state change.
CREATE TABLE lifecycle_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  analysis_id TEXT NOT NULL REFERENCES analyses (analysis_id),
  from_state TEXT,
  to_state TEXT NOT NULL,
  at TEXT NOT NULL,
  reason TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE (analysis_id, to_state)
);
CREATE INDEX idx_events_analysis ON lifecycle_events (analysis_id, seq);

CREATE TRIGGER events_no_update BEFORE UPDATE ON lifecycle_events
BEGIN SELECT RAISE(ABORT, 'lifecycle events are append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON lifecycle_events
BEGIN SELECT RAISE(ABORT, 'lifecycle events are append-only'); END;

-- Current state: a projection of lifecycle_events, updated in the same transaction.
CREATE TABLE analysis_state (
  analysis_id TEXT PRIMARY KEY REFERENCES analyses (analysis_id),
  state TEXT NOT NULL,
  evaluation_status TEXT NOT NULL,
  evaluation_json TEXT NOT NULL,
  evaluated_at TEXT,
  invalid_reason TEXT,
  last_event_seq INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_state_state ON analysis_state (state);
CREATE INDEX idx_state_evaluation ON analysis_state (evaluation_status);

-- One evaluation per analysis and methodology: never evaluated twice.
CREATE TABLE evaluations (
  evaluation_id INTEGER PRIMARY KEY AUTOINCREMENT,
  analysis_id TEXT NOT NULL REFERENCES analyses (analysis_id),
  methodology_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('THEORETICAL_RESULT', 'UNAVAILABLE')),
  outcome TEXT CHECK (outcome IN ('FAVORABLE', 'UNFAVORABLE', 'DRAW')),
  reference_price REAL,
  settlement_price REAL,
  settlement_candle_id TEXT,
  settlement_candle_close_time TEXT,
  included_in_statistics INTEGER NOT NULL CHECK (included_in_statistics IN (0, 1)),
  unavailable_reason TEXT,
  data_source TEXT,
  evaluated_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE (analysis_id, methodology_version),
  CHECK ((status = 'THEORETICAL_RESULT') = (outcome IS NOT NULL))
);
CREATE INDEX idx_evaluations_methodology ON evaluations (methodology_version, status, outcome);

CREATE TRIGGER evaluations_no_update BEFORE UPDATE ON evaluations
BEGIN SELECT RAISE(ABORT, 'evaluations are immutable'); END;
CREATE TRIGGER evaluations_no_delete BEFORE DELETE ON evaluations
BEGIN SELECT RAISE(ABORT, 'evaluations are immutable'); END;

-- Every settlement attempt (found, not yet available, error, timeout).
CREATE TABLE settlement_attempts (
  attempt_id INTEGER PRIMARY KEY AUTOINCREMENT,
  analysis_id TEXT NOT NULL REFERENCES analyses (analysis_id),
  methodology_version TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('SETTLED', 'CANDLE_NOT_AVAILABLE', 'SOURCE_ERROR', 'UNAVAILABLE')),
  detail TEXT
);
CREATE INDEX idx_attempts_analysis ON settlement_attempts (analysis_id, attempt_id);

-- Exceptional corrections: the original stays; the correction is justified.
CREATE TABLE analysis_corrections (
  correction_id INTEGER PRIMARY KEY AUTOINCREMENT,
  analysis_id TEXT NOT NULL REFERENCES analyses (analysis_id),
  field TEXT NOT NULL,
  original_value TEXT,
  corrected_value TEXT,
  justification TEXT NOT NULL CHECK (length(trim(justification)) >= 10),
  corrected_at TEXT NOT NULL
);
CREATE TRIGGER corrections_no_update BEFORE UPDATE ON analysis_corrections
BEGIN SELECT RAISE(ABORT, 'corrections are append-only'); END;
CREATE TRIGGER corrections_no_delete BEFORE DELETE ON analysis_corrections
BEGIN SELECT RAISE(ABORT, 'corrections are append-only'); END;

-- Imports of legacy files (idempotent by content hash; files are never modified).
CREATE TABLE imports (
  source_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  lines INTEGER NOT NULL,
  analyses_imported INTEGER NOT NULL,
  events_imported INTEGER NOT NULL,
  skipped INTEGER NOT NULL,
  imported_at TEXT NOT NULL,
  PRIMARY KEY (sha256)
);
`,
  },
  {
    // Review of A.7: enforce in the database what the documentation promised.
    version: 2,
    name: "audit_integrity",
    sql: `
-- Settlement attempts and imports are append-only.
CREATE TRIGGER attempts_no_update BEFORE UPDATE ON settlement_attempts
BEGIN SELECT RAISE(ABORT, 'settlement attempts are append-only'); END;
CREATE TRIGGER attempts_no_delete BEFORE DELETE ON settlement_attempts
BEGIN SELECT RAISE(ABORT, 'settlement attempts are append-only'); END;
CREATE TRIGGER imports_no_update BEFORE UPDATE ON imports
BEGIN SELECT RAISE(ABORT, 'imports are append-only'); END;
CREATE TRIGGER imports_no_delete BEFORE DELETE ON imports
BEGIN SELECT RAISE(ABORT, 'imports are append-only'); END;

-- The current-state projection can only follow the event log: every row
-- must point to an event of the same analysis whose target is that state,
-- and an update must point to a newer event. It can never be deleted.
CREATE TRIGGER analysis_state_insert_follows_events BEFORE INSERT ON analysis_state
WHEN NOT EXISTS (
  SELECT 1 FROM lifecycle_events e
   WHERE e.seq = NEW.last_event_seq AND e.analysis_id = NEW.analysis_id AND e.to_state = NEW.state
)
BEGIN SELECT RAISE(ABORT, 'analysis_state must follow a lifecycle event'); END;

CREATE TRIGGER analysis_state_update_follows_events BEFORE UPDATE ON analysis_state
WHEN NEW.analysis_id <> OLD.analysis_id
  OR NEW.last_event_seq <= OLD.last_event_seq
  OR NOT EXISTS (
    SELECT 1 FROM lifecycle_events e
     WHERE e.seq = NEW.last_event_seq AND e.analysis_id = NEW.analysis_id AND e.to_state = NEW.state
  )
BEGIN SELECT RAISE(ABORT, 'analysis_state must follow a newer lifecycle event'); END;

CREATE TRIGGER analysis_state_no_delete BEFORE DELETE ON analysis_state
BEGIN SELECT RAISE(ABORT, 'analysis_state cannot be deleted'); END;
`,
  },
];
