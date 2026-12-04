'use client';

import Link from 'next/link';
import { ArrowRight, Monitor } from 'lucide-react';
import { useClub } from './club-provider';
import ComputerScreen from './computer-screen';
import { CLUB_COMPUTER } from '@/lib/common-room';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, type MediaType } from '@/lib/media';

export default function HomePage() {
  const { collection, setJoined, setShowForm, changeMediaType, draws, meId, openPanel, computerOpen, setComputerOpen, setPanel, solo } = useClub();
  // The home page's swap is the games draw, whichever shelf was last browsed.
  const games = draws.game, joined = games.participantIds.includes(meId), drawState = games.status, isLocked = drawState !== 'open';

  function openShelf(type: MediaType) {
    setShowForm(false);
    changeMediaType(type);
  }

  function joinSwap() {
    changeMediaType('game');
    if (!isLocked && !joined) void setJoined(true, 'game');
    openPanel('draws');
  }

  // Up at the club computer, its screen is all there is to read.
  if (computerOpen) return <ComputerScreen />;
  /** The club computer, always in the common room: everyone's updates on its screen. Clicking it in the room does the same. */
  const computer = solo ? undefined : CLUB_COMPUTER;

  return <div className="home-page">
    <div className="home-intro">
      <h1>Our games, films & music.<br />On the same shelf.</h1>
      <button className="button primary home-swap" onClick={joinSwap}>
        {isLocked ? 'See the game swap' : joined ? 'You’re in. See the game swap' : 'Join the game swap'}<ArrowRight size={17} aria-hidden="true" />
      </button>
      {computer && <button id="computer-button" type="button" className="button secondary home-updates" title="See everyone’s updates on the club computer"
        onClick={() => { setPanel(null); setComputerOpen(computer.id); }}><Monitor size={16} aria-hidden="true" />Club updates</button>}
    </div>

    <nav className="home-shelves" aria-label="Explore the shelves">
      {MEDIA_TYPES.map(type => <Link key={type} data-unit={type} href="/collection" onClick={() => openShelf(type)}>
        <span>{MEDIA_UNITS[type].label}<ArrowRight size={18} aria-hidden="true" /></span>
        <span className="home-shelf-count">{collection.filter(item => mediaTypeOf(item) === type).length} {MEDIA_UNITS[type].countLabel}</span>
      </Link>)}
    </nav>
  </div>;
}
