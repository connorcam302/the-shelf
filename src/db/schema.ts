import { sql } from 'drizzle-orm';
import { bigint, boolean, date, integer, jsonb, numeric, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
});

export const memberships = gameShelf.table('memberships', {
  clubId: uuid('club_id').notNull(),
  userId: uuid('user_id').notNull(),
  role: text('role', { enum: ['organizer', 'member'] }).notNull().default('member'),
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  /** Set when an administrator removed the member (012). The row stays so earlier months keep their history. */
  leftAt: timestamp('left_at', { withTimezone: true }),
}, table => [primaryKey({ columns: [table.clubId, table.userId] })]);

/** A month: its deadline and reveal time. Each media type has its own draw (008). */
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
  createdAt: createdAt(),
});

/** A member's own, lasting shelves (008). */
export const shelfItems = gameShelf.table('shelf_items', {
  id: id(),
  clubId: uuid('club_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  ...itemColumns(),
});

/** One draw per round and media type (008). */
export const draws = gameShelf.table('draws', {
  id: id(),
  roundId: uuid('round_id').notNull(),
  clubId: uuid('club_id').notNull(),
  mediaType: mediaType(),
  /** Items each participant contributes to the communal shelf. */
  perMember: integer('per_member').notNull().default(3),
  status: text('status', { enum: ['open', 'drawn', 'archived', 'skipped'] }).notNull().default('open'),
  createdAt: createdAt(),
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

export const artworkAssets = gameShelf.table('artwork_assets', {
  id: id(),
  clubId: uuid('club_id').notNull(),
  uploadedBy: uuid('uploaded_by').notNull(),
  storageKey: text('storage_key').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  sourceBytes: integer('source_bytes').notNull(),
  createdAt: createdAt(),
});

export const assignments = gameShelf.table('assignments', {
  id: id(),
  roundId: uuid('round_id').notNull(),
  clubId: uuid('club_id').notNull(),
  drawId: uuid('draw_id').notNull(),
  recipientId: uuid('recipient_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
  pickId: uuid('pick_id').notNull(),
  normalizedTitle: text('normalized_title').notNull(),
  progress: text('progress').notNull().default('Not started'),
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

/** One "finished it" review per assignment (009). Written only by game_shelf_private.save_review. */
export const assignmentReviews = gameShelf.table('assignment_reviews', {
  assignmentId: uuid('assignment_id').primaryKey(),
  clubId: uuid('club_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  drawId: uuid('draw_id').notNull(),
  pickId: uuid('pick_id').notNull(),
  mediaType: mediaType(),
  /** 0–5 in half stars. */
  rating: numeric('rating', { precision: 2, scale: 1, mode: 'number' }).notNull(),
  body: text('body').notNull(),
  /** How much of it they got through; see REVIEW_AMOUNTS in src/lib/reviews.ts. */
  amount: text('amount').notNull(),
  hoursPlayed: integer('hours_played'),
  recommend: boolean('recommend').notNull(),
  spoiler: boolean('spoiler').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A member's room design (008). The JSON is validated by parseRoomDesign in src/lib/room-design.ts. */
export const roomLayouts = gameShelf.table('room_layouts', {
  clubId: uuid('club_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  design: jsonb('design').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.clubId, table.ownerId] })]);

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
  /** A sign-in link for one existing club user (013). Not readable by the runtime: never select it. */
  forUserId: uuid('for_user_id'),
});

/** Pairings from each draw's recent earlier draws of the same media type, limited by clubs.pairing_history_rounds (008). */
export const recentPairings = gameShelf.view('recent_pairings', {
  drawId: uuid('draw_id').notNull(),
  roundId: uuid('round_id').notNull(),
  clubId: uuid('club_id').notNull(),
  mediaType: mediaType(),
  roundsAgo: integer('rounds_ago').notNull(),
  earlierDrawId: uuid('earlier_draw_id').notNull(),
  recipientId: uuid('recipient_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
}).existing();
