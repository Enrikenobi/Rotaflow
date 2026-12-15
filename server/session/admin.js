import { fail } from "../http.js";
import { hasStreetRouting, streetPath } from "../routing.js";
import { clean, email, hashPassword, isEmail, isId, isPassword, newId } from "../util.js";

export const audit = (sql, u, action) =>
  sql`INSERT INTO rf_audit(org_id,actor_id,action) VALUES(${u.org_id},${u.id},${action})`;

export async function data({ sql, user: u }) {
  const org = u.org_id;
  const admin = u.role === "admin";
  const [vehicles, routes, people, trips, incidents] = await sql.transaction([
    sql`SELECT * FROM rf_vehicles WHERE org_id=${org} ORDER BY code`,
    sql`SELECT * FROM rf_routes WHERE org_id=${org} ORDER BY name`,
    admin
      ? sql`SELECT id,name,email,role,active FROM rf_users WHERE org_id=${org} ORDER BY name`
      : sql`SELECT id,name,role FROM rf_users WHERE id=${u.id}`,
    sql`SELECT t.id,t.driver_id,t.vehicle_id,t.route_id,t.started_at,t.ended_at,t.position,t.distance_km,t.point_count,r.name AS route,r.stops,v.code AS vehicle,(SELECT count(*)::int FROM rf_checkins c WHERE c.trip_id=t.id) AS passengers,EXISTS(SELECT 1 FROM rf_checkins c WHERE c.trip_id=t.id AND c.user_id=${u.id}) AS boarded FROM rf_trips t JOIN rf_routes r ON r.id=t.route_id JOIN rf_vehicles v ON v.id=t.vehicle_id WHERE t.org_id=${org} AND (${u.role}='admin' OR (${u.role}='driver' AND t.driver_id=${u.id}) OR (${u.role}='passenger' AND t.ended_at IS NULL)) ORDER BY t.started_at DESC LIMIT 100`,
    sql`SELECT i.id,i.trip_id,i.category,i.description,i.status,i.created_at FROM rf_incidents i WHERE i.org_id=${org} AND (${u.role}='admin' OR i.reporter_id=${u.id}) ORDER BY i.created_at DESC LIMIT 100`,
  ]);
  return [200, { user: u, vehicles, routes, people, trips, incidents }];
}

// As ações abaixo exigem perfil de administrador (verificado no roteador).
export async function vehicle({ sql, user: u, body: b }) {
  const code = clean(b.code, 40);
  const plate = clean(b.plate, 12);
  const cap = Number(b.capacity);
  if (!code || !Number.isInteger(cap) || cap < 1 || cap > 100) fail(400, "Identificação e capacidade obrigatórias");
  if (isId(b.id))
    await sql`UPDATE rf_vehicles SET code=${code},plate=${plate},capacity=${cap} WHERE id=${b.id} AND org_id=${u.org_id}`;
  else
    await sql`INSERT INTO rf_vehicles(id,org_id,code,plate,capacity) VALUES(${newId()},${u.org_id},${code},${plate},${cap})`;
  await audit(sql, u, "Veículo salvo");
  return [200, { ok: true }];
}

export async function route({ sql, user: u, body: b }) {
  const name = clean(b.name, 80);
  const shift = clean(b.shift, 40);
  const stops = Array.isArray(b.stops)
    ? b.stops.slice(0, 80).map((p) => ({ name: clean(p?.name, 80), lat: Number(p?.lat), lng: Number(p?.lng) }))
    : [];
  const bad = (p) => !p.name || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180;
  if (!name || stops.some(bad)) fail(400, "Nome ou pontos inválidos");
  const json = JSON.stringify(stops);
  // Com ORS_API_KEY ou MAPBOX_TOKEN, guarda o traçado pelas ruas (exige a migração 003). Sem chave, nada muda.
  const path = hasStreetRouting() ? JSON.stringify(await streetPath(stops)) : null;
  if (path !== null) {
    if (isId(b.id))
      await sql`UPDATE rf_routes SET name=${name},shift=${shift},stops=${json}::jsonb,path=${path}::jsonb WHERE id=${b.id} AND org_id=${u.org_id}`;
    else
      await sql`INSERT INTO rf_routes(id,org_id,name,shift,stops,path) VALUES(${newId()},${u.org_id},${name},${shift},${json}::jsonb,${path}::jsonb)`;
  } else if (isId(b.id))
    await sql`UPDATE rf_routes SET name=${name},shift=${shift},stops=${json}::jsonb WHERE id=${b.id} AND org_id=${u.org_id}`;
  else
    await sql`INSERT INTO rf_routes(id,org_id,name,shift,stops) VALUES(${newId()},${u.org_id},${name},${shift},${json}::jsonb)`;
  await audit(sql, u, "Rota salva");
  return [200, { ok: true }];
}

export async function user({ sql, user: u, body: b }) {
  const e = email(b.email);
  const name = clean(b.name, 80);
  if (!name || !isEmail(e) || !isPassword(b.password) || !["driver", "passenger", "admin"].includes(b.role))
    fail(400, "Dados inválidos; senha de 10+ caracteres");
  await sql`INSERT INTO rf_users(id,org_id,email,name,role,password_hash) VALUES(${newId()},${u.org_id},${e},${name},${b.role},${hashPassword(b.password)})`;
  await audit(sql, u, "Usuário criado");
  return [201, { ok: true }];
}

export async function userStatus({ sql, user: u, body: b }) {
  if (b.id === u.id || typeof b.active !== "boolean") fail(400, "Operação inválida");
  await sql`UPDATE rf_users SET active=${b.active} WHERE id=${b.id} AND org_id=${u.org_id}`;
  if (!b.active) await sql`DELETE FROM rf_sessions WHERE user_id=${b.id}`;
  await audit(sql, u, "Status de usuário alterado");
  return [200, { ok: true }];
}

export async function resolve({ sql, user: u, body: b }) {
  await sql`UPDATE rf_incidents SET status='Resolvida' WHERE id=${b.id} AND org_id=${u.org_id}`;
  await audit(sql, u, "Ocorrência resolvida");
  return [200, { ok: true }];
}

export async function auditLog({ sql, user: u }) {
  const rows = await sql`SELECT a.action,a.created_at,u.name FROM rf_audit a LEFT JOIN rf_users u ON u.id=a.actor_id WHERE a.org_id=${u.org_id} ORDER BY a.id DESC LIMIT 100`;
  return [200, { rows }];
}
