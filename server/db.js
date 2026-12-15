import { neon } from "@neondatabase/serverless";

// Testes podem trocar o cliente SQL por um banco em memória (veja test/helpers.js).
let override = null;
export const setSql = (fn) => (override = fn);
export const getSql = () => override || neon(process.env.DATABASE_URL);
