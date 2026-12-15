import { randomInt } from "node:crypto";
import { fail } from "../http.js";
import { isId, km } from "../util.js";
import { audit } from "./admin.js";

// Sem 0/O e 1/I/L, para ditar e digitar sem confusão.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const newBoardCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const normalizeCode = (x) => (typeof x === "string" ? x.toUpperCase().replace(/[^0-9A-Z]/g, "") : "");

// Distância máxima aceita entre o passageiro e o veículo no check-in por QR.
export const MAX_BOARD_DISTANCE_M = 1000;
const FRESH_POSITION_MS = 120000;

// Admin: gera (ou troca) o código de embarque impresso no veículo.
export async function boardCode({ sql, user: u, body: b }) {
  if (!isId(b.vehicle)) fail(400, "Veículo inválido");
  const code = newBoardCode();
  const r = await sql`UPDATE rf_vehicles SET board_code=${code} WHERE id=${b.vehicle} AND org_id=${u.org_id} RETURNING id`;
  if (!r.length) fail(404, "Veículo não encontrado");
  await audit(sql, u, "Código de embarque gerado");
  return [200, { code }];
}

// Passageiro: embarque lendo o QR (ou digitando o código) do veículo.
export async function qrCheckin({ sql, user: u, body: b }) {
  if (u.role !== "passenger") fail(403, "Conta de passageiro necessária");
  const code = normalizeCode(b.code);
  if (code.length !== 8) fail(400, "Código de embarque inválido");
  const trips = await sql`SELECT t.id,t.position,r.name AS route,v.code AS vehicle FROM rf_vehicles v JOIN rf_trips t ON t.vehicle_id=v.id AND t.ended_at IS NULL JOIN rf_routes r ON r.id=t.route_id WHERE v.board_code=${code} AND v.org_id=${u.org_id}`;
  if (!trips.length) fail(404, "Nenhuma viagem ativa neste veículo");
  const t = trips[0];
  let distance = null;
  const me = { lat: Number(b.lat), lng: Number(b.lng) };
  const p = t.position;
  if (Number.isFinite(me.lat) && Number.isFinite(me.lng) && p && Date.now() - p.measuredAt < FRESH_POSITION_MS) {
    distance = Math.round(km(p, me) * 1000);
    if (distance > MAX_BOARD_DISTANCE_M) fail(403, "Você parece estar longe do veículo. Chegue perto e tente de novo.");
  }
  await sql`INSERT INTO rf_checkins(trip_id,user_id,method,distance_m) VALUES(${t.id},${u.id},'qr',${distance}) ON CONFLICT(trip_id,user_id) DO UPDATE SET method='qr',distance_m=EXCLUDED.distance_m`;
  return [200, { ok: true, trip: { id: t.id, route: t.route, vehicle: t.vehicle }, distance_m: distance }];
}
