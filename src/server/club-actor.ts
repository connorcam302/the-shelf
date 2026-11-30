import 'server-only';
import { getClubAccess } from './club-access';
import { json } from './member-api';

/**
 * The member API's actor, resolved from the verified session only (getClubAccess). Request
 * bodies and query strings never name a member. Anyone else gets the matching error response.
 */
export async function clubMember(): Promise<{ memberId: string } | Response> {
  const access = await getClubAccess();
  switch (access.kind) {
    case 'member': return { memberId: access.memberId };
    case 'preview': return json({ error: 'The shared club isn’t configured in this preview.' }, 404);
    case 'anonymous': return json({ error: 'Sign in to use the club.' }, 401);
    case 'outsider': return json({ error: 'This account isn’t a member of the club. Ask an organizer for an invitation.' }, 403);
    case 'unavailable': return json({ error: 'The club is temporarily unavailable. Please try again.' }, 503);
  }
}
