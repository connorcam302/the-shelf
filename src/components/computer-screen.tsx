'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Gift, Lock, RotateCcw, Search, X } from 'lucide-react';
import Cover from './cover';
import { NOUN, Stars, progressLabel } from './draws-page';
import { useClub } from './club-provider';
import { useOutsideDismiss } from './use-outside-dismiss';
import { MEDIA_TYPES, MEDIA_UNITS } from '@/lib/media';
import { DEFAULT_LOG_QUERY, drawnStats, filterDrawn, latestActivity, wrappedEntry, type Activity, type LogQuery, type LogSort, type LogStatus } from '@/lib/drawn-log';
import type { ClubDrawn } from '@/lib/club-api';

const formatDay = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const STATUS_LABELS: Record<LogStatus, string> = { all: 'Any progress', 'not-started': 'Not started', playing: 'In progress', finished: 'Finished', stopped: 'Stopped', reviewed: 'Reviewed', unreviewed: 'Not reviewed yet' };
const SORT_LABELS: Record<LogSort, string> = { recent: 'Latest activity', newest: 'Newest draws first', oldest: 'Oldest first', 'rating-high': 'Highest rated', 'rating-low': 'Lowest rated', title: 'Title A–Z' };
const ACTIVITY_LABELS: Record<Activity['kind'], string> = { drawn: 'Drawn', unwrapped: 'Unwrapped', started: 'Started', finished: 'Finished', stopped: 'Stopped', reviewed: 'Reviewed' };
const relative = new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' });
/** "3 minutes ago", "yesterday", "4 days ago", then the date once it's over a week old. */
function sinceLabel(at: string, now = Date.now()) {
  const seconds = Math.round((Date.parse(at) - now) / 1000);
  if (seconds > -60) return 'just now';
  if (seconds > -3600) return relative.format(Math.round(seconds / 60), 'minute');
  if (seconds > -86400) return relative.format(Math.round(seconds / 3600), 'hour');
  if (seconds > -7 * 86400) return relative.format(Math.round(seconds / 86400), 'day');
  return formatDay(at);
}

/** When the latest thing happened to it: "Reviewed 2 hours ago", with the exact time on hover and for screen readers. */
function ActivityTime({ entry }: { entry: ClubDrawn }) {
  const latest = latestActivity(entry);
  if (!latest) return null;
  const exact = new Date(latest.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return <> · <time className="log-time" dateTime={latest.at} title={exact}>{ACTIVITY_LABELS[latest.kind]} {sinceLabel(latest.at)}</time></>;
}

/** A review longer than this starts folded, with Read more. */
const LONG_REVIEW = 220;
const PROGRESS_TONE: Record<string, string> = { 'Not started': 'is-waiting', Playing: 'is-going', Finished: 'is-done', Stopped: 'is-stopped' };

/** A review on the log: folded when long, and behind a click when it holds spoilers. */
function LogReview({ entry }: { entry: ClubDrawn }) {
  const [open, setOpen] = useState(false);
  const review = entry.review!;
  if (!review.body) return null;
  if (review.spoiler && !open) return <button type="button" className="log-spoiler" onClick={() => setOpen(true)}><Lock size={12} aria-hidden="true" />Contains spoilers. Show the review</button>;
  const long = review.body.length > LONG_REVIEW;
  return <blockquote className={`log-review ${long && !open ? 'is-folded' : ''}`}>
    <p>{review.body}</p>
    {long && <button type="button" className="text-button log-more" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Show less' : 'Read more'}</button>}
  </blockquote>;
}

/**
 * One thing they were drawn, as a card on the log. On everyone's log, `forWhom` names who was drawn it.
 * `wrapped` is your own, still to unwrap; `theirs` is a clubmate's they haven't unwrapped, which shows only who and when.
 */
function LogEntry({ entry, shelfOf, forWhom, wrapped, theirs, onUnwrap }: { entry: ClubDrawn; shelfOf: (id: string) => string; forWhom?: string; wrapped: boolean; theirs: boolean; onUnwrap: () => void }) {
  const type = entry.mediaType, Icon = NOUN[type].icon;
  const when = <p className="log-when"><Icon size={12} aria-hidden="true" />{MEDIA_UNITS[type].label}{wrapped || theirs ? (entry.drawnAt ? ` · Drawn ${sinceLabel(entry.drawnAt)}` : '') : <ActivityTime entry={entry} />}
    {entry.current && <span className="log-current">Current draw</span>}</p>;
  if (wrapped) return <li className="log-entry is-wrapped">
    <div className="log-gift" aria-hidden="true"><Gift size={22} /></div>
    <div className="log-body">{when}<h3>Still wrapped</h3><p className="log-from">Unwrap it to see what you got.</p>
      <button type="button" className="button primary log-unwrap" onClick={onUnwrap}>Unwrap your {NOUN[type].one}</button></div>
  </li>;
  if (theirs) return <li className="log-entry is-wrapped">
    <div className="log-gift" aria-hidden="true"><Gift size={22} /></div>
    <div className="log-body">{when}<h3>Still wrapped</h3><p className="log-from">For <strong>{forWhom}</strong>, who hasn’t unwrapped their {NOUN[type].one} yet.</p></div>
  </li>;
  return <li className="log-entry">
    <Cover game={entry.item} />
    <div className="log-body">
      {when}
      <h3>{entry.item.title}</h3>
      <p className="log-from">{entry.item.creator ? <>{entry.item.creator} · </> : null}{forWhom ? <>For <strong>{forWhom}</strong>, from</> : 'From'} {shelfOf(entry.contributorId)} shelf</p>
      {entry.review && <LogReview entry={entry} />}
    </div>
    <div className="log-side">
      <span className={`log-progress ${PROGRESS_TONE[entry.progress] ?? ''}`}>{progressLabel(type, entry.progress)}</span>
      {entry.review ? <span className="log-rating"><Stars rating={entry.review.rating} size={13} /><span>{entry.review.rating.toFixed(1)}</span></span> : <span className="log-unrated">Not rated</span>}
    </div>
  </li>;
}

/**
 * A computer, once the camera has gone up to it. In a member's room it's the room owner's laptop (or computer desk's monitor), once the camera has gone up to it: a little site of everything they've
 * been drawn and what they made of it, to search, filter and sort. In the common room it's the club
 * computer, with the same log for everyone in the club, and a filter for each person. It lines up with the screen in
 * the room (see screenFrame) and shows once the camera has arrived; Escape, the button or a click
 * on the room steps back.
 */
export default function ComputerScreen() {
  const { roomOwner, roomOwnerId, ownRoom, meId, members, roomDrawn, drawnHistory, clubWrapped, roomDesign, computerOpen, stillWrapped, setComputerOpen, changeMediaType, openPanel } = useClub();
  /** The club computer in the common room: everyone's updates rather than one person's. */
  const everyone = !roomOwnerId;
  const [who, setWho] = useState<string>('all');
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  // Everyone's updates open on whatever happened last; one person's log on their latest draws.
  const [query, setQuery] = useState<LogQuery>(() => roomOwnerId ? DEFAULT_LOG_QUERY : { ...DEFAULT_LOG_QUERY, sort: 'recent' });
  const ids = useId();
  const close = () => {
    setComputerOpen(null);
    requestAnimationFrame(() => document.getElementById('computer-button')?.focus({ preventScroll: true }));
  };
  useOutsideDismiss(box, close);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(); }
      // "/" jumps to the search, as on most sites, unless you're already typing.
      else if (event.key === '/' && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement)) { event.preventDefault(); search.current?.focus(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
    // close only reads setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nameOf = (id: string) => id === meId ? 'you' : members.find(member => member.id === id)?.name ?? '';
  const shelfOf = (id: string) => id === meId ? 'your' : `${members.find(member => member.id === id)?.name ?? 'a friend'}’s`;
  /** Clubmates' draws they haven't unwrapped, which only the club computer shows: who and when, not what. */
  const presents = useMemo(() => everyone ? clubWrapped.map(wrappedEntry) : [], [everyone, clubWrapped]);
  const presentIds = useMemo(() => new Set(presents.map(entry => entry.id)), [presents]);
  const theirs = useCallback((entry: ClubDrawn) => presentIds.has(entry.id), [presentIds]);
  const log = useMemo(() => everyone ? [...drawnHistory, ...presents] : roomDrawn, [everyone, drawnHistory, presents, roomDrawn]);
  /** On the club computer, the people who've been drawn something, and the log narrowed to one of them. */
  const people = useMemo(() => everyone ? members.filter(member => log.some(entry => entry.recipientId === member.id)) : [], [everyone, members, log]);
  const entries = useMemo(() => everyone && who !== 'all' ? log.filter(entry => entry.recipientId === who) : log, [everyone, log, who]);
  const stats = useMemo(() => drawnStats(entries), [entries]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => filterDrawn(entries, query, { nameOf, wrapped: stillWrapped, everyone, theirs }), [entries, query, stillWrapped, members, meId, everyone, theirs]);
  const forWhom = (entry: ClubDrawn) => everyone ? nameOf(entry.recipientId) || 'someone' : undefined;
  const total = log.length;

  const owner = ownRoom ? 'Your' : `${roomOwner?.name ?? 'Their'}’s`;
  const device = roomDesign.furniture.find(piece => piece.id === computerOpen)?.kind === 'pc-desk' ? 'computer' : 'laptop';
  const filtered = query.search.trim() !== '' || query.type !== 'all' || query.status !== 'all' || who !== 'all';
  const clearFilters = () => { setQuery(current => ({ ...DEFAULT_LOG_QUERY, sort: current.sort })); setWho('all'); };
  const set = (change: Partial<LogQuery>) => setQuery(current => ({ ...current, ...change }));
  const mostStars = Math.max(1, ...stats.stars);

  return <div ref={box} className="computer" role="dialog" aria-modal="false" aria-labelledby="computer-title">
    <div className="computer-screen">
      <div className="browser-chrome" aria-hidden="true">
        <span className="computer-dots"><i /><i /><i /></span>
        <span className="browser-address"><Lock size={10} />theshelf · {everyone ? 'club updates' : `${ownRoom ? 'my' : (roomOwner?.name ?? 'friend').toLowerCase()} log`}</span>
      </div>

      <div className="log">
        <header className="log-hero">
          <div className="log-title">
            <p className="log-kicker">{everyone ? 'On the club computer' : ownRoom ? `On your ${device}` : `On ${roomOwner?.name ?? 'their'}’s ${device}`}</p>
            <h2 id="computer-title" ref={heading} tabIndex={-1}>{everyone ? 'Club updates' : `${owner} draw log`}</h2>
            <p>{everyone ? 'What everyone’s been drawn, how far they’ve got and what they made of it.'
              : ownRoom ? 'Everything you’ve been drawn, and what you made of it.' : `Everything ${roomOwner?.name ?? 'they'} has been drawn, and what they made of it.`}</p>
          </div>
          {stats.drawn > 0 && <dl className="log-stats">
            <div><dt>Drawn</dt><dd>{stats.drawn}</dd></div>
            <div><dt>Finished</dt><dd>{stats.finished}</dd></div>
            <div><dt>Reviewed</dt><dd>{stats.reviewed}</dd></div>
            <div className="log-average"><dt>Average</dt><dd>{stats.average === null ? '–' : <>{stats.average.toFixed(1)}<small>/5</small></>}</dd>
              {stats.reviewed > 0 && <div className="log-spread" role="img" aria-label={`Ratings: ${stats.stars.map((count, index) => `${count} at ${index + 1} star${index ? 's' : ''}`).join(', ')}`}>
                {stats.stars.map((count, index) => <span key={index} title={`${index + 1}★ · ${count}`}><i style={{ height: `${Math.max(count ? 14 : 4, count / mostStars * 100)}%` }} /></span>)}
              </div>}
            </div>
          </dl>}
        </header>

        {total > 0 && <div className="log-toolbar" role="search">
          <label className="log-search" htmlFor={`${ids}-search`}>
            <Search size={14} aria-hidden="true" />
            <span className="sr-only">Search the log</span>
            <input ref={search} id={`${ids}-search`} type="search" value={query.search} placeholder={everyone ? 'Search titles, people, reviews…' : 'Search titles, creators, reviews…'} autoComplete="off"
              onChange={event => set({ search: event.target.value })}
              onKeyDown={event => { if (event.key === 'Escape' && query.search) { event.preventDefault(); set({ search: '' }); } }} />
            {!query.search && <kbd aria-hidden="true">/</kbd>}
          </label>
          <div className="log-filters">
          <div className="log-types" role="group" aria-label="Media type">
            {(['all', ...MEDIA_TYPES] as const).map(type => {
              const count = type === 'all' ? stats.drawn : stats.byType[type];
              // A type they've never been drawn stays in the row, so the filter is always there, but can't be picked.
              return <button key={type} type="button" aria-pressed={query.type === type} disabled={!count && query.type !== type} onClick={() => set({ type })}>
                {type === 'all' ? 'All' : MEDIA_UNITS[type].label}<span>{count}</span></button>;
            })}
          </div>
          {everyone && people.length > 1 && <label className="log-select"><span className="sr-only">Whose updates</span>
            <select value={who} onChange={event => setWho(event.target.value)}>
              <option value="all">Everyone</option>
              {people.map(member => <option key={member.id} value={member.id}>{member.id === meId ? 'You' : member.name}</option>)}
            </select><ChevronDown size={13} aria-hidden="true" /></label>}
          <label className="log-select"><span className="sr-only">Progress</span>
            <select value={query.status} onChange={event => set({ status: event.target.value as LogStatus })}>
              {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select><ChevronDown size={13} aria-hidden="true" /></label>
          <label className="log-select"><span className="sr-only">Sort</span>
            <select value={query.sort} onChange={event => set({ sort: event.target.value as LogSort })}>
              {Object.entries(SORT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select><ChevronDown size={13} aria-hidden="true" /></label>
          </div>
        </div>}

        {total > 0 && <p className="log-count" role="status">
          {filtered ? `${shown.length} of ${total}` : `${total} ${total === 1 ? (everyone ? 'update' : 'entry') : (everyone ? 'updates' : 'entries')}`}
          {filtered && <button type="button" className="text-button" onClick={clearFilters}><RotateCcw size={12} aria-hidden="true" />Clear filters</button>}
        </p>}

        {!total
          ? <p className="log-empty">{everyone ? 'When the club’s first draw runs, what everyone gets shows up here, with their progress and reviews.' : ownRoom ? 'When you’re drawn something, it shows up here with your review.' : `When ${roomOwner?.name ?? 'this member'} is drawn something, it shows up here with their review.`}</p>
          : shown.length
            ? <ol className="log-list">{shown.map(entry => <LogEntry key={entry.id} entry={entry} shelfOf={shelfOf} forWhom={forWhom(entry)} wrapped={stillWrapped(entry)} theirs={theirs(entry)}
              onUnwrap={() => { setComputerOpen(null); changeMediaType(entry.mediaType); openPanel('draws'); }} />)}</ol>
            : <div className="log-empty"><p>Nothing in the log matches{query.search.trim() ? <> “{query.search.trim()}”</> : ' those filters'}.</p>
              <button type="button" className="button secondary" onClick={clearFilters}>Clear filters</button></div>}
      </div>
    </div>
    <button type="button" className="button secondary computer-close" onClick={close}><X size={16} aria-hidden="true" />Step back</button>
  </div>;
}
