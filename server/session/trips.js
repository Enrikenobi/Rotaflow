import { fail } from "../http.js";
import { clean, hash, isId, km, newId } from "../util.js";
import { audit } from "./admin.js";

export async function share({ sql, body: b }) {
  if (!isId(b.share)) fail(400, "Link inválido");
  const r = await sql`SELECT t.id,t.position,t.started_at,t.distance_km,r.name AS route,r.stops,v.code AS vehicle FROM rf_trips t JOIN rf_routes r ON r.id=t.route_id JOIN rf_vehicles v ON v.id=t.vehicle_id WHERE t.share_hash=${hash(b.share)} AND t.ended_at IS NULL AND t.started_at>now()-interval '12 hours'`;
  if (!r.length) fail(404, "Viagem encerrada, expirada ou inválida");
  return [200, { trip: r[0] }];
}

export async function start({ sql, user: u, body: b }) {
  if (!["admin", "driver"].includes(u.role) || b.consent !== true)
    fail(403, "Motorista autorizado e consentimento necessários");
  if (!isId(b.vehicle) || !isId(b.route)) fail(400, "Rota ou veículo inválido");
  const [v, r] = await sql.transaction([
    sql`SELECT id FROM rf_vehicles WHERE id=${b.vehicle} AND org_id=${u.org_id}`,
    sql`SELECT id FROM rf_routes WHERE id=${b.route} AND org_id=${u.org_id}`,
  ]);
  if (!v.length || !r.length) fail(400, "Rota ou veículo inválido");
  const code = newId();
  const tid = newId();
  await sql`INSERT INTO rf_trips(id,org_id,driver_id,vehicle_id,route_id,share_hash) VALUES(${tid},${u.org_id},${u.id},${b.vehicle},${b.route},${hash(code)})`;
  await audit(sql, u, "Viagem iniciada");
  return [201, { id: tid, share: code }];
}

// Ações sobre uma viagem existente: recebem `trip` já carregada e verificada na organização.
export async function loadTrip(sql, u, tripId) {
  if (!isId(tripId)) fail(400, "Viagem inválida");
  const tr = await sql`SELECT * FROM rf_trips WHERE id=${tripId} AND org_id=${u.org_id}`;
  if (!tr.length) fail(404, "Viagem não encontrada");
  return tr[0];
}

const canManage = (t, u) => t.driver_id === u.id || u.role === "admin";

export async function shareRotate({ sql, user: u, trip: t }) {
  if (!canManage(t, u)) fail(403, "Sem acesso");
  if (t.ended_at) fail(409, "Viagem encerrada");
  const code = newId();
  await sql`UPDATE rf_trips SET share_hash=${hash(code)} WHERE id=${t.id} AND ended_at IS NULL`;
  return [200, { share: code }];
}

export async function points({ sql, user: u, trip: t }) {
  if (!canManage(t, u)) fail(403, "Sem acesso");
  const rows = await sql`SELECT position FROM rf_points WHERE trip_id=${t.id} ORDER BY measured_at DESC LIMIT 5000`;
  return [200, { points: rows.reverse().map((r) => r.position) }];
}

export async function end({ sql, user: u, trip: t }) {
  if (!canManage(t, u)) fail(403, "Sem acesso");
  await sql`UPDATE rf_trips SET ended_at=COALESCE(ended_at,now()) WHERE id=${t.id}`;
  await audit(sql, u, "Viagem encerrada");
  return [200, { ok: true }];
}

const MAX_SPEED_KMH = 160;

// Filtra e ordena pontos de GPS válidos recebidos do motorista.
export function acceptPoints(raw, prev, now) {
  const ok = (p) =>
    p &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    Number.isFinite(p.accuracy) &&
    p.accuracy >= 0 &&
    p.accuracy <= 150 &&
    Number.isSafeInteger(p.measuredAt) &&
    p.measuredAt > now - 7200000 &&
    p.measuredAt < now + 120000;
  return (Array.isArray(raw) ? raw.slice(0, 120).filter(ok) : [])
    .sort((x, y) => x.measuredAt - y.measuredAt)
    .filter((p) => !prev || p.measuredAt > prev.measuredAt)
    .filter((p, i, arr) => i === 0 || p.measuredAt > arr[i - 1].measuredAt);
}

// Soma a distância ignorando saltos impossíveis e ruído dentro da precisão do GPS.
export function addDistance(prev, list, now) {
  let d = 0;
  for (const p of list) {
    p.speed = Number.isFinite(p.speed) && p.speed >= 0 ? p.speed : null;
    p.receivedAt = now;
    if (prev) {
      const x = km(prev, p);
      const dt = (p.measuredAt - prev.measuredAt) / 3600000;
      if (dt > 0 && x / dt < MAX_SPEED_KMH && x > Math.max(prev.accuracy, p.accuracy) / 2000) d += x;
    }
    prev = p;
  }
  return d;
}

export async function position({ sql, user: u, trip: t, body: b, now }) {
  if (t.driver_id !== u.id || t.ended_at) fail(403, "Viagem não autorizada ou encerrada");
  const prev = t.position;
  const list = acceptPoints(b.points, prev, now);
  if (!list.length) return [200, { accepted: 0, position: prev }];
  const d = addDistance(prev, list, now);
  const last = list.at(-1);
  const result = await sql`WITH changed AS (UPDATE rf_trips SET position=${JSON.stringify(last)}::jsonb,distance_km=distance_km+${d},point_count=point_count+${list.length} WHERE id=${t.id} AND ended_at IS NULL AND COALESCE((position->>'measuredAt')::bigint,0)=${Number(prev?.measuredAt || 0)} RETURNING id), ins AS (INSERT INTO rf_points(trip_id,measured_at,position) SELECT changed.id,(p->>'measuredAt')::bigint,p FROM changed CROSS JOIN jsonb_array_elements(${JSON.stringify(list)}::jsonb) p ON CONFLICT DO NOTHING RETURNING 1) SELECT count(*)::int AS n FROM ins`;
  if (!result[0].n) fail(409, "Atualização concorrente; tente novamente");
  return [200, { accepted: result[0].n, position: last, distance_km: Number(t.distance_km) + d }];
}

export async function checkin({ sql, user: u, trip: t }) {
  if (t.ended_at || u.role !== "passenger") fail(403, "Viagem ativa e conta de passageiro necessárias");
  await sql`INSERT INTO rf_checkins(trip_id,user_id) VALUES(${t.id},${u.id}) ON CONFLICT DO NOTHING`;
  return [200, { ok: true }];
}

export async function incident({ sql, user: u, trip: t, body: b }) {
  const desc = clean(b.description, 500);
  const cat = clean(b.category, 50);
  if (!desc || !cat || (!canManage(t, u) && u.role !== "passenger")) fail(400, "Descreva a ocorrência");
  await sql`INSERT INTO rf_incidents(id,org_id,trip_id,reporter_id,category,description) VALUES(${newId()},${u.org_id},${t.id},${u.id},${cat},${desc})`;
  return [201, { ok: true }];
}
