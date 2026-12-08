const nodemailer = require('nodemailer');

// Envío de correos (recuperación de contraseña). Proveedores, en este orden:
//   1. Brevo por su API HTTPS (BREVO_API_KEY). Es el que se usa en Railway: sus planes Free/Trial/Hobby
//      bloquean el SMTP saliente y solo permiten APIs HTTPS.
//   2. SMTP (SMTP_HOST), para servidores que sí lo permiten (p. ej. EC2 con Amazon SES).
//   3. Sin proveedor: en desarrollo el correo se escribe en la consola para poder probar el flujo;
//      en producción solo se avisa que no se envió, sin el contenido (el enlace permite cambiar la contraseña).
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const DEFAULT_FROM = 'StatsHub Deportivo <no-responder@statshub.cl>';

let transporter = null;

function getTransporter() {
  if (!process.env.SMTP_HOST) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
    });
  }
  return transporter;
}

// "Nombre <correo@dominio>" o "correo@dominio" → { name?, email }
function parseFrom(value) {
  const from = (value || DEFAULT_FROM).trim();
  const match = from.match(/^(.*?)\s*<([^<>\s]+)>$/);
  if (!match) return { email: from };
  const name = match[1].replace(/^"|"$/g, '').trim();
  return name ? { name, email: match[2] } : { email: match[2] };
}

const mailProvider = () => (process.env.BREVO_API_KEY ? 'brevo' : process.env.SMTP_HOST ? 'smtp' : null);

async function sendWithBrevo({ to, subject, text, html }) {
  const response = await fetch(BREVO_URL, {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: parseFrom(process.env.MAIL_FROM),
      to: [{ email: to }],
      subject,
      textContent: text,
      ...(html && { htmlContent: html }),
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(`Brevo respondió ${response.status}${data.message ? `: ${data.message}` : ''}`);
    error.status = response.status;
    throw error;
  }
}

async function sendMail({ to, subject, text, html }) {
  const provider = mailProvider();
  if (provider === 'brevo') {
    await sendWithBrevo({ to, subject, text, html });
    return { delivered: true, provider };
  }
  if (provider === 'smtp') {
    await getTransporter().sendMail({ from: process.env.MAIL_FROM || DEFAULT_FROM, to, subject, text, html });
    return { delivered: true, provider };
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn(`📧 Correo no enviado ("${subject}"): falta BREVO_API_KEY o SMTP_HOST.`);
  } else if (process.env.NODE_ENV !== 'test') {
    console.log(`\n📧 [correo de desarrollo] Para: ${to}\nAsunto: ${subject}\n${text}\n`);
  }
  return { delivered: false, provider: null };
}

module.exports = { sendMail, parseFrom, mailProvider };
