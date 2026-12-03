'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

export default function GuestHome() {
    return <div className="guest-home guest-home-3d">
        <a href="#guest-main" className="skip-link">Skip to content</a>
        <header className="guest-header">
            <Link className="brand" href="/" aria-label="The Shelf home"><span>the shelf<span className="brand-dot">.</span></span></Link>
            <Link className="button secondary guest-sign-in" href="/login?next=%2F">Sign in</Link>
        </header>

        <main id="guest-main" className="guest-main">
            <section className="guest-copy" aria-labelledby="guest-title">
                <h1 id="guest-title">What would you love to share?</h1>
                <p className="guest-lede">Don't just retire it to the shelf when you're done, share it with your friends. Trade games, films and music with those you trust the most to not let you down.</p>
                <div className="guest-actions">
                    <Link className="button primary" href="/login?next=%2F">Sign up <ArrowRight size={17} aria-hidden="true" /></Link>
                </div>
            </section>

            <p id="communal-shelf" className="guest-scene-caption">Sample communal room · Your club fills its shelf together</p>
        </main>
    </div>;
}
