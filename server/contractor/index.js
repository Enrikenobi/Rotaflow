import { createHandler, fail } from "../http.js";
import { mapConfig } from "../routing.js";
import { allow, bearer, checkPassword, clean, clientIp, email, hash, hashPassword, isEmail, isId, isPassword, newId, VERSION } from "../util.js";

async function login({ sql, req, body: b }) {
  const e = email(b.email);
  if (!isEmail(e)) fail(400, "Email inválido");
  // Antes só havia limite por email; agora também por IP, como no portal principal.
  if (!(await allow(sql, "client:" + e, 12)) || !(await allow(sql, "client-ip:" + clientIp(req), 40)))
    fail(429, "Muitas tentativas");
  const rows = await sql`SELECT * FROM rf_client_users WHERE email=${e} AND active=true`;
  if (!rows.length || !checkPassword(b.password, rows[0].password_hash, { strict: true }))
    fail(401, "Email ou senha inválidos");
  const t = newId();
  await sql`INSERT INTO rf_client_sessions(token_hash,user_id,expires_at) VALUES(${hash(t)},${rows[0].id},now()+interval '12 hours')`;
  return [200, { token: t }];
}

function token(req) {
  const t = bearer(req);
  if (!isId(t)) fail(401, "Entre na sua conta");
  return t;
}

async function clientUser(sql, t) {
  const us = await sql`SELECT u.id,u.name,u.client_id,c.name AS client,o.name AS provider FROM rf_client_sessions s JOIN rf_client_users u ON u.id=s.user_id JOIN rf_clients c ON c.id=u.client_id JOIN rf_orgs o ON o.id=c.org_id WHERE s.token_hash=${hash(t)} AND s.expires_at>now() AND u.active=true`;
  if (!us.length) fail(401, "Sessão expirada");
  return us[0];
}

async function logout({ sql, req }) {
  const t = token(req);
  await clientUser(sql, t);
  await sql`DELETE FROM rf_client_sessions WHERE token_hash=${hash(t)}`;
  return [200, { ok: true }];
}

// Dados da contratante: só rotas atribuídas a ela, últimos 30 dias.
async function data({ sql, req }) {
  const u = await clientUser(sql, token(req));
  const [routes, trips, incidents] = await sql.transaction([
    sql`SELECT r.id,r.name,r.shift,r.stops FROM rf_client_routes cr JOIN rf_routes r ON r.id=cr.route_id WHERE cr.client_id=${u.client_id} ORDER BY r.name`,
    sql`SELECT t.id,t.started_at,t.ended_at,t.position,t.distance_km,r.name AS route,r.stops,v.code AS vehicle,(SELECT count(*)::int FROM rf_checkins c WHERE c.trip_id=t.id) AS passengers FROM rf_client_routes cr JOIN rf_trips t ON t.route_id=cr.route_id JOIN rf_routes r ON r.id=t.route_id JOIN rf_vehicles v ON v.id=t.vehicle_id WHERE cr.client_id=${u.client_id} AND t.started_at>now()-interval '30 days' ORDER BY t.started_at DESC LIMIT 200`,
    sql`SELECT i.id,i.category,i.status,i.created_at,r.name AS route FROM rf_client_routes cr JOIN rf_trips t ON t.route_id=cr.route_id JOIN rf_incidents i ON i.trip_id=t.id JOIN rf_routes r ON r.id=t.route_id WHERE cr.client_id=${u.client_id} AND i.created_at>now()-interval '30 days' ORDER BY i.created_at DESC LIMIT 100`,
  ]);
  return [200, { user: u, routes, trips, incidents }];
}

// Ações da transportadora (administrador do portal principal) sobre suas contratantes.
async function carrierAdmin(sql, req) {
  const admins = await sql`SELECT u.id,u.org_id FROM rf_sessions s JOIN rf_users u ON u.id=s.user_id WHERE s.token_hash=${hash(token(req))} AND s.expires_at>now() AND u.active=true AND u.role='admin'`;
  if (!admins.length) fail(403, "Acesso da transportadora necessário");
  return admins[0];
}

async function list({ sql, req }) {
  const { org_id: org } = await carrierAdmin(sql, req);
  const clients = await sql`SELECT c.id,c.name,COALESCE((SELECT string_agg(u.email,', ') FROM rf_client_users u WHERE u.client_id=c.id),'') AS email,COALESCE((SELECT jsonb_agg(cr.route_id) FROM rf_client_routes cr WHERE cr.client_id=c.id),'[]'::jsonb) AS routes FROM rf_clients c WHERE c.org_id=${org} ORDER BY c.name`;
  return [200, { clients }];
}

async function ownedRoutes(sql, org, routes) {
  const ids = Array.isArray(routes) ? [...new Set(routes.filter(isId))].slice(0, 100) : [];
  const rr = await sql`SELECT id FROM rf_routes WHERE org_id=${org} AND id=ANY(${ids}::text[])`;
  if (rr.length !== ids.length) fail(400, "Rota não autorizada");
  return ids;
}

async function create({ sql, req, body: b }) {
  const { org_id: org } = await carrierAdmin(sql, req);
  const ids = await ownedRoutes(sql, org, b.routes);
  const n = clean(b.name, 100);
  const un = clean(b.user, 80);
  const e = email(b.email);
  if (!n || !un || !isEmail(e) || !isPassword(b.password)) fail(400, "Preencha dados e senha de 10+ caracteres");
  const cid = newId();
  const uid = newId();
  await sql.transaction([
    sql`INSERT INTO rf_clients(id,org_id,name) VALUES(${cid},${org},${n})`,
    sql`INSERT INTO rf_client_users(id,client_id,name,email,password_hash) VALUES(${uid},${cid},${un},${e},${hashPassword(b.password)})`,
    ...ids.map((r) => sql`INSERT INTO rf_client_routes(client_id,route_id) VALUES(${cid},${r})`),
  ]);
  return [201, { ok: true }];
}

async function assign({ sql, req, body: b }) {
  const { org_id: org } = await carrierAdmin(sql, req);
  const ids = await ownedRoutes(sql, org, b.routes);
  if (!isId(b.id)) fail(404, "Cliente não encontrado");
  const own = await sql`SELECT id FROM rf_clients WHERE id=${b.id} AND org_id=${org}`;
  if (!own.length) fail(404, "Cliente não encontrado");
  await sql.transaction([
    sql`DELETE FROM rf_client_routes WHERE client_id=${b.id}`,
    ...ids.map((r) => sql`INSERT INTO rf_client_routes(client_id,route_id) VALUES(${b.id},${r})`),
  ]);
  return [200, { ok: true }];
}

export default createHandler({
  tag: "Igarape client",
  requiredEnv: ["DATABASE_URL"],
  health: async (sql) => {
    await sql`SELECT 1 FROM rf_clients LIMIT 1`;
    return { ready: true, version: VERSION, map: mapConfig() };
  },
  actions: { login, logout, data, list, create, assign },
  fallback: async () => fail(400, "Ação inválida"),
  duplicate: "Email já cadastrado",
});
