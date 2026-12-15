import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export const MIGRATIONS_DIR = new URL("../database/migrations/", import.meta.url);

/**
 * Aplica, em ordem, as migrações de database/migrations ainda não registradas em rf_migrations.
 * `db` precisa de query(text, params) e exec(text) (multi-instrução); cada arquivo roda em transação.
 */
export async function migrate(db, log = () => {}) {
  await db.exec("CREATE TABLE IF NOT EXISTS rf_migrations(name text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
  const done = new Set((await db.query("SELECT name FROM rf_migrations")).rows.map((r) => r.name));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  const applied = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const text = await readFile(join(MIGRATIONS_DIR.pathname, f), "utf8");
    await db.exec("BEGIN");
    try {
      await db.exec(text);
      await db.query("INSERT INTO rf_migrations(name) VALUES($1)", [f]);
      await db.exec("COMMIT");
    } catch (e) {
      await db.exec("ROLLBACK");
      throw new Error(`Migração ${f} falhou: ${e.message}`);
    }
    applied.push(f);
    log(`aplicada ${f}`);
  }
  return applied;
}
