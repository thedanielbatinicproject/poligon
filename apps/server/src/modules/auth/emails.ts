import type { MailMessage } from '../../mail/mailer.js';

const signature = '\n\n— Poligon\nOva poruka je poslana automatski, ne odgovarajte na nju.';

export function verificationEmail(to: string, firstName: string, link: string): MailMessage {
  return {
    to,
    subject: 'Potvrdite email adresu za Poligon',
    text:
      `Pozdrav ${firstName},\n\n` +
      `za dovršetak registracije na Poligonu otvorite poveznicu i postavite lozinku:\n${link}\n\n` +
      `Poveznica vrijedi 48 sati. Ako se niste registrirali, zanemarite ovu poruku.` +
      signature,
  };
}

export function alreadyRegisteredEmail(
  to: string,
  firstName: string,
  resetLink: string,
): MailMessage {
  return {
    to,
    subject: 'Pokušaj registracije na Poligonu',
    text:
      `Pozdrav ${firstName},\n\n` +
      `netko je pokušao registrirati novi račun s ovom email adresom, ali račun već postoji.\n` +
      `Ako ste zaboravili lozinku, novu možete postaviti ovdje:\n${resetLink}\n\n` +
      `Ako to niste bili vi, zanemarite ovu poruku.` +
      signature,
  };
}

export function inviteEmail(to: string, firstName: string, link: string): MailMessage {
  return {
    to,
    subject: 'Otvoren vam je račun na Poligonu',
    text:
      `Pozdrav ${firstName},\n\n` +
      `administrator vam je otvorio račun na Poligonu, platformi za akademske LaTeX dokumente.\n` +
      `Za prvu prijavu postavite lozinku ovdje:\n${link}\n\n` +
      `Poveznica vrijedi 72 sata. Ako imate Google račun s ovom adresom, možete se prijaviti i preko Googlea.` +
      signature,
  };
}

export function passwordResetEmail(to: string, firstName: string, link: string): MailMessage {
  return {
    to,
    subject: 'Postavljanje nove lozinke za Poligon',
    text:
      `Pozdrav ${firstName},\n\n` +
      `za postavljanje nove lozinke otvorite poveznicu:\n${link}\n\n` +
      `Poveznica vrijedi 1 sat. Ako niste tražili novu lozinku, zanemarite ovu poruku; ` +
      `vaša trenutna lozinka ostaje ista.` +
      signature,
  };
}
