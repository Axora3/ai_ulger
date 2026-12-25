import fs from "node:fs";
import path from "node:path";
import type { Db } from "./db";

export function migrationFiles(): { version: string; sql: string; file: string }[] {
  const dir = path.join(process.cwd(), "supabase", "migrations");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ version: f.replace(/\.sql$/, ""), sql: fs.readFileSync(path.join(dir, f), "utf8"), file: f }));
}

export async function migrate(db: Db): Promise<{ applied: string[]; skipped: string[] }> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());`);
  const done = new Set((await db.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
  const applied: string[] = [];
  const skipped: string[] = [];
  for (const m of migrationFiles()) {
    if (done.has(m.version)) {
      skipped.push(m.version);
      continue;
    }
    await db.transaction(async (tx) => {
      await tx.exec(m.sql);
      await tx.query("INSERT INTO schema_migrations(version) VALUES ($1)", [m.version]);
    });
    applied.push(m.version);
  }
  return { applied, skipped };
}
