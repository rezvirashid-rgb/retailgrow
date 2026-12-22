import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../shared/logger';
const transport = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;
export const systemOutbox: { to: string; subject: string; text: string }[] = [];
/** System mail (password resets, alerts). Without SMTP_URL the message is kept in memory for tests and logged without its body. */
export async function sendSystemMail(m: { to: string; subject: string; text: string }) {
  if (transport) { await transport.sendMail({ from: process.env.MAIL_FROM ?? `${env.APP_NAME} <no-reply@localhost>`, ...m }); return; }
  systemOutbox.push(m); if (systemOutbox.length > 100) systemOutbox.shift();
  logger.warn({ subject: m.subject }, 'SMTP_URL is not set: email not sent');
}
