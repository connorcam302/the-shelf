import Link from 'next/link';
import AccountControl from './account-control';
import CreateClub from './create-club';
import type { AuthUser } from '@/lib/auth/user';

/** Shown instead of club data when a signed-in account has no club, or while its club can't load. */
export default function ClubGate({ kind, user, isAdmin = false }: { kind: 'outsider' | 'unavailable'; user: AuthUser; isAdmin?: boolean }) {
  const { name, email } = user;
  const outsider = kind === 'outsider';
  return <div className="app-shell login-shell club-gate" data-club-gate={kind}>
    <a href="#gate" className="skip-link">Skip to content</a>
    <header className="site-header">
      <Link className="brand" href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
      <div className="header-profile"><AccountControl user={user} pathname="/" isAdmin={isAdmin} /></div>
    </header>
    <main id="gate" className="login-main">
      <section className="login-content" aria-labelledby="gate-title">
        <h1 id="gate-title">{outsider ? 'You’re not in a club yet' : 'The club is unavailable'}</h1>
        {outsider ? <>
          <p>You’re signed in as {name}{email ? ` (${email})` : ''}. This account isn’t connected to a club yet.</p>
          <p>Ask a club organizer for their join code or link, then join with this account. Or start your own club and invite friends to it.</p>
          <p>In the meantime, your room is ready. Design it now and it comes with you when you join.</p>
          <div className="gate-actions">
            <Link id="design-room-link" className="button primary" href="/room">Design your room</Link>
            <Link className="button secondary" href="/join">Join with a code</Link>
            <CreateClub />
          </div>
        </> : <>
          <p>We couldn’t load your club just now. Nothing has been changed.</p>
          <p>Please try again in a moment.</p>
        </>}
        {!outsider && <Link className="button secondary gate-retry" href="/">Try again</Link>}
      </section>
    </main>
    <footer className="site-footer"><span>The Shelf · Monthly game swap</span></footer>
  </div>;
}
