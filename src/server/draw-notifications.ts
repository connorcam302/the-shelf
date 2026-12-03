import 'server-only';
import { createTransport } from 'nodemailer';
import { getSiteOrigin } from '@/lib/auth/config';
import { discordDrawMessage, drawEmail, drawLink, type DrawNotice } from '@/lib/draw-notifications';

// Tells a draw's participants it has run, by Discord webhook and/or email. Each channel is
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

async function sendDiscord(webhook: string, notice: DrawNotice, link: string) {
  const response = await fetch(webhook, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(discordDrawMessage(notice, link)), signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Discord answered ${response.status}`);
}

async function sendEmails(mail: NonNullable<ReturnType<typeof mailer>>, notice: DrawNotice, link: string) {
  const recipients = notice.participants.filter(person => person.email);
  const results = await Promise.allSettled(recipients.map(person =>
    mail.transport.sendMail({ from: mail.from, to: person.email!, ...drawEmail(notice, person, link) })));
  const failed = results.filter(result => result.status === 'rejected').length;
  if (failed) throw new Error(`${failed} of ${recipients.length} emails could not be sent`);
}

export async function sendDrawNotifications(notice: DrawNotice): Promise<void> {
  const origin = getSiteOrigin();
  if (!origin) return;
  const link = drawLink(origin);
  const webhook = discordWebhook(), mail = mailer();
  const results = await Promise.allSettled([
    webhook ? sendDiscord(webhook, notice, link) : null,
    mail ? sendEmails(mail, notice, link) : null,
  ]);
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      const reason = result.reason instanceof Error ? result.reason.message : 'unknown error';
      console.error(`Draw notifications: ${index === 0 ? 'Discord' : 'email'} failed (${reason}).`);
    }
  }
  mail?.transport.close();
}
