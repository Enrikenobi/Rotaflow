import { randomBytes, createHash, scryptSync, timingSafeEqual } from "node:crypto";

export const VERSION = "2.5.0";

export const newId = () => randomBytes(18).toString("base64url");
export const hash = (x) => createHash("sha256").update(String(x)).digest("hex");
export const same = (a, b) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

export const clean = (x, n) => (typeof x === "string" ? x.trim().slice(0, n) : "");
export const email = (x) => clean(x, 150).toLowerCase();
export const isEmail = (x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
export const isId = (x) => typeof x === "string" && /^[A-Za-z0-9_-]{24}$/.test(x);
export const isPassword = (x) => typeof x === "string" && x.length >= 10 && x.length <= 128;

export const hashPassword = (p) => {
  const s = randomBytes(16).toString("hex");
  return s + ":" + scryptSync(p, s, 32).toString("hex");
};
// strict: exige o tamanho mínimo da senha (portal da contratante, como antes).
export const checkPassword = (p, h, { strict = false } = {}) => {
  if (typeof p !== "string" || p.length > 128 || !h) return false;
  if (strict && !isPassword(p)) return false;
  const [s, v] = h.split(":");
  if (!s || !v) return false;
  return same(scryptSync(p, s, 32).toString("hex"), v);
};

// Distância em km entre dois pontos {lat,lng} (haversine).
export const km = (a, b) => {
  const k = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * k) / 2) ** 2 +
    Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(((b.lng - a.lng) * k) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

export const clientIp = (req) =>
  String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();

export const bearer = (req) => (req.headers.authorization || "").replace(/^Bearer /, "");

// Limite de tentativas: no máximo `limit` chamadas por chave a cada 10 minutos.
export async function allow(sql, key, limit) {
  const r = await sql`INSERT INTO rf_rate(key,n,until_at) VALUES(${hash(key)},1,now()+interval '10 minutes') ON CONFLICT(key) DO UPDATE SET n=CASE WHEN rf_rate.until_at<now() THEN 1 ELSE rf_rate.n+1 END,until_at=CASE WHEN rf_rate.until_at<now() THEN now()+interval '10 minutes' ELSE rf_rate.until_at END RETURNING n`;
  return r[0].n <= limit;
}
