// Plantillas de correo con la identidad de StatsHub (la misma de la pantalla de inicio de sesión:
// fondo tinta, degradado violeta-fucsia, acentos ámbar, tipografía condensada y el marcador "en vivo").
// Cada una devuelve { subject, text, html }; el texto plano queda para los clientes que no muestran HTML.
// El HTML usa tablas y estilos en línea (lo que respetan Gmail y Outlook). El logo se carga desde el
// frontend público; si el cliente bloquea imágenes, el diseño se sostiene igual con su texto alternativo.
const BRAND = {
  name: 'StatsHub Deportivo',
  tagline: 'Cada jugada, al instante.',
  ink: '#1B0B3A',
  inkSoft: '#2A1456',
  violet: '#7C3AED',
  violetDark: '#4C1D95',
  fuchsia: '#C026D3',
  amber: '#F59E0B',
  gold: '#FCD34D',
  orange: '#F97316',
  muted: '#6B5B8C',
  background: '#EFEAF8',
};

const FONT = "Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const DISPLAY = "'Barlow Condensed', 'Arial Narrow', 'Roboto Condensed', Impact, Arial, sans-serif";
const STRIPE = `linear-gradient(90deg, ${BRAND.violetDark}, ${BRAND.violet} 35%, ${BRAND.fuchsia} 65%, ${BRAND.amber})`;
const ACCENT = `linear-gradient(135deg, ${BRAND.gold} 0%, ${BRAND.amber} 45%, ${BRAND.orange} 100%)`;

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const initialsOf = (nombre) =>
  String(nombre || '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'TÚ';

function layout({ appUrl, preheader, title, chip, headline, headlineAccent, body }) {
  const base = String(appUrl || '').replace(/\/$/, '');
  const logo = base
    ? `<img src="${escapeHtml(base)}/pwa-192.png" width="52" height="52" alt="SH" style="display:block;width:52px;height:52px;border-radius:14px;border:0;background:${BRAND.inkSoft};color:${BRAND.gold};font:800 18px/52px ${DISPLAY};text-align:center;">`
    : `<div style="width:52px;height:52px;border-radius:14px;background:${ACCENT};background-color:${BRAND.amber};text-align:center;font:800 22px/52px ${DISPLAY};color:${BRAND.ink};">SH</div>`;
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>
  @media (max-width: 480px) {
    .sh-pad { padding-left: 22px !important; padding-right: 22px !important; }
    .sh-headline { font-size: 34px !important; }
    .sh-clock { font-size: 34px !important; }
    .sh-btn { padding: 14px 20px !important; font-size: 16px !important; letter-spacing: 1px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${BRAND.background};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.background};">
  <tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;border-radius:20px;overflow:hidden;background:#ffffff;box-shadow:0 30px 60px -30px rgba(76,29,149,0.45);">

      <!-- Encabezado: la portada del login en pequeño -->
      <tr><td class="sh-pad" style="background-color:${BRAND.ink};background-image:radial-gradient(120% 90% at 100% 0%, rgba(192,38,211,0.55), transparent 60%), radial-gradient(90% 80% at 0% 100%, rgba(124,58,237,0.55), transparent 65%);padding:30px 36px 34px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="vertical-align:middle;">${logo}</td>
          <td style="padding-left:14px;vertical-align:middle;line-height:1;">
            <div style="font:800 26px/1 ${DISPLAY};color:#ffffff;letter-spacing:0.5px;">StatsHub</div>
            <div style="font:800 14px/1.2 ${DISPLAY};color:${BRAND.gold};letter-spacing:4px;text-transform:uppercase;padding-top:3px;">Deportivo</div>
          </td>
        </tr></table>
        <div style="padding-top:28px;">
          <span style="display:inline-block;padding:6px 14px;border-radius:999px;border:1px solid rgba(245,158,11,0.45);background:rgba(245,158,11,0.14);font:700 11px ${FONT};letter-spacing:2px;text-transform:uppercase;color:${BRAND.gold};">
            <span style="color:${BRAND.amber};">&#9679;</span>&nbsp; ${escapeHtml(chip)}
          </span>
        </div>
        <h1 class="sh-headline" style="margin:16px 0 0;font:800 42px/0.98 ${DISPLAY};color:#ffffff;text-transform:uppercase;letter-spacing:0.5px;">
          ${escapeHtml(headline)}<br><span style="color:${BRAND.gold};">${escapeHtml(headlineAccent)}</span>
        </h1>
      </td></tr>
      <tr><td style="height:5px;line-height:5px;font-size:0;background-color:${BRAND.violet};background-image:${STRIPE};">&nbsp;</td></tr>

      <!-- Cuerpo -->
      <tr><td class="sh-pad" style="padding:32px 36px 8px;font:400 15px/1.65 ${FONT};color:${BRAND.ink};">
        ${body}
      </td></tr>

      <!-- Pie -->
      <tr><td class="sh-pad" style="padding:24px 36px 28px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #EEE9F7;"><tr>
          <td style="padding-top:20px;font:400 12px/1.6 ${FONT};color:${BRAND.muted};">
            <div style="font:800 15px ${DISPLAY};letter-spacing:1px;text-transform:uppercase;color:${BRAND.ink};">
              StatsHub <span style="color:${BRAND.violet};">Deportivo</span>
              <span style="color:${BRAND.amber};">&nbsp;·&nbsp;</span>
              <span style="color:${BRAND.muted};">${escapeHtml(BRAND.tagline)}</span>
            </div>
            <div style="padding-top:6px;">Torneos, actas en vivo, posiciones y estadísticas de tu liga.${base ? ` <a href="${escapeHtml(base)}" target="_blank" style="color:${BRAND.violet};text-decoration:none;font-weight:600;">Ir a StatsHub &rarr;</a>` : ''}</div>
            <div style="padding-top:10px;">Este es un correo automático: por favor no lo respondas.</div>
          </td>
        </tr></table>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

function resetPasswordEmail({ nombre, link, horas = 1, appUrl }) {
  const vigencia = `${horas} hora${horas === 1 ? '' : 's'}`;
  const reloj = `${String(Math.round(horas * 60)).padStart(2, '0')}:00`;
  const subject = `Recupera tu acceso a ${BRAND.name}`;
  const text = [
    `Hola ${nombre}:`,
    '',
    `Recibimos una solicitud para restablecer la contraseña de tu cuenta de ${BRAND.name}.`,
    `Para crear una nueva, abre este enlace (válido por ${vigencia} y de un solo uso):`,
    link,
    '',
    'Si no lo solicitaste, ignora este correo: tu contraseña actual seguirá funcionando.',
    '',
    `— ${BRAND.name} · ${BRAND.tagline}`,
  ].join('\n');
  const safeLink = escapeHtml(link);
  const crest = (content, background, color) =>
    `<div style="width:44px;height:44px;border-radius:50%;margin:0 auto;background-color:${color === '#ffffff' ? BRAND.fuchsia : BRAND.amber};background-image:${background};text-align:center;font:800 17px/44px ${DISPLAY};color:${color};box-shadow:0 0 0 3px rgba(255,255,255,0.12);">${content}</div>`;

  const html = layout({
    appUrl,
    title: subject,
    preheader: `Crea una nueva contraseña para tu cuenta. El enlace vence en ${vigencia}.`,
    chip: 'Seguridad de tu cuenta',
    headline: 'Recupera tu acceso,',
    headlineAccent: 'en un minuto.',
    body: `
        <p style="margin:0 0 12px;font-size:16px;">Hola <strong>${escapeHtml(nombre)}</strong>,</p>
        <p style="margin:0 0 24px;">Alguien (ojalá tú) pidió restablecer la contraseña de tu cuenta. Crea una nueva y vuelve a la cancha: tus torneos, partidos y estadísticas te esperan.</p>

        <!-- Marcador: el enlace "en juego" con su tiempo restante -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px;border-radius:16px;background-color:${BRAND.ink};background-image:linear-gradient(135deg, ${BRAND.ink}, ${BRAND.inkSoft});border:1px solid rgba(252,211,77,0.35);">
          <tr><td style="padding:16px 20px 4px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
              <td style="font:700 10px ${FONT};letter-spacing:2px;text-transform:uppercase;">
                <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#DC3545;color:#ffffff;">&#9679; Enlace activo</span>
              </td>
              <td align="right" style="font:700 12px ${DISPLAY};letter-spacing:1.5px;text-transform:uppercase;color:rgba(255,255,255,0.55);">Un solo uso</td>
            </tr></table>
          </td></tr>
          <tr><td style="padding:12px 20px 18px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
              <td width="30%" align="center" style="vertical-align:top;">
                ${crest(escapeHtml(initialsOf(nombre)), ACCENT, BRAND.ink)}
                <div style="padding-top:8px;font:700 11px ${FONT};letter-spacing:1px;text-transform:uppercase;color:rgba(255,255,255,0.75);">Tu cuenta</div>
              </td>
              <td width="40%" align="center" style="vertical-align:top;">
                <div class="sh-clock" style="display:inline-block;padding:4px 14px;border-radius:12px;background:rgba(0,0,0,0.35);font:800 40px/1.05 ${DISPLAY};color:${BRAND.gold};text-shadow:0 0 18px rgba(252,211,77,0.55);letter-spacing:1px;">${reloj}</div>
                <div style="padding-top:8px;font:700 10px ${FONT};letter-spacing:1.5px;text-transform:uppercase;color:rgba(255,255,255,0.55);">Tiempo para usarlo</div>
              </td>
              <td width="30%" align="center" style="vertical-align:top;">
                ${crest('&#10003;', `linear-gradient(135deg, #6366F1, ${BRAND.fuchsia})`, '#ffffff')}
                <div style="padding-top:8px;font:700 11px ${FONT};letter-spacing:1px;text-transform:uppercase;color:rgba(255,255,255,0.75);">Nueva clave</div>
              </td>
            </tr></table>
          </td></tr>
          <tr><td style="padding:0 20px 18px;">
            <div style="height:4px;border-radius:999px;background:rgba(255,255,255,0.12);overflow:hidden;font-size:0;line-height:4px;">
              <div style="width:100%;height:4px;background-color:${BRAND.amber};background-image:${ACCENT};font-size:0;line-height:4px;">&nbsp;</div>
            </div>
          </td></tr>
        </table>

        <!-- Botón principal -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px;"><tr><td align="center">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="border-radius:12px;background-color:${BRAND.amber};background-image:${ACCENT};box-shadow:0 12px 24px -12px rgba(249,115,22,0.9);">
              <a href="${safeLink}" target="_blank" class="sh-btn" style="display:inline-block;padding:15px 34px;font:800 18px ${DISPLAY};letter-spacing:1.5px;text-transform:uppercase;color:${BRAND.ink};text-decoration:none;border-radius:12px;">Crear nueva contraseña &rarr;</a>
            </td>
          </tr></table>
        </td></tr></table>

        <p style="margin:0 0 6px;font-size:12px;color:${BRAND.muted};">¿El botón no funciona? Copia este enlace en tu navegador:</p>
        <p style="margin:0 0 24px;font-size:12px;line-height:1.5;word-break:break-all;"><a href="${safeLink}" target="_blank" style="color:${BRAND.violet};">${safeLink}</a></p>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;"><tr>
          <td style="padding:14px 16px;border-radius:12px;background:#F5F0FF;border-left:4px solid ${BRAND.violet};font-size:13px;line-height:1.55;color:${BRAND.ink};">
            <strong>¿No fuiste tú?</strong> Ignora este correo: nadie puede cambiar tu contraseña sin este enlace, y tu clave actual sigue funcionando.
          </td>
        </tr></table>`,
  });
  return { subject, text, html };
}

module.exports = { resetPasswordEmail, escapeHtml, initialsOf };
