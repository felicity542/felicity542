// SQLite storage using Node's built-in driver (no native dependencies).
import { DatabaseSync } from "node:sqlite";

export const db = new DatabaseSync(process.env.DB_PATH || "calorie-snap.db");

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    pass_hash     TEXT NOT NULL,
    name          TEXT NOT NULL,
    country       TEXT NOT NULL DEFAULT 'NG',
    calorie_goal  INTEGER NOT NULL DEFAULT 2000,
    premium_until INTEGER NOT NULL DEFAULT 0,
    plan_interval TEXT,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS meals (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    local_date  TEXT NOT NULL,
    eaten_at    INTEGER NOT NULL,
    name        TEXT NOT NULL,
    calories    REAL NOT NULL,
    protein     REAL NOT NULL,
    carbs       REAL NOT NULL,
    fat         REAL NOT NULL,
    confidence  TEXT,
    notes       TEXT,
    items_json  TEXT NOT NULL,
    thumb       TEXT
  );
  CREATE INDEX IF NOT EXISTS meals_user_date ON meals(user_id, local_date);

  CREATE TABLE IF NOT EXISTS scans (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS scans_user_time ON scans(user_id, created_at);

  CREATE TABLE IF NOT EXISTS payments (
    reference  TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount     INTEGER NOT NULL,
    currency   TEXT NOT NULL,
    interval   TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
