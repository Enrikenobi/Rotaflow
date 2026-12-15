import { fail } from "../http.js";
import { allow, bearer, checkPassword, clean, clientIp, email, hash, hashPassword, isEmail, isId, isPassword, newId, same } from "../util.js";

async function startSession(sql, userId) {
  const token = newId();
  await sql`INSERT INTO rf_sessions(token_hash,user_id,expires_at) VALUES(${hash(token)},${userId},now()+interval '12 hours')`;
  return { token };
}

async function guard(sql, req, e) {
  if (!isEmail(e)) fail(400, "Email inválido");
  if (!(await allow(sql, "auth:" + clientIp(req), 40)) || !(await allow(sql, "email:" + e, 12)))
    fail(429, "Muitas tentativas");
}

// Cria a transportadora e seu primeiro administrador (exige ROTAFLOW_CREATE_KEY).
export async function setup({ sql, req, body: b }) {
  const e = email(b.email);
  await guard(sql, req, e);
  const name = clean(b.name, 80);
  const orgName = clean(b.org, 100);
  if (!same(b.key || "", process.env.ROTAFLOW_CREATE_KEY) || !isPassword(b.password) || !name || !orgName)
    fail(400, "Verifique chave, empresa, nome e senha (10+ caracteres)");
  const org = newId();
  const uid = newId();
  await sql.transaction([
    sql`INSERT INTO rf_orgs(id,name) VALUES(${org},${orgName})`,
    sql`INSERT INTO rf_users(id,org_id,email,name,role,password_hash) VALUES(${uid},${org},${e},${name},'admin',${hashPassword(b.password)})`,
  ]);
  return [201, await startSession(sql, uid)];
}

export async function login({ sql, req, body: b }) {
  const e = email(b.email);
  await guard(sql, req, e);
  const r = await sql`SELECT * FROM rf_users WHERE email=${e} AND active=true`;
  if (!r.length || !checkPassword(b.password, r[0].password_hash)) fail(401, "Email ou senha inválidos");
  return [200, await startSession(sql, r[0].id)];
}

// Usuário da sessão atual, ou erro 401.
export async function currentUser(sql, req) {
  const tok = bearer(req);
  if (!isId(tok)) fail(401, "Entre na sua conta");
  const us = await sql`SELECT u.id,u.org_id,u.name,u.email,u.role,o.name AS org FROM rf_sessions s JOIN rf_users u ON u.id=s.user_id JOIN rf_orgs o ON o.id=u.org_id WHERE s.token_hash=${hash(tok)} AND s.expires_at>now() AND u.active=true`;
  if (!us.length) fail(401, "Sessão expirada");
  return { user: us[0], token: tok };
}

export async function logout({ sql, token }) {
  await sql`DELETE FROM rf_sessions WHERE token_hash=${hash(token)}`;
  return [200, { ok: true }];
}
