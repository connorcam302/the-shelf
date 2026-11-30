import type { Game, Member } from './club';
import { MEDIA_TYPES, type MediaType } from './media';
import { parseReview, type ClubReview, type ReviewInput } from './reviews';
import type { PastReviewDue } from './history';

// Shared by the member API routes and ClubProvider. The client never sends an
// actor, contributor, club or round ID: the server derives them from the session.

export const PROGRESS_STATES = ['Not started', 'Playing', 'Finished', 'Stopped'] as const;
export type Progress = typeof PROGRESS_STATES[number];
export const PLATFORMS = ['PC', 'Switch', 'PlayStation', 'Xbox'] as const;
export const INVITATION_DAYS = 7;
/** Items each participant contributes to a communal shelf when a round doesn't say. */
export const DEFAULT_PER_MEMBER = 3;
export const MAX_PER_MEMBER = 10;
/** Items a member can keep on each of their own shelves (enforced by migration 008). */
export const SHELF_CAPACITY = 40;

export type ClubRound = {
  id: string; title: string; month: string; submissionDeadline: string; revealAt: string;
  /** Before the deadline: members can still join draws and the communal shelves can change. */
  open: boolean;
  /** The reveal time has passed. */
  revealed: boolean;
};

export type DrawStatus = 'open' | 'drawn' | 'archived' | 'skipped';

/** One media type's draw for the round. */
export type ClubDraw = {
  id: string;
  mediaType: MediaType;
  /** Items each participant contributes to the communal shelf. */
  perMember: number;
  status: DrawStatus;
  /** Open, before the deadline: joining, leaving and the communal shelf can still change. */
  open: boolean;
  /** Drawn, and the reveal time has passed. */
  revealed: boolean;
  participantIds: string[];
  /** The communal shelf, in shelf order. contributorId is the member it came from. */
  picks: Game[];
  /** Members' reviews of what they were given, once the draw is revealed. Spoilers are flagged, not removed. */
  reviews: ClubReview[];
};

export type ClubAssignment = {
  id: string; drawId: string; mediaType: MediaType;
  /** The pick on the communal shelf. */
  gameId: string;
  contributorId: string;
  progress: string;
  notes: { id: string; body: string; spoiler: boolean }[];
  /** This draw can still be swapped: it is revealed, the next round hasn't opened and it isn't reviewed. */
  canSwap: boolean;
  /** The member's own review, once they've finished or stopped it. */
  review: ClubReview | null;
};

export type ClubInvitation = {
  id: string; createdAt: string; expiresAt: string;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
  acceptedBy: string | null;
};

export type ClubSnapshot = {
  club: { id: string; name: string;
    /** Earlier drawn rounds whose pairings the draw avoids repeating (0–24; 0 turns it off). */
    pairingHistoryRounds: number };
  me: { id: string; role: 'organizer' | 'member' };
  /** Current members. */
  members: Member[];
  /** Members an administrator removed. Only for naming them in earlier months; they have no access. */
  formerMembers?: Member[];
  /** Every member's own shelves. contributorId is the owner. */
  shelves: Game[];
  /** Saved room designs by member ID; members without one use the default room. Validated with parseRoomDesign. */
  rooms: Record<string, unknown>;
  round: ClubRound | null;
  /** The round's draws, one per media type. Empty without a round. */
  draws: ClubDraw[];
  /** The actor's own assignments, only once each draw is revealed. */
  assignments: ClubAssignment[];
  /** The actor's own finished or stopped assignments in earlier rounds that still need a review (at most 10). */
  pastReviewsDue: PastReviewDue[];
  /** Organizers only. */
  invitations: ClubInvitation[] | null;
};

export type ShelfItemInput = Omit<Game, 'id' | 'contributorId'>;
/** @deprecated Shelf items replaced round nominations in migration 008. */
export type NominationInput = ShelfItemInput;
export type PerMember = Partial<Record<MediaType, number>>;

export type ClubAction =
  | { action: 'add-item'; item: ShelfItemInput }
  | { action: 'remove-item'; itemId: string }
  | { action: 'join-draw'; mediaType: MediaType }
  | { action: 'leave-draw'; mediaType: MediaType }
  | { action: 'set-draw-size'; mediaType: MediaType; perMember: number }
  | { action: 'draw'; mediaType: MediaType }
  | { action: 'progress'; assignmentId: string; progress: Progress }
  | { action: 'note'; assignmentId: string; body: string }
  | { action: 'reject'; assignmentId: string }
  | { action: 'review'; assignmentId: string; review: ReviewInput }
  | { action: 'save-room'; design: unknown }
  | { action: 'open-round'; month: string; submissionDeadline: string; revealAt: string; perMember?: PerMember }
  | { action: 'invite' }
  | { action: 'revoke-invitation'; invitationId: string }
  | { action: 'set-platforms'; platforms: Platform[] }
  | { action: 'set-pairing-window'; rounds: number };

export type Platform = typeof PLATFORMS[number];
/** The pairing window: how many earlier drawn rounds count as recent (clubs.pairing_history_rounds, 006). */
export const MAX_PAIRING_WINDOW = 24;

/** One to four distinct known platforms, in the usual order; otherwise an error message. */
export function parsePlatforms(value: unknown): Platform[] | string {
  if (!Array.isArray(value) || value.some(platform => !(PLATFORMS as readonly unknown[]).includes(platform)) || new Set(value).size !== value.length) return 'Choose valid platforms.';
  if (!value.length) return 'Choose at least one platform.';
  return PLATFORMS.filter(platform => value.includes(platform));
}

export type ClubResponse = { snapshot?: ClubSnapshot; invitationUrl?: string; error?: string };

export const ORGANIZER_ACTIONS: ReadonlySet<ClubAction['action']> = new Set(['draw', 'set-draw-size', 'open-round', 'invite', 'revoke-invitation', 'set-pairing-window']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number, min = 1) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) ? value.trim() : null;
const isMediaType = (value: unknown): value is MediaType => (MEDIA_TYPES as unknown[]).includes(value);
const validPerMember = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_PER_MEMBER;

/**
 * Bundled covers, this club's uploaded artwork (display variant, the one addShelfItem checks
 * against the club's records), IGDB art, or bounded JPEG/PNG/WebP data URIs. Other same-origin
 * paths are refused so a cover can't make members' browsers fetch arbitrary URLs.
 */
export function validCover(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 3_000_000) return false;
  return value === '' || /^\/covers\/[A-Za-z0-9._-]+\.(jpe?g|png|webp|avif)$/.test(value)
    || /^\/api\/artwork\/[0-9a-f]{64}\/display\.webp$/.test(value) || /^https:\/\/images\.igdb\.com\/[^\s]+$/.test(value)
    || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function parseShelfItem(value: unknown): ShelfItemInput | string {
  if (!isRecord(value)) return 'Add something to your shelf.';
  const mediaType = value.mediaType ?? 'game';
  if (!isMediaType(mediaType)) return 'Choose a game, film or album.';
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
/** @deprecated Use parseShelfItem. */
export const parseNomination = parseShelfItem;

const mediaAction = <A extends 'join-draw' | 'leave-draw' | 'draw'>(action: A, value: Record<string, unknown>) =>
  isMediaType(value.mediaType) ? { action, mediaType: value.mediaType } : 'Choose games, films or music.';
const assignmentId = (value: Record<string, unknown>) => typeof value.assignmentId === 'string' && UUID.test(value.assignmentId) ? value.assignmentId : null;

/** Validates the shape of a member request. Unknown fields (such as actor or contributor IDs) are discarded. */
export function parseClubAction(value: unknown): ClubAction | string {
  if (!isRecord(value) || typeof value.action !== 'string') return 'Choose an action.';
  switch (value.action) {
    case 'invite':
      return { action: value.action };
    case 'join-draw': case 'leave-draw': case 'draw':
      return mediaAction(value.action, value);
    case 'add-item': {
      const item = parseShelfItem(value.item);
      return typeof item === 'string' ? item : { action: 'add-item', item };
    }
    case 'remove-item':
      return typeof value.itemId === 'string' && UUID.test(value.itemId) ? { action: 'remove-item', itemId: value.itemId } : 'That item is unavailable.';
    case 'set-draw-size':
      if (!isMediaType(value.mediaType)) return 'Choose games, films or music.';
      return validPerMember(value.perMember) ? { action: 'set-draw-size', mediaType: value.mediaType, perMember: value.perMember } : `Choose between 1 and ${MAX_PER_MEMBER} each.`;
    case 'revoke-invitation':
      return typeof value.invitationId === 'string' && UUID.test(value.invitationId) ? { action: 'revoke-invitation', invitationId: value.invitationId } : 'That invitation is unavailable.';
    case 'progress': {
      const id = assignmentId(value);
      if (!id) return 'That assignment is unavailable.';
      return PROGRESS_STATES.includes(value.progress as Progress) ? { action: 'progress', assignmentId: id, progress: value.progress as Progress } : 'Choose a progress status.';
    }
    case 'note': {
      const id = assignmentId(value);
      if (!id) return 'That assignment is unavailable.';
      const body = text(value.body, 1000);
      return body ? { action: 'note', assignmentId: id, body } : 'Write a note of up to 1000 characters.';
    }
    case 'reject': {
      const id = assignmentId(value);
      return id ? { action: 'reject', assignmentId: id } : 'That assignment is unavailable.';
    }
    case 'review': {
      const id = assignmentId(value);
      if (!id) return 'That assignment is unavailable.';
      // The amount is checked against the assignment's media type on the server.
      const review = parseReview(value.review);
      return typeof review === 'string' ? review : { action: 'review', assignmentId: id, review };
    }
    case 'set-platforms': {
      const platforms = parsePlatforms(value.platforms);
      return typeof platforms === 'string' ? platforms : { action: 'set-platforms', platforms };
    }
    case 'set-pairing-window':
      return Number.isInteger(value.rounds) && Number(value.rounds) >= 0 && Number(value.rounds) <= MAX_PAIRING_WINDOW
        ? { action: 'set-pairing-window', rounds: Number(value.rounds) } : `Choose between 0 and ${MAX_PAIRING_WINDOW} recent rounds.`;
    case 'save-room':
      // The design itself is validated by parseRoomDesign on the server.
      return isRecord(value.design) ? { action: 'save-room', design: value.design } : 'That room design isn’t valid.';
    case 'open-round': {
      const { month, submissionDeadline, revealAt } = value;
      if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return 'Choose a month for the round.';
      const deadline = typeof submissionDeadline === 'string' ? Date.parse(submissionDeadline) : NaN;
      const reveal = typeof revealAt === 'string' ? Date.parse(revealAt) : NaN;
      if (!Number.isFinite(deadline) || !Number.isFinite(reveal)) return 'Choose a submission deadline and reveal time.';
      if (reveal < deadline) return 'The reveal must be at or after the submission deadline.';
      let perMember: PerMember | undefined;
      if (value.perMember !== undefined) {
        if (!isRecord(value.perMember)) return `Choose between 1 and ${MAX_PER_MEMBER} each.`;
        perMember = {};
        for (const type of MEDIA_TYPES) {
          const size = value.perMember[type];
          if (size === undefined) continue;
          if (!validPerMember(size)) return `Choose between 1 and ${MAX_PER_MEMBER} each.`;
          perMember[type] = size;
        }
      }
      return { action: 'open-round', month, submissionDeadline: new Date(deadline).toISOString(), revealAt: new Date(reveal).toISOString(), ...(perMember ? { perMember } : {}) };
    }
    default:
      return 'Choose an action.';
  }
}

export function roundMonthName(round: Pick<ClubRound, 'month'> | null, fallback = 'This month'): string {
  if (!round) return fallback;
  return new Date(`${round.month.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
}

/** A round month's full name, e.g. "November 2026". */
export function monthTitle(month: string): string {
  return new Date(`${month.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The first of the current month (YYYY-MM-01, UTC). The browser-local preview runs this month;
 * the server works it out once per request and passes it down, so the page hydrates with the same month.
 */
export function currentMonth(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export function invitationLink(origin: string, token: string): string {
  // The token travels in the fragment so it never reaches server or proxy logs.
  return `${origin}/invite#${token}`;
}
