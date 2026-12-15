// Mapa, traçado pelas ruas e chegada prevista com trânsito.
// Tudo é opcional: sem chaves, o site continua com OpenStreetMap, linhas retas e a estimativa x1,3.
//  - MAP_TILE_URL: mapa próprio de qualquer provedor (tem prioridade sobre o Mapbox).
//  - MAPBOX_TOKEN: token público (pk.) do Mapbox. Liga o mapa do Mapbox, o traçado pelas ruas
//    e a chegada com trânsito (Directions API, perfil driving-traffic), sempre chamada pelo servidor.
//  - ORS_API_KEY: OpenRouteService, usado no traçado quando configurado.
//  - GOOGLE_MAPS_KEY: chave de navegador da Maps JavaScript API; o mapa da tela passa a ser o Google.
const ORS_URL = "https://api.openrouteservice.org/v2/directions/driving-car/geojson";
const MAPBOX_DIRECTIONS = "https://api.mapbox.com/directions/v5/mapbox/";
const MAX_POINTS = 2000;
// Limite da Directions API do Mapbox por requisição (inclui a posição do ônibus).
export const MAPBOX_MAX_COORDS = 25;

const r6 = (x) => Math.round(x * 1e6) / 1e6;
const toLatLng = (coords) => {
  const step = Math.ceil(coords.length / MAX_POINTS);
  return coords.filter((_, i) => i % step === 0 || i === coords.length - 1).map(([lng, lat]) => [r6(lat), r6(lng)]);
};

// Tokens com restrição de URL no Mapbox exigem Referer. O servidor se apresenta como o site de produção.
function mapboxReferer(env) {
  if (env.MAPBOX_REFERER) return env.MAPBOX_REFERER;
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return "https://" + env.VERCEL_PROJECT_PRODUCTION_URL + "/";
  return null;
}

async function mapboxRoute(profile, points, env, fetchImpl, extra = "") {
  const token = env.MAPBOX_SERVER_TOKEN || env.MAPBOX_TOKEN;
  if (!token || points.length < 2 || points.length > MAPBOX_MAX_COORDS) return null;
  const coords = points.map((p) => r6(p.lng) + "," + r6(p.lat)).join(";");
  const url =
    MAPBOX_DIRECTIONS + profile + "/" + coords +
    "?geometries=geojson&overview=full&steps=false" + extra + "&access_token=" + encodeURIComponent(token);
  const ref = mapboxReferer(env);
  const r = await fetchImpl(url, { headers: ref ? { Referer: ref } : {}, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const route = (await r.json())?.routes?.[0];
  const coordsOut = route?.geometry?.coordinates;
  if (!route || !Array.isArray(coordsOut) || coordsOut.length < 2) return null;
  return route;
}

// Traçado da rota pelas ruas ao salvar. Qualquer falha devolve null: a rota é salva com linhas retas.
export async function streetPath(stops, env = process.env, fetchImpl = globalThis.fetch) {
  if (stops.length < 2 || stops.length > 50) return null;
  try {
    if (env.ORS_API_KEY) {
      const r = await fetchImpl(ORS_URL, {
        method: "POST",
        headers: { Authorization: env.ORS_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ coordinates: stops.map((s) => [s.lng, s.lat]) }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return null;
      const coords = (await r.json())?.features?.[0]?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return null;
      return toLatLng(coords);
    }
    if (env.MAPBOX_TOKEN || env.MAPBOX_SERVER_TOKEN) {
      // Mais de 25 pontos: traça em trechos que se emendam no ponto final de cada um.
      const out = [];
      for (let i = 0; i < stops.length - 1; i += MAPBOX_MAX_COORDS - 1) {
        const route = await mapboxRoute("driving", stops.slice(i, i + MAPBOX_MAX_COORDS), env, fetchImpl);
        if (!route) return null;
        out.push(...route.geometry.coordinates.slice(out.length ? 1 : 0));
      }
      return toLatLng(out);
    }
    return null;
  } catch {
    return null;
  }
}

export const hasStreetRouting = (env = process.env) => Boolean(env.ORS_API_KEY || env.MAPBOX_TOKEN || env.MAPBOX_SERVER_TOKEN);
export const hasTraffic = (env = process.env) => Boolean(env.MAPBOX_TOKEN || env.MAPBOX_SERVER_TOKEN);

// Tempo com trânsito de agora, da posição do ônibus passando pelos pontos em ordem.
// Devolve { seconds: [acumulado até cada ponto], typical: [...], path: [[lat,lng]...] } ou null.
export async function trafficEta(from, points, env = process.env, fetchImpl = globalThis.fetch) {
  if (!hasTraffic(env) || !from || !points.length) return null;
  try {
    const route = await mapboxRoute("driving-traffic", [from, ...points.slice(0, MAPBOX_MAX_COORDS - 1)], env, fetchImpl);
    if (!route || !Array.isArray(route.legs)) return null;
    let acc = 0,
      accTypical = 0;
    const seconds = [],
      typical = [];
    for (const leg of route.legs) {
      acc += Number(leg.duration) || 0;
      accTypical += Number(leg.duration_typical ?? leg.duration) || 0;
      seconds.push(Math.round(acc));
      typical.push(Math.round(accTypical));
    }
    return { seconds, typical, path: toLatLng(route.geometry.coordinates) };
  } catch {
    return null;
  }
}

// Configuração do mapa para o front (sem segredos: chaves de navegador são públicas por natureza).
// GOOGLE_MAPS_KEY (restrita ao site no Google Cloud) põe o Google Maps por baixo; o resto vira reserva.
export function mapConfig(env = process.env) {
  const base = tileConfig(env);
  if (env.GOOGLE_MAPS_KEY) return { ...(base || {}), provider: "google", googleKey: env.GOOGLE_MAPS_KEY, traffic: hasTraffic(env) };
  return base;
}
function tileConfig(env) {
  if (env.MAP_TILE_URL) return { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION || "", traffic: hasTraffic(env) };
  if (env.MAPBOX_TOKEN) {
    const url = (style) =>
      "https://api.mapbox.com/styles/v1/" + style + "/tiles/512/{z}/{x}/{y}@2x?access_token=" + encodeURIComponent(env.MAPBOX_TOKEN);
    return {
      provider: "mapbox",
      tiles: url(env.MAPBOX_STYLE || "mapbox/light-v11"),
      tilesDark: url(env.MAPBOX_STYLE_DARK || "mapbox/dark-v11"),
      tileSize: 512,
      zoomOffset: -1,
      attribution: '© <a href="https://www.mapbox.com/about/maps/">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      traffic: true,
    };
  }
  return hasTraffic(env) ? { traffic: true } : null;
}
