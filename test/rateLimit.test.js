const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter, apiLimiter } = require('../src/middleware/rateLimit');

// Simula req/res de Express lo justo para el limitador.
function call(mw, { ip = '1.1.1.1', path = '/torneos' } = {}) {
  let status = 200;
  let passed = false;
  const res = { set() {}, status(code) { status = code; return this; }, json() { return this; } };
  mw({ ip, path }, res, () => { passed = true; });
  return { status, passed };
}

test('createRateLimiter corta con 429 al superar el máximo, por IP', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, message: 'x' });
  assert.equal(call(limiter).passed, true);
  assert.equal(call(limiter).passed, true);
  assert.equal(call(limiter).status, 429);
  assert.equal(call(limiter, { ip: '2.2.2.2' }).passed, true, 'otra IP tiene su propio contador');
});

test('apiLimiter no limita el tiempo real, las notificaciones de Flow ni la salud', () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    for (let i = 0; i < 700; i += 1) {
      assert.equal(call(apiLimiter, { ip: '9.9.9.9', path: '/tiempo-real' }).passed, true);
      assert.equal(call(apiLimiter, { ip: '9.9.9.9', path: '/pagos/flow/confirmacion' }).passed, true);
      assert.equal(call(apiLimiter, { ip: '9.9.9.9', path: '/salud' }).passed, true);
    }
  } finally {
    process.env.NODE_ENV = previous;
  }
});

test('apiLimiter limita el resto de la API por IP (600 por 15 minutos por defecto)', () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    let last;
    for (let i = 0; i < 601; i += 1) last = call(apiLimiter, { ip: '8.8.8.8', path: '/partidos' });
    assert.equal(last.status, 429);
    assert.equal(call(apiLimiter, { ip: '7.7.7.7', path: '/partidos' }).passed, true);
  } finally {
    process.env.NODE_ENV = previous;
  }
});
