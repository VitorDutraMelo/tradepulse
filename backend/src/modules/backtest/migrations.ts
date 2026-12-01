import type { Migration } from "../history/migrations";

/**
 * Backtest database migrations (A.8.1). A SEPARATE file from the live history:
 * no table, row or conclusion is ever shared. Same rules as the history
 * migrations: never edit a published migration (checksum verified).
 */
export const BACKTEST_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "backtest_core",
    sql: `
-- Marks the file as a backtest database (the history database never has it).
CREATE TABLE backtest_marker (kind TEXT PRIMARY KEY CHECK (kind = 'TRADEPULSE_BACKTEST'));
INSERT INTO backtest_marker (kind) VALUES ('TRADEPULSE_BACKTEST');

CREATE TABLE datasets (
  dataset_id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('REAL', 'SYNTHETIC', 'TEST')),
  source TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL CHECK (timeframe IN ('1m', '5m', '15m')),
  first_open_time TEXT NOT NULL,
  last_open_time TEXT NOT NULL,
  candle_count INTEGER NOT NULL,
  rejected_json TEXT NOT NULL,
  duplicates_ignored INTEGER NOT NULL,
  gaps_json TEXT NOT NULL,
  gap_fraction REAL NOT NULL,
  manifest_json TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  CHECK ((source_kind = 'REAL') = (source = 'iq_option_demo')),
  CHECK (source_kind <> 'SYNTHETIC' OR source LIKE 'synthetic:%'),
  CHECK (source_kind <> 'TEST' OR source LIKE 'test:%')
);

CREATE TABLE candles (
  dataset_id TEXT NOT NULL REFERENCES datasets (dataset_id),
  open_time_ms INTEGER NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL NOT NULL,
  PRIMARY KEY (dataset_id, open_time_ms),
  CHECK (low <= open AND low <= close AND high >= open AND high >= close AND low > 0)
) WITHOUT ROWID;

-- One run per protocol + dataset set: the reserved test period is opened once.
CREATE TABLE runs (
  run_id TEXT PRIMARY KEY,
  protocol_hash TEXT NOT NULL,
  protocol_json TEXT NOT NULL,
  strategy_id TEXT NOT NULL,
  strategy_version TEXT NOT NULL,
  dataset_ids TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('REAL', 'SYNTHETIC', 'TEST')),
  results_json TEXT NOT NULL,
  report_markdown TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (protocol_hash, dataset_ids)
);

CREATE TABLE run_decisions (
  run_id TEXT NOT NULL REFERENCES runs (run_id),
  candle_open_time_ms INTEGER NOT NULL,
  decision_json TEXT NOT NULL,
  evaluation_json TEXT NOT NULL,
  PRIMARY KEY (run_id, candle_open_time_ms)
) WITHOUT ROWID;

CREATE TRIGGER datasets_no_update BEFORE UPDATE ON datasets BEGIN SELECT RAISE(ABORT, 'datasets are immutable'); END;
CREATE TRIGGER datasets_no_delete BEFORE DELETE ON datasets BEGIN SELECT RAISE(ABORT, 'datasets are immutable'); END;
CREATE TRIGGER candles_no_update BEFORE UPDATE ON candles BEGIN SELECT RAISE(ABORT, 'candles are immutable'); END;
CREATE TRIGGER candles_no_delete BEFORE DELETE ON candles BEGIN SELECT RAISE(ABORT, 'candles are immutable'); END;
CREATE TRIGGER runs_no_update BEFORE UPDATE ON runs BEGIN SELECT RAISE(ABORT, 'runs are immutable'); END;
CREATE TRIGGER runs_no_delete BEFORE DELETE ON runs BEGIN SELECT RAISE(ABORT, 'runs are immutable'); END;
CREATE TRIGGER run_decisions_no_update BEFORE UPDATE ON run_decisions BEGIN SELECT RAISE(ABORT, 'run decisions are immutable'); END;
CREATE TRIGGER run_decisions_no_delete BEFORE DELETE ON run_decisions BEGIN SELECT RAISE(ABORT, 'run decisions are immutable'); END;
CREATE TRIGGER marker_no_change BEFORE DELETE ON backtest_marker BEGIN SELECT RAISE(ABORT, 'marker is permanent'); END;
`,
  },
];
