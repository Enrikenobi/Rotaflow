import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import session from "../server/session/index.js";
import { streetPath } from "../server/routing.js";
import { normalizeCode } from "../server/session/boarding.js";
import { call, freshDb } from "./helpers.js";

const S = (body, token) => call(session, { body, token });
const KEY = "chave-de-teste-bem-longa";

async function scenario() {
  const admin = (await S({ action: "setup", key: KEY, email: "a@e.com", password: "senha-forte-1", name: "Ana", org: "T" })).body.token;
  await S({ action: "vehicle", code: "FR-12", capacity: 44 }, admin);
  await S({ action: "route", name: "R", stops: [{ name: "A", lat: -3.07, lng: -60 }, { name: "B", lat: -3.1, lng: -59.97 }] }, admin);
  await S({ action: "user", name: "Bia", email: "bia@e.com", password: "senha-forte-2", role: "driver" }, admin);
  await S({ action: "user", name: "Caio", email: "caio@e.com", password: "senha-forte-3", role: "passenger" }, admin);
  const d = (await S({ action: "data" }, admin)).body;
  const login = async (email, password) => (await S({ action: "login", email, password })).body.token;
  return { admin, d, driver: await login("bia@e.com", "senha-forte-2"), passenger: await login("caio@e.com", "senha-forte-3") };
}

describe("check-in por QR", () => {
  beforeEach(freshDb);

  test("gera código, embarca perto do veículo e recusa longe", async () => {
    const { admin, d, driver, passenger } = await scenario();
    const vehicle = d.vehicles[0].id;
    assert.equal((await S({ action: "boardCode", vehicle }, driver)).status, 403);
    const { code } = (await S({ action: "boardCode", vehicle }, admin)).body;
    assert.match(code, /^[2-9A-HJKMNP-Z]{8}$/);

    assert.equal((await S({ action: "qrCheckin", code }, passenger)).status, 404);
    const trip = (await S({ action: "start", vehicle, route: d.routes[0].id, consent: true }, driver)).body.id;
    const now = Date.now();
    await S({ action: "position", trip, points: [{ lat: -3.07, lng: -60, accuracy: 8, measuredAt: now - 1000 }] }, driver);

    const far = await S({ action: "qrCheckin", code, lat: -3.2, lng: -60 }, passenger);
    assert.equal(far.status, 403);
    const typed = code.slice(0, 4).toLowerCase() + "-" + code.slice(4);
    const ok = await S({ action: "qrCheckin", code: typed, lat: -3.0705, lng: -60 }, passenger);
    assert.equal(ok.status, 200);
    assert.ok(ok.body.distance_m < 100);
    assert.equal((await S({ action: "data" }, admin)).body.trips[0].passengers, 1);
    assert.equal((await S({ action: "qrCheckin", code }, driver)).status, 403);
  });

  test("código de outra empresa não serve", async () => {
    const { admin, d, driver } = await scenario();
    const { code } = (await S({ action: "boardCode", vehicle: d.vehicles[0].id }, admin)).body;
    await S({ action: "start", vehicle: d.vehicles[0].id, route: d.routes[0].id, consent: true }, driver);
    const other = (await S({ action: "setup", key: KEY, email: "x@o.com", password: "senha-forte-9", name: "X", org: "Outra" })).body.token;
    await S({ action: "user", name: "Zé", email: "ze@o.com", password: "senha-forte-8", role: "passenger" }, other);
    const ze = (await S({ action: "login", email: "ze@o.com", password: "senha-forte-8" })).body.token;
    assert.equal((await S({ action: "qrCheckin", code }, ze)).status, 404);
    assert.equal(normalizeCode(" ab-cd 23x9 "), "ABCD23X9");
  });
});

describe("rotas pelas ruas", () => {
  const stops = [{ lat: -3.07, lng: -60 }, { lat: -3.1, lng: -59.97 }];

  test("sem chave não chama o provedor", async () => {
    let called = false;
    assert.equal(await streetPath(stops, {}, () => (called = true)), null);
    assert.equal(called, false);
  });

  test("com chave converte o GeoJSON para [lat,lng]", async () => {
    const fake = async (url, opts) => {
      assert.equal(opts.headers.Authorization, "k");
      return { ok: true, json: async () => ({ features: [{ geometry: { coordinates: [[-60, -3.07], [-59.99, -3.08], [-59.97, -3.1]] } }] }) };
    };
    assert.deepEqual(await streetPath(stops, { ORS_API_KEY: "k" }, fake), [[-3.07, -60], [-3.08, -59.99], [-3.1, -59.97]]);
  });

  test("falha do provedor não impede salvar", async () => {
    assert.equal(await streetPath(stops, { ORS_API_KEY: "k" }, async () => ({ ok: false })), null);
    assert.equal(await streetPath(stops, { ORS_API_KEY: "k" }, async () => { throw new Error("rede"); }), null);
  });

  test("rota salva com traçado quando há chave", async () => {
    await freshDb();
    const admin = (await S({ action: "setup", key: KEY, email: "a@e.com", password: "senha-forte-1", name: "Ana", org: "T" })).body.token;
    const realFetch = globalThis.fetch;
    process.env.ORS_API_KEY = "k";
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ features: [{ geometry: { coordinates: [[-60, -3.07], [-59.97, -3.1]] } }] }) });
    try {
      assert.equal((await S({ action: "route", name: "R", stops: [{ name: "A", ...stops[0] }, { name: "B", ...stops[1] }] }, admin)).status, 200);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.ORS_API_KEY;
    }
    const r = (await S({ action: "data" }, admin)).body.routes[0];
    assert.equal(r.path.length, 2);
  });
});
