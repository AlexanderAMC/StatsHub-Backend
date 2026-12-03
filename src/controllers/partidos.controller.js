const pool = require('../config/database');
const { audit } = require('../utils/audit');
const { notify } = require('../services/notifications.service');
const { broadcast } = require('../realtime/hub');
const { badRequest, notFound, conflict, AppError } = require('../utils/errors');
const { positiveInt, text, date, time } = require('../utils/http');
const { ROLES } = require('../config/roles');
const { isUuid } = require('../utils/validators');
const { isLeagueManager, assertTournamentAccess, assertMatchAccess, forbidden } = require('../utils/scope');

const { sportOf, periodLength, elapsedSeconds, eventMinute } = require('../config/sports');

const MAX_MINUTE = 130;
const SIDES = { LOCAL: 'home', VISITA: 'away' };
const DOUBLE_YELLOW = 'DOBLE_AMARILLA';
const FOULED_OUT = 'FUERA_POR_FALTAS';
const DISQUALIFIED = 'DESCALIFICADO';

// servidor_ahora permite al frontend corregir la diferencia de hora al dibujar el reloj en vivo.
const MATCH_SQL = `
  SELECT p.id, p.torneo_id, p.jornada, p.equipo_local, p.equipo_visita, p.fecha_partido, p.cancha, p.estado,
         p.arbitro_id, p.estadigrafo_id, p.minuto, p.alineacion, p.iniciado_en, p.acta_cerrada_en,
         p.doble_funcion, p.acta_validada_en, p.periodo, p.reloj_segundos, p.reloj_inicio, now() AS servidor_ahora,
         t.deporte,
         el.nombre AS equipo_local_nombre, ev.nombre AS equipo_visita_nombre,
         COALESCE(r.goles_local, 0) AS goles_local, COALESCE(r.goles_visita, 0) AS goles_visita
  FROM deportivo.partidos p
  JOIN deportivo.torneos t ON t.id = p.torneo_id
  JOIN deportivo.equipos el ON p.equipo_local = el.id
  JOIN deportivo.equipos ev ON p.equipo_visita = ev.id
  LEFT JOIN deportivo.resultados r ON p.id = r.partido_id`;

const EVENT_SQL = `
  SELECT id, partido_id, jugador_id, asistencia_jugador_id, relacionado_jugador_id, tipo_evento, lado, minuto,
         periodo, valor, descripcion, creado_en
  FROM deportivo.eventos_partido`;

const listPartidos = async (req, res) => {
  const { rows } = await pool.query(`${MATCH_SQL} ORDER BY p.fecha_partido DESC NULLS LAST, p.id DESC`);
  res.json(rows);
};

// Un solo partido: en vivo, cada navegador refresca solo el partido que cambió (no la lista completa).
const showPartido = async (req, res) => {
  const partido = await getPartido(positiveInt(req.params.id, 'El id'));
  if (!partido) throw notFound('Partido no encontrado');
  res.json(partido);
};

async function getPartido(id, db = pool, { lock = false } = {}) {
  const { rows } = await db.query(
    lock
      ? `SELECT p.*, t.deporte FROM deportivo.partidos p JOIN deportivo.torneos t ON t.id = p.torneo_id
         WHERE p.id = $1 FOR UPDATE OF p`
      : `${MATCH_SQL} WHERE p.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

// Orden cronológico real (en básquetbol el minuto se reinicia en cada cuarto).
const listEventos = async (req, res) => {
  const partidoId = req.query.partido_id ? positiveInt(req.query.partido_id, 'El partido') : null;
  const { rows } = partidoId
    ? await pool.query(`${EVENT_SQL} WHERE partido_id = $1 ORDER BY id`, [partidoId])
    : await pool.query(`${EVENT_SQL} ORDER BY partido_id, id`);
  res.json(rows);
};

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const changed = (id) => broadcast('partido', { id });

// ===================== PROGRAMACIÓN (RF-18, RF-19, RF-20) =====================

function optionalUserId(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (!isUuid(String(value))) throw badRequest(`${field} inválido`);
  return String(value);
}

function parsePartido(body) {
  const torneoId = positiveInt(body.torneo_id, 'El torneo');
  const jornada = positiveInt(body.jornada ?? 1, 'La jornada');
  const local = positiveInt(body.equipo_local, 'El equipo local');
  const visita = positiveInt(body.equipo_visita, 'El equipo visita');
  if (local === visita) throw badRequest('Los equipos deben ser distintos');
  const fecha = date(body.fecha, 'La fecha del partido');
  const hora = time(body.hora, 'La hora del partido');
  const cancha = text(body.cancha, 'La cancha', { max: 200 });
  return {
    torneoId, jornada, local, visita, fechaHora: `${fecha} ${hora}:00`, cancha,
    arbitroId: optionalUserId(body.arbitro_id, 'El árbitro'),
    estadigrafoId: optionalUserId(body.estadigrafo_id, 'El estadígrafo'),
    dobleFuncion: body.doble_funcion === true,
  };
}

async function validateSchedule(db, p, ignoreId = null) {
  const torneo = await db.query('SELECT estado FROM deportivo.torneos WHERE id = $1', [p.torneoId]);
  if (torneo.rows.length === 0) throw badRequest('El torneo no existe');
  if (['FINALIZADO', 'CANCELADO'].includes(torneo.rows[0].estado)) throw conflict('El torneo está finalizado o cancelado');

  const inscritos = await db.query(
    'SELECT equipo_id FROM deportivo.torneo_equipos WHERE torneo_id = $1 AND equipo_id = ANY($2::int[])',
    [p.torneoId, [p.local, p.visita]]
  );
  if (inscritos.rows.length !== 2) throw badRequest('Ambos equipos deben estar inscritos en el torneo');

  const choque = await db.query(
    `SELECT id FROM deportivo.partidos
     WHERE fecha_partido = $1 AND estado IN ('PROGRAMADO', 'EN_CURSO') AND id IS DISTINCT FROM $2
       AND (equipo_local = ANY($3::int[]) OR equipo_visita = ANY($3::int[])
            OR ($4::uuid IS NOT NULL AND arbitro_id = $4::uuid))
     LIMIT 1`,
    [p.fechaHora, ignoreId, [p.local, p.visita], p.arbitroId]
  );
  if (choque.rows.length > 0) throw conflict('Uno de los equipos o el árbitro ya tiene un partido a esa hora');

  for (const [userId, role, label] of [[p.arbitroId, ROLES.REFEREE, 'árbitro'], [p.estadigrafoId, ROLES.STATS, 'estadígrafo']]) {
    if (!userId) continue;
    const { rows } = await db.query(
      `SELECT 1 FROM seguridad.usuarios u JOIN seguridad.roles r ON r.id = u.rol_id
       WHERE u.id = $1 AND u.activo AND UPPER(r.nombre) = $2`,
      [userId, role]
    );
    if (rows.length === 0) throw badRequest(`El ${label} seleccionado no existe o no tiene ese rol`);
  }
}

async function insertPartido(db, p) {
  const { rows } = await db.query(
    `INSERT INTO deportivo.partidos (torneo_id, jornada, equipo_local, equipo_visita, fecha_partido, cancha, arbitro_id, estadigrafo_id, doble_funcion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [p.torneoId, p.jornada, p.local, p.visita, p.fechaHora, p.cancha, p.arbitroId, p.estadigrafoId, p.dobleFuncion]
  );
  return rows[0].id;
}

const matchLabel = (m) => `${m.equipo_local_nombre} vs ${m.equipo_visita_nombre}`;
const whenLabel = (m) => (m.fecha_partido ? m.fecha_partido.replace('T', ' ').slice(0, 16) : 'fecha por definir');

const createPartido = async (req, res) => {
  const p = parsePartido(req.body ?? {});
  await assertTournamentAccess(req, p.torneoId);
  const id = await withTransaction(async (db) => {
    await validateSchedule(db, p);
    return insertPartido(db, p);
  });
  const partido = await getPartido(id);
  notify({ tipo: 'programacion', titulo: 'Partido programado', mensaje: `${matchLabel(partido)} · ${whenLabel(partido)} · ${partido.cancha}`, partidoId: id });
  audit(req, { accion: 'PROGRAMAR_PARTIDO', tabla: 'deportivo.partidos', registroId: id });
  changed(id);
  res.status(201).json(partido);
};

// Fixture (RF-18): el frontend calcula el "todos contra todos" y el servidor lo valida y guarda en una transacción.
const createPartidosLote = async (req, res) => {
  const list = req.body?.partidos;
  if (!Array.isArray(list) || list.length === 0 || list.length > 500) throw badRequest('Envía entre 1 y 500 partidos');
  const parsed = list.map(parsePartido);
  for (const torneoId of new Set(parsed.map((p) => p.torneoId))) await assertTournamentAccess(req, torneoId);
  const ids = await withTransaction(async (db) => {
    const created = [];
    for (const p of parsed) {
      await validateSchedule(db, p);
      created.push(await insertPartido(db, p));
    }
    return created;
  });
  notify({ tipo: 'programacion', titulo: 'Fixture generado', mensaje: `Se programaron ${ids.length} partidos. Revisa el calendario.` });
  audit(req, { accion: 'GENERAR_FIXTURE', tabla: 'deportivo.partidos', detalle: { cantidad: ids.length, torneoId: parsed[0].torneoId } });
  broadcast('partido', { ids });
  res.status(201).json({ creados: ids.length, ids });
};

const updatePartido = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const actual = await getPartido(id);
  if (!actual) throw notFound('Partido no encontrado');
  if (actual.estado !== 'PROGRAMADO') throw conflict('Solo se pueden modificar partidos programados');
  await assertTournamentAccess(req, actual.torneo_id);
  // El torneo no cambia al editar.
  const p = parsePartido({ ...req.body, torneo_id: actual.torneo_id });
  await withTransaction(async (db) => {
    await validateSchedule(db, p, id);
    await db.query(
      `UPDATE deportivo.partidos
       SET jornada = $1, equipo_local = $2, equipo_visita = $3, fecha_partido = $4, cancha = $5,
           arbitro_id = $6, estadigrafo_id = $7, doble_funcion = $9, actualizado_en = now()
       WHERE id = $8`,
      [p.jornada, p.local, p.visita, p.fechaHora, p.cancha, p.arbitroId, p.estadigrafoId, id, p.dobleFuncion]
    );
  });
  const partido = await getPartido(id);
  notify({ tipo: 'cambio', titulo: 'Cambio de programación', mensaje: `${matchLabel(partido)} ahora es ${whenLabel(partido)} en ${partido.cancha}`, partidoId: id });
  audit(req, { accion: 'REPROGRAMAR_PARTIDO', tabla: 'deportivo.partidos', registroId: id });
  changed(id);
  res.json(partido);
};

const suspenderPartido = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const actual = await getPartido(id);
  if (!actual) throw notFound('Partido no encontrado');
  if (actual.estado !== 'PROGRAMADO') throw conflict('Solo se pueden suspender partidos programados');
  await assertTournamentAccess(req, actual.torneo_id);
  await pool.query(`UPDATE deportivo.partidos SET estado = 'SUSPENDIDO', actualizado_en = now() WHERE id = $1`, [id]);
  notify({ tipo: 'cambio', titulo: 'Partido suspendido', mensaje: `${matchLabel(actual)} (${whenLabel(actual)}) fue suspendido`, partidoId: id });
  audit(req, { accion: 'SUSPENDER_PARTIDO', tabla: 'deportivo.partidos', registroId: id });
  changed(id);
  res.json(await getPartido(id));
};

const recordatorioPartido = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const actual = await getPartido(id);
  if (!actual) throw notFound('Partido no encontrado');
  if (actual.estado !== 'PROGRAMADO') throw conflict('Solo se envían recordatorios de partidos programados');
  await assertTournamentAccess(req, actual.torneo_id);
  await notify({ tipo: 'recordatorio', titulo: 'Recordatorio de partido', mensaje: `${matchLabel(actual)} · ${whenLabel(actual)} · ${actual.cancha}`, partidoId: id });
  res.json({ mensaje: 'Recordatorio enviado' });
};

// ===================== ACTA DIGITAL (RF-21 a RF-31) =====================

// RF-21: estadígrafos y árbitros solo operan el acta del día y de los partidos que tienen asignados.
// Organizadores y administradores pueden hacerlo siempre (correcciones, partidos atrasados).
async function assertActaAccess(req, partido) {
  if (isLeagueManager(req.user)) return;
  const assigned = [partido.arbitro_id, partido.estadigrafo_id].filter(Boolean);
  if (assigned.includes(req.user.id)) return;
  if ([ROLES.STATS, ROLES.REFEREE].includes(req.user.rol)) {
    if (assigned.length === 0) return;
    throw new AppError(403, 'Este partido está asignado a otro árbitro o estadígrafo');
  }
  // Organizador del plan Ultra: solo partidos de sus torneos.
  await assertTournamentAccess(req, partido.torneo_id);
}

function assertMatchDay(req, partido) {
  if (![ROLES.STATS, ROLES.REFEREE].includes(req.user.rol) || !partido.fecha_partido) return;
  const day = String(partido.fecha_partido).slice(0, 10);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: process.env.TZ_LIGA || 'America/Santiago' });
  if (day > today) throw conflict('El acta solo se puede abrir el día del partido');
}

function assertLive(partido) {
  if (partido.acta_cerrada_en) throw conflict('El acta está cerrada y no admite cambios');
  if (partido.estado !== 'EN_CURSO') throw conflict('El partido no está en curso');
}

async function rosterIds(db, equipoId) {
  const { rows } = await db.query('SELECT jugador_id FROM deportivo.equipo_jugador WHERE equipo_id = $1 AND activo', [equipoId]);
  return rows.map((r) => r.jugador_id);
}

function parseIdList(value, field) {
  if (!Array.isArray(value)) throw badRequest(`${field} debe ser una lista`);
  const ids = [...new Set(value.map((v) => Number(v)))];
  if (ids.some((n) => !Number.isInteger(n) || n < 1)) throw badRequest(`${field} contiene ids inválidos`);
  return ids;
}

const iniciarPartido = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const home = parseIdList(req.body?.alineacion?.home ?? [], 'La alineación local');
  const away = parseIdList(req.body?.alineacion?.away ?? [], 'La alineación visita');
  if (home.length === 0 || away.length === 0) throw badRequest('Cada equipo necesita al menos un jugador en cancha');

  await withTransaction(async (db) => {
    const partido = await getPartido(id, db, { lock: true });
    if (!partido) throw notFound('Partido no encontrado');
    if (partido.estado !== 'PROGRAMADO') throw conflict('Solo se pueden iniciar partidos programados');
    await assertActaAccess(req, partido);
    assertMatchDay(req, partido);
    const sport = sportOf(partido.deporte);
    if (sport.maxOnCourt && (home.length > sport.maxOnCourt || away.length > sport.maxOnCourt)) {
      throw badRequest(`En ${sport.label.toLowerCase()} cada equipo parte con un máximo de ${sport.maxOnCourt} jugadores en cancha`);
    }
    const [rosterHome, rosterAway] = await Promise.all([rosterIds(db, partido.equipo_local), rosterIds(db, partido.equipo_visita)]);
    if (!home.every((j) => rosterHome.includes(j)) || !away.every((j) => rosterAway.includes(j))) {
      throw badRequest('La alineación incluye jugadores que no pertenecen al equipo');
    }
    // El reloj parte detenido: se pone en marcha con "Iniciar" (POST /partidos/:id/reloj).
    await db.query(
      `UPDATE deportivo.partidos
       SET estado = 'EN_CURSO', minuto = 0, periodo = 1, reloj_segundos = 0, reloj_inicio = NULL,
           alineacion = $1, iniciado_en = now(), actualizado_en = now()
       WHERE id = $2`,
      [JSON.stringify({ home, away }), id]
    );
    await db.query(
      `INSERT INTO deportivo.resultados (partido_id, goles_local, goles_visita, registrado_por)
       VALUES ($1, 0, 0, $2)
       ON CONFLICT (partido_id) DO UPDATE SET goles_local = 0, goles_visita = 0, registrado_por = EXCLUDED.registrado_por`,
      [id, req.user.id]
    );
  });
  audit(req, { accion: 'ABRIR_ACTA', tabla: 'deportivo.partidos', registroId: id });
  changed(id);
  res.json(await getPartido(id));
};

// Reloj del acta: solo se pone en marcha o se detiene; el tiempo lo lleva el servidor.
const relojPartido = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const accion = String(req.body?.accion ?? '').toLowerCase();
  if (!['iniciar', 'pausar'].includes(accion)) throw badRequest("La acción debe ser 'iniciar' o 'pausar'");

  await withTransaction(async (db) => {
    const partido = await getPartido(id, db, { lock: true });
    if (!partido) throw notFound('Partido no encontrado');
    assertLive(partido);
    await assertActaAccess(req, partido);
    const elapsed = elapsedSeconds(partido);
    if (accion === 'iniciar') {
      if (partido.reloj_inicio) return; // ya estaba en marcha
      if (sportOf(partido.deporte).countdown && elapsed >= periodLength(partido.deporte, partido.periodo)) {
        throw conflict('El cuarto terminó: pasa al siguiente cuarto para seguir');
      }
      await db.query(
        'UPDATE deportivo.partidos SET reloj_segundos = $1, reloj_inicio = now(), actualizado_en = now() WHERE id = $2',
        [elapsed, id]
      );
    } else {
      await db.query(
        'UPDATE deportivo.partidos SET reloj_segundos = $1, reloj_inicio = NULL, minuto = $2, actualizado_en = now() WHERE id = $3',
        [elapsed, eventMinute(partido), id]
      );
    }
  });
  changed(id);
  res.json(await getPartido(id));
};

// Básquetbol: pasa al siguiente cuarto (o a la prórroga si el partido está empatado al final del 4.º).
const siguientePeriodo = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  await withTransaction(async (db) => {
    const partido = await getPartido(id, db, { lock: true });
    if (!partido) throw notFound('Partido no encontrado');
    assertLive(partido);
    await assertActaAccess(req, partido);
    const sport = sportOf(partido.deporte);
    if (!sport.countdown) throw badRequest('El fútbol no se juega por cuartos');
    const length = periodLength(partido.deporte, partido.periodo);
    if (partido.reloj_inicio && elapsedSeconds(partido) < length) throw conflict('Detén el reloj antes de pasar al siguiente cuarto');
    if (partido.periodo >= sport.regularPeriods) {
      const { rows } = await db.query('SELECT goles_local, goles_visita FROM deportivo.resultados WHERE partido_id = $1', [id]);
      const r = rows[0] ?? { goles_local: 0, goles_visita: 0 };
      if (r.goles_local !== r.goles_visita) throw conflict('El partido no está empatado: no corresponde prórroga. Cierra el acta.');
    }
    await db.query(
      `UPDATE deportivo.partidos SET periodo = periodo + 1, reloj_segundos = 0, reloj_inicio = NULL, minuto = 0, actualizado_en = now()
       WHERE id = $1`,
      [id]
    );
  });
  changed(id);
  res.json(await getPartido(id));
};

// Corrección manual del minuto (fútbol): mueve el reloj a ese minuto, sin cambiar si está en marcha o detenido.
const setMinuto = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const minuto = Number(req.body?.minuto);
  if (!Number.isInteger(minuto) || minuto < 0 || minuto > MAX_MINUTE) throw badRequest(`El minuto debe estar entre 0 y ${MAX_MINUTE}`);
  const partido = await getPartido(id);
  if (!partido) throw notFound('Partido no encontrado');
  assertLive(partido);
  await assertActaAccess(req, partido);
  if (sportOf(partido.deporte).countdown) throw badRequest('En básquetbol el tiempo se controla con el reloj del cuarto');
  await pool.query(
    `UPDATE deportivo.partidos
     SET minuto = $1, reloj_segundos = $2, reloj_inicio = CASE WHEN reloj_inicio IS NULL THEN NULL ELSE now() END,
         actualizado_en = now()
     WHERE id = $3`,
    [minuto, minuto * 60, id]
  );
  changed(id);
  res.json({ id, minuto });
};

// Estado del partido según los eventos ya registrados (en orden real): quién está en cancha, expulsados,
// tarjetas, faltas y cambios.
async function matchState(db, partido) {
  const sport = sportOf(partido.deporte);
  const { rows: events } = await db.query(`${EVENT_SQL} WHERE partido_id = $1 ORDER BY id`, [partido.id]);
  const lineup = partido.alineacion ?? { home: [], away: [] };
  const state = {
    onField: { home: new Set(lineup.home), away: new Set(lineup.away) },
    used: { home: new Set(lineup.home), away: new Set(lineup.away) },
    subs: { home: 0, away: 0 },
    yellows: new Map(),
    fouls: new Map(), // faltas personales + técnicas (básquetbol)
    technicals: new Map(),
    sentOff: new Set(),
  };
  const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  const sendOff = (side, playerId) => {
    state.sentOff.add(playerId);
    state.onField[side].delete(playerId);
  };
  for (const e of events) {
    const side = SIDES[e.lado];
    if (!side) continue;
    if (e.tipo_evento === 'SUSTITUCION') {
      state.onField[side].delete(e.jugador_id);
      if (e.relacionado_jugador_id) {
        state.onField[side].add(e.relacionado_jugador_id);
        state.used[side].add(e.relacionado_jugador_id);
      }
      state.subs[side] += 1;
    } else if (e.tipo_evento === 'AMARILLA') {
      bump(state.yellows, e.jugador_id);
    } else if (e.tipo_evento === 'ROJA') {
      sendOff(side, e.jugador_id);
    } else if (e.tipo_evento === 'FALTA' || e.tipo_evento === 'FALTA_TECNICA') {
      bump(state.fouls, e.jugador_id);
      if (e.tipo_evento === 'FALTA_TECNICA') bump(state.technicals, e.jugador_id);
      if ((state.fouls.get(e.jugador_id) ?? 0) >= sport.foulLimit || (state.technicals.get(e.jugador_id) ?? 0) >= sport.technicalLimit) {
        sendOff(side, e.jugador_id);
      }
    }
  }
  return state;
}

function parseEvento(body, sport) {
  const tipo = String(body?.tipo ?? '').toUpperCase();
  if (!sport.events.includes(tipo)) throw badRequest(`Ese tipo de evento no corresponde a un partido de ${sport.label.toLowerCase()}`);
  const lado = String(body?.lado ?? '').toUpperCase();
  if (!SIDES[lado]) throw badRequest("El lado debe ser 'LOCAL' o 'VISITA'");
  // El tiempo muerto es del equipo: no lleva jugador.
  const jugadorId = tipo === 'TIEMPO_MUERTO' ? null : positiveInt(body?.jugador_id, 'El jugador');
  const scores = tipo === sport.scoringEvent;
  const valor = tipo === 'CANASTA' ? Number(body?.valor) : null;
  if (tipo === 'CANASTA' && ![1, 2, 3].includes(valor)) throw badRequest('La canasta vale 1, 2 o 3 puntos');
  const asistenciaId = scores && body?.asistencia_id ? positiveInt(body.asistencia_id, 'El asistente') : null;
  const relacionadoId = tipo === 'SUSTITUCION' ? positiveInt(body?.relacionado_id, 'El jugador que entra') : null;
  return { tipo, lado, jugadorId, valor, asistenciaId, relacionadoId, scores };
}

const addEvento = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');

  const created = await withTransaction(async (db) => {
    const partido = await getPartido(id, db, { lock: true });
    if (!partido) throw notFound('Partido no encontrado');
    assertLive(partido);
    await assertActaAccess(req, partido);
    const sport = sportOf(partido.deporte);
    const ev = parseEvento(req.body, sport);
    const side = SIDES[ev.lado];
    const equipoId = side === 'home' ? partido.equipo_local : partido.equipo_visita;
    const roster = await rosterIds(db, equipoId);
    const state = await matchState(db, partido);
    const onField = state.onField[side];

    if (ev.jugadorId !== null) {
      if (!roster.includes(ev.jugadorId)) throw badRequest('El jugador no pertenece a ese equipo');
      if (state.sentOff.has(ev.jugadorId)) throw conflict('El jugador ya no puede participar en el partido (expulsado o fuera por faltas)');
    }
    if (ev.tipo === 'SUSTITUCION') {
      if (!onField.has(ev.jugadorId)) throw conflict('El jugador que sale no está en cancha');
      if (!roster.includes(ev.relacionadoId)) throw badRequest('El jugador que entra no pertenece al equipo');
      if (onField.has(ev.relacionadoId)) throw conflict('El jugador que entra ya está en cancha');
      if (state.sentOff.has(ev.relacionadoId)) throw conflict('El jugador que entra ya no puede participar en el partido');
      if (sport.maxSubstitutions !== null) {
        if (state.used[side].has(ev.relacionadoId)) throw conflict('El jugador que entra ya participó en el partido');
        if (state.subs[side] >= sport.maxSubstitutions) throw conflict(`Se alcanzó el máximo de ${sport.maxSubstitutions} sustituciones`);
      }
    } else if (['GOL', 'AMARILLA', 'ROJA', 'CANASTA', 'FALTA'].includes(ev.tipo) && !onField.has(ev.jugadorId)) {
      throw conflict('El jugador no está en cancha');
    }
    if (ev.asistenciaId !== null) {
      if (ev.asistenciaId === ev.jugadorId) throw badRequest('El asistente debe ser otro jugador');
      if (!onField.has(ev.asistenciaId)) throw conflict('El asistente no está en cancha');
    }

    const minuto = eventMinute(partido);
    const periodo = sport.countdown ? partido.periodo : null;
    const insert = async (tipoEvento, descripcion = null) => {
      const { rows } = await db.query(
        `INSERT INTO deportivo.eventos_partido
           (partido_id, jugador_id, asistencia_jugador_id, relacionado_jugador_id, tipo_evento, lado, minuto, periodo, valor,
            descripcion, registrado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [id, ev.jugadorId, tipoEvento === ev.tipo ? ev.asistenciaId : null, tipoEvento === 'SUSTITUCION' ? ev.relacionadoId : null,
          tipoEvento, ev.lado, minuto, periodo, tipoEvento === 'CANASTA' ? ev.valor : null, descripcion, req.user.id]
      );
      return rows[0].id;
    };

    // Básquetbol: la falta que completa el límite deja al jugador fuera (5 faltas) o descalificado (2 técnicas).
    let descripcion = null;
    if (ev.tipo === 'FALTA' || ev.tipo === 'FALTA_TECNICA') {
      const fouls = (state.fouls.get(ev.jugadorId) ?? 0) + 1;
      const technicals = (state.technicals.get(ev.jugadorId) ?? 0) + (ev.tipo === 'FALTA_TECNICA' ? 1 : 0);
      if (technicals >= sport.technicalLimit) descripcion = DISQUALIFIED;
      else if (fouls >= sport.foulLimit) descripcion = FOULED_OUT;
    }
    const ids = [await insert(ev.tipo, descripcion)];
    // RF-26: la segunda amarilla genera automáticamente la roja.
    if (ev.tipo === 'AMARILLA' && (state.yellows.get(ev.jugadorId) ?? 0) >= 1) ids.push(await insert('ROJA', DOUBLE_YELLOW));
    // RF-29: el marcador se actualiza con cada gol o canasta.
    if (ev.scores) {
      const points = ev.tipo === 'CANASTA' ? ev.valor : 1;
      await db.query(
        `UPDATE deportivo.resultados SET ${side === 'home' ? 'goles_local = goles_local + $2' : 'goles_visita = goles_visita + $2'}
         WHERE partido_id = $1`,
        [id, points]
      );
    }
    await db.query('UPDATE deportivo.partidos SET actualizado_en = now() WHERE id = $1', [id]);
    return ids;
  });

  changed(id);
  const { rows } = await pool.query(`${EVENT_SQL} WHERE id = ANY($1::int[]) ORDER BY id`, [created]);
  res.status(201).json(rows);
};

const undoUltimoEvento = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  await withTransaction(async (db) => {
    const partido = await getPartido(id, db, { lock: true });
    if (!partido) throw notFound('Partido no encontrado');
    assertLive(partido);
    await assertActaAccess(req, partido);
    const { rows } = await db.query(`${EVENT_SQL} WHERE partido_id = $1 ORDER BY id DESC LIMIT 2`, [id]);
    if (rows.length === 0) throw conflict('No hay eventos para deshacer');
    // Una roja por doble amarilla se deshace junto con la amarilla que la provocó.
    const toDelete = rows[0].descripcion === DOUBLE_YELLOW && rows[1] ? [rows[0], rows[1]] : [rows[0]];
    for (const e of toDelete) {
      await db.query('DELETE FROM deportivo.eventos_partido WHERE id = $1', [e.id]);
      if (e.tipo_evento === 'GOL' || e.tipo_evento === 'CANASTA') {
        const column = SIDES[e.lado] === 'home' ? 'goles_local' : 'goles_visita';
        const points = e.tipo_evento === 'CANASTA' ? e.valor : 1;
        await db.query(`UPDATE deportivo.resultados SET ${column} = GREATEST(${column} - $2, 0) WHERE partido_id = $1`, [id, points]);
      }
    }
  });
  changed(id);
  res.status(204).end();
};

// RF-30 / HU-08: cierre oficial e irreversible del acta.
const finalizarPartido = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  await withTransaction(async (db) => {
    const partido = await getPartido(id, db, { lock: true });
    if (!partido) throw notFound('Partido no encontrado');
    assertLive(partido);
    await assertActaAccess(req, partido);
    if (!sportOf(partido.deporte).allowDraw) {
      const { rows } = await db.query('SELECT goles_local, goles_visita FROM deportivo.resultados WHERE partido_id = $1', [id]);
      const r = rows[0] ?? { goles_local: 0, goles_visita: 0 };
      if (r.goles_local === r.goles_visita) throw conflict('En básquetbol no hay empates: juega una prórroga antes de cerrar el acta');
    }
    await db.query(
      `UPDATE deportivo.partidos
       SET estado = 'FINALIZADO', reloj_segundos = $3, reloj_inicio = NULL,
           acta_cerrada_en = now(), acta_cerrada_por = $1, actualizado_en = now()
       WHERE id = $2`,
      [req.user.id, id, elapsedSeconds(partido)]
    );
  });
  const partido = await getPartido(id);
  const resultado = `${partido.equipo_local_nombre} ${partido.goles_local} - ${partido.goles_visita} ${partido.equipo_visita_nombre}`;
  notify({ tipo: 'resultado', titulo: 'Resultado final', mensaje: resultado, partidoId: id });
  // RF-31: se avisa al árbitro para que revise y valide el acta.
  if (partido.arbitro_id && partido.arbitro_id !== req.user.id) {
    notify({ tipo: 'acta', titulo: 'Acta cerrada: revisa y valida', mensaje: resultado, usuarioId: partido.arbitro_id, partidoId: id });
  }
  audit(req, { accion: 'CERRAR_ACTA', tabla: 'deportivo.partidos', registroId: id, detalle: { resultado } });
  changed(id);
  res.json(partido);
};

// RF-31: informe del árbitro y validación (firma digital) del acta cerrada.
const informeArbitral = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const informe = text(req.body?.informe, 'El informe', { max: 5000 });
  const partido = await getPartido(id);
  if (!partido) throw notFound('Partido no encontrado');
  if (!partido.acta_cerrada_en) throw conflict('El acta debe estar cerrada antes de validarla');
  if (!isLeagueManager(req.user) && partido.arbitro_id !== req.user.id) throw forbidden('Solo el árbitro asignado puede validar el acta');
  await pool.query(
    'UPDATE deportivo.partidos SET informe_arbitral = $1, acta_validada_en = now(), acta_validada_por = $2 WHERE id = $3',
    [informe, req.user.id, id]
  );
  const owner = await pool.query('SELECT organizador_id FROM deportivo.torneos WHERE id = $1', [partido.torneo_id]);
  if (owner.rows[0]?.organizador_id) {
    notify({ tipo: 'acta', titulo: 'Acta validada por el árbitro', mensaje: matchLabel(partido), usuarioId: owner.rows[0].organizador_id, partidoId: id });
  }
  audit(req, { accion: 'VALIDAR_ACTA', tabla: 'deportivo.partidos', registroId: id });
  changed(id);
  res.json({ mensaje: 'Acta validada', acta_validada_en: new Date().toISOString() });
};

// El informe lo ven la administración, el dueño del torneo y los oficiales asignados (no el público).
const getInforme = async (req, res) => {
  const id = positiveInt(req.params.id, 'El id');
  const { rows } = await pool.query(
    `SELECT p.torneo_id, p.arbitro_id, p.estadigrafo_id, p.informe_arbitral, p.acta_validada_en,
            u.nombre || ' ' || u.apellido AS validado_por
     FROM deportivo.partidos p LEFT JOIN seguridad.usuarios u ON u.id = p.acta_validada_por
     WHERE p.id = $1`,
    [id]
  );
  if (rows.length === 0) throw notFound('Partido no encontrado');
  const p = rows[0];
  if (![p.arbitro_id, p.estadigrafo_id].includes(req.user.id)) await assertMatchAccess(req, id);
  res.json({ informe_arbitral: p.informe_arbitral, acta_validada_en: p.acta_validada_en, validado_por: p.validado_por });
};

module.exports = {
  informeArbitral, getInforme,
  listPartidos, getPartido, showPartido, listEventos,
  createPartido, createPartidosLote, updatePartido, suspenderPartido, recordatorioPartido,
  iniciarPartido, relojPartido, siguientePeriodo, setMinuto, addEvento, undoUltimoEvento, finalizarPartido,
};
