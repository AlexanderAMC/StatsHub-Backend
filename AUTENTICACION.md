# Autenticación y autorización

Cómo funcionan el inicio de sesión, el registro, las sesiones y los permisos en StatsHub Deportivo
(backend y frontend).

## Resumen

| Aspecto | Implementación |
|---|---|
| Contraseñas | Hash bcrypt (12 rondas). Mínimo 8 caracteres, máximo 72 bytes |
| Sesión | JWT HS256 firmado con `JWT_SECRET` (mínimo 32 caracteres; sin él el servidor no arranca) |
| Duración | 2 horas para el administrador, 8 horas para el resto |
| Revocación | `seguridad.usuarios.token_version`: cerrar sesión, cambiar o restablecer la contraseña invalida todos los tokens anteriores |
| Cuenta desactivada | Sus tokens dejan de valer en la siguiente petición |
| Permisos | Rol (asignado por un administrador) + plan de pago activo. El plan nunca otorga administración |
| Auditoría | Inicio de sesión, intentos fallidos sobre cuentas existentes (`LOGIN_FALLIDO`), cambios de rol y estado, restablecimiento de contraseña |

## Flujo de inicio de sesión

```mermaid
sequenceDiagram
    participant U as Usuario
    participant FE as Frontend (Login.jsx)
    participant API as Backend
    participant DB as PostgreSQL
    U->>FE: correo y contraseña
    FE->>API: POST /api/auth/login
    API->>DB: busca el usuario y su rol
    API->>API: bcrypt.compare
    alt credenciales válidas y cuenta activa
        API-->>FE: 200 { token, usuario }
        FE->>API: GET /api/auth/me (perfil, plan y permisos efectivos)
        FE->>FE: guarda token y sesión en localStorage
    else inválidas
        API->>DB: auditoría LOGIN_FALLIDO (si la cuenta existe)
        API-->>FE: 401 Credenciales inválidas
    end
```

En cada petición protegida, el middleware `authenticate` (`src/middleware/auth.js`) verifica la firma del
token y consulta al usuario: si está desactivado o su `token_version` cambió, responde 401. Luego calcula
los permisos efectivos (rol + plan activo) y `requirePermission` / `can()` los exige por ruta.

## Endpoints (`/api/auth`)

| Método y ruta | Acceso | Descripción |
|---|---|---|
| `POST /login` | Público, 10 intentos cada 15 min por IP y correo | Devuelve `{ mensaje, token, usuario }` |
| `POST /register` | Público, 10 por hora por IP | Crea la cuenta siempre como **espectador**. Exige `aceptaPrivacidad: true` (Ley 19.628) |
| `POST /forgot-password` | Público, 5 por hora | Envía un enlace de restablecimiento (válido 1 hora, de un solo uso). Responde lo mismo exista o no el correo |
| `POST /reset-password` | Público, 5 por hora | Cambia la contraseña con el token del enlace |
| `POST /logout` | Sesión | Invalida todos los tokens del usuario |
| `GET /me` · `PUT /me` | Sesión | Perfil propio, con plan, equipo que entrena y permisos efectivos |
| `PUT /me/password` | Sesión | Cambia la contraseña (pide la actual) y devuelve un token nuevo |
| `GET/POST /users`, `PUT /users/:id`, `PUT /users/:id/role`, `PUT /users/:id/status`, `DELETE /users/:id` | Permiso `usuarios:gestionar` (administrador) | Gestión de usuarios |

Protecciones de la gestión de usuarios: un administrador no puede quitarse su propio rol, bloquearse ni
eliminarse, y siempre debe quedar al menos un administrador activo.

### Ejemplos

```http
POST /api/auth/register
{ "nombre": "Pedro", "apellido": "Pávez", "correo": "pedro@correo.cl", "password": "clave-segura-123", "aceptaPrivacidad": true }

201 { "mensaje": "Usuario registrado exitosamente", "usuario": { "id": "…", "nombre": "Pedro", "apellido": "Pávez", "correo": "pedro@correo.cl" } }
409 { "error": "El correo ya está registrado" }
400 { "error": "…", "detalles": ["…"] }
```

```http
POST /api/auth/login
{ "correo": "pedro@correo.cl", "password": "clave-segura-123" }

200 { "mensaje": "Login exitoso", "token": "eyJ…", "usuario": { "id": "…", "nombre": "Pedro", "apellido": "Pávez", "correo": "pedro@correo.cl", "rol": "ESPECTADOR", "acepta_privacidad_en": "…" } }
401 { "error": "Credenciales inválidas" }
403 { "error": "Usuario desactivado" }
429 { "error": "Demasiados intentos de inicio de sesión. Intenta de nuevo en unos minutos." }
```

## Roles y permisos

Los permisos se definen en `src/config/permissions.js` y deben coincidir con
`StatsHub-Frontend/src/data/users.js` (el frontend solo los usa para mostrar u ocultar acciones; el
backend es quien los hace cumplir).

| Rol | Permisos |
|---|---|
| Administrador | Todos, incluida la gestión de usuarios y la auditoría |
| Organizador | Torneos, equipos, jugadores, programación, actas, cobros, liquidaciones, exportar y analítica |
| Entrenador | Plantel de su propio equipo, exportar y analítica |
| Árbitro / Estadígrafo | Registrar actas de los partidos asignados (o sin oficiales asignados) y estadísticas avanzadas |
| Jugador / Espectador | Solo lo público |

| Plan | Suma |
|---|---|
| Básico | Estadísticas avanzadas y exportar |
| Pro | Lo anterior, analítica predictiva y gestionar el plantel de su equipo |
| Ultra | Lo anterior y organizar sus propios torneos (solo los que creó) |

Algunos datos dependen del permiso aunque la ruta sea pública: por ejemplo, `GET /api/jugadores` solo
incluye RUT y fecha de nacimiento para quien tiene `jugadores:gestionar`.

## Frontend

| Archivo | Función |
|---|---|
| `src/services/api.js` | `fetch` central: agrega `Authorization: Bearer <token>` y avisa si la API responde 401 |
| `src/services/auth.service.js` | Llamadas a `/api/auth` |
| `src/context/AuthProvider.jsx` | Sesión: `login`, `register` (inicia sesión al terminar), `logout`, `can(permiso)`; cierra la sesión cuando el token vence o la API la rechaza |
| `src/utils/jwt.js` | Lee la expiración del token (no valida la firma) |
| `src/components/RouteGuards.jsx` | `RequireSession` y `RequirePermission` para las rutas privadas |
| `src/pages/Login.jsx` · `src/pages/Restablecer.jsx` | Inicio de sesión, registro, recuperación y restablecimiento de contraseña |

## Cuentas iniciales

- **Administrador:** `npm run create-admin` (lee `ADMIN_EMAIL` y `ADMIN_PASSWORD` del entorno).
- **Cuentas de demostración:** `npm run create-demo-accounts` (lee `DEMO_PASSWORD`). Ver [DEPLOY.md](DEPLOY.md).

Ninguna contraseña se guarda en los repositorios.
