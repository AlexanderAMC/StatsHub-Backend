# StatsHub Backend

API REST oficial de StatsHub Deportivo.

---

# Tecnologías

- Node.js 22 + Express 5
- PostgreSQL 17 (`pg`)
- JWT y bcrypt
- helmet, CORS y límite de peticiones
- dotenv

Detalle en el [README](README.md).

---

# Requisitos

- Node.js 22.19.0 (`.nvmrc`)
- PostgreSQL 17
- Git
- Python 3.12 (solo para el servicio de ML, opcional)

---

# Instalación

Clonar repositorio:

```bash
git clone https://github.com/AlexanderAMC/StatsHub-Backend.git
```

Entrar al proyecto:

```bash
cd StatsHub-Backend
```

Instalar dependencias:

```bash
npm install
```

---

# Configuración

Copiar la plantilla y completarla (cada variable está explicada en el archivo):

```bash
cp .env.example .env
```

Obligatorias: `DB_PASSWORD` (o `DATABASE_URL`) y `JWT_SECRET` (mínimo 32 caracteres, distinto en cada entorno):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Guía completa en [INSTALACION.md](INSTALACION.md).

⚠ Nunca subir el archivo `.env`.

---

# Ejecución

Modo desarrollo:

```bash
npm run dev
```

Producción:

```bash
npm start
```

---

# Pruebas

Ejecutar pruebas:

```bash
npm test
```

Las pruebas de integración necesitan `TEST_DATABASE_URL` apuntando a una base desechable (ver [INSTALACION.md](INSTALACION.md)); sin ella se omiten.

---

# Estructura de ramas

```txt
main
develop

feature/AlexanderMendez
feature/DanielBalcarce
feature/JuanVillagran
feature/DanielPincheira
```

---

# Flujo de Trabajo

Actualizar develop:

```bash
git checkout develop

git pull origin develop
```

Cambiar a rama personal:

```bash
git checkout feature/TuNombre
```

Actualizar rama:

```bash
git merge develop
```

Subir cambios:

```bash
git add .

git commit -m "feat: descripción"

git push
```

---

# Pull Request

Todos los Pull Request deben apuntar a:

```txt
develop
```

Nunca directamente a:

```txt
main
```

El Pull Request debe contener:

- Objetivo
- Endpoints afectados
- Pruebas realizadas
- Evidencias

Checklist:

- [ ] API funciona correctamente
- [ ] Probado localmente
- [ ] No contiene credenciales
- [ ] Documentación actualizada

---

# Estándares Backend

- Rutas en `src/routes/`, lógica en `src/controllers/`, middleware en `src/middleware/`
- Permisos verificados en el servidor en cada ruta (`can(...)` / `requirePermission`)
- Validaciones obligatorias (`src/utils/http.js` y `src/utils/validators.js`)
- Manejo de errores con `AppError` (`src/utils/errors.js`)
- Uso de variables de entorno obligatorio (nunca credenciales en el código)
- Cada cambio con su prueba en `test/`

---

# Convención de Commits

```txt
feat:
fix:
docs:
refactor:
test:
```

Ejemplo:

```txt
feat: endpoint crear torneo
```

---

# Prohibido

❌ Push directo a main

❌ Push directo a develop

❌ Subir .env

❌ Subir credenciales

❌ Subir JWT Secrets

❌ Subir claves AWS

❌ Eliminar endpoints sin consenso

---

# Objetivo

Desarrollar una API REST segura, escalable y mantenible para StatsHub Deportivo.