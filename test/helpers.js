import { PGlite } from "@electric-sql/pglite";
import { setSql } from "../server/db.js";
import { migrate } from "../server/migrate.js";

// Cliente compatível com o `sql` do Neon (template + transaction), sobre Postgres em memória.
export function neonLike(db) {
  const build = (strings, values) => {
    let text = strings[0];
    values.forEach((v, i) => (text += "$" + (i + 1) + strings[i + 1]));
    return { text, values };
  };
  const run = (q, conn = db) => conn.query(q.text, q.values).then((r) => r.rows);
  const sql = (strings, ...values) => {
    const q = build(strings, values);
    return { ...q, then: (ok, err) => run(q).then(ok, err) };
  };
  sql.transaction = (queries) => db.transaction(async (tx) => {
    const out = [];
    for (const q of queries) out.push(await run(q, tx));
    return out;
  });
  return sql;
}

export async function freshDb() {
  const db = new PGlite();
  await migrate({ query: (t, p) => db.query(t, p), exec: (t) => db.exec(t) });
  const sql = neonLike(db);
  setSql(sql);
  process.env.DATABASE_URL = "postgres://teste";
  process.env.ROTAFLOW_CREATE_KEY = "chave-de-teste-bem-longa";
  return { db, sql };
}

// Chama um handler da Vercel como a plataforma faria.
export async function call(handler, { method = "POST", body, token, headers = {} } = {}) {
  const req = {
    method,
    headers: { "x-real-ip": "10.0.0.1", ...headers, ...(token ? { authorization: "Bearer " + token } : {}) },
    body: typeof body === "string" ? body : body,
  };
  let status = 200, json;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(d) { json = d; return this; } };
  await handler(req, res);
  return { status, body: json };
}
