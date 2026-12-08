# StatsHub Backend - Guía de instalación

Cómo levantar el backend en un equipo de desarrollo. Para producción, ver [DEPLOY.md](DEPLOY.md).

## Requisitos

| Herramienta | Versión |
|---|---|
| Node.js | 22.19.0 (definida en `.nvmrc`; con nvm: `nvm use`) |
| PostgreSQL | 17 |
| Git | Cualquier versión reciente |
| Python | 3.12, solo si quieres el servicio de ML (opcional) |

## 1. Clonar los repositorios

El backend necesita la base de datos del repositorio StatsHub-Database. Conviene clonar ambos en la misma carpeta:

```bash
git clone https://github.com/AlexanderAMC/StatsHub-Database.git
git clone https://github.com/AlexanderAMC/StatsHub-Backend.git
```

## 2. Crear la base de datos

```bash
cd StatsHub-Database
createdb -U postgres statshub_deportivo
cp .env.example .env              # completar DB_PASSWORD
npm install
npm run migrate:up
npm run seed                      # roles, usuarios de prueba sin acceso y categorías
npm run seed -- --demo            # opcional: ligas de ejemplo de fútbol y básquetbol
```

## 3. Configurar el backend

```bash
cd ../StatsHub-Backend
npm install
cp .env.example .env
```

Completar en `.env` al menos:

| Variable | Valor |
|---|---|
| `DB_PASSWORD` | Contraseña de PostgreSQL (o `DATABASE_URL`, que tiene prioridad sobre `DB_*`) |
| `JWT_SECRET` | Obligatorio, mínimo 32 caracteres: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |

El resto de las variables está explicado en `.env.example`. Sin proveedor de correo (`BREVO_API_KEY` o
`SMTP_HOST`), los correos se escriben en la consola; sin claves de Flow, los pagos no están disponibles; sin el servicio de ML, la predicción usa
el modelo local.

## 4. Crear las cuentas

```bash
# Administrador (PowerShell: $env:ADMIN_EMAIL="..."; $env:ADMIN_PASSWORD="..."; npm run create-admin)
ADMIN_EMAIL=admin@statshub.cl ADMIN_PASSWORD='<contraseña segura de 12+ caracteres>' npm run create-admin

# Opcional: una cuenta por perfil, vinculada a la liga de básquetbol de ejemplo
DEMO_PASSWORD='<contraseña segura de 12+ caracteres>' npm run create-demo-accounts
```

## 5. Ejecutar

```bash
npm run dev        # http://localhost:3000 (reinicia al cambiar src/ o .env)
```

Comprobar: `http://localhost:3000/api/salud` debe responder `{"estado":"ok","servicio":"StatsHub API"}`.

El frontend (StatsHub-Frontend) espera la API en `http://localhost:3000/api`; CORS permite
`http://localhost:5173` por defecto.

### Servicio de ML (opcional)

```bash
cd ml-service
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt     # en Linux/macOS: .venv/bin/pip
.venv/Scripts/python app.py                       # escucha en http://127.0.0.1:8000 (GET /health)
```

## 6. Pruebas

```bash
npm test
```

Sin `TEST_DATABASE_URL` se ejecutan solo las pruebas unitarias. Para incluir las de integración, crea
una base **desechable** cuyo nombre contenga `test` (las pruebas borran y recrean su esquema):

```bash
createdb -U postgres statshub_test
TEST_DATABASE_URL=postgres://postgres:<clave>@localhost:5432/statshub_test npm test
```

Las pruebas de integración aplican las migraciones de `../StatsHub-Database`. El CI de GitHub Actions
(`.github/workflows/ci.yml`) ejecuta lo mismo contra PostgreSQL 17, más las pruebas del servicio de ML.

## Solución de problemas

| Síntoma | Causa probable |
|---|---|
| El servidor no arranca y menciona `JWT_SECRET` | Falta o tiene menos de 32 caracteres |
| `ECONNREFUSED 127.0.0.1:5432` o `password authentication failed` | PostgreSQL apagado o `DB_*` incorrectos |
| `relation "seguridad.usuarios" does not exist` | Faltan las migraciones (`npm run migrate:up` en StatsHub-Database) |
| El navegador muestra errores de CORS | El origen del frontend no está en `FRONTEND_URL` |
| `bcrypt` falla al instalar | Reinstalar con `npm rebuild bcrypt` |
