// Limpeza diária: sessões e limites de tentativa vencidos e, se GPS_RETENTION_DAYS
// estiver definido, os pontos de GPS de viagens encerradas há mais desse número de dias.
export async function cleanup(sql, env = process.env) {
  const [s, c, r] = await sql.transaction([
    sql`DELETE FROM rf_sessions WHERE expires_at<now() RETURNING 1`,
    sql`DELETE FROM rf_client_sessions WHERE expires_at<now() RETURNING 1`,
    sql`DELETE FROM rf_rate WHERE until_at<now() RETURNING 1`,
  ]);
  const days = Number(env.GPS_RETENTION_DAYS);
  let points = 0;
  if (Number.isInteger(days) && days > 0) {
    const p = await sql`DELETE FROM rf_points p USING rf_trips t WHERE p.trip_id=t.id AND t.ended_at IS NOT NULL AND t.ended_at<now()-make_interval(days=>${days}) RETURNING 1`;
    points = p.length;
  }
  return { sessions: s.length, clientSessions: c.length, rate: r.length, points };
}
