const pool = require('../config/database');
const { positiveInt } = require('../utils/http');
const { predict } = require('../services/prediction');
const { SPORTS } = require('../config/sports');

const torneoParam = (req) => (req.query.torneo_id ? positiveInt(req.query.torneo_id, 'El torneo') : null);

// RF-32: tabla de posiciones calculada desde los partidos con acta cerrada, según el deporte del torneo.
//   Fútbol: 3 puntos por victoria y 1 por empate. Básquetbol (FIBA): 2 por victoria y 1 por derrota.
//   Desempate: puntos, diferencia (de gol o de puntos), a favor, nombre.
const posiciones = async (req, res) => {
  const torneoId = torneoParam(req);
  const { BASQUETBOL: B, FUTBOL: F } = SPORTS;
  const { rows } = await pool.query(
    `WITH jugados AS (
       SELECT p.torneo_id, p.equipo_local AS equipo, r.goles_local AS gf, r.goles_visita AS gc
       FROM deportivo.partidos p JOIN deportivo.resultados r ON r.partido_id = p.id
       WHERE p.estado = 'FINALIZADO'
       UNION ALL
       SELECT p.torneo_id, p.equipo_visita, r.goles_visita, r.goles_local
       FROM deportivo.partidos p JOIN deportivo.resultados r ON r.partido_id = p.id
       WHERE p.estado = 'FINALIZADO'
     ),
     tabla AS (
       SELECT te.torneo_id, t.deporte, e.id AS equipo_id, e.nombre AS equipo,
              COUNT(j.equipo)::int AS pj,
              COUNT(*) FILTER (WHERE j.gf > j.gc)::int AS pg,
              COUNT(*) FILTER (WHERE j.gf = j.gc)::int AS pe,
              COUNT(*) FILTER (WHERE j.gf < j.gc)::int AS pp,
              COALESCE(SUM(j.gf), 0)::int AS gf,
              COALESCE(SUM(j.gc), 0)::int AS gc,
              COALESCE(SUM(j.gf - j.gc), 0)::int AS dg
       FROM deportivo.torneo_equipos te
       JOIN deportivo.torneos t ON t.id = te.torneo_id
       JOIN deportivo.equipos e ON e.id = te.equipo_id
       LEFT JOIN jugados j ON j.equipo = e.id AND j.torneo_id = te.torneo_id
       WHERE $1::int IS NULL OR te.torneo_id = $1
       GROUP BY te.torneo_id, t.deporte, e.id
     )
     SELECT *,
            (CASE WHEN deporte = 'BASQUETBOL' THEN pg * ${B.points.win} + pe * ${B.points.draw} + pp * ${B.points.loss}
                  ELSE pg * ${F.points.win} + pe * ${F.points.draw} + pp * ${F.points.loss} END)::int AS pts
     FROM tabla
     ORDER BY torneo_id, pts DESC, dg DESC, gf DESC, equipo`,
    [torneoId]
  );
  res.json(rows);
};

// RF-33 / RF-34: rankings. Goleadores/anotadores suma goles (1) o puntos de canasta (1, 2 o 3);
// asistencias cuenta los pases de gol o canasta.
const scorersQuery = `
  SELECT j.id AS jugador_id, j.nombre, ej.equipo_id,
         SUM(CASE WHEN ev.tipo_evento = 'CANASTA' THEN ev.valor ELSE 1 END)::int AS total,
         COUNT(*) FILTER (WHERE ev.tipo_evento = 'CANASTA' AND ev.valor = 3)::int AS triples
  FROM deportivo.eventos_partido ev
  JOIN deportivo.partidos p ON p.id = ev.partido_id
  JOIN deportivo.jugadores j ON j.id = ev.jugador_id
  LEFT JOIN deportivo.equipo_jugador ej ON ej.jugador_id = j.id AND ej.activo
  WHERE ev.tipo_evento IN ('GOL', 'CANASTA') AND ($1::int IS NULL OR p.torneo_id = $1)
  GROUP BY j.id, ej.equipo_id
  ORDER BY total DESC, j.nombre
  LIMIT 50`;

const goleadores = async (req, res) => {
  const { rows } = await pool.query(scorersQuery, [torneoParam(req)]);
  res.json(rows);
};

const asistencias = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT j.id AS jugador_id, j.nombre, ej.equipo_id, COUNT(*)::int AS total
     FROM deportivo.eventos_partido ev
     JOIN deportivo.partidos p ON p.id = ev.partido_id
     JOIN deportivo.jugadores j ON j.id = ev.asistencia_jugador_id
     LEFT JOIN deportivo.equipo_jugador ej ON ej.jugador_id = j.id AND ej.activo
     WHERE ev.tipo_evento IN ('GOL', 'CANASTA') AND ($1::int IS NULL OR p.torneo_id = $1)
     GROUP BY j.id, ej.equipo_id
     ORDER BY total DESC, j.nombre
     LIMIT 50`,
    [torneoParam(req)]
  );
  res.json(rows);
};

// RF-35: Fair Play por equipo. Menos puntos = mejor posición.
//   Fútbol: amarilla = 1, roja = 3. Básquetbol: falta personal = 1, técnica = 2.
const fairPlay = async (req, res) => {
  const torneoId = torneoParam(req);
  const { rows } = await pool.query(
    `SELECT e.id AS equipo_id, e.nombre AS equipo,
            COUNT(ev.id) FILTER (WHERE ev.tipo_evento = 'AMARILLA')::int AS amarillas,
            COUNT(ev.id) FILTER (WHERE ev.tipo_evento = 'ROJA')::int AS rojas,
            COUNT(ev.id) FILTER (WHERE ev.tipo_evento = 'FALTA')::int AS faltas,
            COUNT(ev.id) FILTER (WHERE ev.tipo_evento = 'FALTA_TECNICA')::int AS tecnicas,
            (COUNT(ev.id) FILTER (WHERE ev.tipo_evento IN ('AMARILLA', 'FALTA'))
              + 3 * COUNT(ev.id) FILTER (WHERE ev.tipo_evento = 'ROJA')
              + 2 * COUNT(ev.id) FILTER (WHERE ev.tipo_evento = 'FALTA_TECNICA'))::int AS puntos
     FROM deportivo.equipos e
     JOIN deportivo.torneo_equipos te ON te.equipo_id = e.id AND ($1::int IS NULL OR te.torneo_id = $1)
     LEFT JOIN deportivo.partidos p ON p.torneo_id = te.torneo_id AND e.id IN (p.equipo_local, p.equipo_visita)
     LEFT JOIN deportivo.eventos_partido ev ON ev.partido_id = p.id
          AND ev.lado = CASE WHEN p.equipo_local = e.id THEN 'LOCAL' ELSE 'VISITA' END
     GROUP BY e.id
     ORDER BY puntos, e.nombre`,
    [torneoId]
  );
  res.json(rows);
};

// RF-36: rendimiento de un equipo partido a partido (para el panel del entrenador).
const rendimientoEquipo = async (req, res) => {
  const equipoId = positiveInt(req.params.id, 'El equipo');
  const { rows } = await pool.query(
    `SELECT p.id AS partido_id, p.fecha_partido, p.torneo_id, t.deporte,
            CASE WHEN p.equipo_local = $1 THEN p.equipo_visita ELSE p.equipo_local END AS rival_id,
            CASE WHEN p.equipo_local = $1 THEN r.goles_local ELSE r.goles_visita END AS gf,
            CASE WHEN p.equipo_local = $1 THEN r.goles_visita ELSE r.goles_local END AS gc,
            p.equipo_local = $1 AS de_local
     FROM deportivo.partidos p
     JOIN deportivo.torneos t ON t.id = p.torneo_id
     JOIN deportivo.resultados r ON r.partido_id = p.id
     WHERE p.estado = 'FINALIZADO' AND $1 IN (p.equipo_local, p.equipo_visita)
     ORDER BY p.fecha_partido`,
    [equipoId]
  );
  res.json(rows);
};

// RF-37: predicciones para los partidos programados, con el historial de partidos finalizados.
// Cada deporte usa su propio historial y su propio modelo (goles de fútbol vs. puntos de básquetbol).
const predicciones = async (req, res) => {
  const torneoId = torneoParam(req);
  const [history, fixtures] = await Promise.all([
    pool.query(
      `SELECT t.deporte, p.equipo_local AS local, p.equipo_visita AS visita, r.goles_local, r.goles_visita
       FROM deportivo.partidos p
       JOIN deportivo.torneos t ON t.id = p.torneo_id
       JOIN deportivo.resultados r ON r.partido_id = p.id
       WHERE p.estado = 'FINALIZADO' AND ($1::int IS NULL OR p.torneo_id = $1)`,
      [torneoId]
    ),
    pool.query(
      `SELECT p.id, t.deporte, p.equipo_local AS local, p.equipo_visita AS visita
       FROM deportivo.partidos p JOIN deportivo.torneos t ON t.id = p.torneo_id
       WHERE p.estado = 'PROGRAMADO' AND ($1::int IS NULL OR p.torneo_id = $1)`,
      [torneoId]
    ),
  ]);
  const strip = ({ deporte: _d, ...r }) => r;
  const results = [];
  for (const deporte of Object.keys(SPORTS)) {
    const sportHistory = history.rows.filter((m) => m.deporte === deporte).map(strip);
    const sportFixtures = fixtures.rows.filter((m) => m.deporte === deporte).map(strip);
    if (sportHistory.length === 0 || sportFixtures.length === 0) continue;
    results.push(...(await predict(sportHistory, sportFixtures, deporte)));
  }
  res.json(results);
};

module.exports = { posiciones, goleadores, asistencias, fairPlay, rendimientoEquipo, predicciones };
