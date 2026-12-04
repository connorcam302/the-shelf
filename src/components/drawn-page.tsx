'use client';

import { useEffect, useRef } from 'react';
import { ArrowLeft, Gift } from 'lucide-react';
import Cover from './cover';
import { NOUN, Stars, progressLabel } from './draws-page';
import { useClub } from './club-provider';
import { MEDIA_UNITS } from '@/lib/media';
import type { ClubDrawn } from '@/lib/club-api';

const formatDay = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** One thing a member was drawn: what it was, whose shelf it came from, how far they've got and what they made of it. */
function DrawnEntry({ entry, focused }: { entry: ClubDrawn; focused: boolean }) {
  const { members, meId, stillWrapped, changeMediaType, openPanel } = useClub();
  const row = useRef<HTMLLIElement>(null);
  const type = entry.mediaType, noun = NOUN[type], Icon = noun.icon;
  const contributor = entry.contributorId === meId ? 'your' : `${members.find(member => member.id === entry.contributorId)?.name ?? 'a friend'}’s`;
  const wrapped = stillWrapped(entry);
  useEffect(() => {
    if (!focused) return;
    row.current?.scrollIntoView({ block: 'nearest' });
    row.current?.focus({ preventScroll: true });
  }, [focused]);
  const when = <p className="drawn-when"><Icon size={14} aria-hidden="true" />{MEDIA_UNITS[type].label} draw{entry.drawnAt ? ` · ${formatDay(entry.drawnAt)}` : ''}
    {entry.current && <span className="drawn-badge">Current</span>}</p>;

  if (wrapped) return <li ref={row} tabIndex={-1} className={`drawn-entry is-wrapped ${focused ? 'is-focused' : ''}`} aria-label={`Your ${noun.one} from the ${MEDIA_UNITS[type].label.toLowerCase()} draw, still wrapped`}>
    <div className="drawn-gift" aria-hidden="true"><Gift size={34} /></div>
    <div>
      {when}
      <h3>Still wrapped</h3>
      <p>Your {noun.one} is waiting. Unwrap it to see what you got.</p>
      <button type="button" className="button primary" onClick={() => { changeMediaType(type); openPanel('draws'); }}>Unwrap your {noun.one}</button>
    </div>
  </li>;

  return <li ref={row} tabIndex={-1} className={`drawn-entry ${focused ? 'is-focused' : ''}`} aria-labelledby={`drawn-${entry.id}`}>
    <Cover game={entry.item} />
    <div>
      {when}
      <h3 id={`drawn-${entry.id}`}>{entry.item.title}</h3>
      <p className="drawn-from">{entry.item.creator ? `${entry.item.creator} · ` : ''}From {contributor} shelf</p>
      <p className="drawn-progress">{progressLabel(type, entry.progress)}</p>
      {!entry.review && <p className="drawn-no-review">No review yet.</p>}
      {entry.review && <div className="drawn-review">
        <Stars rating={entry.review.rating} />
        {entry.review.body && (entry.review.spoiler
          ? <details className="club-review-spoiler"><summary>Contains spoilers. Show the review</summary><p>{entry.review.body}</p></details>
          : <p className="club-review-body">{entry.review.body}</p>)}
      </div>}
    </div>
  </li>;
}

/**
 * Everything a member has been drawn, newest first: the room's owner when it opens over a room
 * (from the cases on their cabinets), otherwise your own.
 */
export default function DrawnPage() {
  const { roomOwnerId, roomOwner, meId, drawnHistory, drawnFocus, setDrawnFocus, preview } = useClub();
  const whose = roomOwnerId ?? meId;
  const own = whose === meId;
  const name = own ? 'You' : roomOwner?.name ?? 'They';
  const entries = drawnHistory.filter(entry => entry.recipientId === whose);

  // A case clicked in the room opens on that draw alone: its item, progress and review.
  const single = entries.find(entry => entry.id === drawnFocus);
  if (single) return <section className="drawn-layout is-single" aria-label={own ? 'Something you were drawn' : `Something ${name} was drawn`}>
    <ol className="drawn-list"><DrawnEntry entry={single} focused /></ol>
    {entries.length > 1 && <button type="button" className="text-button drawn-all" onClick={() => setDrawnFocus(null)}><ArrowLeft size={15} aria-hidden="true" />
      {own ? 'Everything you’ve been drawn' : `Everything ${name} has been drawn`} ({entries.length})</button>}
  </section>;

  return <section className="drawn-layout" aria-label={own ? 'What you’ve been drawn' : `What ${name} has been drawn`}>
    <p className="drawn-intro">{own ? 'Everything you’ve been drawn, newest first.' : `Everything ${name} has been drawn, newest first.`}
      {' '}{entries.length ? 'The latest stand on top of the cabinets in the room.' : ''}</p>
    {entries.length
      ? <ol className="drawn-list">{entries.map(entry => <DrawnEntry key={entry.id} entry={entry} focused={entry.id === drawnFocus} />)}</ol>
      : <p className="drawn-empty">{own ? 'You haven’t been drawn anything yet.' : `${name} hasn’t been drawn anything yet.`}{preview ? ' Start a draw in Draws to see one here.' : ''}</p>}
  </section>;
}
