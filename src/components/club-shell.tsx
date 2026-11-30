'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useClub } from './club-provider';
import RoomWorld from './room-world';
import AccountControl from './account-control';
import { PANEL_CONTENT, PanelLink } from './room-panels';
import { MEDIA_UNITS } from '@/lib/media';
import { ROOM_PANELS, panelForPath, type RoomPanelId } from '@/lib/room-panels';

/**
 * Places in the room are routes; panels pop over whichever place is showing (see room-panels).
 * `short` is the visible label on phones, where the tabs share one line; the full label stays the
 * link's accessible name and contains the short one.
 */
const navigation: (({ href: string; label: string } | { panel: RoomPanelId }) & { short: string })[] = [
  { href: '/', label: 'The room', short: 'The room' },
  { href: '/collection', label: 'Communal shelf', short: 'Shelf' },
  { href: '/room', label: 'Your room', short: 'Your room' },
  { panel: 'month', short: 'Month' },
  { panel: 'people', short: 'People' },
];
const NavLabel = ({ label, short }: { label: string; short: string }) => label === short ? label
  : <><span className="nav-full">{label}</span><span className="nav-short" aria-hidden="true">{short}</span></>;

export default function ClubShell({ children, isAdmin = false }: { children: ReactNode; isAdmin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { mode, preview, snapshot, busy, roundName, drawState, joined, setJoined, isLocked, setShowForm, message, setMessage, user, draft, removedNominations, undoRemoval, myAssignment, mediaType, view, inspectedId, panel, setPanel, scenePresentation, ownRoom, roomOwnerId, members, editingDesign } = useClub();
  const unit = MEDIA_UNITS[mediaType];
  const drawName = `${roundName}’s ${unit.label.toLowerCase()} draw`;
  const lockNotice = drawState === 'drawn' ? <><strong>{drawName} is complete.</strong> Joining is closed. Your shelves are always yours to change.</>
    : drawState === 'closed' ? <><strong>Joining {drawName} has closed.</strong> The organizer will run the draw.</>
    : <><strong>No round is open yet.</strong> Draws open when the organizer starts this month’s round. You can still fill your shelves.</>;
  const addLabel = mediaType === 'music' ? 'Add an album' : `Add a ${unit.singular}`;
  const roomOwner = members.find(member => member.id === roomOwnerId);
  const routePanel = panelForPath(pathname);
  const pageTitle = routePanel ? ROOM_PANELS[routePanel].title : roomOwnerId ? (ownRoom ? 'Your room' : `${roomOwner?.name ?? 'A friend'}’s room`) : 'The communal shelf';

  const home = pathname === '/';
  const immersive = view === '3d';
  // In the room, panels pop over whatever scene is showing rather than navigating away from it.
  const overlay = immersive && panel && panel !== routePanel ? panel : null;
  /** The panel being shown, whether it came from the route or was popped over the room. */
  const shownPanel = overlay ?? routePanel;
  const panelOpen = !!shownPanel;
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

  // A panel may present a case in the room (the month's reveal); the panel then makes room for it.
  const panelClass = (id: RoomPanelId) => `room-panel ${ROOM_PANELS[id].className} ${scenePresentation ? 'is-revealing' : ''} ${scenePresentation?.inspectedId || scenePresentation?.teasedId ? 'is-presenting-case' : ''} ${scenePresentation?.inspectedId && scenePresentation.face === 'back' ? 'is-reading-back' : ''}`;
  const Overlay = overlay ? PANEL_CONTENT[overlay] : null;

  // Sign-in, invitations and the not-a-member gate render their own page, with no club data.
  if (pathname === '/invite' || pathname === '/admin' || mode === 'closed') return <>{children}</>;
  if (pathname === '/login') return <div className={immersive ? 'room-shell world-login' : undefined}>{immersive && <RoomWorld />}{children}</div>;

  return <div className={`app-shell ${home ? 'home-shell' : ''} ${immersive ? 'room-shell' : ''} ${panelOpen ? 'has-room-panel' : ''} ${inspectedId || scenePresentation?.inspectedId ? 'has-inspection' : ''}`}>
    {immersive && <RoomWorld />}
    <a href="#main" className="skip-link">Skip to content</a>
    <header className="site-header">
      <Link className="brand" onClick={() => setShowForm(false)} href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
      <nav aria-label="Main navigation">
        {navigation.map(item => {
          if ('panel' in item) {
            const active = shownPanel === item.panel, label = ROOM_PANELS[item.panel].title;
            return <PanelLink key={item.panel} panel={item.panel} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} aria-label={label}><NavLabel label={label} short={item.short} /></PanelLink>;
          }
          const active = !overlay && (item.href === '/room' ? ownRoom : pathname === item.href);
          return <Link key={item.href} href={item.href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} aria-label={item.label} onClick={() => { setShowForm(false); setPanel(null); }}><NavLabel label={item.label} short={item.short} /></Link>;
        })}
      </nav>
      <div className="header-profile"><span className="private-club">{preview ? 'Club preview' : snapshot?.club.name}</span><AccountControl user={user} pathname={pathname} isAdmin={isAdmin} /></div>
    </header>

    <main id="main">
      {immersive && !panelOpen && !home && <h1 className="sr-only">The shelf</h1>}
      {!home && !editingDesign && <section className="welcome">
        {!immersive && <div><h1>{pageTitle}</h1></div>}
        <div className="welcome-actions"><button id="add-game-button" className="button secondary" onClick={() => { setShowForm(true); if (!ownRoom) router.push('/room'); }}>{draft.title || draft.note || draft.coverFile ? 'Continue recommendation' : addLabel}</button>
          {shownPanel === 'month' ? null : isLocked ? <PanelLink className="button primary" panel="month">{myAssignment ? `See your ${unit.singular}` : drawState === 'none' ? 'See this month' : `See ${drawName}`}</PanelLink> : <button className={`button primary ${joined ? 'joined' : ''}`} disabled={isLocked || busy} onClick={async () => { const next = !joined; if (await setJoined(next)) setMessage(next ? `You’re in ${drawName}. The communal shelf has been reshuffled.` : `You’ve left ${drawName}. Your shelf is unchanged.`); }}>
            {joined ? `You’re in for ${unit.label.toLowerCase()}` : `Join the ${unit.label.toLowerCase()} draw`}</button>}</div>
      </section>}

      {!home && !editingDesign && isLocked && shownPanel === 'month' && <p className="draw-state" id="draw-state">{lockNotice}</p>}

      {/* Phones in the room get the one-line version, so panels keep their space above it. */}
      {preview && <div className="demo-banner">{home ? <span>Local preview · Sample collection · Saved on this device</span>
        : <><span className="demo-banner-full">Local preview. Members and recommendations are sample data. Changes are saved on this device.</span><span className="demo-banner-short">Local preview · Sample data · Saved on this device</span></>}</div>}

      {routePanel && immersive ? <section hidden={!!overlay} className={panelClass(routePanel)} aria-labelledby={overlay ? undefined : 'room-panel-title'}>
        <div className="room-panel-heading"><h1 id={overlay ? undefined : 'room-panel-title'} ref={overlay ? undefined : panelHeading} tabIndex={-1}>{ROOM_PANELS[routePanel].title}</h1><Link href="/collection" className="icon-button" aria-label="Close panel and return to the shelf"><X size={20} /></Link></div>
        {children}
      </section> : children}

      {overlay && Overlay && <section className={panelClass(overlay)} aria-labelledby="room-panel-title"
        // Following a link out of a popped-over panel closes it, even when the link leads to the route already showing.
        // Links to another panel (PanelLink) swap the panel themselves; closing here first would unmount the link mid-click.
        onClickCapture={event => { const link = (event.target as Element).closest('a[href^="/"]'); if (link && !panelForPath(link.getAttribute('href')!.split(/[?#]/)[0])) setPanel(null); }}>
        <div className="room-panel-heading"><h1 id="room-panel-title" ref={panelHeading} tabIndex={-1}>{ROOM_PANELS[overlay].title}</h1><button type="button" className="icon-button" aria-label="Close panel" onClick={() => setPanel(null)}><X size={20} /></button></div>
        <Overlay />
      </section>}

      {removedNominations.length > 0 && <div className="removal-recovery"><p><strong>{removedNominations.at(-1)!.game.title}</strong> was taken off your shelf.</p><button id="undo-removal-button" className="button secondary" disabled={busy} onClick={async () => { if (await undoRemoval()) requestAnimationFrame(() => document.querySelector<HTMLElement>('.game-case[tabindex="0"], #add-game-button')?.focus({ preventScroll: true })); }}>Undo removal</button></div>}

      <div className={`notification ${message ? 'visible' : ''}`} role="status" aria-live="polite">{message && <><span>{message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setMessage('')}><X size={17} /></button></>}</div>
    </main>
    <footer className="site-footer"><span>The Shelf · Games, films & music</span></footer>
  </div>;
}
