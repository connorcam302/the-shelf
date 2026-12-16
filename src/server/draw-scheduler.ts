import 'server-only';
import { sql } from 'drizzle-orm';
import { MEDIA_TYPES, type MediaType } from '@/lib/media';
import { ClubDataError, createDraw, drawType } from './club-repository';
import { assertRuntimeRole, getDatabase } from './database';
import { sendDrawNotifications } from './draw-notifications';

// Starts the draws that were scheduled once 65% of the previous draw of their type had finished
// (migration 029). It runs inside the app server (src/instrumentation.ts) every few minutes, and
// does what the organizer would: opens the next draw if none is open, then starts it.

const INTERVAL_MS = 5 * 60_000;

type DueDraw = { draw_id: string; media_type: MediaType; organizer_id: string };

/** Claims every due draw (each runs once, whichever app instance gets it) and starts the next one, as the club's organizer. */
export async function runDueDraws(): Promise<number> {
  const due = await getDatabase().transaction(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<DueDraw>(sql`SELECT * FROM game_shelf_private.claim_due_draws()`);
    return rows.filter(row => MEDIA_TYPES.includes(row.media_type));
  });
  let started = 0;
  for (const { media_type: mediaType, organizer_id: organizerId } of due) {
    try {
      // An open draw may already be waiting (the organizer opened it, or an earlier attempt did).
      try { await createDraw(organizerId, mediaType); }
      catch (error) { if (!(error instanceof ClubDataError && error.status === 409)) throw error; }
      const { notice } = await drawType(organizerId, mediaType);
      started += 1;
      await sendDrawNotifications(notice);
    } catch (error) {
      // The schedule is already cleared, so a draw that can't run isn't retried; the organizer can start it by hand.
      // Log no member data: the draw engine's own messages only describe why a fair draw isn't possible.
      const reason = error instanceof ClubDataError || (error instanceof Error && !('code' in error)) ? error.message
        : `database error ${(error as { code?: string }).code ?? 'unknown'}`;
      console.error(`Scheduled ${mediaType} draw could not start (${reason}).`);
    }
  }
  return started;
}

const scheduler = globalThis as unknown as { shelfDrawScheduler?: ReturnType<typeof setInterval> };

/** Checks for due draws now and every five minutes. Safe to call more than once. */
export function startDrawScheduler(): void {
  if (scheduler.shelfDrawScheduler || !process.env.DATABASE_URL) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runDueDraws(); }
    catch (error) { console.error('Draw scheduler:', (error as { code?: string }).code ?? (error instanceof Error ? error.message : 'failed')); }
    finally { running = false; }
  };
  scheduler.shelfDrawScheduler = setInterval(tick, INTERVAL_MS);
  scheduler.shelfDrawScheduler.unref?.();
  setTimeout(tick, 30_000).unref?.();
}
