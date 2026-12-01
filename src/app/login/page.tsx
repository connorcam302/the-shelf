import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import DevSignIn from '@/components/dev-sign-in';
import GoogleSignIn from '@/components/google-sign-in';
import { getGoogleAuthConfig, isAuthRequired } from '@/lib/auth/config';
import { isDevLoginEnabled } from '@/lib/auth/dev-login';
import { getAuthUser } from '@/lib/auth/server';
import { listDevLoginAccounts } from '@/server/dev-login';
import { safeReturnPath } from '@/lib/auth/redirect';

export const metadata: Metadata = { title: 'Sign in | The Shelf' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const params = await searchParams;
  const next = safeReturnPath(params.next);
  if (await getAuthUser()) redirect(next);
  const enabled = Boolean(getGoogleAuthConfig() && process.env.DATABASE_URL);
  const error = ['AccessDenied', 'access_denied'].includes(params.error || '') ? 'Google sign-in wasn’t completed or the account isn’t verified. Please try again.'
    : params.error ? 'We couldn’t finish signing you in. Please try again with Google.' : '';

  return <div className="app-shell login-shell">
    <a href="#login" className="skip-link">Skip to sign in</a>
    <header className="site-header"><Link className="brand" href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link></header>
    <main id="login" className="login-main">
      <section className="login-content" aria-labelledby="login-title">
        <h1 id="login-title">Sign in to The Shelf</h1>
        <p>Sign in with Google to get started. If you’re not in a club yet, you can join one with its code or start your own.</p>
        {isDevLoginEnabled() && process.env.DATABASE_URL
          ? <DevSignIn accounts={await listDevLoginAccounts().catch(() => [])} next={next} initialError={params.error ? 'We couldn’t finish signing you in.' : ''} />
          : <GoogleSignIn enabled={enabled} next={next} initialError={error} />}
        {!isAuthRequired() && <Link href={next} className="text-button login-preview">Explore the local preview</Link>}
      </section>
      <div className="login-collection" aria-hidden="true">
        <div className="login-covers">
          {/* Decorative artwork is local and already used by the shelf. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/covers/outer-wilds.jpg" alt="" width="180" height="260" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/covers/a-short-hike.jpg" alt="" width="180" height="260" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/covers/stardew-valley.jpg" alt="" width="180" height="260" />
        </div>
        <div className="login-plank" />
      </div>
    </main>
    <footer className="site-footer"><span>The Shelf · Monthly game swap</span></footer>
  </div>;
}
