import { sql } from 'drizzle-orm';
import { bigint, boolean, date, integer, jsonb, numeric, pgSchema, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Query mappings for the existing database. db/migrations owns DDL, constraints,
// indexes, RLS policies, grants and triggers; this is not a migration-generation schema.
const gameShelf = pgSchema('game_shelf');
const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const mediaType = () => text('media_type', { enum: ['game', 'film', 'music'] }).notNull();

export const users = gameShelf.table('users', {
  id: id(),
  displayName: text('display_name').notNull(),
  initials: text('initials').notNull(),
  platforms: text('platforms').array().notNull().default(sql`'{PC}'::text[]`),
  createdAt: createdAt(),
});

export const clubs = gameShelf.table('clubs', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  /** Earlier drawn rounds whose recipient→contributor pairings the draw avoids repeating (006). */
  pairingHistoryRounds: integer('pairing_history_rounds').notNull().default(3),
  /** Items a member's shelf needs before they can join its draw (009). Set by the database owner. */
  minShelfItems: integer('min_shelf_items').notNull().default(5),
});

export const memberships = gameShelf.table('memberships', {
  clubId: uuid('club_id').notNull(),
  userId: uuid('user_id').notNull(),
  role: text('role', { enum: ['organizer', 'member'] }).notNull().default('member'),
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  /** When the member finished or skipped the intro walkthrough; null until then (010). */
  introCompletedAt: timestamp('intro_completed_at', { withTimezone: true }),
}, table => [primaryKey({ columns: [table.clubId, table.userId] })]);

/** A month of draws, from before draws were started on demand (012). New draws have no round. */
export const rounds = gameShelf.table('rounds', {
  id: id(),
  clubId: uuid('club_id').notNull(),
  month: date('month', { mode: 'string' }).notNull(),
  title: text('title').notNull(),
  submissionDeadline: timestamp('submission_deadline', { withTimezone: true }).notNull(),
  revealAt: timestamp('reveal_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Columns shared by a shelf item and the communal-shelf copy of it (008). */
const itemColumns = () => ({
  mediaType: mediaType(),
  title: text('title').notNull(),
  normalizedTitle: text('normalized_title').notNull(),
  creator: text('creator').notNull().default(''),
  cover: text('cover').notNull().default(''),
  artworkAssetId: uuid('artwork_asset_id'),
  platforms: text('platforms').array().notNull(),
  hours: numeric('hours', { precision: 8, scale: 4, mode: 'number' }).notNull(),
  note: text('note').notNull(),
  color: text('color').notNull().default('#405b4e'),
  igdbId: bigint('igdb_id', { mode: 'number' }),
  /** Films (011). */
  tmdbId: bigint('tmdb_id', { mode: 'number' }),
  /** Albums: the MusicBrainz release-group MBID (011). */
  musicbrainzId: uuid('musicbrainz_id'),
  createdAt: createdAt(),
});

/** A member's own, lasting shelves (008). */
/** A person's own shelves, whichever clubs they're in (016). */
export const shelfItems = gameShelf.table('shelf_items', {
  id: id(),
  ownerId: uuid('owner_id').notNull(),
  ...itemColumns(),
  /** The catalogue URL a stored cover was downloaded from; empty otherwise (031). */
  coverSource: text('cover_source').notNull().default(''),
});

/** A draw for one media type. Organizers create and start them whenever they like (012); older ones belong to a round (008). */
export const draws = gameShelf.table('draws', {
  id: id(),
  roundId: uuid('round_id'),
  clubId: uuid('club_id').notNull(),
  mediaType: mediaType(),
  /** Items each participant contributes to the communal shelf. */
  perMember: integer('per_member').notNull().default(3),
  /** skipped: cancelled, or left behind by a round, without being started. */
  status: text('status', { enum: ['open', 'drawn', 'archived', 'skipped'] }).notNull().default('open'),
  createdAt: createdAt(),
  /** When the draw was started; the database sets it (012). */
  drawnAt: timestamp('drawn_at', { withTimezone: true }),
  /** When the next draw of this type runs on its own, set once 65% of this one is done (029). */
  nextDrawAt: timestamp('next_draw_at', { withTimezone: true }),
});

export const drawParticipants = gameShelf.table('draw_participants', {
  drawId: uuid('draw_id').notNull(),
  clubId: uuid('club_id').notNull(),
  userId: uuid('user_id').notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.drawId, table.userId] })]);

/** The communal shelf. Written only by game_shelf_private.replace_draw_picks and reject_assignment. */
export const drawPicks = gameShelf.table('draw_picks', {
  id: id(),
  drawId: uuid('draw_id').notNull(),
  clubId: uuid('club_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
  shelfItemId: uuid('shelf_item_id'),
  /** Added from the contributor's own shelf to replace a consumed assignment. */
  replacement: boolean('replacement').notNull().default(false),
  position: integer('position').notNull().default(0),
  ...itemColumns(),
});

/** Uploaded cover art, belonging to its uploader (016). */
export const artworkAssets = gameShelf.table('artwork_assets', {
  id: id(),
  uploadedBy: uuid('uploaded_by').notNull(),
  storageKey: text('storage_key').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  sourceBytes: integer('source_bytes').notNull(),
  createdAt: createdAt(),
});

export const assignments = gameShelf.table('assignments', {
  id: id(),
  /** The draw's round, for draws made before 012. */
  roundId: uuid('round_id'),
  clubId: uuid('club_id').notNull(),
  drawId: uuid('draw_id').notNull(),
  recipientId: uuid('recipient_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
  pickId: uuid('pick_id').notNull(),
  normalizedTitle: text('normalized_title').notNull(),
  progress: text('progress').notNull().default('Not started'),
  /** When the recipient unwrapped it; until then only they can read it (026). Set by the database. */
  unwrappedAt: timestamp('unwrapped_at', { withTimezone: true }),
  /** When the progress last changed (026). Set by the database. */
  progressAt: timestamp('progress_at', { withTimezone: true }),
  /** The recipient's answer, once they've finished it, to being put in the next draw of its type; null until asked (030). */
  enrolNext: boolean('enrol_next'),
  createdAt: createdAt(),
});

export const playthroughNotes = gameShelf.table('playthrough_notes', {
  id: id(),
  assignmentId: uuid('assignment_id').notNull(),
  clubId: uuid('club_id').notNull(),
  authorId: uuid('author_id').notNull(),
  /** The item the note is about; the database sets it from the assignment (008). */
  pickId: uuid('pick_id').notNull(),
  body: text('body').notNull(),
  spoiler: boolean('spoiler').notNull().default(false),
  createdAt: createdAt(),
});

/**
 * A member's rating and review of what they were drawn, shared with the club (024). One per
 * assignment; the database sets club, draw and pick from the assignment and checks it's finished or stopped.
 */
export const reviews = gameShelf.table('reviews', {
  assignmentId: uuid('assignment_id').primaryKey(),
  clubId: uuid('club_id').notNull(),
  authorId: uuid('author_id').notNull(),
  drawId: uuid('draw_id').notNull(),
  pickId: uuid('pick_id').notNull(),
  /** 2–10: the rating in half stars, so 7 is three and a half stars. */
  halfStars: smallint('half_stars').notNull(),
  body: text('body').notNull().default(''),
  spoiler: boolean('spoiler').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Titles a member has already consumed (008). The runtime may read only these columns. */
export const consumedItems = gameShelf.table('consumed_items', {
  id: id(),
  clubId: uuid('club_id').notNull(),
  memberId: uuid('member_id').notNull(),
  mediaType: mediaType(),
  normalizedTitle: text('normalized_title').notNull(),
  title: text('title').notNull(),
  createdAt: createdAt(),
});

/** Each person's one room, whichever clubs they're in (015). The JSON is validated by parseRoomDesign in src/lib/room-design.ts. */
export const rooms = gameShelf.table('rooms', {
  ownerId: uuid('owner_id').primaryKey(),
  design: jsonb('design').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// 004: invitation hashes are never selectable by the runtime role; list only the granted columns.
export const invitations = gameShelf.table('invitations', {
  id: id(),
  clubId: uuid('club_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  role: text('role', { enum: ['organizer', 'member'] }).notNull().default('member'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedBy: uuid('accepted_by'),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

/** Each club's permanent join code (019). Readable by the club's organizers only; written only by owner functions. */
export const clubJoinCodes = gameShelf.table('club_join_codes', {
  clubId: uuid('club_id').primaryKey(),
  code: text('code').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Pairings from each draw's recent earlier draws of the same media type, limited by clubs.pairing_history_rounds (008). */
export const recentPairings = gameShelf.view('recent_pairings', {
  drawId: uuid('draw_id').notNull(),
  roundId: uuid('round_id'),
  clubId: uuid('club_id').notNull(),
  mediaType: mediaType(),
  roundsAgo: integer('rounds_ago').notNull(),
  earlierDrawId: uuid('earlier_draw_id').notNull(),
  recipientId: uuid('recipient_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
}).existing();

/** Draws clubmates haven't unwrapped yet: who was drawn something, of what type and when, never what (027). */
export const wrappedDraws = gameShelf.view('wrapped_draws', {
  id: uuid('id').notNull(),
  drawId: uuid('draw_id').notNull(),
  clubId: uuid('club_id').notNull(),
  mediaType: mediaType(),
  drawnAt: timestamp('drawn_at', { withTimezone: true }).notNull(),
  current: boolean('current').notNull(),
  recipientId: uuid('recipient_id').notNull(),
}).existing();
