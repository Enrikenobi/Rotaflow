// Uso: DATABASE_URL=... npm run migrate
import { Pool } from "@neondatabase/serverless";
import { migrate } from "../server/migrate.js";

if (!process.env.DATABASE_URL) {
  console.error("Defina DATABASE_URL");
  process.exit(1);
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  const db = { query: (t, p) => client.query(t, p), exec: (t) => client.query(t) };
  const applied = await migrate(db, console.log);
  console.log(applied.length ? `${applied.length} migração(ões) aplicada(s)` : "Banco já atualizado");
} finally {
  client.release();
  await pool.end();
}
