import type { Game, Member } from './club';
import { MEDIA_TYPES, type MediaType } from './media';

// Shared by the member API routes and ClubProvider. The client never sends an
// actor, contributor, club or round ID: the server derives them from the session.

export const PROGRESS_STATES = ['Not started', 'Playing', 'Finished', 'Stopped'] as const;
export type Progress = typeof PROGRESS_STATES[number];
/** Progress that completes a draw: needed to be in the next draw of its type (migration 030). */
export const COMPLETED_PROGRESS: readonly Progress[] = ['Finished', 'Stopped'];
/** Progress that lets a member rate and review their item (enforced by migration 024). */
export const REVIEWABLE_PROGRESS: readonly Progress[] = ['Finished', 'Stopped'];
/** Ratings run from one to five stars, in half stars. */
export const RATING_MIN = 1;
export const RATING_MAX = 5;
export const REVIEW_MAX_LENGTH = 2000;
/** A rating from 1 to 5 in steps of a half. */
export const validRating = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value * 2) && value >= RATING_MIN && value <= RATING_MAX;
/** A rating and an optional review, as the member writes it. */
export type ReviewInput = { rating: number; body: string; spoiler: boolean };
export const PLATFORMS = ['PC', 'Switch', 'PlayStation', 'Xbox'] as const;
/** Items a member can keep on each of their own shelves (enforced by migration 008). */
export const SHELF_CAPACITY = 40;
/** The fewest items each person in a draw puts on its communal shelf. */
export const DRAW_SHARE_MINIMUM = 5;
/** The most items each person in a draw puts on its communal shelf. */
export const DRAW_SHARE_MAXIMUM = 8;
/**
 * Items each person in a draw puts on its communal shelf: one per person in the draw, at least
 * five and at most eight. The database applies the same rule (migration 022).
 */
export const drawShare = (participants: number) => Math.min(DRAW_SHARE_MAXIMUM, Math.max(DRAW_SHARE_MINIMUM, participants));

/**
 * open: members can join and leave, and the communal shelf can change, until the organizer starts it.
 * drawn: started; assignments are saved and readable, and can be swapped.
 * archived: a later draw of its type has started. skipped: cancelled without being started.
 */
export type DrawStatus = 'open' | 'drawn' | 'archived' | 'skipped';

/** A draw for one media type. Organizers create and start them whenever they like. */
export type ClubDraw = {
  id: string;
  mediaType: MediaType;
  /** Items each participant contributes to the communal shelf; see drawShare. */
  perMember: number;
  status: DrawStatus;
  createdAt: string;
  /** When the organizer started it. */
  drawnAt: string | null;
  /** When the next draw of this type starts on its own: set once 65% of this one is done (029). */
  nextDrawAt: string | null;
  participantIds: string[];
  /**
   * Members who were drawn something in the started draw of this type before this one and haven't
   * completed it (finished or stopped). They can't join, and are left out when it starts (030).
   * For a draw that has started, they can't join it late either (034).
   */
  unfinishedIds: string[];
  /** The communal shelf, in shelf order. contributorId is the member it came from. */
  picks: Game[];
};

export type ClubAssignment = {
  id: string; drawId: string; mediaType: MediaType;
  /** The pick on the communal shelf. */
  gameId: string;
  contributorId: string;
  progress: string;
  notes: { id: string; body: string; spoiler: boolean }[];
  /** This draw can still be swapped: no later draw of its type has started. */
  canSwap: boolean;
  /** Once it's completed, whether the member asked to be put in the next draw of its type; null until they answer (030). */
  enrolNext: boolean | null;
};

/** A member's rating and review of what they were drawn, which the whole club can read (024). */
export type ClubReview = ReviewInput & {
  /** The assignment it reviews; one review each. */
  assignmentId: string; drawId: string; authorId: string;
  /** The pick on the draw's communal shelf it's about. */
  gameId: string;
  updatedAt: string;
};

/**
 * Something a member was drawn, from any started draw: what their room shows on top of each
 * cabinet. Everyone's is readable by the club (025) once they've unwrapped it (026); until then
 * only the recipient's own is included, and the club gets a ClubWrapped instead (027). Private notes are not part of it.
 */
export type ClubDrawn = {
  /** The assignment. */
  id: string; drawId: string; mediaType: MediaType;
  /** When the draw started. */
  drawnAt: string | null;
  recipientId: string; contributorId: string;
  progress: string;
  /** The latest started draw of its type: the one still in play. */
  current: boolean;
  /** The pick on the draw's communal shelf. contributorId is the member it came from. */
  item: Game;
  /** The recipient's rating and review, once they've shared one. */
  review: ReviewInput | null;
  /** When the recipient unwrapped it (null: still wrapped, which only they can see), last changed its progress, and last saved the review. */
  unwrappedAt: string | null;
  progressAt: string | null;
  reviewedAt: string | null;
};

/**
 * Something a clubmate was drawn that they haven't unwrapped yet (027): the club computer shows it
 * as a wrapped present. Only who, when and the media type: what it is stays theirs until they open it.
 */
export type ClubWrapped = Pick<ClubDrawn, 'id' | 'drawId' | 'mediaType' | 'drawnAt' | 'recipientId' | 'current'>;

/**
 * One person's room as anyone with its /room/<id> link sees it, signed in or not (020):
 * who they are, their saved design (null for none yet) and their shelves.
 */
export type PublicRoom = { owner: Member; design: unknown; shelves: Game[] };

export type ClubSnapshot = {
  /** minShelfItems: what a member's shelf needs before they can join its draw. */
  club: { id: string; name: string; minShelfItems: number };
  /** introDone: the member has finished or skipped the intro walkthrough. */
  me: { id: string; role: 'organizer' | 'member'; introDone: boolean };
  members: Member[];
  /** Every member's own shelves. contributorId is the owner. */
  shelves: Game[];
  /** Saved room designs by member ID; members without one use the default room. Validated with parseRoomDesign. */
  rooms: Record<string, unknown>;
  /** Per media type, the open draw (if any) and the latest started draw (if any). */
  draws: ClubDraw[];
  /** The actor's own assignments from the latest started draws. */
  assignments: ClubAssignment[];
  /** Everyone's reviews from the latest started draws, newest first. */
  reviews: ClubReview[];
  /** What every member was drawn in every started draw, newest first (025). */
  drawn: ClubDrawn[];
  /** What other members were drawn and haven't unwrapped yet, newest first (027). Never includes the actor's own, which are in `drawn`. */
  wrapped: ClubWrapped[];
  /** The club's permanent join code, for organizers only (null for members). */
  joinCode: string | null;
};

export type ShelfItemInput = Omit<Game, 'id' | 'contributorId'>;
/** @deprecated Shelf items replaced round nominations in migration 008. */
export type NominationInput = ShelfItemInput;

export type ClubAction =
  | { action: 'add-item'; item: ShelfItemInput }
  | { action: 'remove-item'; itemId: string }
  | { action: 'join-draw'; mediaType: MediaType }
  | { action: 'leave-draw'; mediaType: MediaType }
  /** Joins the latest started draw, and is drawn something from it straight away (034). */
  | { action: 'join-started-draw'; mediaType: MediaType }
  | { action: 'create-draw'; mediaType: MediaType }
  | { action: 'cancel-draw'; mediaType: MediaType }
  /** Starts the open draw: everyone in it is assigned something. */
  | { action: 'draw'; mediaType: MediaType }
  /** The recipient has unwrapped what they were drawn: from now on the club can see it. */
  | { action: 'unwrap'; assignmentId: string }
  | { action: 'progress'; assignmentId: string; progress: Progress }
  /** Once it's completed: put (or don't put) the recipient in the next draw of its type (030). */
  | { action: 'enrol-next'; assignmentId: string; enrol: boolean }
  | { action: 'note'; assignmentId: string; body: string }
  | { action: 'review'; assignmentId: string; review: ReviewInput }
  | { action: 'remove-review'; assignmentId: string }
  | { action: 'reject'; assignmentId: string }
  | { action: 'save-room'; design: unknown }
  | { action: 'reset-join-code' }
  | { action: 'finish-intro' };

export type ClubResponse = { snapshot?: ClubSnapshot; error?: string };

export const ORGANIZER_ACTIONS: ReadonlySet<ClubAction['action']> = new Set(['create-draw', 'cancel-draw', 'draw', 'reset-join-code']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number, min = 1) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) ? value.trim() : null;
const isMediaType = (value: unknown): value is MediaType => (MEDIA_TYPES as unknown[]).includes(value);

/** Same-origin paths, IGDB, TMDB or Cover Art Archive art, or bounded JPEG/PNG/WebP data URIs. */
export function validCover(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 3_000_000) return false;
  return value === '' || /^\/(?![/\\])[^\s]*$/.test(value) || /^https:\/\/images\.igdb\.com\/[^\s]+$/.test(value)
    || /^https:\/\/image\.tmdb\.org\/t\/p\/[^\s]+$/.test(value) || /^https:\/\/coverartarchive\.org\/release-group\/[0-9a-f-]{36}\/front(-\d+)?$/.test(value)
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
  const tmdbId = value.tmdbId;
  if (tmdbId !== undefined && tmdbId !== null && (typeof tmdbId !== 'number' || !Number.isSafeInteger(tmdbId) || tmdbId <= 0)) return 'The TMDB film is invalid.';
  const musicbrainzId = value.musicbrainzId;
  if (musicbrainzId !== undefined && musicbrainzId !== null && (typeof musicbrainzId !== 'string' || !UUID.test(musicbrainzId))) return 'The MusicBrainz album is invalid.';
  return { title, mediaType, ...(mediaType !== 'game' ? { creator } : {}), cover: String(value.cover ?? ''), platforms: platforms as string[],
    hours, note, color, ...(typeof igdbId === 'number' && mediaType === 'game' ? { igdbId } : {}),
    ...(typeof tmdbId === 'number' && mediaType === 'film' ? { tmdbId } : {}),
    ...(typeof musicbrainzId === 'string' && mediaType === 'music' ? { musicbrainzId: musicbrainzId.toLowerCase() } : {}) };
}
/** @deprecated Use parseShelfItem. */
export const parseNomination = parseShelfItem;

const mediaAction = <A extends 'join-draw' | 'leave-draw' | 'join-started-draw' | 'draw' | 'cancel-draw' | 'create-draw'>(action: A, value: Record<string, unknown>) =>
  isMediaType(value.mediaType) ? { action, mediaType: value.mediaType } : 'Choose games, films or music.';
const assignmentId = (value: Record<string, unknown>) => typeof value.assignmentId === 'string' && UUID.test(value.assignmentId) ? value.assignmentId : null;

/** A rating of one to five stars in halves, and an optional review of up to REVIEW_MAX_LENGTH characters. */
export function parseReview(value: unknown): ReviewInput | string {
  if (!isRecord(value) || !validRating(value.rating)) return 'Choose a rating from one to five stars.';
  const body = value.body === undefined ? '' : text(value.body, REVIEW_MAX_LENGTH, 0);
  if (body === null) return `Keep your review to ${REVIEW_MAX_LENGTH} characters.`;
  return { rating: value.rating, body, spoiler: value.spoiler === true };
}

/** Validates the shape of a member request. Unknown fields (such as actor or contributor IDs) are discarded. */
export function parseClubAction(value: unknown): ClubAction | string {
  if (!isRecord(value) || typeof value.action !== 'string') return 'Choose an action.';
  switch (value.action) {
    case 'reset-join-code': case 'finish-intro':
      return { action: value.action };
    case 'join-draw': case 'leave-draw': case 'join-started-draw': case 'draw': case 'cancel-draw': case 'create-draw':
      return mediaAction(value.action, value);
    case 'add-item': {
      const item = parseShelfItem(value.item);
      return typeof item === 'string' ? item : { action: 'add-item', item };
    }
    case 'remove-item':
      return typeof value.itemId === 'string' && UUID.test(value.itemId) ? { action: 'remove-item', itemId: value.itemId } : 'That item is unavailable.';
    case 'progress': {
      const id = assignmentId(value);
      if (!id) return 'That assignment is unavailable.';
      return PROGRESS_STATES.includes(value.progress as Progress) ? { action: 'progress', assignmentId: id, progress: value.progress as Progress } : 'Choose a progress status.';
    }
    case 'enrol-next': {
      const id = assignmentId(value);
      if (!id) return 'That assignment is unavailable.';
      return typeof value.enrol === 'boolean' ? { action: 'enrol-next', assignmentId: id, enrol: value.enrol } : 'Choose whether to be in the next draw.';
    }
    case 'note': {
      const id = assignmentId(value);
      if (!id) return 'That assignment is unavailable.';
      const body = text(value.body, 1000);
      return body ? { action: 'note', assignmentId: id, body } : 'Write a note of up to 1000 characters.';
    }
    case 'reject': case 'remove-review': case 'unwrap': {
      const id = assignmentId(value);
      return id ? { action: value.action, assignmentId: id } : 'That assignment is unavailable.';
    }
    case 'review': {
      const id = assignmentId(value);
      if (!id) return 'That assignment is unavailable.';
      const review = parseReview(value.review);
      return typeof review === 'string' ? review : { action: 'review', assignmentId: id, review };
    }
    case 'save-room':
      // The design itself is validated by parseRoomDesign on the server.
      return isRecord(value.design) ? { action: 'save-room', design: value.design } : 'That room design isn’t valid.';
    default:
      return 'Choose an action.';
  }
}

/** The link an organizer shares so members can join a draw. Members still need to be signed in to the club. */
export function drawJoinLink(origin: string, drawId: string): string {
  return `${origin}/draws?join=${encodeURIComponent(drawId)}`;
}

/** The draw a join link points to, if the value looks like one. */
export function parseJoinParam(value: string | null): string | null {
  return value && UUID.test(value) ? value.toLowerCase() : null;
}

export function invitationLink(origin: string, token: string): string {
  // The token travels in the fragment so it never reaches server or proxy logs.
  return `${origin}/invite#${token}`;
}

/** Join codes: eight characters with no 0, O, 1 or I, so they survive being read aloud or typed. */
export const JOIN_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const JOIN_CODE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;

/** A join code however it was typed (any case, spaces or dashes), or null if it can't be one. */
export function normalizeJoinCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const code = value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return JOIN_CODE.test(code) ? code : null;
}

/** XXXX-XXXX, for reading. */
export const formatJoinCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** A link that opens the join page with the code filled in. Same as typing the code. */
export function joinLink(origin: string, code: string): string {
  return `${origin}/join#${formatJoinCode(code)}`;
}
