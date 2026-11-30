import { ORGANIZER_ACTIONS, parseClubAction, invitationLink, type ClubAction } from '@/lib/club-api';
import { getSiteOrigin } from '@/lib/auth/config';
import { FURNITURE_CATALOGUE, furnitureCollision, parseRoomDesign } from '@/lib/room-design';
import { addPlaythroughNote, addShelfItem, ClubDataError, drawType, rejectAssignment, removeShelfItem, saveReview, saveRoomDesign,
  setClubPairingWindow, setDrawParticipation, setDrawSize, setOwnPlatforms, updateProgress } from '@/server/club-repository';
import { createInvitation, getClubSnapshot, openRound, revokeInvitation } from '@/server/club-membership';
// The actor comes from the verified session only; request bodies never name a member.
import { clubMember as member } from '@/server/club-actor';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await member();
  if (actor instanceof Response) return actor;
  try { return json({ snapshot: await getClubSnapshot(actor.memberId) }); }
  catch (error) { return errorResponse(error); }
}

async function perform(memberId: string, action: ClubAction): Promise<{ invitationUrl?: string }> {
  switch (action.action) {
    case 'invite': {
      const origin = getSiteOrigin();
      if (!origin) throw new ClubDataError('The site address isn’t configured.', 503);
      return { invitationUrl: invitationLink(origin, await createInvitation(memberId)) };
    }
    case 'revoke-invitation': await revokeInvitation(memberId, action.invitationId); break;
    case 'open-round': await openRound(memberId, action); break;
    case 'add-item': await addShelfItem(memberId, action.item); break;
    case 'remove-item': await removeShelfItem(memberId, action.itemId); break;
    case 'join-draw': await setDrawParticipation(memberId, action.mediaType, true); break;
    case 'leave-draw': await setDrawParticipation(memberId, action.mediaType, false); break;
    case 'set-draw-size': await setDrawSize(memberId, action.mediaType, action.perMember); break;
    case 'draw':
      try { await drawType(memberId, action.mediaType); }
      catch (error) {
        // The assignment engine's own messages explain an impossible draw; no draw is stored.
        if (error instanceof Error && !(error instanceof ClubDataError) && !('code' in error)) throw new ClubDataError(error.message, 409);
        throw error;
      }
      break;
    case 'progress': await updateProgress(memberId, action.assignmentId, action.progress); break;
    case 'note': await addPlaythroughNote(memberId, action.assignmentId, action.body); break;
    case 'reject': await rejectAssignment(memberId, action.assignmentId); break;
    case 'review': await saveReview(memberId, action.assignmentId, action.review); break;
    case 'set-platforms': await setOwnPlatforms(memberId, action.platforms); break;
    case 'set-pairing-window': await setClubPairingWindow(memberId, action.rounds); break;
    case 'save-room': {
      const design = parseRoomDesign(action.design);
      if (typeof design === 'string') throw new ClubDataError(design);
      const overlap = furnitureCollision(design);
      if (overlap) throw new ClubDataError(`The ${FURNITURE_CATALOGUE[overlap[0].kind].label.toLowerCase()} and the ${FURNITURE_CATALOGUE[overlap[1].kind].label.toLowerCase()} overlap. Move one of them before saving.`);
      await saveRoomDesign(memberId, design);
      break;
    }
  }
  return {};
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
  try {
    if (ORGANIZER_ACTIONS.has(action.action)) {
      // Checked here for a clear response; RLS enforces the same rule independently.
      const { me } = await getClubSnapshot(actor.memberId);
      if (me.role !== 'organizer') return json({ error: 'Only an organizer can do that.' }, 403);
    }
    const result = await perform(actor.memberId, action);
    return json({ ...result, snapshot: await getClubSnapshot(actor.memberId) });
  } catch (error) { return errorResponse(error); }
}
