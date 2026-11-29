'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useClub } from './club-provider';
import RoomWorld from './room-world';
import AccountControl from './account-control';
import { MEDIA_UNITS } from '@/lib/media';

const navigation = [
  { href: '/', label: 'The room' },
  { href: '/collection', label: 'The shelves' },
  { href: '/month', label: 'This month' },
  { href: '/people', label: 'Our people' },
];

export default function ClubShell({ children, isAdmin = false }: { children: ReactNode; isAdmin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { mode, preview, snapshot, busy, roundName, drawState, joined, setJoined, isLocked, setShowForm, message, setMessage, user, draft, removedNominations, undoRemoval, myAssignment, mediaType, view, changeView, inspectedId, scenePresentation } = useClub();
  const lockNotice = drawState === 'drawn' ? <><strong>{roundName}’s draw is complete.</strong> Recommendations and participation are locked for this draw.</>
    : drawState === 'closed' ? <><strong>Submissions for {roundName} have closed.</strong> The organizer will run the draw.</>
    : <><strong>No round is open yet.</strong> Recommendations open when the organizer starts this month’s round.</>;
  const addLabel = mediaType === 'music' ? 'Add an album' : `Add a ${MEDIA_UNITS[mediaType].singular}`;

  const home = pathname === '/';
  const immersive = view === '3d';
  const panelOpen = pathname === '/month' || pathname === '/people';
  const panelHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (panelOpen) panelHeading.current?.focus({ preventScroll: true }); }, [pathname, panelOpen]);
  useEffect(() => {
    if (!panelOpen || !immersive) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !scenePresentation?.inspectedId) { router.push('/collection'); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [panelOpen, immersive, router, scenePresentation?.inspectedId]);

  // Sign-in, invitations and the not-a-member gate render their own page, with no club data.
  if (pathname === '/invite' || pathname === '/admin' || mode === 'closed') return <>{children}</>;
  if (pathname === '/login') return <div className={immersive ? 'room-shell world-login' : undefined}>{immersive && <RoomWorld />}{children}</div>;

  return <div className={`app-shell ${home ? 'home-shell' : ''} ${immersive ? 'room-shell' : ''} ${panelOpen ? 'has-room-panel' : ''} ${inspectedId || scenePresentation?.inspectedId ? 'has-inspection' : ''}`}>
    {immersive && <RoomWorld />}
    <a href="#main" className="skip-link">Skip to content</a>
    <header className="site-header">
      <Link className="brand" onClick={() => setShowForm(false)} href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
      <nav aria-label="Main navigation">
        {navigation.map(({ href, label }) => <Link key={href} href={href} className={pathname === href ? 'active' : ''} aria-current={pathname === href ? 'page' : undefined} onClick={() => setShowForm(false)}>{label}</Link>)}
      </nav>
      <div className="header-profile"><span className="private-club">{preview ? 'Club preview' : snapshot?.club.name}</span><AccountControl user={user} pathname={pathname} isAdmin={isAdmin} /></div>
    </header>

    <main id="main">
      {immersive && !panelOpen && !home && <h1 className="sr-only">The shelf</h1>}
      {!home && <section className="welcome">
        {!immersive && <div><h1>{pathname === '/people' ? 'Our people' : pathname === '/month' ? 'This month' : 'The shelf'}</h1></div>}
        <div className="welcome-actions"><button id="add-game-button" aria-describedby={isLocked ? 'draw-state' : undefined} className="button secondary" disabled={isLocked} onClick={() => { setShowForm(true); router.push('/collection'); }}>{draft.title || draft.note || draft.coverFile ? 'Continue recommendation' : addLabel}</button>
          {isLocked ? <Link className="button primary" href="/month">{myAssignment ? 'See your game' : drawState === 'none' ? 'See this month' : `See ${roundName}’s draw`}</Link> : <button className={`button primary ${joined ? 'joined' : ''}`} disabled={isLocked || busy} onClick={async () => { const next = !joined; if (await setJoined(next)) setMessage(next ? `You’re in ${roundName}’s draw.` : `You’ve left ${roundName}’s draw. Your games stay on the shelf.`); }}>
            {joined ? `You’re in for ${roundName}` : `Join ${roundName}’s draw`}</button>}</div>
      </section>}

      {!home && isLocked && <p className="draw-state" id="draw-state">{lockNotice}</p>}

      {preview && <div className="demo-banner"><span>{home ? 'Local preview · Sample collection · Saved on this device' : 'Local preview. Members and recommendations are sample data. Changes are saved on this device.'}</span></div>}

      {panelOpen && immersive ? <section className={`room-panel ${pathname === '/month' ? 'month-panel' : 'people-panel'} ${scenePresentation ? 'is-revealing' : ''} ${scenePresentation?.inspectedId || scenePresentation?.teasedId ? 'is-presenting-case' : ''}`} aria-labelledby="room-panel-title">
        <div className="room-panel-heading"><h1 id="room-panel-title" ref={panelHeading} tabIndex={-1}>{pathname === '/month' ? 'This month' : 'Our people'}</h1><button className="button secondary panel-display-switch" onClick={() => changeView('2d')}>Simple view</button><Link href="/collection" className="icon-button" aria-label="Close panel and return to the shelf"><X size={20} /></Link></div>
        {children}
      </section> : children}
      {panelOpen && immersive && <button className="button secondary room-simple-switch" onClick={() => changeView('2d')}>Simple view</button>}

      {removedNominations.length > 0 && <div className="removal-recovery"><p><strong>{removedNominations.at(-1)!.game.title}</strong> was removed from your recommendations.{isLocked && preview && ' Undo is available after the demo draw is reset.'}</p><button id="undo-removal-button" className="button secondary" disabled={isLocked || busy} onClick={async () => { if (await undoRemoval()) requestAnimationFrame(() => document.querySelector<HTMLElement>('.game-case[tabindex="0"], #add-game-button')?.focus({ preventScroll: true })); }}>Undo removal</button></div>}

      <div className={`notification ${message ? 'visible' : ''}`} role="status" aria-live="polite">{message && <><span>{message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setMessage('')}><X size={17} /></button></>}</div>
    </main>
    <footer className="site-footer"><span>The Shelf · Games, films & music</span></footer>
  </div>;
}
