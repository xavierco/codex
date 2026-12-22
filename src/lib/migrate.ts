// Sin imports relativos en tiempo de ejecución: también lo usa scripts/restore.mjs directamente con Node.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Query } from "./db";

export function migrationNames(folder: string): string[] {
  return readdirSync(folder).filter((f) => f.endsWith(".sql")).sort();
}

export async function runMigrations(exec: (sql: string) => Promise<void>, query: Query, folder: string) {
  await exec("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const applied = new Set((await query<{ name: string }>("select name from schema_migrations")).map((r) => r.name));
  for (const name of migrationNames(folder)) {
    if (applied.has(name)) continue;
    await exec(`begin;\n${readFileSync(path.join(folder, name), "utf8")}\ncommit;`);
    await query("insert into schema_migrations (name) values ($1)", [name]);
  }
}
