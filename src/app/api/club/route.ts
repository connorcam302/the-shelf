import { ORGANIZER_ACTIONS, parseClubAction, invitationLink, type ClubAction } from '@/lib/club-api';
import { getSiteOrigin } from '@/lib/auth/config';
import { addNomination, addPlaythroughNote, drawRound, removeNomination, setParticipation, updateProgress, ClubDataError } from '@/server/club-repository';
import { createInvitation, getClubSnapshot, getCurrentRoundId, openRound, revokeInvitation } from '@/server/club-membership';
import { getClubAccess } from '@/server/club-access';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Resolves the actor from the verified session only. Request bodies never name a member. */
async function member(): Promise<{ memberId: string } | Response> {
  const access = await getClubAccess();
  switch (access.kind) {
    case 'member': return { memberId: access.memberId };
    case 'preview': return json({ error: 'The shared club isn’t configured in this preview.' }, 404);
    case 'anonymous': return json({ error: 'Sign in to use the club.' }, 401);
    case 'outsider': return json({ error: 'This account isn’t a member of the club. Ask an organizer for an invitation.' }, 403);
    case 'unavailable': return json({ error: 'The club is temporarily unavailable. Please try again.' }, 503);
  }
}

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
    case 'revoke-invitation': await revokeInvitation(memberId, action.invitationId); return {};
    case 'open-round': await openRound(memberId, action); return {};
    case 'remove': await removeNomination(memberId, action.nominationId); return {};
    default: break;
  }
  const roundId = await getCurrentRoundId(memberId);
  switch (action.action) {
    case 'join': await setParticipation(memberId, roundId, true); break;
    case 'leave': await setParticipation(memberId, roundId, false); break;
    case 'nominate': await addNomination(memberId, roundId, action.nomination); break;
    case 'draw':
      try { await drawRound(memberId, roundId); }
      catch (error) {
        // The assignment engine's own messages explain an impossible draw; no draw is stored.
        if (error instanceof Error && !(error instanceof ClubDataError) && !('code' in error)) throw new ClubDataError(error.message, 409);
        throw error;
      }
      break;
    case 'progress':
    case 'note': {
      const snapshot = await getClubSnapshot(memberId);
      if (!snapshot.assignment) throw new ClubDataError('Your assignment is unavailable until the reveal.', 403);
      if (action.action === 'progress') await updateProgress(memberId, snapshot.assignment.id, action.progress);
      else await addPlaythroughNote(memberId, snapshot.assignment.id, action.body);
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
