import Link from 'next/link';
import AccountControl from './account-control';
import type { AuthUser } from '@/lib/auth/user';

/** Shown instead of club data to signed-in accounts that aren't members, or while the club can't load. */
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
        <h1 id="gate-title">{outsider ? 'You’re not a member yet' : 'The club is unavailable'}</h1>
        {outsider ? <>
          <p>You’re signed in as {name}{email ? ` (${email})` : ''}, but this account hasn’t joined The Shelf.</p>
          <p>The Shelf is invite-only. Ask the club’s organizer for an invitation link, then open it in this browser. If you joined with a different Google account, sign out and choose that one.</p>
        </> : <>
          <p>We couldn’t load your club just now. Nothing has been changed.</p>
          <p>Please try again in a moment.</p>
        </>}
        {!outsider && <Link className="button secondary gate-retry" href="/">Try again</Link>}
      </section>
    </main>
    <footer className="site-footer"><span>The Shelf · Games, films & music</span></footer>
  </div>;
}
