import type { Metadata } from 'next';
import Link from 'next/link';
import JoinClub from '@/components/join-club';
import AccountControl from '@/components/account-control';
import { getGoogleAuthConfig, isAuthRequired } from '@/lib/auth/config';
import { getClubAccess } from '@/server/club-access';

export const metadata: Metadata = { title: 'Join a club | The Shelf' };

/** Join a club with its code, typed in or carried in the link's fragment (/join#XXXX-XXXX). */
export default async function JoinPage() {
  const access = await getClubAccess();
  const user = access.kind === 'member' || access.kind === 'outsider' || access.kind === 'unavailable' ? access.user : null;
  return <div className="app-shell login-shell invite-shell">
    <a href="#join" className="skip-link">Skip to joining</a>
    <header className="site-header">
      <Link className="brand" href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
      {user && <div className="header-profile"><AccountControl user={user} pathname="/join" /></div>}
    </header>
    <main id="join" className="login-main">
      <section className="login-content" aria-labelledby="join-title">
        <h1 id="join-title">Join a club</h1>
        <JoinClub state={!isAuthRequired() ? 'preview' : access.kind === 'member' ? 'member' : user ? 'signed-in' : 'signed-out'}
          googleEnabled={Boolean(getGoogleAuthConfig() && process.env.DATABASE_URL)} name={user?.name ?? ''} />
      </section>
    </main>
    <footer className="site-footer"><span>The Shelf · Monthly game swap</span></footer>
  </div>;
}
