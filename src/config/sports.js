// Reglas de cada deporte. El básquetbol es el deporte principal (valor por defecto de los torneos).
// Básquetbol según reglamento FIBA: 4 cuartos de 10 minutos, prórrogas de 5, fuera del partido con
// 5 faltas (personales + técnicas) y descalificado con 2 técnicas; tabla 2 puntos por ganar y 1 por perder.

const SPORTS = Object.freeze({
  BASQUETBOL: Object.freeze({
    label: 'Básquetbol',
    events: ['CANASTA', 'FALTA', 'FALTA_TECNICA', 'TIEMPO_MUERTO', 'SUSTITUCION', 'LESION'],
    scoringEvent: 'CANASTA',
    countdown: true,
    regularPeriods: 4,
    periodSeconds: 10 * 60,
    overtimeSeconds: 5 * 60,
    foulLimit: 5,
    technicalLimit: 2,
    maxOnCourt: 5,
    maxSubstitutions: null, // cambios ilimitados y se puede volver a entrar
    allowDraw: false,
    points: { win: 2, draw: 0, loss: 1 },
  }),
  FUTBOL: Object.freeze({
    label: 'Fútbol',
    events: ['GOL', 'AMARILLA', 'ROJA', 'SUSTITUCION', 'LESION'],
    scoringEvent: 'GOL',
    countdown: false,
    maxMinute: 130,
    maxSubstitutions: 5,
    allowDraw: true,
    points: { win: 3, draw: 1, loss: 0 },
  }),
});

const DEFAULT_SPORT = 'BASQUETBOL';
const SPORT_CODES = Object.keys(SPORTS);

const sportOf = (code) => SPORTS[code] ?? SPORTS.FUTBOL;

// Duración del periodo actual (básquetbol: cuarto o prórroga). En fútbol el reloj corre sin tope por periodo.
function periodLength(code, periodo) {
  const sport = sportOf(code);
  if (!sport.countdown) return sport.maxMinute * 60;
  return periodo <= sport.regularPeriods ? sport.periodSeconds : sport.overtimeSeconds;
}

// Segundos transcurridos del periodo según el reloj guardado (acumulado + tramo en marcha), con tope.
function elapsedSeconds(partido, now = Date.now()) {
  const base = Number(partido.reloj_segundos) || 0;
  const running = partido.reloj_inicio ? Math.max(0, Math.floor((now - new Date(partido.reloj_inicio).getTime()) / 1000)) : 0;
  return Math.min(base + running, periodLength(partido.deporte, partido.periodo ?? 1));
}

// Minuto con que se registra un evento: en fútbol el minuto en curso (0:30 → 1'); en básquetbol los
// minutos jugados del cuarto (el cuarto se guarda aparte).
function eventMinute(partido, now = Date.now()) {
  const elapsed = elapsedSeconds(partido, now);
  const sport = sportOf(partido.deporte);
  return sport.countdown ? Math.floor(elapsed / 60) : Math.min(sport.maxMinute, Math.ceil(elapsed / 60));
}

module.exports = { SPORTS, DEFAULT_SPORT, SPORT_CODES, sportOf, periodLength, elapsedSeconds, eventMinute };
