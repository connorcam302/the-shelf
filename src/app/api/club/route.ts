import { after } from 'next/server';
import { sendCountdownNotifications, sendDrawNotifications } from '@/server/draw-notifications';
import { ORGANIZER_ACTIONS, parseClubAction, type ClubAction } from '@/lib/club-api';
import { checkRoomDesign } from '@/lib/room-design';
import { addPlaythroughNote, addShelfItem, cancelDraw, ClubDataError, createDraw, drawType, joinStartedDraw, rejectAssignment, removeReview, removeShelfItem, saveReview,
  markUnwrapped, saveRoomDesign, setDrawParticipation, setEnrolNext, updateProgress } from '@/server/club-repository';
import { finishIntro, getClubSnapshot, getPersonalSnapshot, resetJoinCode } from '@/server/club-membership';
import { getClubAccess } from '@/server/club-access';
import { storeShelfCover } from '@/server/shelf-covers';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** What someone not in a club yet can do: fill their own shelves and design their own room. */
const PERSONAL_ACTIONS = new Set<ClubAction['action']>(['add-item', 'remove-item', 'save-room']);

/**
 * Resolves the actor from the verified session only. Request bodies never name a member.
 * inClub: false for someone signed in who hasn't joined a club; they get a personal snapshot.
 */
async function member(): Promise<{ memberId: string; inClub: boolean } | Response> {
  const access = await getClubAccess();
  switch (access.kind) {
    case 'member': return { memberId: access.memberId, inClub: true };
    case 'outsider': return { memberId: access.personId, inClub: false };
    case 'preview': return json({ error: 'The shared club isn’t configured in this preview.' }, 404);
    case 'anonymous': return json({ error: 'Sign in to use the club.' }, 401);
    case 'unavailable': return json({ error: 'The club is temporarily unavailable. Please try again.' }, 503);
  }
}

const snapshotFor = (actor: { memberId: string; inClub: boolean }) => actor.inClub ? getClubSnapshot(actor.memberId) : getPersonalSnapshot(actor.memberId);

export async function GET() {
  const actor = await member();
  if (actor instanceof Response) return actor;
  try { return json({ snapshot: await snapshotFor(actor) }); }
  catch (error) { return errorResponse(error); }
}

async function perform(memberId: string, action: ClubAction): Promise<void> {
  switch (action.action) {
    case 'reset-join-code': await resetJoinCode(memberId); break;
    case 'create-draw': await createDraw(memberId, action.mediaType); break;
    case 'cancel-draw': await cancelDraw(memberId, action.mediaType); break;
    case 'finish-intro': await finishIntro(memberId); break;
    case 'add-item': {
      // Keep our own copy of a catalogue cover, once the response has gone (031).
      const item = await addShelfItem(memberId, action.item);
      after(() => storeShelfCover(memberId, item));
      break;
    }
    case 'remove-item': await removeShelfItem(memberId, action.itemId); break;
    case 'join-draw': await setDrawParticipation(memberId, action.mediaType, true); break;
    case 'leave-draw': await setDrawParticipation(memberId, action.mediaType, false); break;
    case 'join-started-draw': await joinStartedDraw(memberId, action.mediaType); break;
    case 'draw':
      try { const { notice } = await drawType(memberId, action.mediaType); after(() => sendDrawNotifications(notice)); }
      catch (error) {
        // The assignment engine's own messages explain an impossible draw; no draw is stored.
        if (error instanceof Error && !(error instanceof ClubDataError) && !('code' in error)) throw new ClubDataError(error.message, 409);
        throw error;
      }
      break;
    case 'unwrap': await markUnwrapped(memberId, action.assignmentId); break;
    case 'progress': {
      // Reaching 65% done schedules the next draw (029); tell the club once the response has gone.
      const countdown = await updateProgress(memberId, action.assignmentId, action.progress);
      if (countdown) after(() => sendCountdownNotifications(countdown));
      break;
    }
    case 'enrol-next': await setEnrolNext(memberId, action.assignmentId, action.enrol); break;
    case 'note': await addPlaythroughNote(memberId, action.assignmentId, action.body); break;
    case 'review': await saveReview(memberId, action.assignmentId, action.review); break;
    case 'remove-review': await removeReview(memberId, action.assignmentId); break;
    case 'reject': await rejectAssignment(memberId, action.assignmentId); break;
    case 'save-room': {
      const design = checkRoomDesign(action.design);
      if (typeof design === 'string') throw new ClubDataError(design);
      await saveRoomDesign(memberId, design);
      break;
    }
  }
}

export async function POST(request: Request) {
  const blocked = sameOriginJson(request);
  if (blocked) return blocked;
  const actor = await member();
  if (actor instanceof Response) return actor;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const action = parseClubAction(body);
  if (typeof action === 'string') return json({ error: action }, 400);
  if (!actor.inClub && !PERSONAL_ACTIONS.has(action.action)) return json({ error: 'This account isn’t in a club yet. Ask a club organizer for the join code.' }, 403);
  try {
    if (ORGANIZER_ACTIONS.has(action.action)) {
      // Checked here for a clear response; RLS enforces the same rule independently.
      const { me } = await getClubSnapshot(actor.memberId);
      if (me.role !== 'organizer') return json({ error: 'Only an organizer can do that.' }, 403);
    }
    await perform(actor.memberId, action);
    return json({ snapshot: await snapshotFor(actor) });
  } catch (error) { return errorResponse(error); }
}
