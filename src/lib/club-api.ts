import type { Game, Member } from './club';

// Shared by the member API routes and ClubProvider. The client never sends an
// actor, contributor, club or round ID: the server derives them from the session.

export const PROGRESS_STATES = ['Not started', 'Playing', 'Finished', 'Stopped'] as const;
export type Progress = typeof PROGRESS_STATES[number];
export const PLATFORMS = ['PC', 'Switch', 'PlayStation', 'Xbox'] as const;
export const INVITATION_DAYS = 7;

export type ClubRound = {
  id: string; title: string; month: string; submissionDeadline: string; revealAt: string;
  maxNominations: number; status: 'open' | 'drawn' | 'archived';
  /** Nominations and participation can still change. */
  open: boolean;
  /** Drawn, and the reveal time has passed. */
  revealed: boolean;
};

export type ClubInvitation = {
  id: string; createdAt: string; expiresAt: string;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
  acceptedBy: string | null;
};

export type ClubSnapshot = {
  club: { id: string; name: string };
  me: { id: string; role: 'organizer' | 'member' };
  members: Member[];
  round: ClubRound | null;
  collection: Game[];
  participantIds: string[];
  /** The actor's own assignment, only once the round is revealed. */
  assignment: { id: string; gameId: string; contributorId: string; progress: string } | null;
  notes: { id: string; body: string; spoiler: boolean }[];
  /** Organizers only. */
  invitations: ClubInvitation[] | null;
};

export type NominationInput = Omit<Game, 'id' | 'contributorId'>;

export type ClubAction =
  | { action: 'join' }
  | { action: 'leave' }
  | { action: 'nominate'; nomination: NominationInput }
  | { action: 'remove'; nominationId: string }
  | { action: 'draw' }
  | { action: 'progress'; progress: Progress }
  | { action: 'note'; body: string }
  | { action: 'open-round'; month: string; submissionDeadline: string; revealAt: string }
  | { action: 'invite' }
  | { action: 'revoke-invitation'; invitationId: string };

export type ClubResponse = { snapshot?: ClubSnapshot; invitationUrl?: string; error?: string };

export const ORGANIZER_ACTIONS: ReadonlySet<ClubAction['action']> = new Set(['draw', 'open-round', 'invite', 'revoke-invitation']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number, min = 1) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) ? value.trim() : null;

/** Same-origin paths, IGDB art, or bounded JPEG/PNG/WebP data URIs. */
export function validCover(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 3_000_000) return false;
  return value === '' || /^\/(?![/\\])[^\s]*$/.test(value) || /^https:\/\/images\.igdb\.com\/[^\s]+$/.test(value)
    || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function parseNomination(value: unknown): NominationInput | string {
  if (!isRecord(value)) return 'Add a recommendation to save.';
  const mediaType = value.mediaType ?? 'game';
  if (mediaType !== 'game' && mediaType !== 'film' && mediaType !== 'music') return 'Choose a game, film or album.';
  const title = text(value.title, 100);
  if (!title) return 'Add a title of up to 100 characters.';
  const note = text(value.note, 600);
  if (!note) return 'Add a personal recommendation of up to 600 characters.';
  const creator = value.creator === undefined ? '' : text(value.creator, 100, 0);
  if (creator === null || (mediaType !== 'game' && !creator)) return mediaType === 'film' ? 'Add the director’s name.' : 'Add the artist’s name.';
  if (!validCover(value.cover ?? '')) return 'Use a JPG, PNG or WebP image under 2 MB.';
  const platforms = value.platforms;
  if (!Array.isArray(platforms) || platforms.some(platform => !(PLATFORMS as readonly unknown[]).includes(platform)) || new Set(platforms).size !== platforms.length) return 'Choose valid platforms.';
  if (mediaType === 'game' ? platforms.length < 1 : platforms.length !== 0) return mediaType === 'game' ? 'Choose at least one platform for your game.' : 'Films and albums have no platforms.';
  const hours = value.hours;
  if (typeof hours !== 'number' || !Number.isFinite(hours)
    || (mediaType === 'game' ? !Number.isInteger(hours) || hours < 1 || hours > 1000 : hours <= 0 || hours > 25)) {
    return mediaType === 'game' ? 'Enter a playtime between 1 and 1000 hours.' : 'Enter a length up to 25 hours.';
  }
  const color = value.color ?? '#405b4e';
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) return 'Choose a valid colour.';
  const igdbId = value.igdbId;
  if (igdbId !== undefined && igdbId !== null && (typeof igdbId !== 'number' || !Number.isSafeInteger(igdbId) || igdbId <= 0)) return 'The IGDB game is invalid.';
  return { title, mediaType, ...(mediaType !== 'game' ? { creator } : {}), cover: String(value.cover ?? ''), platforms: platforms as string[],
    hours, note, color, ...(typeof igdbId === 'number' && mediaType === 'game' ? { igdbId } : {}) };
}

/** Validates the shape of a member request. Unknown fields (such as actor or contributor IDs) are discarded. */
export function parseClubAction(value: unknown): ClubAction | string {
  if (!isRecord(value) || typeof value.action !== 'string') return 'Choose an action.';
  switch (value.action) {
    case 'join': case 'leave': case 'draw': case 'invite':
      return { action: value.action };
    case 'nominate': {
      const nomination = parseNomination(value.nomination);
      return typeof nomination === 'string' ? nomination : { action: 'nominate', nomination };
    }
    case 'remove':
      return typeof value.nominationId === 'string' && UUID.test(value.nominationId) ? { action: 'remove', nominationId: value.nominationId } : 'That recommendation is unavailable.';
    case 'revoke-invitation':
      return typeof value.invitationId === 'string' && UUID.test(value.invitationId) ? { action: 'revoke-invitation', invitationId: value.invitationId } : 'That invitation is unavailable.';
    case 'progress':
      return PROGRESS_STATES.includes(value.progress as Progress) ? { action: 'progress', progress: value.progress as Progress } : 'Choose a progress status.';
    case 'note': {
      const body = text(value.body, 1000);
      return body ? { action: 'note', body } : 'Write a note of up to 1000 characters.';
    }
    case 'open-round': {
      const { month, submissionDeadline, revealAt } = value;
      if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return 'Choose a month for the round.';
      const deadline = typeof submissionDeadline === 'string' ? Date.parse(submissionDeadline) : NaN;
      const reveal = typeof revealAt === 'string' ? Date.parse(revealAt) : NaN;
      if (!Number.isFinite(deadline) || !Number.isFinite(reveal)) return 'Choose a submission deadline and reveal time.';
      if (reveal < deadline) return 'The reveal must be at or after the submission deadline.';
      return { action: 'open-round', month, submissionDeadline: new Date(deadline).toISOString(), revealAt: new Date(reveal).toISOString() };
    }
    default:
      return 'Choose an action.';
  }
}

export function roundMonthName(round: Pick<ClubRound, 'month'> | null, fallback = 'October'): string {
  if (!round) return fallback;
  return new Date(`${round.month}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
}

export function invitationLink(origin: string, token: string): string {
  // The token travels in the fragment so it never reaches server or proxy logs.
  return `${origin}/invite#${token}`;
}
