import { fail } from "../http.js";
import { hasTraffic, streetPath, trafficEta } from "../routing.js";
import { km } from "../util.js";

// Chegada prevista com o trânsito de agora (Mapbox driving-traffic), calculada no servidor.
// Sem MAPBOX_TOKEN responde { eta: null } e o site segue com a estimativa em linha reta.

// Cache curto por viagem/posição/destino: vários passageiros olhando o mesmo ônibus geram uma consulta só.
const TTL = 25000;
const cache = new Map();
const pathTried = new Set();

// Mesma regra do site: ponto mais próximo, ou o seguinte se o ônibus já estiver entre os dois.
export function nextStopIndex(p, st) {
  if (!st.length) return -1;
  let k = 0;
  st.forEach((s, i) => {
    if (km(p, s) < km(p, st[k])) k = i;
  });
  if (k < st.length - 1 && km(p, st[k + 1]) < km(st[k], st[k + 1])) return k + 1;
  return km(p, st[k]) < 0.15 && k < st.length - 1 ? k + 1 : k;
}

export async function eta({ sql, trip: t, now }, env = process.env, fetchImpl = globalThis.fetch) {
  if (!hasTraffic(env)) return [200, { eta: null }];
  if (t.ended_at) fail(409, "Viagem encerrada");
  const p = t.position;
  if (!p || now - Number(p.measuredAt) > 180000) return [200, { eta: null }];
  const [r] = await sql`SELECT id,stops,path FROM rf_routes WHERE id=${t.route_id}`;
  const stops = Array.isArray(r?.stops) ? r.stops : [];

  // Rota antiga sem traçado pelas ruas: traça uma vez e guarda (exige a migração 003).
  if (r && !r.path && stops.length > 1 && !pathTried.has(r.id)) {
    pathTried.add(r.id);
    const path = await streetPath(stops, env, fetchImpl);
    try {
      if (path) await sql`UPDATE rf_routes SET path=${JSON.stringify(path)}::jsonb WHERE id=${r.id}`;
    } catch {
      // Sem a migração 003 a coluna não existe; a chegada é calculada assim mesmo.
    }
  }

  // Só a posição do ônibus e os pontos da linha vão ao Mapbox; nada do passageiro.
  const from = { lat: Number(p.lat), lng: Number(p.lng) };
  const next = nextStopIndex(from, stops);
  if (next < 0) return [200, { eta: null }];

  const key = [t.id, p.measuredAt, next].join(":");
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL) return [200, { eta: hit.eta }];

  const res = await trafficEta(from, stops.slice(next), env, fetchImpl);
  const out = res
    ? { measuredAt: p.measuredAt, computedAt: now, from: next, stops: res.seconds, typical: res.typical, path: res.path }
    : null;
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: now, eta: out });
  return [200, { eta: out }];
}

export const _resetEtaCache = () => {
  cache.clear();
  pathTried.clear();
};
