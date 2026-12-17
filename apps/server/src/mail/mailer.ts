import nodemailer from 'nodemailer';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/env.js';

export type MailMessage = { to: string; subject: string; text: string };

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Sends through SMTP when configured; otherwise logs the message (development). */
export function createMailer(config: AppConfig['mail'], logger: Logger): Mailer {
  const { smtp } = config;
  if (!smtp) {
    return {
      async send(message) {
        logger.warn(
          { to: message.to, subject: message.subject },
          'SMTP not configured; email not sent',
        );
        logger.info(`--- email to ${message.to} ---\n${message.text}\n---`);
      },
    };
  }
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
  });
  return {
    async send(message) {
      await transport.sendMail({ from: config.from, ...message });
    },
  };
}

/** Collects messages in memory; used by tests. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
  last(): MailMessage | undefined {
    return this.sent.at(-1);
  }
}
