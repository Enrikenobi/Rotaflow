// Traçado da rota pelas ruas via OpenRouteService, só quando ORS_API_KEY estiver configurada.
// Qualquer falha devolve null: a rota é salva assim mesmo, com linhas retas entre as paradas.
const ORS_URL = "https://api.openrouteservice.org/v2/directions/driving-car/geojson";
const MAX_POINTS = 2000;

export async function streetPath(stops, env = process.env, fetchImpl = globalThis.fetch) {
  if (!env.ORS_API_KEY || stops.length < 2 || stops.length > 50) return null;
  try {
    const r = await fetchImpl(ORS_URL, {
      method: "POST",
      headers: { Authorization: env.ORS_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ coordinates: stops.map((s) => [s.lng, s.lat]) }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const coords = (await r.json())?.features?.[0]?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return null;
    const step = Math.ceil(coords.length / MAX_POINTS);
    const path = coords.filter((_, i) => i % step === 0 || i === coords.length - 1);
    return path.map(([lng, lat]) => [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]);
  } catch {
    return null;
  }
}

// Configuração do mapa para o front (sem segredos: a URL dos tiles é pública por natureza).
export const mapConfig = (env = process.env) =>
  env.MAP_TILE_URL ? { tiles: env.MAP_TILE_URL, attribution: env.MAP_ATTRIBUTION || "" } : null;
