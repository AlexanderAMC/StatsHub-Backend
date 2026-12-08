# Despliegue de StatsHub Deportivo

Hay dos formas de desplegar el sistema:

1. **Railway** — despliegue actual (sección 0).
2. **AWS** — arquitectura objetivo del proyecto de título (secciones 1 a 11).

## 0. Despliegue actual: Railway

| Servicio | URL |
|---|---|
| Frontend | https://statshub-frontend-production.up.railway.app |
| Backend | https://statshub-backend-production.up.railway.app (`/api/salud` responde `ok`) |
| PostgreSQL | Servicio Postgres de Railway (solo red privada) |

- **Despliegue automático:** cada push a `main` de StatsHub-Backend o StatsHub-Frontend vuelve a construir y publicar ese servicio.
- **Backend:** variables en el servicio, entre ellas `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `JWT_SECRET`,
  `FRONTEND_URL` (CORS), `API_PUBLIC_URL` (confirmación de Flow) y las claves de Flow. Railway define `RAILWAY_ENVIRONMENT`,
  y con ella la API confía en su proxy para obtener la IP real del cliente (límites de peticiones).
- **Correo:** Railway bloquea el SMTP saliente en los planes Free, Trial y Hobby, así que la recuperación de
  contraseña usa la API HTTPS de Brevo: `BREVO_API_KEY` y `MAIL_FROM` con un remitente verificado en Brevo
  (por ejemplo `StatsHub Deportivo <correo@gmail.com>`). Sin ellas el correo no se envía.
- **Frontend:** `VITE_API_URL` apunta a la URL pública del backend con `/api`; se lee al construir, así que un
  cambio exige volver a desplegar.
- **Base de datos:** no tiene URL pública, así que las migraciones no se ejecutan con `npm run migrate:up`.
  Cada cambio de esquema se aplica pegando su SQL en Railway → Postgres → Database → Query. Lo mismo para las
  cuentas demo: `npm run create-demo-accounts -- --sql archivo.sql` genera el SQL a pegar.
- **Antes de una presentación:** comprobar `/api/salud`; después, desactivar las cuentas demo.

---

Guía para poner en producción los tres repositorios en AWS, siguiendo la arquitectura del
proyecto de título: **EC2 (API + servicio de ML + Nginx) + RDS PostgreSQL**, con el frontend
servido por Nginx en la misma instancia (opción simple) o por **S3 + CloudFront** (opción escalable).

```
                Internet (HTTPS)
                       │
              ┌────────▼─────────┐       (opcional) CloudFront + S3 para el frontend
              │  Nginx (443/80)  │  EC2 Ubuntu 24.04
              │  /        → dist │
              │  /api     → :3000│──► statshub-api  (Node 22, PM2)  ──► RDS PostgreSQL 17 (Multi-AZ)
              │  /uploads → disco│        │
              └──────────────────┘        └──► statshub-ml (Python 3.12, PM2, 127.0.0.1:8000)
                                          └──► Flow (pagos) · SMTP (correo)
```

## 1. Estructura en el servidor

```
/var/www/statshub/
├── StatsHub-Backend/     # git clone (rama main) → PM2: statshub-api y statshub-ml
├── StatsHub-Database/    # git clone → migraciones y seeds
├── StatsHub-Frontend/    # git clone → npm run build
├── frontend/             # copia de StatsHub-Frontend/dist (lo que sirve Nginx)
└── uploads/              # escudos WebP (UPLOADS_DIR); respaldar o mover a S3
```

Usuario de sistema sin privilegios para correr la aplicación: `statshub` (dueño de `/var/www/statshub`).

## 2. Infraestructura AWS

| Recurso | Configuración recomendada |
|---|---|
| EC2 | t3.small (2 GB), Ubuntu 24.04, disco gp3 20 GB, IP elástica |
| Security Group EC2 | entrada 80/443 desde 0.0.0.0/0; 22 solo desde tu IP |
| RDS | PostgreSQL 17, db.t3.micro/small, **Multi-AZ** (RNF-13), backups automáticos 7 días (RNF-14), cifrado en reposo |
| Security Group RDS | 5432 solo desde el Security Group de la EC2 (nunca público) |
| Route 53 / DNS | `statshub.cl` → IP elástica de la EC2 |

## 3. Preparar la instancia

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y nginx git python3 python3-pip python3-venv postgresql-client certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs build-essential
sudo npm install -g pm2
sudo adduser --system --group --home /var/www/statshub statshub
sudo -u statshub git clone https://github.com/AlexanderAMC/StatsHub-Backend.git  /var/www/statshub/StatsHub-Backend
sudo -u statshub git clone https://github.com/AlexanderAMC/StatsHub-Database.git /var/www/statshub/StatsHub-Database
sudo -u statshub git clone https://github.com/AlexanderAMC/StatsHub-Frontend.git /var/www/statshub/StatsHub-Frontend
sudo -u statshub mkdir -p /var/www/statshub/uploads /var/www/statshub/frontend
```

## 4. Base de datos (RDS)

1. Crear la base y un **usuario de aplicación con permisos mínimos** (no usar `postgres` en la API):

```sql
CREATE DATABASE statshub_deportivo;
CREATE ROLE statshub_app LOGIN PASSWORD '<contraseña larga y aleatoria>';
\c statshub_deportivo
GRANT CONNECT ON DATABASE statshub_deportivo TO statshub_app;
```

2. Descargar el certificado de RDS (la conexión debe ir cifrada):

```bash
sudo -u statshub curl -fsSL -o /var/www/statshub/rds-global-bundle.pem \
  https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
```

3. Aplicar migraciones (con el usuario administrador de RDS, y `DB_SSL=true` + `DB_SSL_CA` en el `.env`) y seeds:

```bash
cd /var/www/statshub/StatsHub-Database
npm ci
cp .env.example .env    # DB_HOST=<endpoint RDS>, DB_USER=<admin RDS>, DB_PASSWORD=...
npm run migrate:up
npm run seed            # roles y categorías (NO usar --demo en producción)
```

4. Dar permisos al usuario de aplicación sobre los esquemas:

```sql
GRANT USAGE ON SCHEMA seguridad, deportivo, pagos, auditoria, analytics TO statshub_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA seguridad, deportivo, pagos, auditoria, analytics TO statshub_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA seguridad, deportivo, pagos, auditoria, analytics TO statshub_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA seguridad, deportivo, pagos, auditoria, analytics
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO statshub_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA seguridad, deportivo, pagos, auditoria, analytics
  GRANT USAGE, SELECT ON SEQUENCES TO statshub_app;
```

> Base existente creada con los scripts antiguos (`install.sql`/`schemas/`): `npm run migrate:baseline` y luego `npm run migrate:up`.

## 5. Backend y servicio de ML

```bash
cd /var/www/statshub/StatsHub-Backend
npm ci --omit=dev
npm install-scripts approve bcrypt && npm rebuild bcrypt   # npm bloquea los scripts de instalación por defecto
python3 -m venv ml-service/.venv && ml-service/.venv/bin/pip install -r ml-service/requirements.txt
cp .env.example .env && chmod 600 .env
```

Variables de producción en `.env` (ver `.env.example`):

| Variable | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `FRONTEND_URL` / `FRONTEND_PUBLIC_URL` | `https://statshub.cl` |
| `API_PUBLIC_URL` | `https://statshub.cl` (Flow notifica a `/api/pagos/flow/confirmacion`) |
| `TRUST_PROXY` | `1` (detrás de Nginx) |
| `DB_*` | endpoint de RDS y usuario `statshub_app` |
| `DB_SSL` / `DB_SSL_CA` | `true` y `/var/www/statshub/rds-global-bundle.pem` (RDS rechaza conexiones sin cifrar) |
| `JWT_SECRET` | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `UPLOADS_DIR` | `/var/www/statshub/uploads` |
| `ML_SERVICE_URL` | `http://127.0.0.1:8000` |
| `BREVO_API_KEY` o `SMTP_*`, y `MAIL_FROM` | proveedor de correo (Brevo por API, o SMTP: Amazon SES, Gmail Workspace, etc.) |
| `FLOW_API_URL`, `FLOW_API_KEY`, `FLOW_SECRET_KEY` | credenciales de Flow (primero sandbox) |

Crear el administrador (la contraseña no queda en ningún archivo):

```bash
ADMIN_EMAIL=admin@statshub.cl ADMIN_PASSWORD='<contraseña segura>' npm run create-admin
```

Cuentas de demostración (opcional, para una presentación): una por perfil (administrador, organizador,
equipo, jugador, árbitro, estadígrafo y público), vinculadas a la liga de `seeds/06_demo_basquet.sql`.
Con `--sql` no toca la base y escribe un SQL listo para pegar en una consola sin acceso directo (Railway):

```bash
DEMO_PASSWORD='<contraseña segura>' npm run create-demo-accounts
DEMO_PASSWORD='<contraseña segura>' npm run create-demo-accounts -- --sql cuentas-demo.sql
```

Al terminar la presentación, desactívalas (bloque final del SQL generado, o desde Usuarios).

Levantar los procesos con PM2:

```bash
ML_PYTHON=/var/www/statshub/StatsHub-Backend/ml-service/.venv/bin/python \
  pm2 start deploy/ecosystem.config.js --env production
pm2 save && pm2 startup          # ejecutar el comando que imprime pm2 startup
pm2 logs statshub-api            # ver logs
curl http://127.0.0.1:3000/api/salud   # → {"estado":"ok"}
curl http://127.0.0.1:8000/health      # → {"status":"ok"}
```

## 6. Frontend

```bash
cd /var/www/statshub/StatsHub-Frontend
npm ci
VITE_API_URL=https://statshub.cl/api npm run build
rsync -a --delete dist/ /var/www/statshub/frontend/
```

**Opción S3 + CloudFront:** subir `dist/` a un bucket privado con OAC, CloudFront con certificado ACM,
comportamiento por defecto → S3 (error 403/404 → `/index.html`, código 200) y comportamiento `/api/*`
→ origen EC2. En ese caso Nginx solo atiende `/api` y `/uploads`.

## 7. Nginx y HTTPS

El certificado se obtiene **antes** de activar el sitio: la configuración ya referencia los archivos
del certificado y `nginx -t` fallaría si aún no existen. Requiere que el DNS ya apunte al servidor.

```bash
# 1) Certificado Let's Encrypt (RNF-06) con Nginx detenido; la renovación automática reutiliza los hooks
sudo systemctl stop nginx
sudo certbot certonly --standalone -d statshub.cl -d www.statshub.cl -m <tu correo> --agree-tos --no-eff-email \
  --pre-hook "systemctl stop nginx" --post-hook "systemctl start nginx"

# 2) Sitio (reemplaza statshub.cl por tu dominio si es otro)
sudo cp /var/www/statshub/StatsHub-Backend/deploy/nginx/statshub.conf /etc/nginx/sites-available/statshub
sudo sed -i 's/statshub\.cl/<tu-dominio>/g' /etc/nginx/sites-available/statshub
sudo ln -sf /etc/nginx/sites-available/statshub /etc/nginx/sites-enabled/statshub
sudo rm -f /etc/nginx/sites-enabled/default
sudo chmod 755 /var/www/statshub
sudo nginx -t && sudo systemctl start nginx
sudo certbot renew --dry-run
```

La configuración ya incluye: redirección a HTTPS, HSTS, cabeceras de seguridad, proxy sin buffer para
el tiempo real (`/api/tiempo-real`), límite de peticiones por IP y caché de los archivos estáticos.

## 8. Flow (pagos)

1. Probar primero en **sandbox** (`FLOW_API_URL=https://sandbox.flow.cl/api`) con las credenciales de prueba de Flow.
2. En el panel de Flow no hace falta registrar URLs: StatsHub envía `urlConfirmation` y `urlReturn` en cada cobro,
   construidas desde `API_PUBLIC_URL`. Deben ser accesibles desde internet por HTTPS.
3. Al pasar a producción cambiar `FLOW_API_URL=https://www.flow.cl/api` y las claves de producción, y reiniciar:
   `pm2 restart statshub-api`.

## 9. Respaldos y recuperación (RNF-14, RNF-15)

- **RDS:** snapshots automáticos diarios (retención 7 días) + Multi-AZ. Restauración a un punto en el tiempo
  desde la consola de RDS (objetivo RTO < 4 h).
- **Escudos:** respaldar `/var/www/statshub/uploads` (p. ej. `aws s3 sync` diario por cron) o configurar la API para S3.
- **Dump adicional opcional** (cron diario):
  `pg_dump -Fc -h <endpoint> -U <admin> statshub_deportivo > /var/backups/statshub-$(date +\%F).dump`
- Probar una restauración completa al menos una vez antes del lanzamiento y documentar el tiempo obtenido.

## 10. Actualizar a una nueva versión

```bash
cd /var/www/statshub/StatsHub-Database && git pull && npm ci && npm run migrate:up
cd /var/www/statshub/StatsHub-Backend  && git pull && npm ci --omit=dev && pm2 reload deploy/ecosystem.config.js --env production
cd /var/www/statshub/StatsHub-Frontend && git pull && npm ci && VITE_API_URL=https://statshub.cl/api npm run build && rsync -a --delete dist/ /var/www/statshub/frontend/
```

Las migraciones se aplican **antes** de reiniciar la API. Cada repositorio tiene CI en GitHub Actions
(`.github/workflows/ci.yml`) que ejecuta lint/tests en cada push a `develop` y `main`.

## 11. Lista de verificación antes de abrir al público

- [ ] `NODE_ENV=production`, `JWT_SECRET` aleatorio y `.env` con permisos `600`
- [ ] La API usa `statshub_app`, no el usuario administrador de RDS
- [ ] RDS sin acceso público; puerto 22 de la EC2 restringido a tu IP
- [ ] HTTPS activo y `http://` redirige a `https://`
- [ ] `GET /api/salud` responde `ok`; `pm2 status` sin reinicios en bucle
- [ ] Correo de recuperación de contraseña recibido de verdad (Brevo o SMTP configurado)
- [ ] Pago de prueba en Flow sandbox: el equipo pasa a "Inscrito" y el comprobante se ve
- [ ] Administrador creado con `npm run create-admin`; sin cuentas de prueba (`seed --demo`) en producción; cuentas demo desactivadas tras la presentación
- [ ] Snapshot de RDS verificado y restauración probada
- [ ] CloudWatch: alarma de CPU > 70 % y de estado de la instancia (KPI-01)
