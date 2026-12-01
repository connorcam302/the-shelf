import 'server-only';
import { sql } from 'drizzle-orm';
import { assertRuntimeRole } from './database';
import { sessionQuery } from './club-membership';

/**
 * The room of whoever is signed in, whether or not they're in a club (migration 015). Someone
 * who hasn't joined a club yet has no club user, so PostgreSQL keeps their room against the
 * session's verified Google identity until they join. The session token is the only input
 * that names them.
 */
export async function getSessionRoom(sessionToken: string): Promise<unknown | null> {
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ design: unknown | null }>(sql`SELECT game_shelf_private.session_room(${sessionToken}) AS design`);
    return rows[0]?.design ?? null;
  });
}

/** Validate the design with checkRoomDesign first. False when the session is no longer live. */
export async function saveSessionRoom(sessionToken: string, design: unknown): Promise<boolean> {
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ status: string }>(
      sql`SELECT game_shelf_private.save_session_room(${sessionToken}, ${JSON.stringify(design)}::jsonb) AS status`);
    return rows[0]?.status === 'saved';
  });
}
