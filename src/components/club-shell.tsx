'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useClub } from './club-provider';
import RoomWorld from './room-world';
import AccountControl from './account-control';
import PeoplePage from './people-page';
import MonthPage from './month-page';
import { MEDIA_UNITS } from '@/lib/media';

const navigation = [
  { href: '/', label: 'The room' },
  { href: '/collection', label: 'Communal shelf' },
  { href: '/room', label: 'Your room' },
  { href: '/month', label: 'This month' },
  { href: '/people', label: 'Our people' },
];

export default function ClubShell({ children, isAdmin = false }: { children: ReactNode; isAdmin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { mode, preview, snapshot, busy, roundName, drawState, joined, setJoined, isLocked, setShowForm, message, setMessage, user, draft, removedNominations, undoRemoval, myAssignment, mediaType, view, inspectedId, setInspectedId, panel, setPanel, scenePresentation, ownRoom, roomOwnerId, members, editingDesign } = useClub();
  const unit = MEDIA_UNITS[mediaType];
  const drawName = `${roundName}’s ${unit.label.toLowerCase()} draw`;
  const lockNotice = drawState === 'drawn' ? <><strong>{drawName} is complete.</strong> Joining is closed. Your shelves are always yours to change.</>
    : drawState === 'closed' ? <><strong>Joining {drawName} has closed.</strong> The organizer will run the draw.</>
    : <><strong>No round is open yet.</strong> Draws open when the organizer starts this month’s round. You can still fill your shelves.</>;
  const addLabel = mediaType === 'music' ? 'Add an album' : `Add a ${unit.singular}`;
  const roomOwner = members.find(member => member.id === roomOwnerId);
  const pageTitle = pathname === '/people' ? 'Our people' : pathname === '/month' ? 'This month' : roomOwnerId ? (ownRoom ? 'Your room' : `${roomOwner?.name ?? 'A friend'}’s room`) : 'The communal shelf';

  const home = pathname === '/';
  const immersive = view === '3d';
  const routePanel = pathname === '/month' || pathname === '/people';
  // In the room, "This month" and "Our people" pop over whatever scene is showing rather than navigating away from it.
  const overlay = immersive && panel && pathname !== `/${panel}` ? panel : null;
  const panelOpen = routePanel || !!overlay;
  /** The panel being shown, whether it came from the route or was popped over the room. */
  const shownPanel = overlay ?? (pathname === '/month' ? 'month' : pathname === '/people' ? 'people' : null);
  useEffect(() => { setPanel(null); }, [pathname, setPanel]);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (panelOpen) panelHeading.current?.focus({ preventScroll: true }); }, [pathname, panelOpen, overlay]);
  useEffect(() => {
    if (!panelOpen || !immersive) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || scenePresentation?.inspectedId) return;
      if (overlay) setPanel(null);
      else router.push('/collection');
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [panelOpen, overlay, setPanel, immersive, router, scenePresentation?.inspectedId]);

  function popOver(kind: 'month' | 'people') { setShowForm(false); setInspectedId(null); setPanel(kind); }
  const panelClass = (kind: 'month' | 'people') => kind === 'people' ? 'room-panel people-panel'
    : `room-panel month-panel ${scenePresentation ? 'is-revealing' : ''} ${scenePresentation?.inspectedId || scenePresentation?.teasedId ? 'is-presenting-case' : ''} ${scenePresentation?.inspectedId && scenePresentation.face === 'back' ? 'is-reading-back' : ''}`;

  // Sign-in, invitations and the not-a-member gate render their own page, with no club data.
  if (pathname === '/invite' || pathname === '/admin' || mode === 'closed') return <>{children}</>;
  if (pathname === '/login') return <div className={immersive ? 'room-shell world-login' : undefined}>{immersive && <RoomWorld />}{children}</div>;

  return <div className={`app-shell ${home ? 'home-shell' : ''} ${immersive ? 'room-shell' : ''} ${panelOpen ? 'has-room-panel' : ''} ${inspectedId || scenePresentation?.inspectedId ? 'has-inspection' : ''}`}>
    {immersive && <RoomWorld />}
    <a href="#main" className="skip-link">Skip to content</a>
    <header className="site-header">
      <Link className="brand" onClick={() => setShowForm(false)} href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
      <nav aria-label="Main navigation">
        {navigation.map(({ href, label }) => {
          const kind = href === '/month' ? 'month' : href === '/people' ? 'people' : null;
          const active = overlay ? kind === overlay : href === '/room' ? ownRoom : pathname === href;
          return <Link key={href} href={href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} onClick={event => {
            setShowForm(false);
            if (kind && immersive && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); popOver(kind); }
            else setPanel(null);
          }}>{label}</Link>;
        })}
      </nav>
      <div className="header-profile"><span className="private-club">{preview ? 'Club preview' : snapshot?.club.name}</span><AccountControl user={user} pathname={pathname} isAdmin={isAdmin} /></div>
    </header>

    <main id="main">
      {immersive && !panelOpen && !home && <h1 className="sr-only">The shelf</h1>}
      {!home && !editingDesign && <section className="welcome">
        {!immersive && <div><h1>{pageTitle}</h1></div>}
        <div className="welcome-actions"><button id="add-game-button" className="button secondary" onClick={() => { setShowForm(true); if (!ownRoom) router.push('/room'); }}>{draft.title || draft.note || draft.coverFile ? 'Continue recommendation' : addLabel}</button>
          {shownPanel === 'month' ? null : isLocked ? <Link className="button primary" href="/month" onClick={event => { if (immersive && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); popOver('month'); } }}>{myAssignment ? `See your ${unit.singular}` : drawState === 'none' ? 'See this month' : `See ${drawName}`}</Link> : <button className={`button primary ${joined ? 'joined' : ''}`} disabled={isLocked || busy} onClick={async () => { const next = !joined; if (await setJoined(next)) setMessage(next ? `You’re in ${drawName}. The communal shelf has been reshuffled.` : `You’ve left ${drawName}. Your shelf is unchanged.`); }}>
            {joined ? `You’re in for ${unit.label.toLowerCase()}` : `Join the ${unit.label.toLowerCase()} draw`}</button>}</div>
      </section>}

      {!home && !editingDesign && isLocked && shownPanel === 'month' && <p className="draw-state" id="draw-state">{lockNotice}</p>}

      {preview && <div className="demo-banner"><span>{home ? 'Local preview · Sample collection · Saved on this device' : 'Local preview. Members and recommendations are sample data. Changes are saved on this device.'}</span></div>}

      {routePanel && immersive ? <section hidden={!!overlay} className={panelClass(pathname === '/month' ? 'month' : 'people')} aria-labelledby={overlay ? undefined : 'room-panel-title'}>
        <div className="room-panel-heading"><h1 id={overlay ? undefined : 'room-panel-title'} ref={overlay ? undefined : panelHeading} tabIndex={-1}>{pathname === '/month' ? 'This month' : 'Our people'}</h1><Link href="/collection" className="icon-button" aria-label="Close panel and return to the shelf"><X size={20} /></Link></div>
        {children}
      </section> : children}

      {overlay && <section className={panelClass(overlay)} aria-labelledby="room-panel-title">
        <div className="room-panel-heading"><h1 id="room-panel-title" ref={panelHeading} tabIndex={-1}>{overlay === 'month' ? 'This month' : 'Our people'}</h1><button type="button" className="icon-button" aria-label="Close panel" onClick={() => setPanel(null)}><X size={20} /></button></div>
        {overlay === 'month' ? <MonthPage /> : <PeoplePage onVisit={() => setPanel(null)} />}
      </section>}

      {removedNominations.length > 0 && <div className="removal-recovery"><p><strong>{removedNominations.at(-1)!.game.title}</strong> was taken off your shelf.</p><button id="undo-removal-button" className="button secondary" disabled={busy} onClick={async () => { if (await undoRemoval()) requestAnimationFrame(() => document.querySelector<HTMLElement>('.game-case[tabindex="0"], #add-game-button')?.focus({ preventScroll: true })); }}>Undo removal</button></div>}

      <div className={`notification ${message ? 'visible' : ''}`} role="status" aria-live="polite">{message && <><span>{message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setMessage('')}><X size={17} /></button></>}</div>
    </main>
    <footer className="site-footer"><span>The Shelf · Games, films & music</span></footer>
  </div>;
}
