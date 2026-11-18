// Reusable SMTP email helper for Hope Haven Library — Library Management System.
//
// Any code path that calls createNotification() already triggers a system
// notification. This module adds an email copy when SMTP settings are present.
// Email delivery is deliberately best-effort: failures never remove the saved
// in-system notification and never undo the transaction that raised it.

const nodemailer = require('nodemailer');
const { pool } = require('../config/db');
const BRAND = require('../config/branding');
const { EMAIL_ADDRESS_RE, smtpConfigFromEnv } = require('./smtpConfig');

const EMAIL_LOGS_READY = (async () => {
  try {
    await pool.execute(
      `CREATE TABLE IF NOT EXISTS email_delivery_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NULL,
        notification_id INT NULL,
        recipient VARCHAR(255) NOT NULL,
        subject VARCHAR(255) NOT NULL,
        status ENUM('sent','failed','disabled','invalid') NOT NULL,
        error TEXT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_email_logs_user (user_id),
        INDEX idx_email_logs_status (status)
      )`
    );
  } catch (err) {
    console.error('[email] Could not ensure email_delivery_logs table:', err.message);
  }
})();

function transporterFromEnv() {
  const config = smtpConfigFromEnv();
  if (!config.configured) return null;
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000
  });
}

function getSmtpConfigStatus() {
  const config = smtpConfigFromEnv();
  return {
    configured: config.configured,
    missing: config.missing,
    invalid: config.invalid,
    senderName: config.fromName
  };
}

async function verifySmtpConnection() {
  const config = smtpConfigFromEnv();
  if (!config.configured) {
    return { configured: false, verified: false, missing: config.missing, invalid: config.invalid };
  }
  try {
    await transporterFromEnv().verify();
    return { configured: true, verified: true, missing: [], invalid: [] };
  } catch (error) {
    return { configured: true, verified: false, missing: [], invalid: [], error };
  }
}

async function sendTransactionalEmail({ to, subject, text, html }) {
  const config = smtpConfigFromEnv();
  if (!config.configured) {
    const error = new Error('SMTP is not configured');
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }
  const transporter = transporterFromEnv();
  return transporter.sendMail({
    from: { name: config.fromName, address: config.from },
    to,
    subject,
    text,
    html
  });
}

async function sendSmtpTestEmail(to) {
  const verification = await verifySmtpConnection();
  if (!verification.verified) {
    const error = new Error(verification.configured
      ? 'SMTP connection or authentication failed'
      : 'SMTP is not configured');
    error.code = verification.configured ? 'SMTP_VERIFY_FAILED' : 'SMTP_NOT_CONFIGURED';
    throw error;
  }
  return sendTransactionalEmail({
    to,
    subject: `${BRAND.name} SMTP delivery test`,
    text: `This test message confirms that ${BRAND.name} can deliver email using the configured SMTP server.`,
    html: `<p>This test message confirms that ${BRAND.name} can deliver email using the configured SMTP server.</p>`
  });
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function logDelivery({ userId, notificationId, recipient, subject, status, error }) {
  await EMAIL_LOGS_READY;
  try {
    await pool.execute(
      `INSERT INTO email_delivery_logs (user_id, notification_id, recipient, subject, status, error)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId || null, notificationId || null, recipient || '', String(subject || '').slice(0, 255),
       status, error ? String(error).slice(0, 65535) : null]
    );
  } catch (err) {
    console.error('[email] Could not write delivery log:', err.message);
  }
}

async function sendNotificationEmail({ userId, notificationId, title, message }) {
  await EMAIL_LOGS_READY;

  let recipient = null;
  try {
    const [rows] = await pool.execute(
      'SELECT email, first_name FROM users WHERE id = ? LIMIT 1',
      [userId]
    );
    if (rows.length) {
      recipient = String(rows[0].email || '').trim();
    }
  } catch (err) {
    console.error('[email] Could not look up recipient:', err.message);
    return { sent: false, status: 'failed', error: err.message };
  }

  if (!recipient || !EMAIL_ADDRESS_RE.test(recipient)) {
    await logDelivery({
      userId, notificationId, recipient: recipient || '', subject: title,
      status: 'invalid', error: 'Missing or invalid email address'
    });
    return { sent: false, status: 'invalid', error: 'Missing or invalid email address' };
  }

  const transporter = transporterFromEnv();
  if (!transporter) {
    await logDelivery({
      userId, notificationId, recipient, subject: title,
      status: 'disabled', error: 'SMTP is not configured'
    });
    return { sent: false, status: 'disabled', error: 'SMTP is not configured' };
  }

  const brand = BRAND.name;
  const html = `<!DOCTYPE html>
<html>
<body style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;line-height:1.6;max-width:600px;margin:0 auto;padding:20px;">
  <div style="border-bottom:3px solid #8DC640;padding-bottom:8px;margin-bottom:16px;">
    <h1 style="color:#2D430E;margin:0;font-size:20px;">${escapeHtml(brand)}</h1>
  </div>
  <h2 style="color:#334155;font-size:16px;">${escapeHtml(title)}</h2>
  <div style="white-space:pre-wrap;font-size:14px;">${escapeHtml(message)}</div>
  <p style="margin-top:24px;color:#64748b;font-size:12px;">This is an automated message from ${escapeHtml(BRAND.name)} — ${escapeHtml(BRAND.description)}.</p>
</body>
</html>`;

  const smtpConfig = smtpConfigFromEnv();
  try {
    await transporter.sendMail({
      from: { name: smtpConfig.fromName, address: smtpConfig.from },
      to: recipient,
      subject: String(title || brand),
      text: String(message || ''),
      html
    });
    await logDelivery({ userId, notificationId, recipient, subject: title, status: 'sent' });
    return { sent: true, status: 'sent' };
  } catch (err) {
    console.error('[email] Delivery failed:', err.message);
    await logDelivery({ userId, notificationId, recipient, subject: title, status: 'failed', error: err.message });
    return { sent: false, status: 'failed', error: err.message };
  }
}

async function verifyEmailConfig() {
  const transporter = transporterFromEnv();
  if (!transporter) return { configured: false };
  try {
    await transporter.verify();
    return { configured: true };
  } catch (err) {
    return { configured: false, error: err.message };
  }
}

module.exports = {
  sendNotificationEmail,
  verifyEmailConfig,
  transporterFromEnv,
  EMAIL_ADDRESS_RE,
  smtpConfigFromEnv,
  getSmtpConfigStatus,
  verifySmtpConnection,
  sendTransactionalEmail,
  sendSmtpTestEmail
};
module.exports.EMAIL_LOGS_READY = EMAIL_LOGS_READY;
