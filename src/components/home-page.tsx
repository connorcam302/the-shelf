'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useClub } from './club-provider';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, type MediaType } from '@/lib/media';

export default function HomePage() {
  const { collection, setJoined, setShowForm, changeMediaType, view, draws, meId, openPanel } = useClub();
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

  return <div className="home-page">
    <div className="home-intro">
      <h1>Our games, films & music.<br />On the same shelf.</h1>
      <button className="button primary home-swap" onClick={joinSwap}>
        {isLocked ? 'See the game swap' : joined ? 'You’re in. See the game swap' : 'Join the game swap'}<ArrowRight size={17} aria-hidden="true" />
      </button>
    </div>

    {view === '2d' && <div className="home-simple-room" aria-hidden="true">
      {MEDIA_TYPES.map(type => <div className={`home-mini-shelf media-${type}`} key={type}>
        {[0, 1].map(row => <div className="home-mini-row" key={row}>
          {collection.filter(item => mediaTypeOf(item) === type).slice(row * 8, row * 8 + 8).map(item => item.cover ? <img src={item.cover} key={item.id} alt="" /> : <span className="home-mini-blank" key={item.id} style={{ background: item.color }} />)}
        </div>)}
      </div>)}
    </div>}

    <nav className="home-shelves" aria-label="Explore the shelves">
      {MEDIA_TYPES.map(type => <Link key={type} data-unit={type} href="/collection" onClick={() => openShelf(type)}>
        <span>{MEDIA_UNITS[type].label}<ArrowRight size={18} aria-hidden="true" /></span>
        <span className="home-shelf-count">{collection.filter(item => mediaTypeOf(item) === type).length} {MEDIA_UNITS[type].countLabel}</span>
      </Link>)}
    </nav>
  </div>;
}
