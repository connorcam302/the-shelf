'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { demoMembers, type Game, type Member } from '@/lib/club';
import { createTeaseOrder, TEASE_INTERVAL_MS, WINNER_ENTRANCE_MS } from '@/lib/reveal';
import type { ShelfProps } from './shelf-scene';

type Props = {
  games: Game[];
  winner: Game;
  revealed: boolean;
  onReveal: () => void;
  renderScene: (props: ShelfProps) => ReactNode;
};

const ignoreRemoval = () => {};

export function MonthlyReveal({ games, winner, revealed, onReveal, renderScene, recipient = demoMembers[0], noun = 'game', autoStart = false, onStart }: Props & { recipient?: Member; noun?: string; autoStart?: boolean; onStart?: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'anticipation' | 'winner' | 'complete'>(revealed ? 'complete' : 'idle');
  const [run, setRun] = useState<string[] | null>(null);
  const [teasedId, setTeasedId] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(revealed ? winner.id : null);
  const [face, setFace] = useState<'front' | 'back'>('front');
  const [sceneReady, setSceneReady] = useState(false);
  const markSceneReady = useCallback(() => setSceneReady(true), []);
  const revealCallback = useRef(onReveal);
  const showGameButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { revealCallback.current = onReveal; }, [onReveal]);

  function finish() {
    setRun(null); setTeasedId(null); setInspectedId(winner.id); setFace('front'); setPhase('complete');
    revealCallback.current();
  }

  const dismiss = useCallback(() => {
    setInspectedId(null);
    requestAnimationFrame(() => showGameButton.current?.focus({ preventScroll: true }));
  }, []);
  const inspectGame = useCallback((id: string) => { setInspectedId(id); setFace('back'); }, []);

  useEffect(() => {
    if (!revealed || !inspectedId) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); dismiss(); } };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [revealed, inspectedId]);

  useEffect(() => {
    if (!run) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    run.forEach((id, index) => timers.push(setTimeout(() => setTeasedId(id), index * TEASE_INTERVAL_MS)));
    const winnerAt = run.length * TEASE_INTERVAL_MS + 120;
    timers.push(setTimeout(() => {
      setTeasedId(null); setInspectedId(winner.id); setFace('front'); setPhase('winner');
    }, winnerAt));
    timers.push(setTimeout(() => {
      setRun(null); setPhase('complete'); revealCallback.current();
    }, winnerAt + WINNER_ENTRANCE_MS));
    const onVisibility = () => { if (document.hidden) finish(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { timers.forEach(clearTimeout); document.removeEventListener('visibilitychange', onVisibility); };
    // The run owns one bounded sequence. Parent updates cannot restart its timers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, winner.id]);

  function begin() {
    setPhase('anticipation'); setInspectedId(null); setRun(createTeaseOrder(games, winner.id, recipient));
    onStart?.();
  }
  // Unwrap was pressed in a member's room: play as soon as the communal shelf is ready.
  useEffect(() => {
    if (autoStart && sceneReady && phase === 'idle' && !revealed) begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, sceneReady, phase, revealed]);

  const animating = phase === 'anticipation' || phase === 'winner';
  const status = phase === 'idle' ? `The draw is saved. Reveal your assigned ${noun}.` : phase === 'anticipation' ? `Revealing your assigned ${noun}…` : phase === 'winner' ? `Your ${noun} is ready.` : `Your ${noun} is ${winner.title}.`;

  return <section className="monthly-reveal" data-reveal-phase={phase} aria-label="Draw reveal" aria-busy={animating}>
    <h3>Your {noun}</h3>
    <p className="monthly-reveal-status" role="status" aria-live="polite">{status}</p>
    <div className="shelf-room spatial-room draw-room">
      <div className="scene-wrap">{renderScene({ games, selectedId: winner.id, inspectedId, face, teasedId, interactive: revealed && !animating, onSelect: inspectGame, onDismiss: dismiss, onRemove: ignoreRemoval, canRemove: false, onReady: markSceneReady })}</div>
    </div>
    <div className="monthly-reveal-controls">
      {revealed && inspectedId && <div className="inspection-actions"><button className="button secondary" onClick={() => setFace(previous => previous === 'front' ? 'back' : 'front')}>{face === 'front' ? 'Show back' : 'Show cover'}</button><button className="button secondary" onClick={dismiss}>Return to shelf</button></div>}

      {phase === 'idle' && <button className="button primary" disabled={!sceneReady} onClick={begin}>Unwrap your {noun}</button>}
      {animating && <button className="button secondary" onClick={finish}>Skip animation</button>}
      {phase === 'complete' && !inspectedId && <button ref={showGameButton} className="button secondary" onClick={() => { setInspectedId(winner.id); setFace('front'); }}>Show your {noun}</button>}
    </div>
  </section>;
}
