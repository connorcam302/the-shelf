import 'server-only';
import { createTransport } from 'nodemailer';
import { getSiteOrigin } from '@/lib/auth/config';
import { countdownEmail, discordCountdownMessage, discordDrawMessage, drawEmail, drawLink, type CountdownNotice, type DrawNotice,
  type DrawNoticeParticipant } from '@/lib/draw-notifications';

// Tells a draw's participants it has run, or that the next one is three days away, by Discord webhook and/or email. Each channel is
// optional and switched on by its environment variables. Sending happens after the draw is
// saved and never undoes it: failures are logged without addresses, IDs or message text.

const DISCORD_HOSTS = new Set(['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com']);

function discordWebhook(): string | null {
  const value = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && DISCORD_HOSTS.has(url.hostname) && url.pathname.startsWith('/api/webhooks/')) return url.toString();
  } catch {}
  console.error('Draw notifications: DISCORD_WEBHOOK_URL is not a Discord webhook URL.');
  return null;
}

function mailer() {
  const smtp = process.env.SMTP_URL?.trim(), from = process.env.MAIL_FROM?.trim();
  if (!smtp) return null;
  if (!from) { console.error('Draw notifications: set MAIL_FROM to send email.'); return null; }
  return { transport: createTransport(smtp), from };
}

type Email = { to: string; subject: string; text: string; html: string };

async function sendDiscord(webhook: string, payload: unknown) {
  const response = await fetch(webhook, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Discord answered ${response.status}`);
}

async function sendEmails(mail: NonNullable<ReturnType<typeof mailer>>, emails: Email[]) {
  const results = await Promise.allSettled(emails.map(email => mail.transport.sendMail({ from: mail.from, ...email })));
  const failed = results.filter(result => result.status === 'rejected').length;
  if (failed) throw new Error(`${failed} of ${emails.length} emails could not be sent`);
}

/** Sends one Discord message and one email per recipient with an address, on whichever channels are set up. */
async function send(label: string, build: (link: string) => { discord: unknown; emails: (person: DrawNoticeParticipant) => Omit<Email, 'to'>; to: DrawNoticeParticipant[] }) {
  const origin = getSiteOrigin();
  if (!origin) return;
  const message = build(drawLink(origin));
  const webhook = discordWebhook(), mail = mailer();
  const emails = message.to.filter(person => person.email).map(person => ({ to: person.email!, ...message.emails(person) }));
  const results = await Promise.allSettled([
    webhook ? sendDiscord(webhook, message.discord) : null,
    mail && emails.length ? sendEmails(mail, emails) : null,
  ]);
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      const reason = result.reason instanceof Error ? result.reason.message : 'unknown error';
      console.error(`${label}: ${index === 0 ? 'Discord' : 'email'} failed (${reason}).`);
    }
  }
  mail?.transport.close();
}

export async function sendDrawNotifications(notice: DrawNotice): Promise<void> {
  await send('Draw notifications', link => ({
    discord: discordDrawMessage(notice, link), emails: person => drawEmail(notice, person, link), to: notice.participants,
  }));
}

/** Announces that the next draw runs in three days, reminding (and emailing) only the people who haven't finished. */
export async function sendCountdownNotifications(notice: CountdownNotice): Promise<void> {
  await send('Draw countdown notifications', link => ({
    discord: discordCountdownMessage(notice, link), emails: person => countdownEmail(notice, person, link), to: notice.remaining,
  }));
}
