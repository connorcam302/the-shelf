import { sql } from 'drizzle-orm';
import { bigint, boolean, date, integer, numeric, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Query mappings for the existing database. db/migrations owns DDL, constraints,
// indexes, RLS policies, grants and triggers; this is not a migration-generation schema.
const gameShelf = pgSchema('game_shelf');
const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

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
}, table => [primaryKey({ columns: [table.clubId, table.userId] })]);

export const rounds = gameShelf.table('rounds', {
  id: id(),
  clubId: uuid('club_id').notNull(),
  month: date('month', { mode: 'string' }).notNull(),
  title: text('title').notNull(),
  submissionDeadline: timestamp('submission_deadline', { withTimezone: true }).notNull(),
  revealAt: timestamp('reveal_at', { withTimezone: true }).notNull(),
  maxNominations: integer('max_nominations').notNull().default(3),
  status: text('status', { enum: ['open', 'drawn', 'archived'] }).notNull().default('open'),
  createdAt: createdAt(),
});

export const participants = gameShelf.table('participants', {
  roundId: uuid('round_id').notNull(),
  clubId: uuid('club_id').notNull(),
  userId: uuid('user_id').notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.roundId, table.userId] })]);

export const nominations = gameShelf.table('nominations', {
  id: id(),
  roundId: uuid('round_id').notNull(),
  clubId: uuid('club_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
  title: text('title').notNull(),
  normalizedTitle: text('normalized_title').notNull(),
  cover: text('cover').notNull().default(''),
  platforms: text('platforms').array().notNull(),
  hours: numeric('hours', { precision: 8, scale: 4, mode: 'number' }).notNull(),
  note: text('note').notNull(),
  color: text('color').notNull().default('#405b4e'),
  igdbId: bigint('igdb_id', { mode: 'number' }),
  createdAt: createdAt(),
  mediaType: text('media_type', { enum: ['game', 'film', 'music'] }).notNull().default('game'),
  creator: text('creator').notNull().default(''),
  artworkAssetId: uuid('artwork_asset_id'),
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
  recipientId: uuid('recipient_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
  nominationId: uuid('nomination_id').notNull(),
  normalizedTitle: text('normalized_title').notNull(),
  progress: text('progress').notNull().default('Not started'),
  createdAt: createdAt(),
});

export const playthroughNotes = gameShelf.table('playthrough_notes', {
  id: id(),
  assignmentId: uuid('assignment_id').notNull(),
  clubId: uuid('club_id').notNull(),
  authorId: uuid('author_id').notNull(),
  body: text('body').notNull(),
  spoiler: boolean('spoiler').notNull().default(false),
  createdAt: createdAt(),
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

/** Pairings from each round's recent earlier draws, limited by clubs.pairing_history_rounds (006). */
export const recentPairings = gameShelf.view('recent_pairings', {
  roundId: uuid('round_id').notNull(),
  clubId: uuid('club_id').notNull(),
  roundsAgo: integer('rounds_ago').notNull(),
  earlierRoundId: uuid('earlier_round_id').notNull(),
  recipientId: uuid('recipient_id').notNull(),
  contributorId: uuid('contributor_id').notNull(),
}).existing();
