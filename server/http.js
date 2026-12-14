import { getSql } from "./db.js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => {
  throw new HttpError(status, message);
};

const MAX_BODY = 100000;

function readBody(req) {
  if (Number(req.headers["content-length"] || 0) > MAX_BODY) fail(413, "Limite de dados excedido");
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body || "{}") || {};
    } catch {
      fail(400, "Dados inválidos");
    }
  }
  return req.body && typeof req.body === "object" ? req.body : {};
}

/**
 * Monta um handler da Vercel a partir de um mapa de ações.
 * opts.requiredEnv: variáveis obrigatórias; opts.health: consulta do GET;
 * opts.duplicate: mensagem para registro duplicado; opts.tag: prefixo do log.
 */
export function createHandler({ requiredEnv, health, actions, fallback, duplicate, tag }) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const out = (s, d) => res.status(s).json(d);
    try {
      if (requiredEnv.some((k) => !process.env[k])) return out(503, { error: "Configuração indisponível" });
      const sql = getSql();
      if (req.method === "GET") return out(200, await health(sql));
      if (req.method !== "POST") return out(405, { error: "Método inválido" });
      const body = readBody(req);
      const fn = Object.hasOwn(actions, body.action) ? actions[body.action] : fallback;
      const [status, data] = await fn({ sql, req, body, now: Date.now() });
      return out(status, data);
    } catch (e) {
      if (e instanceof HttpError) return out(e.status, { error: e.message });
      console.error(tag, e?.code || e?.name);
      return e?.code === "23505"
        ? out(409, { error: duplicate })
        : out(500, { error: "Falha de comunicação. Tente novamente." });
    }
  };
}
