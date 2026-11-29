'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MonthlyReveal } from './monthly-reveal';
import Cover from './cover';
import { RoomPresentation } from './club-scene';
import { useClub } from './club-provider';
import { PROGRESS_STATES } from '@/lib/club-api';

const formatTime = (value: string) => new Date(value).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const pad = (value: number) => String(value).padStart(2, '0');
const localInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** Organizer only. The server and database check the role again. */
function OpenRoundForm() {
  const { round, openRound, busy, setMessage } = useClub();
  const next = (() => {
    const now = new Date();
    if (!round) return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const [year, month] = round.month.split('-').map(Number);
    return month === 12 ? `${year + 1}-01` : `${year}-${pad(month + 1)}`;
  })();
  const defaults = (() => {
    const deadline = new Date(Date.now() + 7 * 86400000); deadline.setHours(20, 0, 0, 0);
    return { deadline: localInput(deadline), reveal: localInput(new Date(deadline.getTime() + 86400000)) };
  })();
  const [month, setMonth] = useState(next);
  const [deadline, setDeadline] = useState(defaults.deadline);
  const [reveal, setReveal] = useState(defaults.reveal);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const submissionDeadline = new Date(deadline), revealAt = new Date(reveal);
    if (Number.isNaN(submissionDeadline.getTime()) || Number.isNaN(revealAt.getTime())) { setMessage('Choose a submission deadline and reveal time.'); return; }
    await openRound({ month, submissionDeadline: submissionDeadline.toISOString(), revealAt: revealAt.toISOString() });
  }

  return <form className="open-round" onSubmit={submit} aria-labelledby="open-round-title">
    <h3 id="open-round-title">{round ? 'Open the next round' : 'Open the first round'}</h3>
    <p>Members can join and nominate until the deadline. You run the draw; assignments stay hidden until the reveal time.</p>
    <label>Month<input type="month" required value={month} min={next} onChange={event => setMonth(event.target.value)} /></label>
    <label>Nominations close<input type="datetime-local" required value={deadline} onChange={event => setDeadline(event.target.value)} /></label>
    <label>Reveal assignments<input type="datetime-local" required value={reveal} min={deadline} onChange={event => setReveal(event.target.value)} /></label>
    <button className="button primary" disabled={busy}>Open the round</button>
  </form>;
}

export default function MonthPage() {
  const { preview, members, meId, games, joined, myAssignment, runDraw, resetDraw, reveal: unwrap, revealed, progress, setProgress, notes, addNote, setSelectedId, changeMediaType, setShowForm, setMessage, activeMembers, isLocked, drawState, revealPending, round, roundName, roundTitle, isOrganizer, busy, view, webgl, reducedMotion } = useClub();
  const [reflection, setReflection] = useState('');
  const [revealSession, setRevealSession] = useState(0);
  const assignmentHeading = useRef<HTMLHeadingElement>(null);
  const pendingRevealFocus = useRef(false);
  const me = members.find(member => member.id === meId);
  const myGame = games.find(g => g.id === myAssignment?.gameId);
  const animatedReveal = view === '3d' && webgl && !reducedMotion;
  const hasOwnNomination = games.some(g => g.contributorId === meId);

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

  function reveal() {
    if (!myGame) return;
    pendingRevealFocus.current = true;
    unwrap(); setSelectedId(myGame.id); setMessage('');
  }

  async function saveNote(event: React.FormEvent) {
    event.preventDefault();
    const body = reflection.trim();
    if (!body) return;
    if (await addNote(body)) { setReflection(''); setMessage('Your playthrough note was saved.'); }
  }

  const drawLabel = drawState === 'drawn' ? 'Saved' : drawState === 'none' ? 'No round yet' : drawState === 'closed' ? 'Closed, not drawn' : 'Not drawn';
  const canDraw = preview ? joined && hasOwnNomination : isOrganizer && activeMembers.length >= 2;

  let main;
  if (drawState === 'none') {
    main = isOrganizer ? <OpenRoundForm /> : <div className="draw-area"><h3>No round yet</h3><p>The organizer hasn’t opened this month’s round. You’ll be able to join and nominate games once they do.</p></div>;
  } else if (drawState !== 'drawn') {
    main = <div className="draw-area"><h3>{joined ? 'Run the draw' : `Join ${roundName}’s draw`}</h3>
      <p>{preview ? (joined ? 'The demo draw assigns each person a game from another member. Results are saved on this device.' : 'Join the draw to receive a game from another member’s shelf.')
        : `${joined ? 'You’re in.' : 'Join the draw to receive a game from another member’s shelf.'} ${drawState === 'open' ? `Nominations close ${formatTime(round!.submissionDeadline)}.` : 'Nominations have closed.'} Assignments are revealed ${formatTime(round!.revealAt)}.`}</p>
      {(preview || isOrganizer) && <button className="button primary" onClick={() => void runDraw()} disabled={!canDraw || busy}>Run {roundName}’s draw</button>}
      {preview && joined && !hasOwnNomination && <p>Add at least one recommendation before the draw.</p>}
      {!preview && isOrganizer && activeMembers.length < 2 && <p>At least two members need to join before the draw.</p>}
      {!preview && !isOrganizer && <p>The organizer runs the draw once everyone has nominated.</p>}
    </div>;
  } else if (revealPending) {
    main = <div className="reveal-area"><h3>Your {roundName} game</h3><p>The draw is saved. Assignments are revealed {formatTime(round!.revealAt)}. Check back then to unwrap your game.</p></div>;
  } else if (!myAssignment) {
    main = <div className="reveal-area"><h3>{roundName}’s draw is complete</h3><p>You weren’t part of this round’s draw. Join the next round to receive a game.</p></div>;
  } else if (!revealed) {
    main = !animatedReveal && <div className="reveal-area"><h3>Your {roundName} game</h3><p>The draw is saved. Reveal your assigned game.</p><button className="button primary" onClick={reveal}>Unwrap your game</button></div>;
  } else {
    main = myGame && <div className="assignment-reveal"><Cover game={myGame} /><div><h3 ref={assignmentHeading} tabIndex={-1}>{myGame.title}</h3><p>{roundName} · From {members.find(m => m.id === myGame.contributorId)?.name}’s shelf · about {myGame.hours} hours</p><blockquote>“{myGame.note}”</blockquote><label className="progress-label">How’s it going?<select value={progress} disabled={busy} onChange={event => void setProgress(event.target.value)}>{PROGRESS_STATES.map(status => <option key={status}>{status}</option>)}</select></label><Link className="text-button" href="/collection" onClick={() => { setShowForm(false); changeMediaType('game'); setSelectedId(myGame.id); }}>Take a closer look</Link></div></div>;
  }

  return <section className="round-layout">
        <div className="round-main"><div className="round-title"><div><h2>{drawState === 'none' ? 'This month’s game swap' : `${roundName}’s game swap`}</h2><p>{roundTitle}</p></div></div>
          <ul className="round-status" aria-label={`${roundName} draw status`}><li><strong>Participation</strong><span>{joined ? 'Joined' : 'Not joined'}</span><p>Add up to three recommendations.</p></li><li><strong>Draw</strong><span>{drawLabel}</span><p>A different game and contributor for each person.</p></li><li><strong>Your game</strong><span>{revealed ? 'Revealed' : 'Not revealed'}</span><p>Play, then compare notes.</p></li></ul>
          {isLocked && !revealPending && myGame && animatedReveal && me && <MonthlyReveal key={`${myGame.id}-${revealSession}`} games={games} winner={myGame} revealed={revealed} onReveal={reveal} recipient={me} roundName={roundName} renderScene={props => <RoomPresentation {...props} />} />}
          {main}
          {revealed && myGame && <section className="discussion"><h3>Notes from your playthrough</h3><p>Keep these spoiler-free. {preview ? 'Your preview notes are private to this device.' : 'Your notes are private to you.'}</p><form onSubmit={saveNote}><label className="sr-only" htmlFor="reflection">Your playthrough note</label><textarea id="reflection" value={reflection} onChange={event => setReflection(event.target.value)} required maxLength={1000} placeholder="What did you think of the game?" /><button className="button secondary" disabled={busy}>Save a note</button></form>{notes.map(note => <div className="reflection" key={note.id}><span className="mini-avatar">{me?.initials}</span><p>{note.body}</p></div>)}</section>}
          {!preview && isOrganizer && drawState === 'drawn' && <OpenRoundForm />}
        </div>
        <aside className="round-sidebar"><h3>Who’s in?</h3><p>{activeMembers.length} friends · {games.filter(g => activeMembers.some(m => m.id === g.contributorId)).length} nominations</p><ul>{members.map(member => { const isIn = activeMembers.some(active => active.id === member.id); return <li key={member.id}><span className="friend-avatar">{member.initials}</span><div><strong>{member.name}{member.id === meId && ' (you)'}</strong><span>{games.filter(g => g.contributorId === member.id).length} games on the shelf</span></div><span className={`participation ${isIn ? 'in' : ''}`}>{isIn ? 'In' : 'Not yet'}</span></li>; })}</ul><div className="rules-note"><h4>The house rules</h4><p>You receive a game from another member on a platform you can play. Each game and contributor is assigned once.</p></div>{preview && isLocked && <button className="text-button reset-button" onClick={resetDraw}>Reset demo draw</button>}</aside>
      </section>;
}
