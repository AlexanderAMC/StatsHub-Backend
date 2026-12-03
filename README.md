# StatsHub Backend

API REST de StatsHub Deportivo: torneos de básquetbol y fútbol, equipos y jugadores, calendario,
actas digitales en vivo, estadísticas, predicción de resultados, planes de pago, cobros con Flow y
liquidaciones a oficiales. Proyecto de Título, INACAP sede Puente Alto.

- [Guía de instalación](INSTALACION.md)
- [Autenticación y permisos](AUTENTICACION.md)
- [Despliegue (Railway y AWS)](DEPLOY.md)
- [Reglas del equipo](reglas.md)

## Tecnologías

| Uso | Tecnología |
|---|---|
| Servidor | Node.js 22 + Express 5 |
| Base de datos | PostgreSQL 17 con `pg` (esquema en el repositorio StatsHub-Database) |
| Seguridad | JWT (`jsonwebtoken`), bcrypt, helmet, CORS con lista de orígenes, límite de peticiones propio |
| Archivos | multer + sharp (escudos de equipos convertidos a WebP) |
| Correo | nodemailer (recuperación de contraseña) |
| Pagos | Flow (sandbox o producción) |
| Tiempo real | Server-Sent Events (`GET /api/tiempo-real`) |
| Predicción | Servicio de ML en Python (`ml-service/`, regresión de Poisson); sin él, el mismo modelo en Node |
| Pruebas | `node:test` (unitarias y de integración contra PostgreSQL real) |

## Estructura

```text
src/
├── app.js               Express: seguridad, CORS, rutas y manejo de errores
├── server.js            Arranque del servidor
├── config/              Base de datos, JWT, roles, permisos y reglas de cada deporte
├── controllers/         Lógica de cada recurso (consultas SQL con pg)
├── middleware/          authenticate / permisos y límites de peticiones
├── realtime/hub.js      Server-Sent Events
├── routes/              auth.routes.js (/api/auth) y deportivos.routes.js (/api)
├── services/            Flow, correo, notificaciones, predicción y suscripciones
└── utils/               Errores, validaciones, auditoría y alcance de gestión
scripts/                 create-admin.js y create-demo-accounts.js
ml-service/              Servicio de predicción en Python (opcional)
deploy/                  PM2 y Nginx para el despliegue en AWS
test/                    Pruebas
```

Los controladores consultan PostgreSQL directamente (no hay capa de repositorios ni ORM). Las reglas
compartidas viven en `config/` (permisos, deportes) y `utils/scope.js` (qué torneos o equipos puede
gestionar cada usuario).

## Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev` | Desarrollo con nodemon (reinicia al cambiar `src/` o `.env`) |
| `npm start` | Producción |
| `npm test` | Todas las pruebas (las de integración se omiten sin `TEST_DATABASE_URL`) |
| `npm run create-admin` | Crea o actualiza el administrador (`ADMIN_EMAIL`, `ADMIN_PASSWORD`) |
| `npm run create-demo-accounts` | Crea las cuentas de demostración (`DEMO_PASSWORD`; `-- --sql archivo.sql` para generar SQL) |

## API

Todas las rutas cuelgan de `/api`. Las de lectura pública no requieren sesión; el resto exige un token
y el permiso indicado (ver [AUTENTICACION.md](AUTENTICACION.md)).

| Área | Rutas principales | Acceso |
|---|---|---|
| Estado | `GET /salud` | Público |
| Autenticación | `/auth/login`, `/auth/register`, `/auth/me`, `/auth/users`… | Ver AUTENTICACION.md |
| Catálogo | `GET /liga`, `/categorias`, `/torneos`, `/equipos`, `/jugadores`, `/transferencias` | Público |
| Partidos y actas | `GET /partidos`, `/partidos/:id`, `/eventos`; `POST /partidos/:id/iniciar`, `/reloj`, `/periodo`, `/eventos`, `/finalizar`, `/informe` | Lectura pública; acta con `actas:registrar` |
| Tiempo real | `GET /tiempo-real` (SSE: avisa qué partido cambió) | Público |
| Estadísticas | `GET /estadisticas/posiciones`; goleadores, asistencias, fair play, rendimiento, predicciones | Posiciones pública; resto según plan |
| Gestión | `POST/PUT/DELETE` de torneos, categorías, equipos, jugadores, transferencias y partidos | Permisos de organización |
| Planes | `GET /planes`, `/suscripciones/mia`; `POST /suscripciones` | Público / sesión |
| Cobros y pagos | `/cobros`, `/pagos`, `/pagos/inscripcion`, `POST /pagos/flow/confirmacion` (Flow) | Sesión / `cobros:gestionar` |
| Oficiales | `/liquidaciones`, `/torneos/:id/oficiales/:usuarioId` | `oficiales:liquidar` o el propio oficial |
| Notificaciones | `GET /notificaciones`, `POST /notificaciones/leidas` | Sesión |
| Auditoría | `GET /auditoria` | Administrador |

La lista completa está en `src/routes/`.

## Seguridad

- Contraseñas con bcrypt; sesiones JWT revocables (`token_version`); sesión de administrador de 2 horas.
- Permisos verificados en el servidor en cada ruta, más el alcance por dueño de torneo o entrenador de equipo.
- Límites de peticiones: general por IP (600 cada 15 minutos, configurable con `API_RATE_LIMIT`) y
  específicos para login, registro, recuperación y subida de escudos.
- helmet, CORS solo para los orígenes de `FRONTEND_URL`, cuerpos JSON de 10 KB como máximo.
- Datos personales (RUT, fecha de nacimiento) solo para quien gestiona jugadores.
- Auditoría de acciones sensibles en `auditoria.logs`.
