'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useClub } from './club-provider';

const shelfItems = [
    { title: 'Outer Wilds', cover: '/covers/outer-wilds.jpg' },
    { title: 'A Short Hike', cover: '/covers/a-short-hike.jpg' },
    { title: 'Night in the Woods', cover: '/covers/night-in-the-woods.jpg' },
    { title: 'Spiritfarer', cover: '/covers/spiritfarer.jpg' },
    { title: 'Disco Elysium', cover: '/covers/disco-elysium.jpg' },
    { title: 'Chicory', cover: '/covers/chicory.jpg' },
    { title: 'Journey', cover: '/covers/journey.jpg' },
    { title: 'Firewatch', cover: '/covers/firewatch.jpg' },
    { title: 'Hades', cover: '/covers/hades.jpg' },
    { title: 'Gris', cover: '/covers/gris.jpg' },
    { title: 'Tunic', cover: '/covers/tunic.jpg' },
    { title: 'Cocoon', cover: '/covers/cocoon.jpg' },
    { title: 'Pentiment', cover: '/covers/pentiment.jpg' },
    { title: 'Unpacking', cover: '/covers/unpacking.jpg' },
];

export default function GuestHome() {
    const { view } = useClub();
    const immersive = view === '3d';
    return <div className={`guest-home ${immersive ? 'guest-home-3d' : ''}`}>
        <a href="#guest-main" className="skip-link">Skip to content</a>
        <header className="guest-header">
            <Link className="brand" href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
            <Link className="button secondary guest-sign-in" href="/login?next=%2F">Sign in</Link>
        </header>

        <main id="guest-main" className="guest-main">
            <section className="guest-copy" aria-labelledby="guest-title">
                <h1 id="guest-title">What would love to share?</h1>
                <p className="guest-lede">Don't just retire it to the shelf when you're done, share it with your friends. Trade games, films and music with those you trust the most to not let you down.</p>
                <div className="guest-actions">
                    <Link className="button primary" href="/login?next=%2F">Enter the room <ArrowRight size={17} aria-hidden="true" /></Link>
                    <a className="text-button" href="#communal-shelf">Meet the communal shelf</a>
                </div>
                <p className="guest-invite-copy">Already invited? Sign in with the same Google account your friend invited.</p>
            </section>

            {!immersive && <figure id="communal-shelf" className="guest-room" aria-labelledby="guest-shelf-title">
                <div className="guest-window" aria-hidden="true"><span /><span /><span /><span /></div>
                <div className="guest-print guest-print-one" aria-hidden="true" />
                <div className="guest-print guest-print-two" aria-hidden="true" />
                <div className="guest-lamp" aria-hidden="true"><span /><i /></div>
                <div className="guest-shelf-heading">
                    <strong id="guest-shelf-title">The communal shelf</strong>
                </div>
                <div className="guest-cabinet">
                    {[0, 1].map(row => <ul className="guest-shelf-row" key={row} aria-label={row === 0 ? 'A sample communal game shelf' : 'More games on the sample communal shelf'}>
                        {shelfItems.slice(row * 7, row * 7 + 7).map((item, index) => <li key={item.title} style={{ '--case-index': index } as CSSProperties}>
                            <Image src={item.cover} alt={`${item.title} cover`} width={180} height={260} sizes="(max-width: 700px) 44px, 64px" loading={row === 0 ? 'eager' : 'lazy'} />
                        </li>)}
                    </ul>)}
                    <div className="guest-cabinet-base" aria-hidden="true" />
                </div>
                <div className="guest-plant" aria-hidden="true"><i /><i /><i /><span /></div>
                <figcaption>Sample room · Your club fills its shelf together</figcaption>
            </figure>}
            {immersive && <p id="communal-shelf" className="guest-scene-caption">Sample communal room · Games, films and music from the local demo collection</p>}
        </main>
    </div>;
}
