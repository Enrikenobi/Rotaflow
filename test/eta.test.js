import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import session from "../server/session/index.js";
import { _resetEtaCache } from "../server/session/eta.js";
import { mapConfig, streetPath, trafficEta } from "../server/routing.js";
import { call, freshDb } from "./helpers.js";

const S = (body, token) => call(session, { body, token });
const KEY = "chave-de-teste-bem-longa";
const realFetch = globalThis.fetch;

// Resposta no formato da Directions API do Mapbox: [lng,lat] e um trecho (leg) por par de pontos.
function fakeMapbox(calls) {
  return async (url, opts) => {
    calls.push({ url, opts });
    const pts = decodeURIComponent(url.split("/").pop().split("?")[0]).split(";").map((c) => c.split(",").map(Number));
    return {
      ok: true,
      json: async () => ({
        routes: [{ geometry: { coordinates: pts }, legs: pts.slice(1).map(() => ({ duration: 120, duration_typical: 90 })) }],
      }),
    };
  };
}

async function scenario() {
  const admin = (await S({ action: "setup", key: KEY, email: "a@e.com", password: "senha-forte-1", name: "Ana", org: "T" })).body.token;
  await S({ action: "vehicle", code: "FR-12", capacity: 44 }, admin);
  await S({ action: "user", name: "Bia", email: "bia@e.com", password: "senha-forte-2", role: "driver" }, admin);
  await S({ action: "user", name: "Caio", email: "caio@e.com", password: "senha-forte-3", role: "passenger" }, admin);
  const stops = [{ name: "A", lat: -3.07, lng: -60 }, { name: "B", lat: -3.08, lng: -59.99 }, { name: "C", lat: -3.1, lng: -59.97 }];
  await S({ action: "route", name: "R", stops }, admin);
  const d = (await S({ action: "data" }, admin)).body;
  const login = async (email, password) => (await S({ action: "login", email, password })).body.token;
  const driver = await login("bia@e.com", "senha-forte-2");
  const passenger = await login("caio@e.com", "senha-forte-3");
  const trip = (await S({ action: "start", vehicle: d.vehicles[0].id, route: d.routes[0].id, consent: true }, driver)).body.id;
  await S({ action: "position", trip, points: [{ lat: -3.071, lng: -59.999, accuracy: 8, measuredAt: Date.now() - 1000 }] }, driver);
  return { admin, driver, passenger, trip, route: d.routes[0].id };
}

describe("chegada com trânsito", () => {
  beforeEach(async () => {
    await freshDb();
    _resetEtaCache();
    delete process.env.MAPBOX_TOKEN;
    delete process.env.MAPBOX_REFERER;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.MAPBOX_TOKEN;
  });

  test("sem token responde eta nulo e não chama o Mapbox", async () => {
    const { passenger, trip } = await scenario();
    let called = false;
    globalThis.fetch = async () => (called = true);
    const r = await S({ action: "eta", trip }, passenger);
    assert.equal(r.status, 200);
    assert.equal(r.body.eta, null);
    assert.equal(called, false);
  });

  test("com token soma os trechos até cada ponto e traça a rota antiga uma vez", async () => {
    const { passenger, trip, admin } = await scenario();
    process.env.MAPBOX_TOKEN = "pk.teste";
    process.env.MAPBOX_REFERER = "https://igarape.exemplo/";
    const calls = [];
    globalThis.fetch = fakeMapbox(calls);
    const r = await S({ action: "eta", trip }, passenger);
    assert.equal(r.status, 200);
    // Ônibus perto de A, já entre A e B: próximo ponto é B (índice 1), depois C.
    assert.equal(r.body.eta.from, 1);
    assert.deepEqual(r.body.eta.stops, [120, 240]);
    assert.deepEqual(r.body.eta.typical, [90, 180]);
    assert.ok(r.body.eta.path.length >= 2);
    const traffic = calls.filter((c) => c.url.includes("/driving-traffic/"));
    assert.equal(traffic.length, 1);
    assert.equal(traffic[0].opts.headers.Referer, "https://igarape.exemplo/");
    // A rota foi salva sem traçado (sem chave na hora); agora ganhou o caminho pelas ruas.
    const routes = (await S({ action: "data" }, admin)).body.routes;
    assert.ok(Array.isArray(routes[0].path) && routes[0].path.length >= 3);
    // Segunda consulta igual usa o cache.
    await S({ action: "eta", trip }, passenger);
    assert.equal(calls.filter((c) => c.url.includes("/driving-traffic/")).length, 1);
  });

  test("destino pela localização do passageiro e destino longe demais", async () => {
    const { passenger, trip } = await scenario();
    process.env.MAPBOX_TOKEN = "pk.teste";
    globalThis.fetch = fakeMapbox([]);
    const near = await S({ action: "eta", trip, to: { lat: -3.09, lng: -59.98 } }, passenger);
    assert.equal(near.body.eta.to, 120);
    const far = await S({ action: "eta", trip, to: { lat: -23.5, lng: -46.6 } }, passenger);
    assert.equal(far.body.eta, null);
    assert.equal((await S({ action: "eta", trip, to: { lat: "x" } }, passenger)).status, 400);
  });

  test("falha do Mapbox não quebra a tela", async () => {
    const { passenger, trip } = await scenario();
    process.env.MAPBOX_TOKEN = "pk.teste";
    globalThis.fetch = async () => ({ ok: false });
    const r = await S({ action: "eta", trip }, passenger);
    assert.equal(r.status, 200);
    assert.equal(r.body.eta, null);
  });
});

describe("configuração do mapa", () => {
  test("sem nada usa o OpenStreetMap do site", () => assert.equal(mapConfig({}), null));
  test("MAP_TILE_URL tem prioridade", () => assert.equal(mapConfig({ MAP_TILE_URL: "https://x/{z}/{x}/{y}.png", MAPBOX_TOKEN: "pk.a" }).tiles, "https://x/{z}/{x}/{y}.png"));
  test("Mapbox com tiles claros e escuros", () => {
    const c = mapConfig({ MAPBOX_TOKEN: "pk.a" });
    assert.match(c.tiles, /light-v11\/tiles\/512\/\{z\}\/\{x\}\/\{y\}@2x\?access_token=pk\.a$/);
    assert.match(c.tilesDark, /dark-v11/);
    assert.equal(c.zoomOffset, -1);
    assert.equal(c.traffic, true);
  });
  test("traçado com Mapbox emenda trechos acima de 25 pontos", async () => {
    const stops = Array.from({ length: 30 }, (_, i) => ({ lat: -3 - i / 100, lng: -60 }));
    const calls = [];
    const path = await streetPath(stops, { MAPBOX_TOKEN: "pk.a" }, fakeMapbox(calls));
    assert.equal(calls.length, 2);
    assert.equal(path.length, 30);
  });
  test("trafficEta sem token não chama nada", async () => {
    assert.equal(await trafficEta({ lat: 0, lng: 0 }, [{ lat: 1, lng: 1 }], {}, () => assert.fail()), null);
  });
});
