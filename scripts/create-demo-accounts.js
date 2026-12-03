// Crea (o restablece) las cuentas de demostración, una por perfil, y las vincula a la
// "Liga de Básquetbol Apertura" (StatsHub-Database/seeds/06_demo_basquet.sql) si existe.
// La contraseña se lee del entorno y se guarda hasheada con bcrypt: nunca queda en el repositorio.
//
// Uso (PowerShell):
//   $env:DEMO_PASSWORD="<contraseña segura>"; npm run create-demo-accounts
//   $env:DEMO_PASSWORD="<contraseña segura>"; npm run create-demo-accounts -- --sql demo.sql
//     (--sql no toca la base: escribe un SQL listo para pegar en la consola de Railway)
//
// Re-ejecutable: restablece la contraseña, el rol y el estado de las cuentas demo y cierra sus
// sesiones abiertas; los vínculos solo se crean donde no hay otro dueño, entrenador o usuario.
//
// IMPORTANTE: en producción, desactiva las cuentas demo al terminar la presentación
// (Usuarios → desactivar, o el bloque "Desactivar" que imprime --sql).
require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const bcrypt = require('bcrypt');
const { PASSWORD_MAX_BYTES } = require('../src/utils/validators');

const BCRYPT_ROUNDS = 12;
const PASSWORD_MIN_LENGTH = 12;
const LEAGUE = 'Liga de Básquetbol Apertura';
const TEAM = 'Toros de Puente Alto';

const ACCOUNTS = [
  { correo: 'admin.demo@statshub.cl', nombre: 'Administrador', apellido: 'Demo', rol: 'ADMINISTRADOR' },
  { correo: 'organizador.demo@statshub.cl', nombre: 'Organizador', apellido: 'Demo', rol: 'ORGANIZADOR' },
  { correo: 'equipo.demo@statshub.cl', nombre: 'Equipo', apellido: 'Demo', rol: 'ENTRENADOR' },
  { correo: 'jugador.demo@statshub.cl', nombre: 'Jugador', apellido: 'Demo', rol: 'JUGADOR' },
  { correo: 'arbitro.demo@statshub.cl', nombre: 'Árbitro', apellido: 'Demo', rol: 'ARBITRO' },
  { correo: 'estadigrafo.demo@statshub.cl', nombre: 'Estadígrafo', apellido: 'Demo', rol: 'ESTADIGRAFO' },
  { correo: 'publico.demo@statshub.cl', nombre: 'Usuario Público', apellido: 'Demo', rol: 'ESPECTADOR' },
];

const lit = (value) => `'${String(value).replace(/'/g, "''")}'`;
const user = (correo) => `(SELECT id FROM seguridad.usuarios WHERE correo = ${lit(correo)})`;

function buildSql(passwordHash) {
  const values = ACCOUNTS.map((a) => `    (${lit(a.nombre)}, ${lit(a.apellido)}, ${lit(a.correo)}, ${lit(a.rol)})`).join(',\n');
  const league = `(SELECT id FROM deportivo.torneos WHERE nombre = ${lit(LEAGUE)} ORDER BY id LIMIT 1)`;
  const team = `(SELECT e.id FROM deportivo.equipos e JOIN deportivo.torneo_equipos te ON te.equipo_id = e.id
     WHERE te.torneo_id = ${league} AND e.nombre = ${lit(TEAM)} ORDER BY e.id LIMIT 1)`;
  return `-- Cuentas de demostración de StatsHub (una por perfil). Re-ejecutable.
INSERT INTO seguridad.usuarios (nombre, apellido, correo, password_hash, rol_id, activo, acepta_privacidad_en)
SELECT v.nombre, v.apellido, v.correo, ${lit(passwordHash)}, r.id, true, now()
FROM (VALUES
${values}
) AS v(nombre, apellido, correo, rol)
JOIN seguridad.roles r ON r.nombre = v.rol
ON CONFLICT (correo) DO UPDATE
  SET password_hash = EXCLUDED.password_hash,
      rol_id = EXCLUDED.rol_id,
      activo = true,
      token_version = seguridad.usuarios.token_version + 1;

-- Organizador Demo: dueño de la liga de básquetbol (si aún no tiene dueño).
UPDATE deportivo.torneos SET organizador_id = ${user('organizador.demo@statshub.cl')}
WHERE id = ${league} AND organizador_id IS NULL;

-- Equipo Demo: entrenador de "${TEAM}" (si aún no tiene uno con cuenta).
UPDATE deportivo.equipos SET entrenador_id = ${user('equipo.demo@statshub.cl')}
WHERE id = ${team} AND entrenador_id IS NULL;

-- Jugador Demo: vinculado al primer jugador sin cuenta de ese equipo.
UPDATE deportivo.jugadores SET usuario_id = ${user('jugador.demo@statshub.cl')}
WHERE id = (SELECT j.id FROM deportivo.jugadores j JOIN deportivo.equipo_jugador ej ON ej.jugador_id = j.id AND ej.activo
            WHERE ej.equipo_id = ${team} AND j.usuario_id IS NULL ORDER BY j.numero, j.id LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM deportivo.jugadores WHERE usuario_id = ${user('jugador.demo@statshub.cl')});

-- Árbitro y Estadígrafo Demo: oficiales de la liga y asignados a los partidos por jugar,
-- para abrir el acta en vivo con el reloj.
INSERT INTO deportivo.torneo_oficiales (torneo_id, usuario_id, tarifa)
SELECT ${league}, u.id, t.tarifa
FROM (VALUES ('arbitro.demo@statshub.cl', 20000), ('estadigrafo.demo@statshub.cl', 12000)) AS t(correo, tarifa)
JOIN seguridad.usuarios u ON u.correo = t.correo
WHERE ${league} IS NOT NULL
ON CONFLICT DO NOTHING;

UPDATE deportivo.partidos
SET arbitro_id = ${user('arbitro.demo@statshub.cl')},
    estadigrafo_id = ${user('estadigrafo.demo@statshub.cl')}
WHERE torneo_id = ${league} AND estado = 'PROGRAMADO';
`;
}

const DISABLE_SQL = `-- Desactivar las cuentas demo (ejecutar al terminar la presentación):
-- UPDATE seguridad.usuarios SET activo = false, token_version = token_version + 1
-- WHERE correo IN (${ACCOUNTS.map((a) => lit(a.correo)).join(', ')});
`;

async function main() {
  const password = process.env.DEMO_PASSWORD || '';
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`DEMO_PASSWORD debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`);
  }
  if (Buffer.byteLength(password) > PASSWORD_MAX_BYTES) {
    throw new Error(`DEMO_PASSWORD no puede superar ${PASSWORD_MAX_BYTES} bytes.`);
  }
  const sql = buildSql(await bcrypt.hash(password, BCRYPT_ROUNDS));

  const sqlIndex = process.argv.indexOf('--sql');
  if (sqlIndex !== -1) {
    const file = process.argv[sqlIndex + 1];
    if (!file) throw new Error('Indica el archivo de salida: --sql demo.sql');
    fs.writeFileSync(file, `BEGIN;\n\n${sql}\nCOMMIT;\n\n${DISABLE_SQL}`);
    console.log(`✅ SQL escrito en ${file} (no contiene la contraseña, solo su hash bcrypt).`);
    return;
  }

  const pool = require('../src/config/database');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    const { rows } = await client.query(
      `SELECT u.correo, r.nombre AS rol FROM seguridad.usuarios u JOIN seguridad.roles r ON r.id = u.rol_id
       WHERE u.correo = ANY($1) ORDER BY u.correo`,
      [ACCOUNTS.map((a) => a.correo)]
    );
    await client.query('COMMIT');
    rows.forEach((r) => console.log(`✅ ${r.correo.padEnd(32)} ${r.rol}`));
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { ACCOUNTS, buildSql };
