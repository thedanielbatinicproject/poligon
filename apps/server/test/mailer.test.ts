import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { createMailer } from '../src/mail/mailer.js';
import { HttpError } from '../src/http/errors.js';

describe('mailer', () => {
  it('turns an SMTP failure into a clear 502 error', async () => {
    const mailer = createMailer(
      {
        from: 'Poligon <no-reply@example.test>',
        smtp: { host: '127.0.0.1', port: 1, secure: false, user: undefined, pass: undefined },
      },
      pino({ level: 'silent' }),
    );
    const err = await mailer
      .send({ to: 'a@example.test', subject: 'x', text: 'y' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 502, code: 'mail_failed' });
  });
});
