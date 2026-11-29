'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { useClub } from './club-provider';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, type MediaType } from '@/lib/media';

export default function HomePage() {
  const router = useRouter();
  const { collection, joined, setJoined, isLocked, drawState, roundName, setShowForm, changeMediaType, view, changeView, webgl, reducedMotion } = useClub();

  function openShelf(type: MediaType) {
    setShowForm(false);
    changeMediaType(type);
  }

  function joinSwap() {
    if (!isLocked && !joined) void setJoined(true);
    router.push('/month');
  }

  return <div className="home-page">
    <div className="home-intro">
      <h1>Our games, films & music.<br />On the same shelf.</h1>
      <button className="button primary home-swap" onClick={joinSwap}>
        {drawState === 'none' ? 'See this month’s game swap' : isLocked ? `See ${roundName}’s game swap` : joined ? `You’re in. See ${roundName}’s swap` : `Join ${roundName}’s game swap`}<ArrowRight size={17} aria-hidden="true" />
      </button>
    </div>

    {view === '2d' && <div className="home-simple-room" aria-hidden="true">
      {MEDIA_TYPES.map(type => <div className={`home-mini-shelf media-${type}`} key={type}>
        {[0, 1].map(row => <div className="home-mini-row" key={row}>
          {collection.filter(item => mediaTypeOf(item) === type).slice(row * 8, row * 8 + 8).map(item => <img src={item.cover} key={item.id} alt="" />)}
        </div>)}
      </div>)}
    </div>}

    <nav className="home-shelves" aria-label="Explore the shelves">
      {MEDIA_TYPES.map(type => <Link key={type} href="/collection" onClick={() => openShelf(type)}>
        <span>{MEDIA_UNITS[type].label}<ArrowRight size={18} aria-hidden="true" /></span>
        <span className="home-shelf-count">{collection.filter(item => mediaTypeOf(item) === type).length} {MEDIA_UNITS[type].countLabel}</span>
      </Link>)}
    </nav>

    <button className="home-display text-button" disabled={view === '2d' && (!webgl || reducedMotion)} onClick={() => changeView(view === '3d' ? '2d' : '3d')}>
      {view === '3d' ? 'Simple view' : '3D room'}
    </button>
  </div>;
}
