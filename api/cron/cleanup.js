import { timingSafeEqual, createHash } from "node:crypto";
import { getSql } from "../../server/db.js";
import { cleanup } from "../../server/cleanup.js";

const h = (x) => createHash("sha256").update(String(x)).digest();

// Chamado pelo Cron da Vercel, que envia "Authorization: Bearer $CRON_SECRET".
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.CRON_SECRET;
  if (!secret || !process.env.DATABASE_URL) return res.status(503).json({ error: "Configuração indisponível" });
  if (!timingSafeEqual(h(req.headers.authorization || ""), h("Bearer " + secret)))
    return res.status(401).json({ error: "Não autorizado" });
  try {
    return res.status(200).json(await cleanup(getSql()));
  } catch (e) {
    console.error("Igarape cleanup", e?.code || e?.name);
    return res.status(500).json({ error: "Falha na limpeza" });
  }
}
