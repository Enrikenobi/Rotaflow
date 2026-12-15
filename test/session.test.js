import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import session from "../server/session/index.js";
import contractor from "../server/contractor/index.js";
import { acceptPoints, addDistance } from "../server/session/trips.js";
import { cleanup } from "../server/cleanup.js";
import { call, freshDb } from "./helpers.js";

const KEY = "chave-de-teste-bem-longa";
const S = (body, token, extra) => call(session, { body, token, ...extra });
const C = (body, token) => call(contractor, { body, token });

async function setupOrg() {
  const r = await S({ action: "setup", key: KEY, email: "Admin@Empresa.com", password: "senha-forte-1", name: "Ana", org: "Transportes Rio" });
  assert.equal(r.status, 201);
  return r.body.token;
}

async function fleet(admin) {
  await S({ action: "vehicle", code: "FR-12", plate: "QXR4E21", capacity: 44 }, admin);
  await S({ action: "route", name: "Distrito", shift: "A", stops: [{ name: "Terminal", lat: -3.07, lng: -60 }, { name: "Fábrica", lat: -3.12, lng: -59.95 }] }, admin);
  await S({ action: "user", name: "Bia", email: "bia@empresa.com", password: "senha-forte-2", role: "driver" }, admin);
  await S({ action: "user", name: "Caio", email: "caio@empresa.com", password: "senha-forte-3", role: "passenger" }, admin);
  const d = (await S({ action: "data" }, admin)).body;
  return { vehicle: d.vehicles[0].id, route: d.routes[0].id };
}

const loginAs = async (email, password) => (await S({ action: "login", email, password })).body.token;

describe("portal principal", () => {
  beforeEach(freshDb);

  test("health check informa versão atual", async () => {
    const r = await call(session, { method: "GET" });
    assert.equal(r.status, 200);
    assert.equal(r.body.version, "2.7.1");
  });

  test("JSON inválido é 400, não 500", async () => {
    const r = await call(session, { body: "{nao-e-json" });
    assert.equal(r.status, 400);
  });

  test("setup exige a chave de criação", async () => {
    const r = await S({ action: "setup", key: "errada", email: "a@b.com", password: "senha-forte-1", name: "A", org: "B" });
    assert.equal(r.status, 400);
  });

  test("login com senha errada é 401 e sem token é 401", async () => {
    await setupOrg();
    assert.equal((await S({ action: "login", email: "admin@empresa.com", password: "senha-errada-x" })).status, 401);
    assert.equal((await S({ action: "data" })).status, 401);
  });

  test("motorista não acessa ações de administrador", async () => {
    const admin = await setupOrg();
    await fleet(admin);
    const driver = await loginAs("bia@empresa.com", "senha-forte-2");
    assert.equal((await S({ action: "vehicle", code: "X", capacity: 10 }, driver)).status, 403);
  });

  test("viagem completa: início, GPS, check-in, ocorrência, link público e fim", async () => {
    const admin = await setupOrg();
    const { vehicle, route } = await fleet(admin);
    const driver = await loginAs("bia@empresa.com", "senha-forte-2");
    const passenger = await loginAs("caio@empresa.com", "senha-forte-3");

    assert.equal((await S({ action: "start", vehicle, route, consent: false }, driver)).status, 403);
    const started = await S({ action: "start", vehicle, route, consent: true }, driver);
    assert.equal(started.status, 201);
    const trip = started.body.id;
    assert.equal((await S({ action: "start", vehicle, route, consent: true }, driver)).status, 409);

    const now = Date.now();
    const points = [
      { lat: -3.07, lng: -60, accuracy: 10, measuredAt: now - 60000, speed: 8 },
      { lat: -3.075, lng: -59.995, accuracy: 10, measuredAt: now - 30000, speed: 9 },
    ];
    const pos = await S({ action: "position", trip, points }, driver);
    assert.equal(pos.status, 200);
    assert.equal(pos.body.accepted, 2);
    assert.ok(pos.body.distance_km > 0.5 && pos.body.distance_km < 1);
    assert.equal((await S({ action: "position", trip, points }, driver)).body.accepted, 0);
    assert.equal((await S({ action: "position", trip, points }, passenger)).status, 403);

    assert.equal((await S({ action: "data" }, passenger)).body.trips[0].boarded, false);
    assert.equal((await S({ action: "checkin", trip }, passenger)).status, 200);
    // O site do passageiro usa `boarded` para mostrar "você está a bordo".
    assert.equal((await S({ action: "data" }, passenger)).body.trips[0].boarded, true);
    assert.equal((await S({ action: "incident", trip, category: "Atraso", description: "Trânsito" }, passenger)).status, 201);

    const shared = await S({ action: "share", share: started.body.share });
    assert.equal(shared.status, 200);
    assert.equal(shared.body.trip.vehicle, "FR-12");

    const data = (await S({ action: "data" }, admin)).body;
    assert.equal(data.trips[0].passengers, 1);
    assert.equal(data.trips[0].boarded, false);
    assert.equal(data.incidents.length, 1);

    assert.equal((await S({ action: "points", trip }, driver)).body.points.length, 2);
    assert.equal((await S({ action: "end", trip }, driver)).status, 200);
    assert.equal((await S({ action: "share", share: started.body.share })).status, 404);
  });

  test("dados de outra organização ficam isolados", async () => {
    const a = await setupOrg();
    const { vehicle, route } = await fleet(a);
    const other = (await S({ action: "setup", key: KEY, email: "x@outra.com", password: "senha-forte-9", name: "X", org: "Outra" })).body.token;
    const d = (await S({ action: "data" }, other)).body;
    assert.equal(d.vehicles.length, 0);
    assert.equal((await S({ action: "start", vehicle, route, consent: true }, other)).status, 400);
  });

  test("limite de tentativas de login por email", async () => {
    await setupOrg();
    let last;
    for (let i = 0; i < 13; i++) last = await S({ action: "login", email: "admin@empresa.com", password: "senha-errada-x" });
    assert.equal(last.status, 429);
  });

  test("usuário desativado perde a sessão", async () => {
    const admin = await setupOrg();
    await fleet(admin);
    const driver = await loginAs("bia@empresa.com", "senha-forte-2");
    const people = (await S({ action: "data" }, admin)).body.people;
    const bia = people.find((p) => p.email === "bia@empresa.com");
    assert.equal((await S({ action: "userStatus", id: bia.id, active: false }, admin)).status, 200);
    assert.equal((await S({ action: "data" }, driver)).status, 401);
  });
});

describe("portal da contratante", () => {
  beforeEach(freshDb);

  test("contratante vê só as rotas atribuídas", async () => {
    const admin = await setupOrg();
    const { route } = await fleet(admin);
    await S({ action: "route", name: "Outra rota", stops: [] }, admin);
    assert.equal((await C({ action: "create", name: "Fábrica Sol", user: "Rui", email: "rui@sol.com", password: "senha-forte-4", routes: [route] }, admin)).status, 201);
    assert.equal((await C({ action: "create", name: "X", user: "Y", email: "y@x.com", password: "senha-forte-4", routes: ["a".repeat(24)] }, admin)).status, 400);
    const t = (await C({ action: "login", email: "rui@sol.com", password: "senha-forte-4" })).body.token;
    const d = await C({ action: "data" }, t);
    assert.equal(d.status, 200);
    assert.deepEqual(d.body.routes.map((r) => r.name), ["Distrito"]);
    assert.equal((await C({ action: "list" }, t)).status, 403);
    assert.equal((await C({ action: "logout" }, t)).status, 200);
    assert.equal((await C({ action: "data" }, t)).status, 401);
  });

  test("email duplicado é 409", async () => {
    const admin = await setupOrg();
    const body = { action: "create", name: "A", user: "B", email: "b@a.com", password: "senha-forte-4", routes: [] };
    assert.equal((await C(body, admin)).status, 201);
    assert.equal((await C(body, admin)).status, 409);
  });
});

describe("regras de GPS", () => {
  test("descarta pontos imprecisos, antigos, futuros e repetidos", () => {
    const now = Date.now();
    const ok = { lat: 1, lng: 1, accuracy: 10, measuredAt: now - 1000 };
    const list = acceptPoints([ok, { ...ok }, { ...ok, accuracy: 500 }, { ...ok, measuredAt: now - 9e6 }, { ...ok, measuredAt: now + 9e5 }, null], null, now);
    assert.equal(list.length, 1);
  });

  test("ignora salto acima de 160 km/h", () => {
    const now = Date.now();
    const a = { lat: -3.07, lng: -60, accuracy: 5, measuredAt: now - 60000 };
    const b = { lat: -3.5, lng: -60, accuracy: 5, measuredAt: now };
    assert.equal(addDistance(a, [b], now), 0);
  });
});

describe("limpeza diária", () => {
  beforeEach(freshDb);

  test("apaga sessões vencidas e respeita GPS_RETENTION_DAYS", async () => {
    const { sql } = await freshDb();
    await setupOrg();
    await sql`UPDATE rf_sessions SET expires_at=now()-interval '1 hour'`;
    const r = await cleanup(sql, {});
    assert.equal(r.sessions, 1);
    assert.equal(r.points, 0);
    assert.equal((await cleanup(sql, { GPS_RETENTION_DAYS: "30" })).points, 0);
  });
});
