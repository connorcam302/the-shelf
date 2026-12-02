'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Compass, X } from 'lucide-react';
import { revealShownKey, useClub } from './club-provider';
import RoomWorld from './room-world';
import AccountControl from './account-control';
import IntroTour from './intro-tour';
import { PANEL_CONTENT, PanelLink } from './room-panels';
import { MEDIA_TYPES, MEDIA_UNITS } from '@/lib/media';
import { ROOM_PANELS, panelForPath, type RoomPanelId } from '@/lib/room-panels';

/** Places in the room are routes; panels pop over whichever place is showing (see room-panels). '/room' stands for your own room's address. */
const navigation: ({ href: string; label: string } | { panel: RoomPanelId })[] = [
  // The common room opens on the whole room (home); its floor labels take you up to a shelf.
  { href: '/', label: 'Common room' },
  { href: '/room', label: 'Your room' },
  { panel: 'draws' },
  { panel: 'members' },
];

/**
 * The not-in-a-club page over a blank room: the room is framed in the space the card leaves,
 * beside it on wider screens and below it on phones, so the card never hides it.
 */
function GateOverRoom({ children }: { children: ReactNode }) {
  const { setSceneInsets } = useClub();
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const measure = () => {
      const card = shell.current?.querySelector('.login-main')?.getBoundingClientRect();
      if (!card) return;
      const header = shell.current?.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0;
      const beside = card.width < window.innerWidth * 0.6;
      setSceneInsets(beside ? [header + 12, 16, 48, card.right + 16] : [card.bottom + 12, 12, 40, 12]);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (shell.current) observer.observe(shell.current);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); setSceneInsets(null); };
  }, [setSceneInsets]);
  return <div ref={shell} className="room-shell world-login"><RoomWorld />{children}</div>;
}

export default function ClubShell({ children, isAdmin = false }: { children: ReactNode; isAdmin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { mode, preview, solo, snapshot, busy, draws, changeMediaType, openPanel, takePendingPanel, webgl, reducedMotion, joined, setJoined, isLocked, setShowForm, message, setMessage, user, draft, removedNominations, undoRemoval, myAssignment, mediaType, view, inspectedId, panel, setPanel, scenePresentation, ownRoom, roomOwner, roomOwnerId, myRoomHref, editingDesign, introDone, ready, myRoom } = useClub();
  // A new member is greeted by the intro walkthrough; anyone can take it again from Tour.
  const [tourOpen, setTourOpen] = useState(!introDone);
  const unit = MEDIA_UNITS[mediaType];
  const drawName = `the ${unit.label.toLowerCase()} draw`;
  const addLabel = mediaType === 'music' ? 'Add an album' : `Add a ${unit.singular}`;
  const routePanel = panelForPath(pathname);
  const pageTitle = routePanel ? ROOM_PANELS[routePanel].title : roomOwnerId ? (ownRoom ? 'Your room' : `${roomOwner?.name ?? 'A friend'}’s room`) : 'The common room';

  const home = pathname === '/';
  const guest = mode === 'guest';
  const immersive = view === '3d';
  // In the room, panels pop over whatever scene is showing rather than navigating away from it.
  const overlay = immersive && panel && panel !== routePanel ? panel : null;
  /** The panel being shown, whether it came from the route or was popped over the room. */
  const shownPanel = overlay ?? routePanel;
  const panelOpen = !!shownPanel;
  // Arriving somewhere closes the panel, unless the walk there was to open one (see openPanel).
  useEffect(() => { setPanel(takePendingPanel()); }, [pathname, setPanel, takePendingPanel]);
  // A started draw is revealed on each member's next visit: the Draws panel opens on it once per device.
  const unopened = MEDIA_TYPES.find(type => draws[type].assignment && !draws[type].unwrapped);
  const unopenedId = unopened ? draws[unopened].assignment!.id : null;
  // Wait until the view has settled, so the panel pops over the room rather than navigating in 3D.
  const viewSettled = view === (webgl && !reducedMotion ? '3d' : '2d');
  useEffect(() => {
    if (mode !== 'club' || !ready || !viewSettled || tourOpen || !unopened || !unopenedId || pathname === '/invite' || pathname === '/join' || pathname === '/admin') return;
    try {
      if (localStorage.getItem(revealShownKey(unopenedId))) return;
      localStorage.setItem(revealShownKey(unopenedId), '1');
    } catch { return; }
    changeMediaType(unopened);
    openPanel('draws');
    // Only a newly visible assignment opens the panel; navigation and media changes don't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, ready, viewSettled, tourOpen, unopenedId]);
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

  // A panel may present a case in the room (the month's reveal); the panel then makes room for it.
  const panelClass = (id: RoomPanelId) => `room-panel ${ROOM_PANELS[id].className} ${scenePresentation ? 'is-revealing' : ''} ${scenePresentation?.inspectedId || scenePresentation?.teasedId ? 'is-presenting-case' : ''} ${scenePresentation?.inspectedId && scenePresentation.face === 'back' ? 'is-reading-back' : ''}`;
  const Overlay = overlay ? PANEL_CONTENT[overlay] : null;

  // Sign-in, invitations, joining and the not-a-member gate render their own page, with no club data.
  if (pathname === '/invite' || pathname === '/join' || pathname === '/admin' || mode === 'closed') return <>{children}</>;
  // Someone not in a club yet has only their own room (and anyone's they have a link to); everywhere
  // else is the gate, shown over a blank room like the sign-in page.
  const roomRoute = pathname === '/room' || pathname.startsWith('/room/');
  if (solo && !roomRoute) return immersive ? <GateOverRoom>{children}</GateOverRoom> : <>{children}</>;
  if (mode === 'guest' && pathname === '/') return <div className={`guest-world ${immersive ? 'room-shell' : ''}`}>{immersive && <RoomWorld />}{children}</div>;
  if (pathname === '/login') return <div className={immersive ? 'room-shell world-login' : undefined}>{immersive && <RoomWorld />}{children}</div>;

  return <div className={`app-shell ${home ? 'home-shell' : ''} ${immersive ? 'room-shell' : ''} ${panelOpen ? 'has-room-panel' : ''} ${inspectedId || scenePresentation?.inspectedId ? 'has-inspection' : ''}`}>
    {immersive && <RoomWorld />}
    <a href="#main" className="skip-link">Skip to content</a>
    <header className="site-header">
      <Link className="brand" onClick={() => setShowForm(false)} href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
      <nav aria-label="Main navigation">
        {/* Signed-out visitors only see the room they were linked to. */}
        {(guest ? [] : solo ? navigation.filter(item => 'href' in item && item.href === '/room') : navigation).map(item => {
          if ('panel' in item) {
            const active = shownPanel === item.panel;
            return <PanelLink key={item.panel} panel={item.panel} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>{ROOM_PANELS[item.panel].title}</PanelLink>;
          }
          const active = !overlay && (item.href === '/room' ? ownRoom : item.href === '/' ? pathname === '/' || pathname === '/collection' : pathname === item.href);
          const href = item.href === '/room' ? myRoomHref : item.href;
          return <Link key={item.href} href={href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} onClick={() => { setShowForm(false); setPanel(null); }}>{item.label}</Link>;
        })}
      </nav>
      <div className="header-profile">{!solo && !guest && <button type="button" className="text-button intro-tour-replay" aria-label="Take the intro tour" onClick={() => setTourOpen(true)}><Compass size={15} aria-hidden="true" /><span>Tour</span></button>}{!guest && <span className="private-club">{preview ? 'Club preview' : solo ? 'Not in a club yet' : snapshot?.club.name}</span>}<AccountControl user={user} pathname={pathname} isAdmin={isAdmin} /></div>
    </header>

    <main id="main">
      {immersive && !panelOpen && !home && <h1 className="sr-only">The shelf</h1>}
      {!home && !editingDesign && <section className="welcome">
        {!immersive && <div><h1>{pageTitle}</h1></div>}
        {/* Only actions that belong to this place: adding is for your own shelves, and the Draws
            link in the header already covers browsing the draws, so the draw button appears only
            when there is something to do (join an open draw, or see the one you were given). */}
        <div className="welcome-actions">{ownRoom && !panelOpen && myRoom.shelves[mediaType] !== undefined && <button id="add-game-button" className="button secondary" onClick={() => setShowForm(true)}>{draft.title || draft.note || draft.coverFile ? 'Continue recommendation' : addLabel}</button>}
          {solo || guest || shownPanel === 'draws' ? null : isLocked ? myAssignment && <PanelLink className="button primary" panel="draws">See your {unit.singular}</PanelLink> : <button className={`button primary ${joined ? 'joined' : ''}`} disabled={isLocked || busy} onClick={async () => { const next = !joined; if (await setJoined(next)) setMessage(next ? `You’re in ${drawName}. The communal shelf has been reshuffled.` : `You’ve left ${drawName}. Your shelf is unchanged.`); }}>
            {joined ? `You’re in for ${unit.label.toLowerCase()}` : `Join the ${unit.label.toLowerCase()} draw`}</button>}</div>
      </section>}

      {preview && <div className="demo-banner"><span>{home ? 'Local preview · Sample collection · Saved on this device' : 'Local preview. Members and recommendations are sample data. Changes are saved on this device.'}</span></div>}

      {routePanel && immersive ? <section hidden={!!overlay} className={panelClass(routePanel)} aria-labelledby={overlay ? undefined : 'room-panel-title'}>
        <div className="room-panel-heading"><h1 id={overlay ? undefined : 'room-panel-title'} ref={overlay ? undefined : panelHeading} tabIndex={-1}>{ROOM_PANELS[routePanel].title}</h1><Link href="/collection" className="icon-button" aria-label="Close panel and return to the shelf"><X size={20} /></Link></div>
        {children}
      </section> : children}

      {overlay && Overlay && <section className={panelClass(overlay)} aria-labelledby="room-panel-title"
        // Following a link out of a popped-over panel closes it, even when the link leads to the route already showing.
        onClickCapture={event => { if ((event.target as Element).closest('a[href^="/"]')) setPanel(null); }}>
        <div className="room-panel-heading"><h1 id="room-panel-title" ref={panelHeading} tabIndex={-1}>{ROOM_PANELS[overlay].title}</h1><button type="button" className="icon-button" aria-label="Close panel" onClick={() => setPanel(null)}><X size={20} /></button></div>
        <Overlay />
      </section>}

      {removedNominations.length > 0 && <div className="removal-recovery"><p><strong>{removedNominations.at(-1)!.game.title}</strong> was taken off your shelf.</p><button id="undo-removal-button" className="button secondary" disabled={busy} onClick={async () => { if (await undoRemoval()) requestAnimationFrame(() => document.querySelector<HTMLElement>('.game-case[tabindex="0"], #add-game-button')?.focus({ preventScroll: true })); }}>Undo removal</button></div>}

      <div className={`notification ${message ? 'visible' : ''}`} role="status" aria-live="polite">{message && <><span>{message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setMessage('')}><X size={17} /></button></>}</div>
    </main>
    {tourOpen && ready && !solo && <IntroTour onClose={() => setTourOpen(false)} />}
    <footer className="site-footer"><span>The Shelf · Games, films & music</span></footer>
  </div>;
}
