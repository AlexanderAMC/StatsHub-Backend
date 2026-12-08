const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { sendMail, parseFrom, mailProvider } = require('../src/services/mailer');

const KEYS = ['BREVO_API_KEY', 'SMTP_HOST', 'MAIL_FROM', 'NODE_ENV'];
const saved = {};
const realFetch = global.fetch;
beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.NODE_ENV = 'test';
});
afterEach(() => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  global.fetch = realFetch;
});

test('parseFrom separa nombre y correo del remitente', () => {
  assert.deepEqual(parseFrom('StatsHub Deportivo <equipo@gmail.com>'), { name: 'StatsHub Deportivo', email: 'equipo@gmail.com' });
  assert.deepEqual(parseFrom('"StatsHub" <a@b.cl>'), { name: 'StatsHub', email: 'a@b.cl' });
  assert.deepEqual(parseFrom('solo@correo.cl'), { email: 'solo@correo.cl' });
});

test('mailProvider prefiere Brevo, luego SMTP', () => {
  assert.equal(mailProvider(), null);
  process.env.SMTP_HOST = 'smtp.test';
  assert.equal(mailProvider(), 'smtp');
  process.env.BREVO_API_KEY = 'clave-test';
  assert.equal(mailProvider(), 'brevo');
});

test('sin proveedor no se envía nada', async () => {
  assert.deepEqual(await sendMail({ to: 'a@b.cl', subject: 's', text: 't' }), { delivered: false, provider: null });
});

test('en producción sin proveedor no se escribe el contenido del correo en el log', async (t) => {
  process.env.NODE_ENV = 'production';
  const logs = [];
  t.mock.method(console, 'log', (...a) => logs.push(a.join(' ')));
  t.mock.method(console, 'warn', (...a) => logs.push(a.join(' ')));
  await sendMail({ to: 'a@b.cl', subject: 'Restablecer', text: 'https://app/restablecer?token=SECRETO' });
  assert.ok(logs.length > 0);
  assert.ok(logs.every((l) => !l.includes('SECRETO') && !l.includes('a@b.cl')), 'ni el enlace ni el destinatario');
});

test('Brevo: envía por la API HTTPS con la clave en la cabecera', async () => {
  process.env.BREVO_API_KEY = 'clave-test';
  process.env.MAIL_FROM = 'StatsHub Deportivo <equipo@gmail.com>';
  let request;
  global.fetch = async (url, init) => { request = { url, init }; return new Response(JSON.stringify({ messageId: 'x' }), { status: 201 }); };
  const result = await sendMail({ to: 'eva@test.cl', subject: 'Asunto', text: 'Hola' });
  assert.deepEqual(result, { delivered: true, provider: 'brevo' });
  assert.equal(request.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.headers['api-key'], 'clave-test');
  assert.deepEqual(JSON.parse(request.init.body), {
    sender: { name: 'StatsHub Deportivo', email: 'equipo@gmail.com' },
    to: [{ email: 'eva@test.cl' }],
    subject: 'Asunto',
    textContent: 'Hola',
  });
});

test('Brevo: un rechazo se convierte en error con el estado', async () => {
  process.env.BREVO_API_KEY = 'mala';
  global.fetch = async () => new Response(JSON.stringify({ code: 'unauthorized', message: 'Key not found' }), { status: 401 });
  await assert.rejects(sendMail({ to: 'a@b.cl', subject: 's', text: 't' }), (e) => e.status === 401 && /Key not found/.test(e.message));
});
