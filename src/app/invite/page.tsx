import type { Metadata } from 'next';
import Link from 'next/link';
import InviteAccept from '@/components/invite-accept';
import AccountControl from '@/components/account-control';
import { getGoogleAuthConfig, isAuthRequired } from '@/lib/auth/config';
import { getClubAccess } from '@/server/club-access';

export const metadata: Metadata = { title: 'Join the club | The Shelf' };

/** The invitation token stays in the URL fragment; the browser posts it only after sign-in. */
export default async function InvitePage() {
  const access = await getClubAccess();
  const user = access.kind === 'member' || access.kind === 'outsider' || access.kind === 'unavailable' ? access.user : null;
  return <div className="app-shell login-shell invite-shell">
    <a href="#invite" className="skip-link">Skip to invitation</a>
    <header className="site-header">
      <Link className="brand" href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
      {user && <div className="header-profile"><AccountControl user={user} pathname="/invite" /></div>}
    </header>
    <main id="invite" className="login-main">
      <section className="login-content" aria-labelledby="invite-title">
        <h1 id="invite-title">Join The Shelf</h1>
        <InviteAccept state={!isAuthRequired() ? 'preview' : access.kind === 'member' ? 'member' : user ? 'signed-in' : 'signed-out'}
          googleEnabled={Boolean(getGoogleAuthConfig() && process.env.DATABASE_URL)} name={user?.name ?? ''} />
      </section>
    </main>
    <footer className="site-footer"><span>The Shelf · Games, films & music</span></footer>
  </div>;
}
