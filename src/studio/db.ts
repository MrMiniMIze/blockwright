// The studio's database: Postgres. Neon in production (a postgres:// URL), PGlite (Postgres compiled to
// WebAssembly, in process) for tests and local development. Users, sessions, the credits ledger, projects,
// versions, the trial server's plots and queue, and the counters that must hold across server instances.
import { mkdirSync } from "node:fs";

/** One way to talk to either backend. Inside `tx`, use the handle it passes: it's the transaction. */
export interface DB {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = any>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Rows changed. */
  run(sql: string, params?: unknown[]): Promise<number>;
  /** Several statements, no parameters. */
  exec(sql: string): Promise<void>;
  tx<T>(fn: (db: DB) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly kind: "postgres" | "pglite";
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  email_key TEXT NOT NULL UNIQUE,            -- normalized mailbox (see emailKey): one account per mailbox
  pass TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  mc_name TEXT,                              -- linked Minecraft name (trial server), unique ignoring case
  link_code TEXT UNIQUE,                     -- shown on the site, typed in game as !link <code>
  link_expires BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS users_mc_name ON users (lower(mc_name));
-- Stripe checkouts that granted credits, so a later refund or dispute can take them back.
CREATE TABLE IF NOT EXISTS purchases (
  session_id TEXT PRIMARY KEY,
  payment_intent TEXT,
  user_id BIGINT NOT NULL REFERENCES users(id),
  credits INTEGER NOT NULL,
  cents INTEGER NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS purchases_intent ON purchases(payment_intent);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  expires_at BIGINT NOT NULL
);
-- Every credit movement. The balance is the sum. (kind, ref) is unique so a payment can't be granted twice.
CREATE TABLE IF NOT EXISTS ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  delta INTEGER NOT NULL,
  kind TEXT NOT NULL,                        -- grant | purchase | charge | refund | reversal
  ref TEXT NOT NULL,
  note TEXT,
  created_at BIGINT NOT NULL,
  UNIQUE (kind, ref)
);
CREATE TABLE IF NOT EXISTS projects (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  r INTEGER NOT NULL,
  h INTEGER NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  id BIGSERIAL PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id),
  n INTEGER NOT NULL,
  tier TEXT NOT NULL,
  model TEXT,                                -- null for versions made before model choice
  note TEXT,
  name TEXT,
  brief TEXT,
  blueprint TEXT NOT NULL,
  blocks INTEGER NOT NULL,
  cost_usd DOUBLE PRECISION NOT NULL,
  created_at BIGINT NOT NULL
);
ALTER TABLE versions ADD COLUMN IF NOT EXISTS model TEXT;
CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id),
  role TEXT NOT NULL,                        -- user | architect
  text TEXT NOT NULL,
  version_id BIGINT REFERENCES versions(id),
  created_at BIGINT NOT NULL
);
-- Designs sent from the site to the player's plot on the trial server; the bot picks them up.
CREATE TABLE IF NOT EXISTS build_queue (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  version_id BIGINT NOT NULL REFERENCES versions(id),
  status TEXT NOT NULL,                      -- queued | building | done | failed
  message TEXT,
  created_at BIGINT NOT NULL
);
-- Free trial builds used per Minecraft name (lowercased: players without a linked account).
CREATE TABLE IF NOT EXISTS trial_uses (
  mc_key TEXT PRIMARY KEY,
  used INTEGER NOT NULL
);
-- Trial server plots, one per player, claimed in order.
CREATE TABLE IF NOT EXISTS plots (
  idx INTEGER PRIMARY KEY,
  mc_name TEXT NOT NULL,
  claimed_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS plots_mc_name ON plots (lower(mc_name));
-- Rate limits (logins, sign-ups) shared by every server instance: one row per attempt.
CREATE TABLE IF NOT EXISTS rate_hits (
  key TEXT NOT NULL,
  at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_hits_key ON rate_hits(key, at);
-- Designs running right now, one per user (stale after a while, in case an instance died mid-design).
CREATE TABLE IF NOT EXISTS design_locks (
  user_id BIGINT PRIMARY KEY,
  started_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id);
CREATE INDEX IF NOT EXISTS ledger_kind_time ON ledger(kind, created_at);
CREATE INDEX IF NOT EXISTS projects_user ON projects(user_id);
CREATE INDEX IF NOT EXISTS versions_project ON versions(project_id);
CREATE INDEX IF NOT EXISTS messages_project ON messages(project_id);
CREATE INDEX IF NOT EXISTS queue_status ON build_queue(status);
`;

// BIGINT and NUMERIC come back as strings by default; everything we store fits in a JS number.
const INT8 = 20, NUMERIC = 1700;
const toNumber = (v: string) => Number(v);

const isPostgresUrl = (url: string) => /^postgres(ql)?:\/\//.test(url);

/** Open the database at `url` (postgres://..., a PGlite directory, or ":memory:") and bring its schema up to date. */
export async function openDB(url: string): Promise<DB> {
  const db = isPostgresUrl(url) ? await openPostgres(url) : await openPGlite(url);
  await migrate(db);
  return db;
}

async function openPostgres(url: string): Promise<DB> {
  const { default: pg } = await import("pg");
  pg.types.setTypeParser(INT8, toNumber);
  pg.types.setTypeParser(NUMERIC, toNumber);
  // Serverless: a few connections per instance through Neon's pooler is plenty.
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 5), idleTimeoutMillis: 10_000 });
  pool.on("error", (e) => console.error("database pool error:", e.message));
  type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };
  const wrap = (c: Q, inTx: boolean): DB => {
    const db: DB = {
      kind: "postgres",
      query: async (sql, params) => (await c.query(sql, params as any[])).rows,
      one: async (sql, params) => (await c.query(sql, params as any[])).rows[0],
      run: async (sql, params) => (await c.query(sql, params as any[])).rowCount ?? 0,
      exec: async (sql) => { await c.query(sql); },
      tx: async (fn) => {
        if (inTx) return fn(db);
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const v = await fn(wrap(client as unknown as Q, true));
          await client.query("COMMIT");
          return v;
        } catch (e) {
          await client.query("ROLLBACK").catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      },
      close: async () => { if (!inTx) await pool.end(); },
    };
    return db;
  };
  return wrap(pool as unknown as Q, false);
}

async function openPGlite(url: string): Promise<DB> {
  // Not a literal import, so the Vercel bundle (Postgres only) doesn't pull in the WebAssembly build.
  const mod = "@electric-sql/" + "pglite";
  const { PGlite } = await import(mod);
  const dir = url && url !== ":memory:" ? url : undefined;
  if (dir) mkdirSync(dir, { recursive: true });
  const pglite = new PGlite(dir, { parsers: { [INT8]: toNumber, [NUMERIC]: toNumber } });
  await pglite.waitReady;
  type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; affectedRows?: number }>; exec: (sql: string) => Promise<unknown> };
  const wrap = (c: Q, inTx: boolean): DB => {
    const db: DB = {
      kind: "pglite",
      query: async (sql, params) => (await c.query(sql, params)).rows,
      one: async (sql, params) => (await c.query(sql, params)).rows[0],
      run: async (sql, params) => (await c.query(sql, params)).affectedRows ?? 0,
      exec: async (sql) => { await c.exec(sql); },
      // PGlite is one connection: its transaction holds it, so other callers wait their turn.
      tx: async (fn) => (inTx ? fn(db) : pglite.transaction((t: Q) => fn(wrap(t, true)))),
      close: async () => { if (!inTx) await pglite.close(); },
    };
    return db;
  };
  return wrap(pglite as unknown as Q, false);
}

/** Create anything missing. Several instances may start at once, so they take turns. */
async function migrate(db: DB) {
  await db.tx(async (t) => {
    await t.query("SELECT pg_advisory_xact_lock(7340211)");
    await t.exec(SCHEMA);
  });
}

/** The ids we hand out are numbers. */
export const idOf = (row: { id: number } | undefined) => Number(row?.id);
