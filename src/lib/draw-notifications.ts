import { MEDIA_UNITS, type MediaType } from './media';

// Messages telling a draw's participants it has run. They never say who got what:
// the reveal in the room is where people find out.

export type DrawNoticeParticipant = { displayName: string; email: string | null; discordId: string | null };
export type DrawNotice = { clubName: string; mediaType: MediaType; participants: DrawNoticeParticipant[] };

const DISCORD_ID = /^[0-9]{17,20}$/;
const DISCORD_LIMIT = 2000;

/** Keeps a member's name from being read as Discord markdown or a mention. */
const discordText = (value: string) => value.replace(/[\\*_~`|>#[\]()<@:-]/g, character => `\\${character}`);

export function drawLink(origin: string) {
  return new URL('/draws', origin).toString();
}

/**
 * A Discord webhook payload that @mentions every participant with a Discord ID and names the rest.
 * allowed_mentions limits pings to exactly those IDs, whatever the text contains.
 */
export function discordDrawMessage(notice: DrawNotice, link: string) {
  const unit = MEDIA_UNITS[notice.mediaType];
  const ids = [...new Set(notice.participants.map(person => person.discordId).filter((id): id is string => !!id && DISCORD_ID.test(id)))];
  const people = notice.participants.map(person => person.discordId && DISCORD_ID.test(person.discordId)
    ? `<@${person.discordId}>` : discordText(person.displayName));
  const heading = `🎲 The ${unit.singular} draw for **${discordText(notice.clubName)}** has run!`;
  const footer = `Your ${unit.singular} is waiting in your room: ${link}`;
  // Too long for one message: keep the pings, then fall back to no list at all.
  const content = [people, ids.map(id => `<@${id}>`), []]
    .map(list => [heading, list.join(' '), footer].filter(Boolean).join('\n'))
    .find(text => text.length <= DISCORD_LIMIT)!;
  return { content, allowed_mentions: { parse: [] as string[], users: ids.slice(0, 100) } };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);

/** One participant's email. Sent to each person on their own, so nobody sees the others' addresses. */
export function drawEmail(notice: DrawNotice, person: DrawNoticeParticipant, link: string) {
  const unit = MEDIA_UNITS[notice.mediaType];
  const subject = `Your ${unit.singular} from ${notice.clubName} is ready`;
  const intro = `The ${unit.singular} draw for ${notice.clubName} has run.`;
  const body = `Someone in the club has passed you a ${unit.singular}. Open your room to find out what it is.`;
  const text = `Hi ${person.displayName},\n\n${intro} ${body}\n\n${link}\n\n— The Shelf`;
  const html = `<p>Hi ${escapeHtml(person.displayName)},</p>
<p>${escapeHtml(intro)} ${escapeHtml(body)}</p>
<p><a href="${escapeHtml(link)}">Open your room</a></p>
<p>— The Shelf</p>`;
  return { subject, text, html };
}

/**
 * Sent once, when 65% of a started draw's participants have finished: the next draw of its type
 * will run on its own at nextDrawAt. `remaining` lists only the participants still going, who are
 * the only ones pinged or emailed.
 */
export type CountdownNotice = {
  clubName: string; mediaType: MediaType; nextDrawAt: string;
  finished: number; total: number; remaining: DrawNoticeParticipant[];
};

/** Whole days until the next draw, for the message text (3 when it's first scheduled). */
const daysUntil = (notice: CountdownNotice, now: Date) =>
  Math.max(1, Math.round((Date.parse(notice.nextDrawAt) - now.getTime()) / 86_400_000));

/** "Saturday 19 December, 14:05 UTC": email can't show the reader's own time zone, so it says which. */
export function countdownDate(nextDrawAt: string) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
  }).format(new Date(nextDrawAt)).replace(' at ', ', ');
}

/**
 * The club-wide announcement, which @mentions only the participants who haven't finished.
 * Discord shows the <t:…> timestamp in each reader's own time zone.
 */
export function discordCountdownMessage(notice: CountdownNotice, link: string, now = new Date()) {
  const unit = MEDIA_UNITS[notice.mediaType];
  const days = daysUntil(notice, now);
  const when = `<t:${Math.floor(Date.parse(notice.nextDrawAt) / 1000)}:F>`;
  const ids = [...new Set(notice.remaining.map(person => person.discordId).filter((id): id is string => !!id && DISCORD_ID.test(id)))];
  const people = notice.remaining.map(person => person.discordId && DISCORD_ID.test(person.discordId)
    ? `<@${person.discordId}>` : discordText(person.displayName));
  const heading = `⏳ ${notice.finished} of ${notice.total} people in **${discordText(notice.clubName)}** have finished their ${unit.singular}, so the next ${unit.singular} draw will run automatically in ${days} day${days === 1 ? '' : 's'} (${when}).`;
  const reminder = (list: string[]) => list.length ? `${list.join(' ')}: you have ${days} day${days === 1 ? '' : 's'} to finish yours.` : '';
  const footer = `Update your progress here: ${link}`;
  const content = [people, ids.map(id => `<@${id}>`), []]
    .map(list => [heading, reminder(list), footer].filter(Boolean).join('\n'))
    .find(text => text.length <= DISCORD_LIMIT)!;
  return { content, allowed_mentions: { parse: [] as string[], users: ids.slice(0, 100) } };
}

/** The reminder emailed to each participant who hasn't finished yet. Nobody else gets one. */
export function countdownEmail(notice: CountdownNotice, person: DrawNoticeParticipant, link: string, now = new Date()) {
  const unit = MEDIA_UNITS[notice.mediaType];
  const days = daysUntil(notice, now);
  const subject = `${days} day${days === 1 ? '' : 's'} left to finish your ${unit.singular} for ${notice.clubName}`;
  const intro = `${notice.finished} of ${notice.total} people in ${notice.clubName} have finished their ${unit.singular}, so the next ${unit.singular} draw will run automatically on ${countdownDate(notice.nextDrawAt)}.`;
  const body = `You have ${days} day${days === 1 ? '' : 's'} to finish yours. Mark it finished in your room when you're done.`;
  const text = `Hi ${person.displayName},\n\n${intro}\n\n${body}\n\n${link}\n\n— The Shelf`;
  const html = `<p>Hi ${escapeHtml(person.displayName)},</p>
<p>${escapeHtml(intro)}</p>
<p>${escapeHtml(body)}</p>
<p><a href="${escapeHtml(link)}">Open your room</a></p>
<p>— The Shelf</p>`;
  return { subject, text, html };
}
