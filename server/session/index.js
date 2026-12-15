import { createHandler, fail } from "../http.js";
import { VERSION } from "../util.js";
import * as admin from "./admin.js";
import * as auth from "./auth.js";
import * as boarding from "./boarding.js";
import { eta } from "./eta.js";
import { mapConfig } from "../routing.js";
import * as trips from "./trips.js";

// Ações de quem já entrou. `role: "admin"` exige administrador; `trip: true` carrega a viagem de body.trip.
const ROUTES = {
  logout: { fn: auth.logout },
  data: { fn: admin.data },
  vehicle: { fn: admin.vehicle, role: "admin" },
  route: { fn: admin.route, role: "admin" },
  user: { fn: admin.user, role: "admin" },
  userStatus: { fn: admin.userStatus, role: "admin" },
  resolve: { fn: admin.resolve, role: "admin" },
  audit: { fn: admin.auditLog, role: "admin" },
  boardCode: { fn: boarding.boardCode, role: "admin" },
  qrCheckin: { fn: boarding.qrCheckin },
  start: { fn: trips.start },
  shareRotate: { fn: trips.shareRotate, trip: true },
  points: { fn: trips.points, trip: true },
  end: { fn: trips.end, trip: true },
  position: { fn: trips.position, trip: true },
  checkin: { fn: trips.checkin, trip: true },
  incident: { fn: trips.incident, trip: true },
  eta: { fn: (ctx) => eta(ctx), trip: true },
};

async function authenticated(ctx) {
  const { user, token } = await auth.currentUser(ctx.sql, ctx.req);
  const route = Object.hasOwn(ROUTES, ctx.body.action) ? ROUTES[ctx.body.action] : null;
  if (!route) fail(400, "Ação desconhecida");
  if (route.role === "admin" && user.role !== "admin") fail(403, "Acesso administrativo necessário");
  const trip = route.trip ? await trips.loadTrip(ctx.sql, user, ctx.body.trip) : null;
  return route.fn({ ...ctx, user, token, trip });
}

export default createHandler({
  tag: "Igarape session",
  requiredEnv: ["DATABASE_URL", "ROTAFLOW_CREATE_KEY"],
  health: async (sql) => {
    await sql`SELECT 1 FROM rf_orgs LIMIT 1`;
    return { ready: true, database: "connected", version: VERSION, map: mapConfig() };
  },
  actions: { setup: auth.setup, login: auth.login, share: trips.share },
  fallback: authenticated,
  duplicate: "Registro duplicado ou motorista/veículo já em viagem",
});
