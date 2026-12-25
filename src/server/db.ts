import fs from "node:fs";
import path from "node:path";

export type SqlParam = unknown;
export interface QueryResult<T = Record<string, any>> {
  rows: T[];
  rowCount: number;
}
export interface Db {
  dialect: "pglite" | "pg";
  query<T = Record<string, any>>(text: string, params?: SqlParam[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type GlobalState = {
  db?: Db;
  dbPromise?: Promise<Db>;
};

const g = globalThis as unknown as { __ulgerDb?: GlobalState };
const state: GlobalState = (g.__ulgerDb ??= {});

async function createPgliteAdapter(dataDir: string, memory = false): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (!memory) fs.mkdirSync(dataDir, { recursive: true });
  const pg = memory ? new PGlite() : new PGlite(dataDir);
  await pg.waitReady;

  const wrap = (client: { query: (s: string, p?: any[]) => Promise<any>; exec: (s: string) => Promise<any> }): Db => ({
    dialect: "pglite",
    async query<T>(text: string, params: SqlParam[] = []): Promise<QueryResult<T>> {
      const res = await client.query(text, params as any[]);
      const rows = (Array.isArray(res) ? res : (res.rows ?? [])) as T[];
      return { rows, rowCount: rows.length };
    },
    async exec(sql: string): Promise<void> {
      await client.exec(sql);
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      return (await (client as any).transaction(async (txClient: any) => fn(wrap(txClient)))) as T;
    },
    async close(): Promise<void> {
      await (pg as any).close?.();
    },
  });
  return wrap(pg as any);
}

async function createPgAdapter(connectionString: string): Promise<Db> {
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    ssl: process.env.DATABASE_SSL === "disable" ? false : process.env.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
  });
  type Queryable = { query: (s: string, p?: any[]) => Promise<{ rows: unknown[]; rowCount: number | null }> };
  const wrap = (client: Queryable): Db => ({
    dialect: "pg",
    async query<T>(text: string, params: SqlParam[] = []): Promise<QueryResult<T>> {
      const res = await client.query(text, params as any[]);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    },
    async exec(sql: string): Promise<void> {
      await client.query(sql);
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const result = await fn(wrap(c));
        await c.query("COMMIT");
        return result;
      } catch (err) {
        await c.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        c.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  });
  return wrap(pool);
}

async function buildDb(): Promise<Db> {
  if (process.env.DATABASE_URL) {
    const db = await createPgAdapter(process.env.DATABASE_URL);
    if (process.env.AUTO_MIGRATE !== "0" && process.env.APP_ENV !== "production" && process.env.APP_ENV !== "staging") {
      const { migrate } = await import("./migrate");
      await migrate(db);
    }
    return db;
  }
  const dataDir = process.env.LOCAL_DATA_DIR ?? "./data";
  const memory = process.env.DB_MEMORY === "1";
  const db = await createPgliteAdapter(path.resolve(process.cwd(), dataDir), memory);
  if (process.env.AUTO_MIGRATE !== "0") {
    const { migrate } = await import("./migrate");
    await migrate(db);
  }
  return db;
}

export async function getDb(): Promise<Db> {
  if (state.db) return state.db;
  if (!state.dbPromise) {
    state.dbPromise = buildDb().then((db) => {
      state.db = db;
      return db;
    });
  }
  return state.dbPromise;
}

/** Зөвхөн тестүүдэд: тусгаарлагдсан DB (memory PGlite) суулгана. */
export async function __setTestDb(): Promise<Db> {
  process.env.DB_MEMORY = "1";
  process.env.AUTO_MIGRATE = "0";
  const db = await createPgliteAdapter("memory://", true);
  state.db = db;
  state.dbPromise = Promise.resolve(db);
  const { migrate } = await import("./migrate");
  await migrate(db);
  return db;
}

export async function __resetDbForTests(): Promise<void> {
  if (state.db && state.db.dialect === "pglite") {
    await state.db.close().catch(() => undefined);
  }
  state.db = undefined;
  state.dbPromise = undefined;
}

export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; message?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505" || /duplicate key value/i.test(e?.message ?? "");
}

export async function withTransaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  const db = await getDb();
  return db.transaction(fn);
}
