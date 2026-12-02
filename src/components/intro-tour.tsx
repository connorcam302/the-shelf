'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, Compass, Minus, Plus, X } from 'lucide-react';
import { useClub } from './club-provider';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, type MediaType } from '@/lib/media';
import { INTRO_STEPS, INTRO_STEP_COUNT, drawStepState, introStepDone, introStepKey, parseIntroStep, readyShelves, type IntroFacts } from '@/lib/intro-tour';

const addLabel = (type: MediaType) => type === 'music' ? 'Add an album' : `Add a ${MEDIA_UNITS[type].singular}`;

/**
 * The intro walkthrough: a card docked over the room that walks a new member through
 * getting set up — their room, filling a shelf, joining a draw, making the room theirs and
 * finding their friends — doing each step for real as they go. It never covers the room
 * with a modal: while they add something, customise or read a panel it tucks itself away.
 */
export default function IntroTour({ onClose }: { onClose: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const { snapshot, preview, meId, shelves, draws, rooms, minShelfItems, busy, setJoined, setMessage, openPanel, setPanel, panel, showForm, setShowForm,
    editingDesign, setEditingDesign, inspectedId, changeMediaType, setAtShelf, finishIntro, addShelfToRoom, myRoom, myRoomHref } = useClub();
  const [step, setStep] = useState(() => {
    try { return parseIntroStep(sessionStorage.getItem(introStepKey(meId))); } catch { return 0; }
  });
  const [collapsed, setCollapsed] = useState(false);
  const [peek, setPeek] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  const current = INTRO_STEPS[step];
  const clubName = preview ? 'the club' : snapshot?.club.name ?? 'the club';
  const mine = shelves.filter(item => item.contributorId === meId);
  const facts: IntroFacts = {
    sizes: Object.fromEntries(MEDIA_TYPES.map(type => [type, mine.filter(item => mediaTypeOf(item) === type).length])) as Record<MediaType, number>,
    minimum: minShelfItems,
    joined: MEDIA_TYPES.filter(type => draws[type].participantIds.includes(meId)),
    open: MEDIA_TYPES.filter(type => draws[type].status === 'open'),
    customised: !!rooms[meId],
  };

  // Something else has the member's attention (adding to a shelf, customising, a panel, a case):
  // the card tucks away so it never sits on top of what they're doing.
  const elsewhere = showForm || !!editingDesign || !!panel || !!inspectedId;
  useEffect(() => { setPeek(false); }, [elsewhere]);
  const minimized = (collapsed || elsewhere) && !peek;

  useEffect(() => {
    try { sessionStorage.setItem(introStepKey(meId), String(step)); } catch { /* Session only. */ }
  }, [meId, step]);
  useEffect(() => {
    if (moved.current && !minimized) heading.current?.focus({ preventScroll: true });
    moved.current = false;
  }, [step, minimized]);

  function go(next: number) {
    const target = INTRO_STEPS[next];
    setShowForm(false); setPanel(null);
    // Only genuinely different places navigate; the room stays put for everything else.
    // '/room' is your own room, at its shareable address.
    const place = target.place === '/room' ? myRoomHref : target.place;
    if (place && pathname !== place) router.push(place);
    moved.current = true;
    setCollapsed(false);
    setStep(next);
  }

  function close() {
    try { sessionStorage.removeItem(introStepKey(meId)); } catch { /* Session only. */ }
    void finishIntro();
    onClose();
  }

  async function startAdding(type: MediaType) {
    // A shelf has to be in the room before you can fill it.
    if (!await addShelfToRoom(type)) return;
    if (pathname !== myRoomHref) router.push(myRoomHref);
    changeMediaType(type);
    setAtShelf(true);
    setShowForm(true);
  }

  async function join(type: MediaType) {
    changeMediaType(type);
    if (await setJoined(true, type)) setMessage(`You’re in the ${MEDIA_UNITS[type].label.toLowerCase()} draw.`);
  }

  const progress = `Step ${step + 1} of ${INTRO_STEP_COUNT}`;
  if (minimized) {
    return <button type="button" className="intro-tour-pill" onClick={() => { setCollapsed(false); setPeek(true); }} aria-label={`Getting set up, ${progress.toLowerCase()}. Show the guide`}>
      <Compass size={16} aria-hidden="true" /><span>Getting set up</span><span className="intro-tour-pill-step">{step + 1}/{INTRO_STEP_COUNT}</span>
    </button>;
  }

  let title: string, body: ReactNode, extra: ReactNode = null;
  switch (current.id) {
    case 'welcome':
      title = `Welcome to ${clubName}`;
      body = <>Everyone here has a room with their own shelves of games, films and music. Each month the club swaps: you put a few things in, and get one back from a friend’s shelf. Let’s get you set up — it takes a couple of minutes.</>;
      break;
    case 'room':
      title = 'This is your room';
      body = <>Your room starts empty. Add a shelf for games, films or music, fill it with things you’d recommend, and furnish the rest however you like. Friends can visit to see what you love.</>;
      break;
    case 'shelf': {
      const ready = readyShelves(facts);
      title = `Put ${minShelfItems} things on a shelf`;
      body = ready.length ? <>Nicely done — your {ready.map(type => MEDIA_UNITS[type].label.toLowerCase()).join(' and ')} {ready.length === 1 ? 'shelf is' : 'shelves are'} ready for this month’s draw. Keep adding whenever you like.</>
        : <>A shelf needs {minShelfItems} before it can take part in that shelf’s draw. One shelf is enough to start; pick whichever you know best and add the things you’d recommend to a friend.</>;
      extra = <ul className="intro-tour-shelves">
        {MEDIA_TYPES.map(type => {
          const size = facts.sizes[type], done = size >= minShelfItems;
          return <li key={type} className={done ? 'is-done' : undefined}>
            <span className="intro-tour-check" aria-hidden="true">{done ? <Check size={13} /> : null}</span>
            <span className="intro-tour-shelf-name">{MEDIA_UNITS[type].label}</span>
            <span className="intro-tour-count">{Math.min(size, minShelfItems)}/{minShelfItems}<span className="sr-only">{done ? ', ready' : ''}</span></span>
            <button type="button" className="text-button" onClick={() => void startAdding(type)}><Plus size={14} aria-hidden="true" />{addLabel(type)}</button>
          </li>;
        })}
      </ul>;
      break;
    }
    case 'draw': {
      const state = drawStepState(facts);
      const joinable = readyShelves(facts).find(type => facts.open.includes(type) && !facts.joined.includes(type));
      title = 'Join this month’s draw';
      body = state === 'in' ? <>You’re in the {facts.joined.map(type => MEDIA_UNITS[type].label.toLowerCase()).join(' and ')} draw. A few things from your shelf go on the communal shelf, and when the draw runs you’ll get one from a friend’s.</>
        : state === 'can-join' ? <>Each shelf has its own monthly draw. Join one and a few things from your shelf go on the communal shelf; when the organizer runs the draw, you’ll be given something from a friend’s.</>
        : state === 'none-open' ? <>Draws open when the organizer starts the month’s round. Once your shelf is ready, join from <strong>This month</strong> — a few of your things go on the communal shelf and you get something from a friend’s.</>
        : <>Each shelf has its own monthly draw. Once a shelf holds {minShelfItems}, you can join its draw from here or from <strong>This month</strong>.</>;
      extra = <div className="intro-tour-actions-inline">
        {state === 'can-join' && joinable && <button type="button" className="button primary" disabled={busy} onClick={() => void join(joinable)}>Join the {MEDIA_UNITS[joinable].label.toLowerCase()} draw</button>}
        <button type="button" className="button secondary" onClick={() => openPanel('draws')}>Open Draws</button>
      </div>;
      break;
    }
    case 'customise':
      title = 'Make the room yours';
      body = facts.customised ? <>Your room has your own touch. You can change the walls, floor and furniture any time from <strong>Customise your room</strong>.</>
        : <>Choose the wall and floor colours and move the furniture around on a floor plan. Optional, but it’s what friends see when they drop by.</>;
      extra = <div className="intro-tour-actions-inline"><button type="button" className="button secondary" onClick={() => setEditingDesign(myRoom)}>Customise your room</button></div>;
      break;
    case 'friends':
      title = 'The communal shelf and your friends';
      body = <>This is this month’s communal shelf: a fair, random share of everyone’s shelves in each draw. Open <strong>Members</strong> to visit a friend’s room and browse what they’ve put up.</>;
      extra = <div className="intro-tour-actions-inline"><button type="button" className="button secondary" onClick={() => openPanel('members')}>Open Members</button></div>;
      break;
    case 'done':
      title = 'You’re all set';
      body = <>Fill your shelves whenever something good comes along, check <strong>This month</strong> for your swap, and come back to talk about it. You can take this tour again from <strong>Tour</strong> at the top.</>;
      break;
  }

  const last = step === INTRO_STEP_COUNT - 1;
  const done = introStepDone(current.id, facts);
  return <section className="intro-tour" aria-labelledby="intro-tour-title" aria-describedby="intro-tour-body">
    <div className="intro-tour-top">
      <span className="intro-tour-step"><Compass size={14} aria-hidden="true" />Getting set up · {progress}</span>
      <span className="intro-tour-controls">
        <button type="button" className="icon-button" aria-label="Minimise the guide" onClick={() => { setCollapsed(true); setPeek(false); }}><Minus size={17} /></button>
        <button type="button" className="icon-button" aria-label="Close the guide" onClick={close}><X size={17} /></button>
      </span>
    </div>
    <ol className="intro-tour-dots" aria-hidden="true">{INTRO_STEPS.map((entry, index) => <li key={entry.id} className={index < step ? 'is-past' : index === step ? 'is-current' : undefined} />)}</ol>
    <h2 id="intro-tour-title" ref={heading} tabIndex={-1}>{title}</h2>
    <p id="intro-tour-body">{body}</p>
    {extra}
    <div className="intro-tour-nav">
      {step > 0 ? <button type="button" className="button secondary" onClick={() => go(step - 1)}><ArrowLeft size={15} aria-hidden="true" />Back</button>
        : <button type="button" className="text-button" onClick={close}>Skip the intro</button>}
      {last ? <button type="button" className="button primary" onClick={close}>Finish<Check size={15} aria-hidden="true" /></button>
        : <button type="button" className="button primary" onClick={() => go(step + 1)}>{step === 0 ? 'Show me around' : done ? 'Next' : 'Skip for now'}<ArrowRight size={15} aria-hidden="true" /></button>}
    </div>
  </section>;
}
