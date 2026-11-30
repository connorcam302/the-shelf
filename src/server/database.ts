import 'server-only';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/db/schema';

type Database = NodePgDatabase<typeof schema>;
export type ActorTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const globalDatabase = globalThis as unknown as { gameShelfPool?: Pool };

export function getPool(): Pool {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured.');
  if (!globalDatabase.gameShelfPool) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      statement_timeout: 10000,
      application_name: 'the-shelf',
    });
    // Log only the error code, never connection strings, SQL, or member data.
    pool.on('error', (error: Error & { code?: string }) => console.error('Database connection error:', error.code || 'connection_failed'));
    globalDatabase.gameShelfPool = pool;
  }
  return globalDatabase.gameShelfPool;
}

export function getDatabase(): Database {
  return drizzle({ client: getPool(), schema });
}

export async function assertRuntimeRole(database: Pick<Database, 'execute'>): Promise<void> {
  const { rows } = await database.execute<{ unsafe: boolean }>(sql`SELECT (
    r.rolsuper OR r.rolbypassrls OR pg_has_role(current_user, n.nspowner, 'USAGE')
  ) AS unsafe FROM pg_roles r CROSS JOIN pg_namespace n
    WHERE r.rolname = current_user AND n.nspname IN ('game_shelf', 'game_shelf_auth')`);
  if (rows.length !== 2 || rows.some(row => row.unsafe)) {
    throw new Error('DATABASE_URL must use a restricted runtime role, with migrations applied.');
  }
}

/** actorId must come from a verified server session, never a request body or query. */
export async function withActor<T>(actorId: string, operation: (transaction: ActorTransaction) => Promise<T>, isolation: 'read committed' | 'repeatable read' = 'read committed'): Promise<T> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId)) {
    throw new Error('A verified member UUID is required.');
  }
  try {
    return await getDatabase().transaction(async transaction => {
      await assertRuntimeRole(transaction);
      await transaction.execute(sql`SELECT set_config('game_shelf.actor_id', ${actorId}, true)`);
      return operation(transaction);
    }, { isolationLevel: isolation });
  } catch (error) {
    // Preserve PostgreSQL error codes/messages for existing repository callers.
    if (error instanceof DrizzleQueryError && error.cause instanceof Error) throw error.cause;
    throw error;
  }
}

export async function databaseReady(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  return getDatabase().transaction(async transaction => {
    await assertRuntimeRole(transaction);
    await transaction.select({ id: schema.rounds.id }).from(schema.rounds).limit(0);
    await transaction.select({ id: schema.invitations.id }).from(schema.invitations).limit(0);
    // Member management (012): a database without it would treat removed members as members.
    await transaction.select({ leftAt: schema.memberships.leftAt }).from(schema.memberships).limit(0);
    await transaction.execute(sql`SELECT game_shelf_private.is_admin('')`);
    await transaction.execute(sql`SELECT id FROM game_shelf_private.past_assignments('{}'::uuid[])`);
    await transaction.execute(sql`SELECT id FROM game_shelf_auth."user" LIMIT 0`);
    await transaction.execute(sql`SELECT id FROM game_shelf_auth.session LIMIT 0`);
    await transaction.execute(sql`SELECT id FROM game_shelf_auth.account LIMIT 0`);
    await transaction.execute(sql`SELECT id FROM game_shelf_auth.verification LIMIT 0`);
    await transaction.execute(sql`SELECT id FROM game_shelf_auth."rateLimit" LIMIT 0`);
    return true;
  });
}

export async function closeDatabase(): Promise<void> {
  const pool = globalDatabase.gameShelfPool;
  delete globalDatabase.gameShelfPool;
  await pool?.end();
}
