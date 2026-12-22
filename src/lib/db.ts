import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runMigrations } from "./migrate";

export type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

type Database = {
  query: Query;
  transaction: <R>(fn: (query: Query) => Promise<R>) => Promise<R>;
  close: () => Promise<void>;
};

const holder = globalThis as unknown as { __odontoDb?: Promise<Database> };

async function openPostgres(url: string): Promise<{ db: Database; exec: (s: string) => Promise<void> }> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url });
  const db: Database = {
    query: async <T>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[],
    transaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn(async <T>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as T[]);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
  return { db, exec: async (s) => void (await pool.query(s)) };
}

async function openPglite(dir: string | undefined): Promise<{ db: Database; exec: (s: string) => Promise<void> }> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) {
    mkdirSync(dir, { recursive: true });
    // Los programas de la carpeta scripts/ lo consultan para no abrir la base mientras la app la usa.
    writeFileSync(`${dir}.pid`, String(process.pid));
  }
  const lite = await PGlite.create(dir);
  const db: Database = {
    query: async <T>(text: string, params: unknown[] = []) => (await lite.query<T>(text, params)).rows,
    transaction: (fn) =>
      lite.transaction(async (tx) => fn(async <T>(text: string, params: unknown[] = []) => (await tx.query<T>(text, params)).rows)) as Promise<never>,
    close: () => lite.close(),
  };
  return { db, exec: async (s) => void (await lite.exec(s)) };
}

async function open(): Promise<Database> {
  const url = process.env.DATABASE_URL;
  // PGlite en memoria cuando DATA_DIR es "memory" (pruebas).
  const dataDir = process.env.DATA_DIR || "data/pg";
  const { db, exec } = url
    ? await openPostgres(url)
    : await openPglite(dataDir === "memory" ? undefined : path.resolve(/*turbopackIgnore: true*/ process.cwd(), dataDir));

  await runMigrations(exec, db.query, path.resolve(process.cwd(), "migrations"));
  return db;
}

export function getDb(): Promise<Database> {
  holder.__odontoDb ??= open()
    .then(async (db) => {
      if (process.env.DEMO_MODE === "1") {
        const { seedDemo } = await import("./demo");
        await seedDemo(db.query, db.transaction);
      }
      return db;
    })
    .catch((error) => {
      holder.__odontoDb = undefined;
      throw error;
    });
  return holder.__odontoDb;
}

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await getDb()).query<T>(text, params);
}

export async function transaction<R>(fn: (query: Query) => Promise<R>): Promise<R> {
  return (await getDb()).transaction(fn);
}

export async function closeDb(): Promise<void> {
  if (!holder.__odontoDb) return;
  await (await holder.__odontoDb).close();
  holder.__odontoDb = undefined;
}
