'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { demoGames, demoMembers, generateAssignments, normalizeTitle, seededRandom, upgradeDemoGames, type Game, type Assignment, type Member } from '@/lib/club';
import type { ShelfLabels, ShelfProps } from './shelf-scene';
import type { GameSearchResult } from '@/lib/igdb-types';
import { clubStorageKey, type AuthUser } from '@/lib/auth/user';
import { MEDIA_TYPES, mediaTypeOf, upgradeMediaCollection, type MediaType } from '@/lib/media';
import { DEFAULT_PER_MEMBER, SHELF_CAPACITY, monthTitle, parsePlatforms, roundMonthName, type ClubAction, type ClubResponse, type ClubSnapshot, type PerMember, type ShelfItemInput } from '@/lib/club-api';
import { chooseReplacement, selectCommunalShelf } from '@/lib/communal-shelf';
import { ROOM_PANELS, type RoomPanelId } from '@/lib/room-panels';
import { REVIEWABLE_PROGRESS, parseReview, type ClubReview, type ReviewInput } from '@/lib/reviews';
import { DEFAULT_ROOM_DESIGN, roomDesignOrDefault, type RoomDesign } from '@/lib/room-design';
import { mergeHistory, reviewsDue, updateHistoryAssignment, type ClubHistory, type HistoryResponse, type PastReviewDue } from '@/lib/history';
import { demoHistory } from '@/lib/demo-history';
import { clubMemberName, findClubMember, formerMemberName } from '@/lib/member-names';

export type RecommendationDraft = { title: string; creator: string; catalogGame: GameSearchResult | null; platforms: string[]; hours: string; note: string; coverFile: File | null };
const emptyDraft = (type: MediaType = 'game'): RecommendationDraft => ({ title: '', creator: '', catalogGame: null, platforms: ['PC'], hours: type === 'game' ? '10' : type === 'film' ? '120' : '45', note: '', coverFile: null });
type RemovedNomination = { game: Game; index: number };

/**
 * preview: the unconfigured development server; fictional members, saved in this browser.
 * club: a verified member; every change goes through the member API and PostgreSQL.
 * closed: signed out, not a member, or the club is unavailable. No club data at all.
 */
export type ClubMode = 'preview' | 'club' | 'closed';

/** One media type's draw, as the UI sees it in either mode. */
export type DrawView = {
  mediaType: MediaType;
  /** none: no round. closed: the deadline passed without a draw. */
  status: 'open' | 'drawn' | 'closed' | 'none';
  perMember: number;
  participantIds: string[];
  /** The communal shelf. */
  picks: Game[];
  assignment: { id: string; gameId: string; contributorId: string; progress: string; notes: { id: string; body: string; spoiler: boolean }[]; canSwap: boolean;
    /** The member's own "finished it" review. */
    review: ClubReview | null } | null;
  /** Everyone's reviews of what they were given in this draw, once it is revealed. */
  reviews: ClubReview[];
  /** Drawn, but the reveal time hasn't come. */
  revealPending: boolean;
  /** The member has unwrapped their item on this device. */
  unwrapped: boolean;
};

type LocalDraw = { participantIds: string[]; perMember: number; pickIds: string[]; status: 'open' | 'drawn'; assignments: Assignment[] };
type LocalState = {
  roomsVersion: 1; games: Game[]; removedNominations: RemovedNomination[];
  draws: Record<MediaType, LocalDraw>; progress: Partial<Record<MediaType, string>>; notes: Partial<Record<MediaType, string[]>>;
  consumed: Partial<Record<MediaType, string[]>>; unwrapped: Partial<Record<MediaType, boolean>>; design: RoomDesign | null;
  /** The preview member's review of each draw's assignment. */
  reviews?: Partial<Record<MediaType, ClubReview>>;
  /** The preview member's progress and reviews on the sample past months, by assignment ID. */
  past?: LocalPast;
  /** The preview member's own platforms, once changed. */
  platforms?: string[];
  /** The preview club's pairing window, once changed. */
  pairingWindow?: number;
};
type LocalPast = { progress: Record<string, string>; reviews: Record<string, ClubReview> };
/** Past months: not loaded, loading, loaded, or the last load failed. */
export type HistoryStatus = 'idle' | 'loading' | 'ready' | 'error';
/** The pre-rooms local save, which had one round-level game draw. */
type LegacyState = { seedVersion?: number; collectionSeedVersion?: number; games: Game[]; joined?: boolean; removedNominations?: RemovedNomination[] };

const PREVIEW_ID = 'you';
const unwrappedKey = (assignmentId: string) => `game-shelf-unwrapped:${assignmentId}`;
const byType = <T,>(make: (type: MediaType) => T) => Object.fromEntries(MEDIA_TYPES.map(type => [type, make(type)])) as Record<MediaType, T>;

/**
 * Local draws start with the sample friends in, and a fair random communal shelf. As on the server,
 * the shelf is chosen for a pairing picked first, so each contributor offers something their
 * recipient can receive; the preview has no earlier rounds, so no pairing history.
 */
function sampleDraw(type: MediaType, collection: Game[], participantIds: string[], perMember = DEFAULT_PER_MEMBER, consumed: readonly string[] = [],
  members: readonly Member[] = demoMembers, random: () => number = Math.random): LocalDraw {
  const participants = members.filter(member => participantIds.includes(member.id));
  const { picks } = selectCommunalShelf({ participants, items: collection.filter(item => mediaTypeOf(item) === type), perMember, mediaType: type,
    consumedTitles: { [PREVIEW_ID]: consumed }, random });
  return { participantIds, perMember, pickIds: picks.map(pick => pick.id), status: 'open', assignments: [] };
}
const sampleDraws = (collection: Game[], joined: Partial<Record<MediaType, boolean>> = {}, random: () => number = Math.random) => byType(type =>
  sampleDraw(type, collection, demoMembers.filter(member => member.id !== PREVIEW_ID || joined[type]).map(member => member.id), DEFAULT_PER_MEMBER, [], demoMembers, random));
/**
 * The communal shelves a new preview starts with. Seeded, so the server render and the browser's
 * first render pick the same shelf and hydrate cleanly; joining, leaving and resetting reshuffle at random.
 */
const FIRST_PREVIEW_SEED = 2026;

/** /room is the actor's room, /room/<id> a member's; everywhere else shows the communal shelves. */
function roomOwnerFor(pathname: string, meId: string): string | null {
  if (pathname === '/room') return meId || null;
  const match = /^\/room\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

function useClubState(user: AuthUser | null, mode: ClubMode, initialSnapshot: ClubSnapshot | null, month: string) {
  const preview = mode === 'preview';
  const pathname = usePathname();
  const router = useRouter();
  const storageKey = clubStorageKey();
  const [snapshot, setSnapshot] = useState<ClubSnapshot | null>(initialSnapshot);
  const [busy, setBusy] = useState(false);
  const [localCollection, setLocalCollection] = useState<Game[]>(() => preview ? upgradeMediaCollection(demoGames) : []);
  const [localDraws, setLocalDraws] = useState<Record<MediaType, LocalDraw>>(() => preview ? sampleDraws(upgradeMediaCollection(demoGames), {}, seededRandom(FIRST_PREVIEW_SEED)) : byType(() => ({ participantIds: [], perMember: DEFAULT_PER_MEMBER, pickIds: [], status: 'open', assignments: [] })));
  const [localProgress, setLocalProgress] = useState<Partial<Record<MediaType, string>>>({});
  const [localNotes, setLocalNotes] = useState<Partial<Record<MediaType, string[]>>>({});
  const [localConsumed, setLocalConsumed] = useState<Partial<Record<MediaType, string[]>>>({});
  const [localUnwrapped, setLocalUnwrapped] = useState<Partial<Record<MediaType, boolean>>>({});
  const [localReviews, setLocalReviews] = useState<Partial<Record<MediaType, ClubReview>>>({});
  const [localDesign, setLocalDesign] = useState<RoomDesign | null>(null);
  const [localPast, setLocalPast] = useState<LocalPast>({ progress: {}, reviews: {} });
  const [localPlatforms, setLocalPlatforms] = useState<string[] | null>(null);
  const [localPairingWindow, setLocalPairingWindow] = useState(3);
  /** Past months from the history API, loaded when first shown (club mode). */
  const [loadedHistory, setLoadedHistory] = useState<{ roundId: string | null; history: ClubHistory } | null>(null);
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus>('idle');
  /** A past assignment the Past months panel should bring into view, e.g. from a review reminder. */
  const [historyTarget, setHistoryTarget] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<MediaType>('game');
  const [drafts, setDrafts] = useState<Partial<Record<MediaType, RecommendationDraft>>>({});
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [boxFace, setBoxFace] = useState<'front' | 'back'>('back');
  const [travelling, setTravelling] = useState(false);
  const [scenePresentation, setScenePresentation] = useState<ShelfProps | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [view, setView] = useState<'3d' | '2d'>('2d');
  const [unwrapped, setUnwrapped] = useState<Record<string, boolean>>({});
  const [showForm, setShowForm] = useState(false);
  /** A panel popped over the room without changing the route, so the scene behind it stays put. */
  const [panel, setPanel] = useState<RoomPanelId | null>(null);
  const [editingDesign, setEditingDesign] = useState<RoomDesign | null>(null);
  /** Screen edges covered by panels over the room while customising (top, right, bottom, left, in px). */
  const [sceneInsets, setSceneInsets] = useState<readonly [number, number, number, number] | null>(null);
  const [message, setMessage] = useState('');
  const draft = drafts[mediaType] ?? emptyDraft(mediaType);
  const setDraft = (update: React.SetStateAction<RecommendationDraft>) => setDrafts(previous => ({ ...previous, [mediaType]: typeof update === 'function' ? update(previous[mediaType] ?? emptyDraft(mediaType)) : update }));
  const [removedNominations, setRemovedNominations] = useState<RemovedNomination[]>([]);
  const [ready, setReady] = useState(false);
  const [webgl, setWebgl] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const meId = preview ? PREVIEW_ID : snapshot?.me.id ?? '';
  const round = snapshot?.round ?? null;
  const members: Member[] = useMemo(() => preview
    ? demoMembers.map(member => member.id === PREVIEW_ID ? { ...member, ...(user ? { name: user.name, initials: user.initials } : {}), ...(localPlatforms ? { platforms: localPlatforms } : {}) } : member)
    : snapshot?.members ?? [], [preview, user, snapshot?.members, localPlatforms]);
  /** Members an administrator removed: named in earlier months only. */
  const formerMembers: Member[] = useMemo(() => preview ? [] : snapshot?.formerMembers ?? [], [preview, snapshot?.formerMembers]);
  /** Anyone the club's pages mention, current or former; a former member is named "Name (former member)". */
  const memberOf = useCallback((id: string | undefined) => findClubMember(id, members, formerMembers), [members, formerMembers]);
  const nameOf = useCallback((id: string | undefined, fallback?: string) => clubMemberName(id, members, formerMembers, fallback), [members, formerMembers]);
  /** Earlier drawn rounds whose pairings the draw avoids repeating. */
  const pairingWindow = preview ? localPairingWindow : snapshot?.club.pairingHistoryRounds ?? 3;
  /** Everyone's own shelves; contributorId is the owner. */
  const shelves = preview ? localCollection : snapshot?.shelves ?? [];
  const isOrganizer = preview || snapshot?.me.role === 'organizer';

  const draws = useMemo<Record<MediaType, DrawView>>(() => byType(type => {
    if (preview) {
      const local = localDraws[type];
      const picks = local.pickIds.flatMap(id => localCollection.find(item => item.id === id) ?? []);
      const mine = local.assignments.find(assignment => assignment.recipientId === PREVIEW_ID);
      // A review belongs to the item it was written about; the sample friends don't write any.
      const review = mine && localReviews[type]?.pickId === mine.gameId ? localReviews[type]! : null;
      return { mediaType: type, status: local.status, perMember: local.perMember, participantIds: local.participantIds, picks, revealPending: false,
        unwrapped: !!localUnwrapped[type], reviews: review ? [review] : [],
        assignment: mine ? { id: `preview-${type}`, gameId: mine.gameId, contributorId: mine.contributorId, progress: localProgress[type] ?? 'Not started',
          notes: (localNotes[type] ?? []).map((body, index) => ({ id: String(index), body, spoiler: false })), canSwap: !review, review } : null };
    }
    const draw = snapshot?.draws.find(entry => entry.mediaType === type);
    const assignment = snapshot?.assignments.find(entry => entry.mediaType === type) ?? null;
    const status = !draw ? 'none' : draw.status === 'drawn' || draw.status === 'archived' ? 'drawn' : draw.open ? 'open' : 'closed';
    return { mediaType: type, status, perMember: draw?.perMember ?? DEFAULT_PER_MEMBER, participantIds: draw?.participantIds ?? [], picks: draw?.picks ?? [],
      reviews: draw?.reviews ?? [], assignment: assignment && { ...assignment, review: assignment.review ?? null }, revealPending: status === 'drawn' && !draw?.revealed, unwrapped: !!assignment && !!unwrapped[assignment.id] };
  }), [preview, localDraws, localCollection, localProgress, localNotes, localUnwrapped, localReviews, snapshot, unwrapped]);

  const communal = useMemo(() => MEDIA_TYPES.flatMap(type => draws[type].picks), [draws]);
  const roomOwnerId = roomOwnerFor(pathname, meId);
  const ownRoom = !!meId && roomOwnerId === meId;
  /** What the room is showing: an owner's own shelves, or the communal shelves of this month's draws. */
  const collection = useMemo(() => roomOwnerId ? shelves.filter(item => item.contributorId === roomOwnerId) : communal, [roomOwnerId, shelves, communal]);
  const rooms: Record<string, unknown> = preview ? (localDesign ? { [PREVIEW_ID]: localDesign } : {}) : snapshot?.rooms ?? {};
  const roomDesign = editingDesign ?? (roomOwnerId ? roomDesignOrDefault(rooms[roomOwnerId]) : DEFAULT_ROOM_DESIGN);

  // Compatibility for screens about the selected media type's draw.
  const current = draws[mediaType];
  const drawState = current.status;
  const joined = current.participantIds.includes(meId);
  const activeMembers = members.filter(member => current.participantIds.includes(member.id));
  const games = current.picks;
  const myAssignment = current.assignment ?? undefined;
  /** Participation can't change: the selected draw isn't open. */
  const isLocked = drawState !== 'open';
  const revealPending = current.revealPending;
  const revealed = current.unwrapped;
  const progress = current.assignment?.progress ?? 'Not started';
  const notes = current.assignment?.notes ?? [];
  const nominationLimit = SHELF_CAPACITY;
  // The preview always runs the current month (from the server, so both renders agree).
  const roundName = preview ? roundMonthName({ month }) : round ? roundMonthName(round) : 'This month';
  const roundTitle = preview ? monthTitle(month) : round?.title ?? 'No round yet';
  const ownerName = members.find(member => member.id === roomOwnerId)?.name;
  const place = !roomOwnerId ? `On ${roundName}’s communal shelf` : ownRoom ? 'On your shelf' : `On ${ownerName ?? 'a friend'}’s shelf`;
  const labels = useMemo<ShelfLabels>(() => ({ meId, roundName, place, names: Object.fromEntries([
    ...formerMembers.map(member => [member.id, formerMemberName(member.name)]), ...members.map(member => [member.id, member.name])]) }), [meId, roundName, place, members, formerMembers]);

  useEffect(() => {
    if (!selectedId || !collection.some(item => item.id === selectedId)) setSelectedId(collection.find(item => mediaTypeOf(item) === mediaType)?.id ?? '');
  }, [collection, selectedId, mediaType]);
  // Adding to a shelf and customising happen in your own room only.
  useEffect(() => { if (!ownRoom) { setEditingDesign(null); setShowForm(false); } }, [ownRoom]);

  useEffect(() => {
    try {
      if (preview) {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const state = JSON.parse(saved) as Partial<LocalState> & LegacyState;
          if (Array.isArray(state.games) && state.games.length && state.games.every(g => typeof g.id === 'string' && typeof g.title === 'string' && Array.isArray(g.platforms))) {
            const games = state.roomsVersion === 1 ? state.games : upgradeMediaCollection(upgradeDemoGames(state.games, state.seedVersion), state.collectionSeedVersion);
            setLocalCollection(games);
            setRemovedNominations(Array.isArray(state.removedNominations) ? state.removedNominations.filter(item => item.game?.contributorId === PREVIEW_ID && typeof item.game.id === 'string' && Array.isArray(item.game.platforms)) : []);
            if (state.roomsVersion === 1 && state.draws && MEDIA_TYPES.every(type => Array.isArray(state.draws![type]?.pickIds))) {
              setLocalDraws(state.draws); setLocalProgress(state.progress ?? {}); setLocalNotes(state.notes ?? {});
              setLocalConsumed(state.consumed ?? {}); setLocalUnwrapped(state.unwrapped ?? {});
              setLocalReviews(state.reviews && typeof state.reviews === 'object' ? state.reviews : {});
              if (state.past && typeof state.past.progress === 'object' && typeof state.past.reviews === 'object') setLocalPast({ progress: state.past.progress ?? {}, reviews: state.past.reviews ?? {} });
              const platforms = parsePlatforms(state.platforms);
              if (state.platforms && typeof platforms !== 'string') setLocalPlatforms(platforms);
              if (Number.isInteger(state.pairingWindow) && state.pairingWindow! >= 0 && state.pairingWindow! <= 24) setLocalPairingWindow(state.pairingWindow!);
              const design = roomDesignOrDefault(state.design);
              setLocalDesign(state.design ? design : null);
            } else {
              // Saved before rooms: keep the shelves and game-draw participation; earlier draws are reset.
              setLocalDraws(sampleDraws(games, { game: Boolean(state.joined) }));
            }
          }
        }
      }
      const canvas = document.createElement('canvas');
      const supported = !!canvas.getContext('webgl2');
      setWebgl(supported);
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setReducedMotion(reduced);
      setView(supported && !reduced ? '3d' : '2d');
    } catch { if (preview) setMessage('Browser storage is unavailable. You can still explore this session.'); }
    setReady(true);
  }, [storageKey, preview]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      setReducedMotion(media.matches);
      setView(webgl && !media.matches ? '3d' : '2d');
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [webgl]);

  useEffect(() => {
    if (!ready || !preview) return;
    const state: LocalState = { roomsVersion: 1, games: localCollection, removedNominations, draws: localDraws, progress: localProgress,
      notes: localNotes, consumed: localConsumed, unwrapped: localUnwrapped, design: localDesign, reviews: localReviews, past: localPast,
      ...(localPlatforms ? { platforms: localPlatforms } : {}), pairingWindow: localPairingWindow };
    try { localStorage.setItem(storageKey, JSON.stringify(state)); }
    catch { setMessage('Your browser storage is full. These changes are available for this session only.'); }
  }, [localCollection, localDraws, localProgress, localNotes, localConsumed, localUnwrapped, localDesign, localReviews, localPast, localPlatforms, localPairingWindow, removedNominations, ready, storageKey, preview]);

  // Past months. The preview shows its sample months with this device's own changes; a member's
  // club loads them from the history API when the panel first opens, and again after a new round.
  const previewHistory = useMemo(() => {
    if (!preview) return null;
    let history = demoHistory(month);
    for (const [id, progress] of Object.entries(localPast.progress)) history = updateHistoryAssignment(history, id, { progress });
    for (const [id, review] of Object.entries(localPast.reviews)) history = updateHistoryAssignment(history, id, { review });
    return history;
  }, [preview, localPast, month]);
  const currentRoundId = snapshot?.round?.id ?? null;
  const history = preview ? previewHistory : loadedHistory?.roundId === currentRoundId ? loadedHistory.history : null;
  const pastReviewsDue: PastReviewDue[] = preview ? reviewsDue(previewHistory?.rounds ?? [], PREVIEW_ID) : snapshot?.pastReviewsDue ?? [];

  const historyRequest = useRef(false);
  const loadHistory = useCallback(async (more = false) => {
    if (mode !== 'club' || historyRequest.current) return;
    const before = more ? loadedHistory?.history.rounds.at(-1)?.month.slice(0, 7) : undefined;
    historyRequest.current = true;
    setHistoryStatus('loading');
    try {
      const response = await fetch(`/api/club/history${before ? `?before=${before}` : ''}`, { cache: 'no-store' });
      if (response.status === 401) { window.location.reload(); return; }
      const result = await response.json().catch(() => ({})) as HistoryResponse;
      if (!response.ok || !result.history) { setHistoryStatus('error'); return; }
      const page = result.history;
      setLoadedHistory(previous => ({ roundId: currentRoundId, history: more && previous?.roundId === currentRoundId ? mergeHistory(previous.history, page) : page }));
      setHistoryStatus('ready');
    } catch { setHistoryStatus('error'); }
    finally { historyRequest.current = false; }
  }, [mode, loadedHistory, currentRoundId]);

  // Unwrapping is a per-device presentation choice; the assignment itself lives in PostgreSQL.
  const assignmentIds = (snapshot?.assignments ?? []).map(assignment => assignment.id).join();
  useEffect(() => {
    for (const id of assignmentIds.split(',').filter(Boolean)) {
      try { if (localStorage.getItem(unwrappedKey(id)) === '1') setUnwrapped(previous => ({ ...previous, [id]: true })); } catch { /* Session only. */ }
    }
  }, [assignmentIds]);

  const refresh = useCallback(async () => {
    if (mode !== 'club') return;
    try {
      const response = await fetch('/api/club', { cache: 'no-store' });
      if (response.status === 401 || response.status === 403) { window.location.reload(); return; }
      const result = await response.json() as ClubResponse;
      if (response.ok && result.snapshot) setSnapshot(result.snapshot);
    } catch { /* Keep the last good snapshot; the next action reports connection problems. */ }
  }, [mode]);

  // Pick up other members' shelves, joins and draws when returning to the tab.
  useEffect(() => {
    if (mode !== 'club') return;
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [mode, refresh]);

  // A drawn round's assignments become readable at reveal_at; fetch them then without a reload.
  const revealAt = MEDIA_TYPES.some(type => draws[type].revealPending) ? round?.revealAt : undefined;
  useEffect(() => {
    if (!revealAt) return;
    const delay = Date.parse(revealAt) - Date.now();
    if (delay > 2_147_000_000) return;
    const timer = window.setTimeout(() => void refresh(), Math.max(0, delay) + 500);
    return () => window.clearTimeout(timer);
  }, [revealAt, refresh]);

  const pending = useRef(0);
  async function send(action: ClubAction): Promise<ClubResponse | null> {
    if (mode !== 'club') { setMessage('The shared club is unavailable.'); return null; }
    pending.current += 1; setBusy(true);
    try {
      const response = await fetch('/api/club', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) });
      const result = await response.json().catch(() => ({})) as ClubResponse;
      if (result.snapshot) setSnapshot(result.snapshot);
      if (!response.ok) {
        setMessage(result.error || 'Something went wrong. Please try again.');
        if (response.status === 401) window.location.reload();
        else if (response.status === 409) void refresh();
        return null;
      }
      return result;
    } catch {
      setMessage('The club couldn’t be reached. Check your connection and try again.');
      return null;
    } finally { pending.current -= 1; if (!pending.current) setBusy(false); }
  }

  /** Preview: re-sample a local draw's communal shelf, as the server does after every change. */
  function reselectLocal(type: MediaType, collectionNow: Game[], change: Partial<LocalDraw> = {}) {
    setLocalDraws(previous => {
      const next = { ...previous[type], ...change };
      if (next.status !== 'open') return previous;
      return { ...previous, [type]: sampleDraw(type, collectionNow, next.participantIds, next.perMember, localConsumed[type], members) };
    });
  }

  /**
   * The member's own platforms (at least one). Open game draws they're in are reshuffled for them,
   * so the communal shelf still offers something they can play.
   */
  async function setPlatforms(next: string[]): Promise<boolean> {
    const platforms = parsePlatforms(next);
    if (typeof platforms === 'string') { setMessage(platforms); return false; }
    if (preview) {
      const updated = members.map(member => member.id === PREVIEW_ID ? { ...member, platforms } : member);
      setLocalPlatforms(platforms);
      setLocalDraws(previous => previous.game.status !== 'open' || !previous.game.participantIds.includes(PREVIEW_ID) ? previous
        : { ...previous, game: sampleDraw('game', localCollection, previous.game.participantIds, previous.game.perMember, localConsumed.game, updated) });
      return true;
    }
    return !!await send({ action: 'set-platforms', platforms });
  }

  /** Organizer only: the pairing window, 0–24 earlier rounds. */
  async function setPairingWindow(rounds: number): Promise<boolean> {
    if (preview) { setLocalPairingWindow(rounds); return true; }
    return !!await send({ action: 'set-pairing-window', rounds });
  }

  async function setJoined(next: boolean, type: MediaType = mediaType): Promise<boolean> {
    if (preview) {
      const draw = localDraws[type];
      if (draw.status !== 'open') return false;
      if (next && !localCollection.some(item => item.contributorId === PREVIEW_ID && mediaTypeOf(item) === type)) {
        setMessage(`Put ${type === 'music' ? 'an album' : `a ${type}`} on your shelf before joining this draw.`); return false;
      }
      const participantIds = next ? [...new Set([...draw.participantIds, PREVIEW_ID])] : draw.participantIds.filter(id => id !== PREVIEW_ID);
      reselectLocal(type, localCollection, { participantIds });
      return true;
    }
    return !!await send({ action: next ? 'join-draw' : 'leave-draw', mediaType: type });
  }

  async function setDrawSize(type: MediaType, perMember: number): Promise<boolean> {
    if (preview) { reselectLocal(type, localCollection, { perMember }); return true; }
    return !!await send({ action: 'set-draw-size', mediaType: type, perMember });
  }

  async function addRecommendation(input: ShelfItemInput): Promise<Game | null> {
    const kind = mediaTypeOf(input);
    if (preview) {
      const game: Game = { ...input, id: crypto.randomUUID(), contributorId: PREVIEW_ID };
      const next = [...localCollection, game];
      setLocalCollection(next);
      if (localDraws[kind].participantIds.includes(PREVIEW_ID)) reselectLocal(kind, next);
      return game;
    }
    const result = await send({ action: 'add-item', item: input });
    return result?.snapshot?.shelves.filter(item => item.contributorId === result.snapshot!.me.id && mediaTypeOf(item) === kind && item.title === input.title).at(-1) ?? null;
  }

  async function removeNomination(id: string) {
    const index = shelves.findIndex(game => game.id === id && game.contributorId === meId);
    if (index < 0) return;
    const game = shelves[index];
    if (!preview && !await send({ action: 'remove-item', itemId: id })) return;
    setRemovedNominations(previous => [...previous, { game, index }]);
    if (preview) {
      const next = localCollection.filter(item => item.id !== id);
      setLocalCollection(next);
      const kind = mediaTypeOf(game);
      if (localDraws[kind].participantIds.includes(PREVIEW_ID)) reselectLocal(kind, next);
    }
    setSelectedId(collection.find(item => item.id !== id && mediaTypeOf(item) === mediaType)?.id || '');
    setMessage(`${game.title} was taken off your shelf. You can undo this below.`);
  }

  async function undoRemoval(): Promise<boolean> {
    const removed = removedNominations.at(-1);
    if (!removed) return false;
    const kind = mediaTypeOf(removed.game);
    const mine = shelves.filter(item => item.contributorId === meId && mediaTypeOf(item) === kind);
    if (mine.some(game => normalizeTitle(game.title) === normalizeTitle(removed.game.title))) {
      setMessage(`${removed.game.title} is already on your shelf. The original recommendation is still kept for Undo.`);
      return false;
    }
    if (mine.length >= nominationLimit) {
      setMessage(`Your ${kind === 'music' ? 'album' : kind} shelf is full. Take something off before restoring this one.`);
      return false;
    }
    let saved: Game | null;
    if (preview) {
      // The preview puts back the very same item, where it was.
      const restored = [...localCollection]; restored.splice(Math.min(removed.index, restored.length), 0, removed.game);
      setLocalCollection(restored);
      if (localDraws[kind].participantIds.includes(PREVIEW_ID)) reselectLocal(kind, restored);
      saved = removed.game;
    } else {
      const { id: _id, contributorId: _contributor, ...input } = removed.game;
      saved = await addRecommendation(input);
    }
    if (!saved) return false;
    setRemovedNominations(previous => previous.slice(0, -1));
    setSelectedId(saved.id);
    setMediaType(kind);
    setMessage(`${removed.game.title} is back on your shelf.`);
    return true;
  }

  async function runDraw(type: MediaType = mediaType): Promise<boolean> {
    if (preview) {
      const draw = localDraws[type];
      try {
        const participants = members.filter(member => draw.participantIds.includes(member.id));
        const picks = draw.pickIds.flatMap(id => localCollection.find(item => item.id === id) ?? []);
        const consumedTitles = { [PREVIEW_ID]: localConsumed[type] ?? [] };
        const assignments = generateAssignments(participants, picks, { mediaType: type, consumedTitles });
        setLocalDraws(previous => ({ ...previous, [type]: { ...previous[type], status: 'drawn', assignments } }));
        setLocalUnwrapped(previous => ({ ...previous, [type]: false }));
        setMessage('');
        return true;
      } catch (error) { setMessage(error instanceof Error ? error.message : 'The draw could not be completed. Check the communal shelf.'); return false; }
    }
    const result = await send({ action: 'draw', mediaType: type });
    if (result) setMessage(result.snapshot?.round?.revealed ? 'The draw is saved.' : 'The draw is saved. Assignments stay hidden until the reveal time.');
    return !!result;
  }

  /** Preview only: shared draws are permanent once saved. */
  function resetDraw(type: MediaType = mediaType) {
    if (!preview) return;
    setLocalDraws(previous => ({ ...previous, [type]: sampleDraw(type, localCollection, previous[type].participantIds, previous[type].perMember, localConsumed[type], members) }));
    setLocalProgress(previous => ({ ...previous, [type]: 'Not started' })); setLocalUnwrapped(previous => ({ ...previous, [type]: false }));
    setLocalReviews(previous => ({ ...previous, [type]: undefined }));
    setMessage('Demo draw reset. Your shelves and notes are still saved.');
  }

  /** Swaps an assignment the member has already played, watched or heard for another from the same person. */
  async function rejectAssignment(type: MediaType = mediaType): Promise<boolean> {
    const assignment = draws[type].assignment;
    if (!assignment) return false;
    if (preview) {
      if (assignment.review) { setMessage('You’ve reviewed this one, so it can’t be swapped.'); return false; }
      const draw = localDraws[type];
      const me = members.find(member => member.id === PREVIEW_ID)!;
      const rejected = localCollection.find(item => item.id === assignment.gameId);
      const consumed = new Set([...(localConsumed[type] ?? []), ...(rejected ? [normalizeTitle(rejected.title)] : [])]);
      const assignedTitles = new Set(draw.assignments.flatMap(entry => { const item = localCollection.find(candidate => candidate.id === entry.gameId); return item ? [normalizeTitle(item.title)] : []; }));
      const picks = draw.pickIds.flatMap(id => localCollection.find(item => item.id === id) ?? []).map(pick => ({ ...pick, shelfItemId: pick.id }));
      const replacement = chooseReplacement({ recipient: me, contributorId: assignment.contributorId, mediaType: type, picks, assignedTitles,
        shelf: localCollection.filter(item => item.contributorId === assignment.contributorId && mediaTypeOf(item) === type), consumed });
      if (!replacement) { setMessage('There’s nothing else from them you haven’t already had.'); return false; }
      const gameId = replacement.source === 'pick' ? replacement.pickId : replacement.itemId;
      setLocalDraws(previous => ({ ...previous, [type]: { ...previous[type],
        pickIds: replacement.source === 'shelf' ? [...previous[type].pickIds, gameId] : previous[type].pickIds,
        assignments: previous[type].assignments.map(entry => entry.recipientId === PREVIEW_ID ? { ...entry, gameId } : entry) } }));
      setLocalConsumed(previous => ({ ...previous, [type]: [...consumed] }));
      setLocalProgress(previous => ({ ...previous, [type]: 'Not started' })); setLocalNotes(previous => ({ ...previous, [type]: [] }));
      return true;
    }
    return !!await send({ action: 'reject', assignmentId: assignment.id });
  }

  function reveal(type: MediaType = mediaType) {
    if (preview) { setLocalUnwrapped(previous => ({ ...previous, [type]: true })); return; }
    const id = draws[type].assignment?.id;
    if (!id) return;
    setUnwrapped(previous => ({ ...previous, [id]: true }));
    try { localStorage.setItem(unwrappedKey(id), '1'); } catch { /* Session only. */ }
  }

  async function setProgress(next: string, type: MediaType = mediaType): Promise<boolean> {
    if (preview) { setLocalProgress(previous => ({ ...previous, [type]: next })); return true; }
    const id = draws[type].assignment?.id;
    if (!id || !await send({ action: 'progress', assignmentId: id, progress: next as never })) return false;
    setMessage('Your progress was saved.');
    return true;
  }

  async function addNote(body: string, type: MediaType = mediaType): Promise<boolean> {
    if (preview) { setLocalNotes(previous => ({ ...previous, [type]: [...(previous[type] ?? []), body] })); return true; }
    const id = draws[type].assignment?.id;
    return !!id && !!await send({ action: 'note', assignmentId: id, body });
  }

  /**
   * Saves the member's review of their finished or stopped assignment; saving again edits it.
   * The title is recorded as consumed, so it's never drawn for them again.
   */
  async function saveReview(input: ReviewInput, type: MediaType = mediaType): Promise<boolean> {
    const assignment = draws[type].assignment;
    if (!assignment) return false;
    const review = parseReview(input, type);
    if (typeof review === 'string') { setMessage(review); return false; }
    if (!REVIEWABLE_PROGRESS.includes(assignment.progress)) { setMessage('Mark it finished or stopped before reviewing it.'); return false; }
    if (preview) {
      const item = localCollection.find(entry => entry.id === assignment.gameId);
      const now = new Date().toISOString();
      setLocalReviews(previous => ({ ...previous, [type]: { ...review, assignmentId: assignment.id, reviewerId: PREVIEW_ID, pickId: assignment.gameId, mediaType: type, updatedAt: now } }));
      if (item) setLocalConsumed(previous => ({ ...previous, [type]: [...new Set([...(previous[type] ?? []), normalizeTitle(item.title)])] }));
      return true;
    }
    return !!await send({ action: 'review', assignmentId: assignment.id, review });
  }

  /** Applies a change to the member's own past assignment to the loaded history. */
  function changeHistory(assignmentId: string, change: Parameters<typeof updateHistoryAssignment>[2]) {
    setLoadedHistory(previous => previous && { ...previous, history: updateHistoryAssignment(previous.history, assignmentId, change) });
  }

  /** Progress on the member's own assignment in a past month, from Past months. */
  async function setPastProgress(assignmentId: string, next: string): Promise<boolean> {
    if (preview) { setLocalPast(previous => ({ ...previous, progress: { ...previous.progress, [assignmentId]: next } })); return true; }
    if (!await send({ action: 'progress', assignmentId, progress: next as never })) return false;
    changeHistory(assignmentId, { progress: next });
    setMessage('Your progress was saved.');
    return true;
  }

  /**
   * The member's review of their own assignment in a past month; saving again edits it. Like this
   * month's, it records the title as consumed. The database checks it is theirs and revealed.
   */
  async function savePastReview(assignmentId: string, type: MediaType, input: ReviewInput): Promise<boolean> {
    const draw = history?.rounds.flatMap(round => round.draws).find(entry => entry.assignments.some(candidate => candidate.id === assignmentId));
    const assignment = draw?.assignments.find(entry => entry.id === assignmentId);
    if (!draw || !assignment || assignment.recipientId !== meId) return false;
    const review = parseReview(input, type);
    if (typeof review === 'string') { setMessage(review); return false; }
    if (!REVIEWABLE_PROGRESS.includes(assignment.progress)) { setMessage('Mark it finished or stopped before reviewing it.'); return false; }
    const saved: ClubReview = { ...review, assignmentId, reviewerId: meId, pickId: assignment.pickId, mediaType: type, updatedAt: new Date().toISOString() };
    if (preview) {
      const item = draw.picks.find(pick => pick.id === assignment.pickId);
      setLocalPast(previous => ({ ...previous, reviews: { ...previous.reviews, [assignmentId]: saved } }));
      if (item) setLocalConsumed(previous => ({ ...previous, [type]: [...new Set([...(previous[type] ?? []), normalizeTitle(item.title)])] }));
      return true;
    }
    if (!await send({ action: 'review', assignmentId, review })) return false;
    changeHistory(assignmentId, { review: saved });
    return true;
  }

  async function saveRoom(design: RoomDesign): Promise<boolean> {
    if (preview) { setLocalDesign(design); return true; }
    return !!await send({ action: 'save-room', design });
  }

  async function createInvitation(): Promise<string | null> {
    return (await send({ action: 'invite' }))?.invitationUrl ?? null;
  }

  async function revokeInvitation(invitationId: string): Promise<boolean> {
    return !!await send({ action: 'revoke-invitation', invitationId });
  }

  async function openRound(input: { month: string; submissionDeadline: string; revealAt: string; perMember?: PerMember }): Promise<boolean> {
    const result = await send({ action: 'open-round', ...input });
    if (result) setMessage(`${result.snapshot?.round?.title ?? 'The new round'} is open. Join this month’s draws.`);
    return !!result;
  }

  function clearDraft() { setDraft(emptyDraft(mediaType)); }

  function changeMediaType(next: MediaType) {
    setMediaType(next);
    setSelectedId(collection.find(item => mediaTypeOf(item) === next)?.id || '');
  }

  /** Opens a panel: over the current scene in the room, or by navigating to its route in 2D. */
  function openPanel(id: RoomPanelId) {
    setShowForm(false);
    if (view !== '3d') { router.push(ROOM_PANELS[id].href); return; }
    setInspectedId(null); setPanel(id);
  }

  function changeView(next: '3d' | '2d') {
    setView(next);
  }

  return { mode, preview, busy, snapshot, refresh, meId, isOrganizer, round, roundName, roundTitle, currentMonth: month, drawState, revealPending, nominationLimit, labels,
    inspectedId, setInspectedId, boxFace, setBoxFace, travelling, setTravelling, scenePresentation, setScenePresentation, collection, addRecommendation,
    mediaType, changeMediaType, draft, setDraft, clearDraft, removedNominations, removeNomination, undoRemoval, user, members, games, selectedId, setSelectedId,
    view, joined, setJoined, myAssignment, runDraw, resetDraw, revealed, reveal, progress, setProgress, notes, addNote,
    createInvitation, revokeInvitation, openRound, showForm, setShowForm, panel, setPanel, openPanel, message, setMessage, ready, webgl, reducedMotion, activeMembers, isLocked, changeView,
    // Personal rooms and per-type draws.
    shelves, draws, roomOwnerId, ownRoom, rooms, roomDesign, editingDesign, setEditingDesign, saveRoom, setDrawSize, rejectAssignment, sceneInsets, setSceneInsets,
    saveReview,
    // Member management.
    formerMembers, memberOf, nameOf, setPlatforms, pairingWindow, setPairingWindow,
    // Past months.
    history, historyStatus: preview ? 'ready' as HistoryStatus : historyStatus, loadHistory, pastReviewsDue, setPastProgress, savePastReview, historyTarget, setHistoryTarget };
}

const ClubContext = createContext<ReturnType<typeof useClubState> | null>(null);

/** `month` is the current month (YYYY-MM-01) as the server saw it for this request. */
export function ClubProvider({ children, user, mode, initialSnapshot, month }: { children: ReactNode; user: AuthUser | null; mode: ClubMode; initialSnapshot: ClubSnapshot | null; month: string }) {
  const state = useClubState(user, mode, initialSnapshot, month);
  return <ClubContext.Provider value={state}>{children}</ClubContext.Provider>;
}

export function useClub() {
  const club = useContext(ClubContext);
  if (!club) throw new Error('Club components must be rendered inside ClubProvider.');
  return club;
}
