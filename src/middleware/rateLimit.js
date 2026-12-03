// Rate limiter en memoria con ventana fija. Suficiente para una sola instancia del servidor;
// con varias instancias haría falta un almacén compartido (p. ej. Redis).
function createRateLimiter({ windowMs, max, keyGenerator = (req) => req.ip, message }) {
  const hits = new Map();

  const limiter = (req, res, next) => {
    const now = Date.now();
    const key = keyGenerator(req);
    let entry = hits.get(key);

    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;

    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: message });
    }

    return next();
  };

  // Limpieza periódica de entradas vencidas; unref() para no impedir que el proceso termine.
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (now >= entry.resetAt) hits.delete(key);
    }
  }, windowMs);
  cleanup.unref();

  return limiter;
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

// Login: por IP + correo, para frenar fuerza bruta sobre una cuenta concreta.
const loginLimiter = createRateLimiter({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  keyGenerator: (req) => {
    const correo = typeof req.body?.correo === 'string' ? req.body.correo.trim().toLowerCase() : '';
    return `${req.ip}|${correo}`;
  },
  message: 'Demasiados intentos de inicio de sesión. Intenta de nuevo en unos minutos.',
});

const registerLimiter = createRateLimiter({
  windowMs: ONE_HOUR,
  max: 10,
  message: 'Demasiados registros desde esta conexión. Intenta más tarde.',
});

// Recuperación de contraseña: evita usar el formulario para enviar correos masivos.
const forgotLimiter = createRateLimiter({
  windowMs: ONE_HOUR,
  max: 5,
  message: 'Demasiadas solicitudes de recuperación. Intenta más tarde.',
});

// Subida de archivos (escudos): protege la CPU del procesamiento de imágenes.
const uploadLimiter = createRateLimiter({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  keyGenerator: (req) => req.user?.id ?? req.ip,
  message: 'Demasiadas subidas de archivos. Intenta en unos minutos.',
});

// Límite general de la API por IP: frena el abuso y los barridos automatizados sin molestar el uso normal
// (una pantalla hace unas 10-15 peticiones). Configurable con API_RATE_LIMIT (peticiones por 15 minutos).
// No aplica a la conexión de tiempo real (es una sola petición larga), a las notificaciones de Flow
// (vienen de sus servidores) ni al chequeo de salud. Desactivado en las pruebas automáticas.
const API_EXEMPT = [/^\/tiempo-real$/, /^\/pagos\/flow\//, /^\/salud$/];
const generalLimiter = createRateLimiter({
  windowMs: FIFTEEN_MINUTES,
  max: Number(process.env.API_RATE_LIMIT) || 600,
  message: 'Demasiadas solicitudes desde tu conexión. Espera unos minutos e inténtalo de nuevo.',
});
const apiLimiter = (req, res, next) => {
  if (process.env.NODE_ENV === 'test' || API_EXEMPT.some((re) => re.test(req.path))) return next();
  return generalLimiter(req, res, next);
};

module.exports = { createRateLimiter, loginLimiter, registerLimiter, forgotLimiter, uploadLimiter, apiLimiter };
