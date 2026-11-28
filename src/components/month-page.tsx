'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { generateAssignments } from '@/lib/club';
import { MonthlyReveal } from './monthly-reveal';
import Cover from './cover';
import { RoomPresentation } from './club-scene';
import { useClub } from './club-provider';

export default function MonthPage() {
  const { members, games, joined, assignments, setAssignments, revealed, setRevealed, progress, setProgress, reflections, setReflections, setSelectedId, changeMediaType, setShowForm, setMessage, activeMembers, isLocked, view, webgl, reducedMotion } = useClub();
  const [reflection, setReflection] = useState('');
  const [revealSession, setRevealSession] = useState(0);
  const assignmentHeading = useRef<HTMLHeadingElement>(null);
  const pendingRevealFocus = useRef(false);
  const myAssignment = assignments.find(a => a.recipientId === 'you');
  const myGame = games.find(g => g.id === myAssignment?.gameId);
  const animatedReveal = view === '3d' && webgl && !reducedMotion;

  // Next.js preserves hidden routes. Start a fresh presentation on return,
  // while keeping the assignment and reveal result in shared club state.
  useLayoutEffect(() => () => {
    setRevealSession(previous => previous + 1);
    pendingRevealFocus.current = false;
  }, []);

  useEffect(() => {
    if (revealed && pendingRevealFocus.current) {
      pendingRevealFocus.current = false;
      assignmentHeading.current?.focus({ preventScroll: true });
    }
  }, [revealed]);

  function draw() {
    try {
      const result = generateAssignments(activeMembers, games);
      setAssignments(result); setRevealed(false);
      setMessage('');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'The draw could not be completed. Check the nominations.'); }
  }

  function reveal() {
    if (!myGame) return;
    pendingRevealFocus.current = true;
    setRevealed(true); setSelectedId(myGame.id); setMessage('');
  }

  return <section className="round-layout">
        <div className="round-main"><div className="round-title"><div><h2>October’s game swap</h2><p>October 2026</p></div></div>
          <ul className="round-status" aria-label="October draw status"><li><strong>Participation</strong><span>{joined ? 'Joined' : 'Not joined'}</span><p>Add up to three recommendations.</p></li><li><strong>Draw</strong><span>{isLocked ? 'Saved' : 'Not drawn'}</span><p>A different game and contributor for each person.</p></li><li><strong>Your game</strong><span>{revealed ? 'Revealed' : 'Not revealed'}</span><p>Play, then compare notes.</p></li></ul>
          {isLocked && myGame && animatedReveal && <MonthlyReveal key={`${myGame.id}-${revealSession}`} games={games} winner={myGame} revealed={revealed} onReveal={reveal} renderScene={props => <RoomPresentation {...props} />} />}
          {!isLocked ? <div className="draw-area"><h3>{joined ? 'Run the draw' : 'Join October’s draw'}</h3><p>{joined ? 'The demo draw assigns each person a game from another member. Results are saved on this device.' : 'Join the draw to receive a game from another member’s shelf.'}</p><button className="button primary" onClick={draw} disabled={!joined || !games.some(g => g.contributorId === 'you')}>Run October’s draw</button>{joined && !games.some(g => g.contributorId === 'you') && <p>Add at least one recommendation before the draw.</p>}</div>
            : !revealed ? !animatedReveal && <div className="reveal-area"><h3>Your October game</h3><p>The draw is saved. Reveal your assigned game.</p><button className="button primary" onClick={reveal}>Unwrap your game</button></div>
            : myGame && <div className="assignment-reveal"><Cover game={myGame} /><div><h3 ref={assignmentHeading} tabIndex={-1}>{myGame.title}</h3><p>October · From {members.find(m => m.id === myGame.contributorId)?.name}’s shelf · about {myGame.hours} hours</p><blockquote>“{myGame.note}”</blockquote><label className="progress-label">How’s it going?<select value={progress} onChange={event => setProgress(event.target.value)}>{['Not started', 'Playing', 'Finished', 'Stopped'].map(status => <option key={status}>{status}</option>)}</select></label><Link className="text-button" href="/collection" onClick={() => { setShowForm(false); changeMediaType('game'); setSelectedId(myGame.id); }}>Take a closer look</Link></div></div>}
          {revealed && <section className="discussion"><h3>Notes from your playthrough</h3><p>Keep these spoiler-free. Your preview notes are private to this device.</p><form onSubmit={event => { event.preventDefault(); if (!reflection.trim()) return; setReflections(previous => [...previous, reflection.trim()]); setReflection(''); setMessage('Your playthrough note was saved.'); }}><label className="sr-only" htmlFor="reflection">Your playthrough note</label><textarea id="reflection" value={reflection} onChange={event => setReflection(event.target.value)} required maxLength={1000} placeholder="What did you think of the game?" /><button className="button secondary">Save a note</button></form>{reflections.map((note, i) => <div className="reflection" key={i}><span className="mini-avatar">{members.find(member => member.id === 'you')?.initials}</span><p>{note}</p></div>)}</section>}
        </div>
        <aside className="round-sidebar"><h3>Who’s in?</h3><p>{activeMembers.length} friends · {games.filter(g => activeMembers.some(m => m.id === g.contributorId)).length} nominations</p><ul>{members.map(member => <li key={member.id}><span className="friend-avatar">{member.initials}</span><div><strong>{member.name}{member.id === 'you' && ' (you)'}</strong><span>{games.filter(g => g.contributorId === member.id).length} games on the shelf</span></div><span className={`participation ${member.id !== 'you' || joined ? 'in' : ''}`}>{member.id !== 'you' || joined ? 'In' : 'Not yet'}</span></li>)}</ul><div className="rules-note"><h4>The house rules</h4><p>You receive a game from another member on a platform you can play. Each game and contributor is assigned once.</p></div>{isLocked && <button className="text-button reset-button" onClick={() => { setAssignments([]); setRevealed(false); setProgress('Not started'); setMessage('Demo draw reset. Your games and playthrough notes are still saved.'); }}>Reset demo draw</button>}</aside>
      </section>;
}
