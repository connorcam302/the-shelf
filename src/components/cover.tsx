'use client';

import { useState } from 'react';
import { Disc3, Film, Gamepad2 } from 'lucide-react';
import type { Game } from '@/lib/club';
import { mediaTypeOf } from '@/lib/media';

export default function Cover({ game, className = '' }: { game: Game; className?: string }) {
  const [failed, setFailed] = useState(false);
  const Icon = mediaTypeOf(game) === 'game' ? Gamepad2 : mediaTypeOf(game) === 'film' ? Film : Disc3;
  return failed || !game.cover ? <div className={`cover-fallback ${className}`} style={{ background: game.color }}><Icon /><span>{game.title}</span></div>
    : <img className={className} src={game.cover} alt={`${game.title} cover art`} onError={() => setFailed(true)} />;
}
