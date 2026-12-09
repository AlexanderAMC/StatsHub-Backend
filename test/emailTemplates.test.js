const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resetPasswordEmail, escapeHtml, initialsOf } = require('../src/services/emailTemplates');

const link = 'https://app.test/restablecer?token=abc123';

test('correo de recuperación: asunto, texto y HTML con la marca y el enlace', () => {
  const mail = resetPasswordEmail({ nombre: 'Eva', link, horas: 1 });
  assert.match(mail.subject, /StatsHub Deportivo/);
  assert.match(mail.text, /Hola Eva:/);
  assert.ok(mail.text.includes(link));
  assert.match(mail.text, /1 hora\b/);
  assert.match(mail.html, /^<!DOCTYPE html>/);
  assert.match(mail.html, /StatsHub Deportivo/);
  assert.match(mail.html, /Crear nueva contraseña/);
  assert.ok(mail.html.includes(`href="${link}"`));
  assert.ok(!/<img/i.test(mail.html), 'sin URL de la app no hay imagen externa');
  const conLogo = resetPasswordEmail({ nombre: 'Eva Soto', link, appUrl: 'https://app.test/' });
  assert.ok(conLogo.html.includes('src="https://app.test/pwa-192.png"'), 'logo desde el frontend público');
  assert.match(conLogo.html, /alt="SH"/, 'con texto alternativo si se bloquean las imágenes');
  assert.match(conLogo.html, />ES</, 'iniciales del usuario en el marcador');
  assert.match(conLogo.html, />60:00</, 'tiempo de vigencia en el marcador');
});

test('correo de recuperación: escapa el nombre para que no inyecte HTML', () => {
  const mail = resetPasswordEmail({ nombre: '<b>Eva</b> & "Co"', link });
  assert.ok(!mail.html.includes('<b>Eva</b>'));
  assert.ok(mail.html.includes('&lt;b&gt;Eva&lt;/b&gt; &amp; &quot;Co&quot;'));
  assert.equal(escapeHtml(null), '');
  assert.equal(initialsOf(''), 'TÚ');
  assert.equal(initialsOf('ana maría pérez'), 'AM');
});
