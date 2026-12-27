'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { demoGames, demoMembers, generateAssignments, normalizeTitle, upgradeDemoGames, type Game, type Assignment, type Member } from '@/lib/club';
import type { ShelfLabels, ShelfProps } from './shelf-scene';
import type { GameSearchResult } from '@/lib/igdb-types';
import type { CatalogItem } from './catalog-search';
import { clubStorageKey, type AuthUser } from '@/lib/auth/user';
import { DEMO_SELF_ID, MEDIA_TYPES, MIN_SHELF_ITEMS, mediaTypeOf, shelfTooShortMessage, startingDemoCollection, upgradeMediaCollection, type MediaType } from '@/lib/media';
import { COMPLETED_PROGRESS, SHELF_CAPACITY, drawShare, type ClubAction, type Progress, type ClubDrawn, type ClubResponse, type ClubWrapped, type ClubSnapshot, type PublicRoom, type ReviewInput, type ShelfItemInput } from '@/lib/club-api';
import { chooseReplacement, selectCommunalShelf } from '@/lib/communal-shelf';
import type { RoomPanelId } from '@/lib/room-panels';
import { commonRoomForThisVisit } from '@/lib/common-room';
import { DEFAULT_ROOM_DESIGN, EMPTY_ROOM_DESIGN, MEDIA_SHELF_NAMES, addShelf, roomDesignOrDefault, type RoomDesign } from '@/lib/room-design';

export type RecommendationDraft = { title: string; creator: string; catalogGame: GameSearchResult | null;
  /** The film or album picked from TMDB or MusicBrainz. */
  catalogItem: CatalogItem | null; platforms: string[]; hours: string; note: string; coverFile: File | null };
const emptyDraft = (type: MediaType = 'game'): RecommendationDraft => ({ title: '', creator: '', catalogGame: null, catalogItem: null, platforms: ['PC'], hours: type === 'game' ? '10' : type === 'film' ? '120' : '45', note: '', coverFile: null });
type RemovedNomination = { game: Game; index: number };
/** A short-lived message over the room. `undo` offers to put back the item just taken off the shelf. */
export type Notice = { id: number; text: string; undo?: boolean };

/**
 * preview: the unconfigured development server; fictional members, saved in this browser.
 * guest: signed-out production visitor; the same fictional room, read-only and never persisted.
 * club: a verified member; every change goes through the member API and PostgreSQL.
 * solo: signed in but not in a club yet. Their own shelves and room through the member API (a
 *   personal snapshot with them as the only member); the same ones their clubs see once they join.
 * closed: the club is unavailable. No club data at all.
 */
export type ClubMode = 'preview' | 'guest' | 'club' | 'solo' | 'closed';

/** A rating and review of something drawn, as the club sees it. */
export type DrawReview = ReviewInput & { assignmentId: string; authorId: string; gameId: string; updatedAt: string };

/** One media type's draws, as the UI sees them in either mode. */
export type DrawView = {
  mediaType: MediaType;
  /** open: a draw members can join. drawn: none is open, but one has been started. none: no draw yet. */
  status: 'open' | 'drawn' | 'none';
  /** The open draw, for its join link. */
  openId: string | null;
  /** Items each person puts on the communal shelf: see drawShare. */
  perMember: number;
  /** The open draw's participants, or the latest started draw's. */
  participantIds: string[];
  /** Open draw only: members who haven't finished what they were drawn last time, so can't be in it (030). */
  unfinishedIds: string[];
  /** The communal shelf: the open draw's, or the latest started draw's. */
  picks: Game[];
  /** The latest started draw, which the member's assignment comes from. It stays while a new draw is open. */
  started: { id: string; picks: Game[]; participantIds: string[]; drawnAt: string | null; nextDrawAt: string | null } | null;
  /** The member isn't in the latest started draw but could still join it: whether they can, or are sitting it out (034). */
  lateJoin: 'open' | 'sitting-out' | null;
  assignment: { id: string; gameId: string; contributorId: string; progress: string; notes: { id: string; body: string; spoiler: boolean }[]; canSwap: boolean;
    /** Once it's finished: whether they asked to be put in the next draw of its type (null: not answered yet). */
    enrolNext: boolean | null;
    /** The member's own rating and review of it, shared with the club. */
    review: DrawReview | null } | null;
  /** Everyone's reviews from the latest started draw, newest first. */
  reviews: DrawReview[];
  /** The member has unwrapped their item on this device. */
  unwrapped: boolean;
};

/** perMember is kept for saved previews; the share always follows drawShare. */
type LocalDraw = { participantIds: string[]; perMember: number; pickIds: string[]; status: 'open' | 'drawn'; assignments: Assignment[] };
type LocalState = {
  /** 2 since rooms start empty (017); a version 1 save with no design had the furnished room. */
  roomsVersion: 1 | 2; games: Game[];
  draws: Record<MediaType, LocalDraw>; progress: Partial<Record<MediaType, string>>; notes: Partial<Record<MediaType, string[]>>;
  /** Added with reviews; older saves have none. */
  reviews?: Partial<Record<MediaType, ReviewInput & { updatedAt: string }>>;
  /** Added with finishing to stay in (030): the answer to being put in the next draw. */
  enrolNext?: Partial<Record<MediaType, boolean>>;
  consumed: Partial<Record<MediaType, string[]>>; unwrapped: Partial<Record<MediaType, boolean>>; design: RoomDesign | null;
};
/** The pre-rooms local save, which had one round-level game draw. */
type LegacyState = { seedVersion?: number; collectionSeedVersion?: number; games: Game[]; joined?: boolean; removedNominations?: RemovedNomination[] };

const PREVIEW_ID = DEMO_SELF_ID;
/** One empty list, so a member with no club data doesn't hand the room a new collection every render. */
const NO_SHELVES: Game[] = [];
const NO_DRAWN: ClubDrawn[] = [];
const NO_WRAPPED: ClubWrapped[] = [];
const unwrappedKey = (assignmentId: string) => `game-shelf-unwrapped:${assignmentId}`;
/** The reveal has popped up for this assignment on this device, so a visit doesn't open it again. */
export const revealShownKey = (assignmentId: string) => `game-shelf-reveal-shown:${assignmentId}`;
const byType = <T,>(make: (type: MediaType) => T) => Object.fromEntries(MEDIA_TYPES.map(type => [type, make(type)])) as Record<MediaType, T>;

/** Local draws start with the sample friends in, and a fair random communal shelf. */
function sampleDraw(type: MediaType, collection: Game[], participantIds: string[]): LocalDraw {
  const perMember = drawShare(participantIds.length);
  const participants = demoMembers.filter(member => participantIds.includes(member.id));
  const { picks } = selectCommunalShelf({ participants, items: collection.filter(item => mediaTypeOf(item) === type), perMember, mediaType: type });
  return { participantIds, perMember, pickIds: picks.map(pick => pick.id), status: 'open', assignments: [] };
}
const sampleDraws = (collection: Game[], joined: Partial<Record<MediaType, boolean>> = {}) => byType(type =>
  sampleDraw(type, collection, demoMembers.filter(member => member.id !== PREVIEW_ID || joined[type]).map(member => member.id)));

/** /room/<id> is someone's room (/room, briefly, while it redirects to yours); everywhere else shows the communal shelves. */
function roomOwnerFor(pathname: string, meId: string): string | null {
  if (pathname === '/room') return meId || null;
  const match = /^\/room\/([^/]+)$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

function useClubState(user: AuthUser | null, mode: ClubMode, initialSnapshot: ClubSnapshot | null) {
  const preview = mode === 'preview';
  const solo = mode === 'solo';
  /** Changes go through the member API and PostgreSQL: club members, and people not in a club yet. */
  const remote = mode === 'club' || solo;
  const localMode = preview || mode === 'guest';
  const pathname = usePathname();
  const router = useRouter();
  const storageKey = clubStorageKey();
  const [snapshot, setSnapshot] = useState<ClubSnapshot | null>(initialSnapshot);
  const [busy, setBusy] = useState(false);
  const [localCollection, setLocalCollection] = useState<Game[]>(() => localMode ? startingDemoCollection(demoGames) : []);
  const [localDraws, setLocalDraws] = useState<Record<MediaType, LocalDraw>>(() => localMode ? sampleDraws(startingDemoCollection(demoGames)) : byType(() => ({ participantIds: [], perMember: drawShare(0), pickIds: [], status: 'open', assignments: [] })));
  const [localProgress, setLocalProgress] = useState<Partial<Record<MediaType, string>>>({});
  const [localNotes, setLocalNotes] = useState<Partial<Record<MediaType, string[]>>>({});
  const [localReviews, setLocalReviews] = useState<NonNullable<LocalState['reviews']>>({});
  const [localEnrolNext, setLocalEnrolNext] = useState<NonNullable<LocalState['enrolNext']>>({});
  const [localConsumed, setLocalConsumed] = useState<Partial<Record<MediaType, string[]>>>({});
  const [localUnwrapped, setLocalUnwrapped] = useState<Partial<Record<MediaType, boolean>>>({});
  const [localDesign, setLocalDesign] = useState<RoomDesign | null>(null);
  const [mediaType, setMediaType] = useState<MediaType>('game');
  const [drafts, setDrafts] = useState<Partial<Record<MediaType, RecommendationDraft>>>({});
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [boxFace, setBoxFace] = useState<'front' | 'back'>('back');
  const [travelling, setTravelling] = useState(false);
  const [scenePresentation, setScenePresentation] = useState<ShelfProps | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [unwrapped, setUnwrapped] = useState<Record<string, boolean>>({});
  const [showForm, setShowForm] = useState(false);
  /** A panel popped over the room without changing the route, so the scene behind it stays put. */
  const [panel, setPanel] = useState<RoomPanelId | null>(null);
  const pendingPanel = useRef<RoomPanelId | null>(null);
  /** A draw whose reveal should play as soon as the communal shelf is reached. */
  const [unwrapOnArrival, setUnwrapOnArrival] = useState<MediaType | null>(null);
  const [editingDesign, setEditingDesign] = useState<RoomDesign | null>(null);
  /** Screen edges covered by panels over the room while customising (top, right, bottom, left, in px). */
  const [sceneInsets, setSceneInsets] = useState<readonly [number, number, number, number] | null>(null);
  /** In a member's room, whether the camera has gone up to a shelf; rooms open on the whole room. */
  const [atShelf, setAtShelf] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeId = useRef(0);
  /** Shows a notice, replacing any already showing; an empty text clears it. */
  const setMessage = useCallback((text: string, options?: { undo?: boolean }) => {
    setNotice(text ? { id: ++noticeId.current, text, undo: options?.undo } : null);
  }, []);
  /** Rooms of people outside the club (or anyone's, signed out), from their shareable links' pages. */
  const [visits, setVisits] = useState<Record<string, PublicRoom>>({});
  const addVisit = useCallback((room: PublicRoom) => setVisits(previous => previous[room.owner.id] === room ? previous : { ...previous, [room.owner.id]: room }), []);
  const draft = drafts[mediaType] ?? emptyDraft(mediaType);
  const setDraft = (update: React.SetStateAction<RecommendationDraft>) => setDrafts(previous => ({ ...previous, [mediaType]: typeof update === 'function' ? update(previous[mediaType] ?? emptyDraft(mediaType)) : update }));
  /** The item just taken off the shelf, while its Undo notice is showing. */
  const [removedNomination, setRemovedNomination] = useState<RemovedNomination | null>(null);
  // Undo lasts as long as its notice: once that times out, is dismissed or is replaced, the removal stands.
  useEffect(() => { if (!notice?.undo) setRemovedNomination(null); }, [notice]);
  const [ready, setReady] = useState(false);
  const [webgl, setWebgl] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const meId = localMode ? PREVIEW_ID : snapshot?.me.id ?? '';
  const members: Member[] = useMemo(() => localMode
    ? demoMembers.map(member => member.id === PREVIEW_ID && user ? { ...member, name: user.name, initials: user.initials } : member)
    : snapshot?.members ?? [], [localMode, user, snapshot?.members]);
  /** Everyone's own shelves; contributorId is the owner. */
  const shelves = localMode ? localCollection : snapshot?.shelves ?? NO_SHELVES;
  /** Items a shelf needs before its owner can join that shelf's draw. */
  const minShelfItems = localMode ? MIN_SHELF_ITEMS : snapshot?.club.minShelfItems ?? MIN_SHELF_ITEMS;
  const isOrganizer = localMode || snapshot?.me.role === 'organizer';

  const draws = useMemo<Record<MediaType, DrawView>>(() => byType(type => {
    if (localMode) {
      const local = localDraws[type];
      const picks = local.pickIds.flatMap(id => localCollection.find(item => item.id === id) ?? []);
      const mine = local.assignments.find(assignment => assignment.recipientId === PREVIEW_ID);
      const saved = localReviews[type];
      const review: DrawReview | null = mine && saved ? { ...saved, assignmentId: `preview-${type}`, authorId: PREVIEW_ID, gameId: mine.gameId } : null;
      return { mediaType: type, status: local.status, openId: local.status === 'open' ? `preview-${type}` : null, perMember: drawShare(local.participantIds.length),
        participantIds: local.participantIds, unfinishedIds: [], picks, started: local.status === 'drawn' ? { id: `preview-${type}`, picks, participantIds: local.participantIds, drawnAt: null, nextDrawAt: null } : null,
        // A preview draw can't start without you in it.
        lateJoin: null,
        unwrapped: !!localUnwrapped[type], reviews: review ? [review] : [],
        assignment: mine ? { id: `preview-${type}`, gameId: mine.gameId, contributorId: mine.contributorId, progress: localProgress[type] ?? 'Not started',
          notes: (localNotes[type] ?? []).map((body, index) => ({ id: String(index), body, spoiler: false })), canSwap: true, enrolNext: localEnrolNext[type] ?? null, review } : null };
    }
    const open = snapshot?.draws.find(entry => entry.mediaType === type && entry.status === 'open');
    const started = snapshot?.draws.find(entry => entry.mediaType === type && entry.status !== 'open');
    const draw = open ?? started;
    const mine = (started && snapshot?.assignments.find(entry => entry.drawId === started.id)) || null;
    const reviews: DrawReview[] = started ? (snapshot?.reviews ?? []).filter(entry => entry.drawId === started.id)
      .map(({ drawId: _draw, ...review }) => review) : [];
    const assignment = mine && { ...mine, review: reviews.find(entry => entry.assignmentId === mine.id) ?? null };
    return { mediaType: type, reviews, status: open ? 'open' : started ? 'drawn' : 'none', openId: open?.id ?? null, perMember: open ? drawShare(open.participantIds.length) : started?.perMember ?? drawShare(0),
      participantIds: draw?.participantIds ?? [], unfinishedIds: open?.unfinishedIds ?? [], picks: draw?.picks ?? [],
      started: started ? { id: started.id, picks: started.picks, participantIds: started.participantIds, drawnAt: started.drawnAt, nextDrawAt: started.nextDrawAt } : null,
      lateJoin: started?.status !== 'drawn' || open || mine ? null : started.unfinishedIds.includes(meId) ? 'sitting-out' : 'open',
      // Unwrapped on this device, or anywhere (the club can see it then: 026).
      assignment, unwrapped: !!assignment && (!!unwrapped[assignment.id] || !!snapshot?.drawn.some(entry => entry.id === assignment.id && entry.unwrappedAt)) };
  }), [localMode, localDraws, localCollection, localProgress, localNotes, localReviews, localEnrolNext, localUnwrapped, snapshot, unwrapped, meId]);

  /** What every member was drawn in every started draw, newest first. The preview has only its current draws. */
  const drawnHistory = useMemo<ClubDrawn[]>(() => {
    if (!localMode) return snapshot?.drawn ?? NO_DRAWN;
    return MEDIA_TYPES.flatMap(type => {
      const local = localDraws[type];
      if (local.status !== 'drawn') return [];
      return local.assignments.flatMap((assignment): ClubDrawn[] => {
        const item = localCollection.find(entry => entry.id === assignment.gameId);
        if (!item) return [];
        const mine = assignment.recipientId === PREVIEW_ID, saved = mine ? localReviews[type] : undefined;
        return [{ id: mine ? `preview-${type}` : `preview-${type}-${assignment.recipientId}`, drawId: `preview-${type}`, mediaType: type, drawnAt: null,
          recipientId: assignment.recipientId, contributorId: assignment.contributorId, progress: mine ? localProgress[type] ?? 'Not started' : 'Not started',
          current: true, item, review: saved ? { rating: saved.rating, body: saved.body, spoiler: saved.spoiler } : null,
          // The preview keeps no times; its demo members count as having unwrapped theirs.
          unwrappedAt: null, progressAt: null, reviewedAt: null }];
      });
    });
  }, [localMode, snapshot?.drawn, localDraws, localCollection, localProgress, localReviews]);
  /** What clubmates were drawn and haven't unwrapped yet: the club computer shows them as wrapped presents (027). The preview has none. */
  const clubWrapped = localMode ? NO_WRAPPED : snapshot?.wrapped ?? NO_WRAPPED;
  /** A draw history entry to bring forward when the Drawn panel opens: the case just clicked in a room. */
  const [drawnFocus, setDrawnFocus] = useState<string | null>(null);
  // The case that opened the Drawn panel stays brought forward only while the panel is open.
  useEffect(() => { if (panel !== 'drawn') setDrawnFocus(null); }, [panel]);

  const communal = useMemo(() => MEDIA_TYPES.flatMap(type => draws[type].picks), [draws]);
  const roomOwnerId = roomOwnerFor(pathname, meId);
  const ownRoom = !!meId && roomOwnerId === meId;
  /** Your own room's shareable address. */
  const myRoomHref = meId ? `/room/${encodeURIComponent(meId)}` : '/room';
  /** Someone's room seen from its public link: they aren't in your club (or you're signed out). */
  const visit = roomOwnerId && !ownRoom && !members.some(member => member.id === roomOwnerId) ? visits[roomOwnerId] : undefined;
  const roomOwner: Member | undefined = members.find(member => member.id === roomOwnerId) ?? visit?.owner;
  /** What the room is showing: an owner's own shelves, or the communal shelves of the current draws. */
  const collection = useMemo(() => visit ? visit.shelves : roomOwnerId ? shelves.filter(item => item.contributorId === roomOwnerId) : communal, [visit, roomOwnerId, shelves, communal]);
  const rooms: Record<string, unknown> = localMode ? (localDesign ? { [PREVIEW_ID]: localDesign } : {}) : snapshot?.rooms ?? {};
  // Someone not in a club yet has no communal room: everywhere but their own room shows an empty one.
  // Parsed once per saved room, not on every render: the 3D room re-renders whenever the design's identity changes.
  const ownerRoom = visit ? visit.design ?? undefined : roomOwnerId ? rooms[roomOwnerId] : undefined;
  /** The media types a member has something of: their shelves stand in their room until they save a design of their own. */
  const filledFor = useCallback((memberId: string) => MEDIA_TYPES.filter(type => shelves.some(item => item.contributorId === memberId && mediaTypeOf(item) === type)), [shelves]);
  const ownerFilled = useMemo(() => visit ? MEDIA_TYPES.filter(type => visit.shelves.some(item => mediaTypeOf(item) === type))
    : roomOwnerId ? filledFor(roomOwnerId) : [], [visit, roomOwnerId, filledFor]);
  const myFilled = useMemo(() => filledFor(meId), [meId, filledFor]);
  const savedDesign = useMemo(() => roomOwnerId ? roomDesignOrDefault(ownerRoom, ownerFilled) : solo ? EMPTY_ROOM_DESIGN : commonRoomForThisVisit(), [roomOwnerId, ownerRoom, ownerFilled, solo]);
  const roomDesign = editingDesign ?? savedDesign;
  /** Your own saved room, and which of your shelves stand in it. */
  const myRoom = useMemo(() => roomDesignOrDefault(rooms[meId], myFilled), [rooms, meId, myFilled]);

  // Compatibility for screens about the selected media type's draw.
  const current = draws[mediaType];
  const drawState = current.status;
  const joined = current.participantIds.includes(meId);
  const activeMembers = members.filter(member => current.participantIds.includes(member.id));
  const games = current.picks;
  const myAssignment = current.assignment ?? undefined;
  /** Participation can't change: the selected draw isn't open. */
  const isLocked = drawState !== 'open';
  const revealed = current.unwrapped;
  const progress = current.assignment?.progress ?? 'Not started';
  const notes = current.assignment?.notes ?? [];
  const nominationLimit = SHELF_CAPACITY;
  const ownerName = roomOwner?.name;
  const place = !roomOwnerId ? 'On the communal shelf' : ownRoom ? 'On your shelf' : `On ${ownerName ?? 'a friend'}’s shelf`;
  /** What the room's owner was drawn, newest first: it stands on top of their cabinets. */
  const roomDrawn = useMemo(() => roomOwnerId ? drawnHistory.filter(entry => entry.recipientId === roomOwnerId) : NO_DRAWN, [roomOwnerId, drawnHistory]);
  /** Your own current item, until you've unwrapped it on this device: it stands wrapped in your room. */
  const stillWrapped = useCallback((entry: ClubDrawn) => entry.recipientId === meId && entry.current
    && draws[entry.mediaType].assignment?.id === entry.id && !draws[entry.mediaType].unwrapped, [meId, draws]);
  const labels = useMemo<ShelfLabels>(() => ({ meId, place, names: Object.fromEntries([...members, ...visit ? [visit.owner] : []].map(member => [member.id, member.name])) }), [meId, place, members, visit]);

  useEffect(() => {
    if (!selectedId || !collection.some(item => item.id === selectedId)) setSelectedId(collection.find(item => mediaTypeOf(item) === mediaType)?.id ?? '');
  }, [collection, selectedId, mediaType]);
  // Adding to a shelf and customising happen in your own room only.
  useEffect(() => { if (!ownRoom) { setEditingDesign(null); setShowForm(false); } }, [ownRoom]);
  // Walking into a room shows the whole room first; adding to a shelf goes up to it.
  useEffect(() => { setAtShelf(false); }, [roomOwnerId]);
  /** The desk whose computer the camera has gone up to: the room owner's draws on its screen, or in the common room everyone's. */
  const [computerOpen, setComputerOpen] = useState<string | null>(null);
  // Walking away from the desk (another room, up to a shelf, customising) steps back from the screen.
  useEffect(() => { setComputerOpen(null); }, [pathname, roomOwnerId, atShelf, editingDesign]);
  useEffect(() => { if (showForm) setAtShelf(true); }, [showForm]);

  useEffect(() => {
    try {
      if (preview) {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const state = JSON.parse(saved) as Partial<LocalState> & LegacyState;
          if (Array.isArray(state.games) && state.games.length && state.games.every(g => typeof g.id === 'string' && typeof g.title === 'string' && Array.isArray(g.platforms))) {
            const games = state.roomsVersion ? state.games : upgradeMediaCollection(upgradeDemoGames(state.games, state.seedVersion), state.collectionSeedVersion);
            setLocalCollection(games);
            if (state.roomsVersion && state.draws && MEDIA_TYPES.every(type => Array.isArray(state.draws![type]?.pickIds))) {
              setLocalDraws(state.draws); setLocalProgress(state.progress ?? {}); setLocalNotes(state.notes ?? {}); setLocalReviews(state.reviews ?? {}); setLocalEnrolNext(state.enrolNext ?? {});
              setLocalConsumed(state.consumed ?? {}); setLocalUnwrapped(state.unwrapped ?? {});
              // As migration 017 did for members: a room saved before rooms started empty keeps the furnished room.
              setLocalDesign(state.design ? roomDesignOrDefault(state.design) : state.roomsVersion === 1 ? DEFAULT_ROOM_DESIGN : null);
            } else {
              // Saved before rooms: keep the shelves and game-draw participation; earlier draws are reset.
              // The room they saw then was the furnished one, so they keep it.
              setLocalDraws(sampleDraws(games, { game: Boolean(state.joined) }));
              setLocalDesign(DEFAULT_ROOM_DESIGN);
            }
          }
        }
      }
      const canvas = document.createElement('canvas');
      const supported = !!canvas.getContext('webgl2');
      setWebgl(supported);
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setReducedMotion(reduced);
    } catch { if (preview) setMessage('Browser storage is unavailable. You can still explore this session.'); }
    setReady(true);
  }, [storageKey, preview]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!ready || !preview) return;
    const state: LocalState = { roomsVersion: 2, games: localCollection, draws: localDraws, progress: localProgress,
      notes: localNotes, reviews: localReviews, enrolNext: localEnrolNext, consumed: localConsumed, unwrapped: localUnwrapped, design: localDesign };
    try { localStorage.setItem(storageKey, JSON.stringify(state)); }
    catch { setMessage('Your browser storage is full. These changes are available for this session only.'); }
  }, [localCollection, localDraws, localProgress, localNotes, localReviews, localEnrolNext, localConsumed, localUnwrapped, localDesign, ready, storageKey, preview]);

  // Unwrapping is remembered on this device and recorded in PostgreSQL, where it lets the club see
  // the item (026). Something unwrapped here before the club recorded it is recorded now.
  const assignmentIds = (snapshot?.assignments ?? []).map(assignment => assignment.id).join();
  const stillWrappedIds = (snapshot?.drawn ?? []).filter(entry => entry.recipientId === meId && !entry.unwrappedAt).map(entry => entry.id).join();
  useEffect(() => {
    for (const id of assignmentIds.split(',').filter(Boolean)) {
      try {
        if (localStorage.getItem(unwrappedKey(id)) !== '1') continue;
        setUnwrapped(previous => ({ ...previous, [id]: true }));
        if (stillWrappedIds.split(',').includes(id)) void send({ action: 'unwrap', assignmentId: id });
      } catch { /* Session only. */ }
    }
    // send only reads state through setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentIds, stillWrappedIds]);

  const refresh = useCallback(async () => {
    if (mode !== 'club' && mode !== 'solo') return;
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

  // While the member waits in an open draw, check now and then whether the organizer has started it.
  const waiting = mode === 'club' && MEDIA_TYPES.some(type => draws[type].status === 'open' && draws[type].participantIds.includes(meId));
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [waiting, refresh]);

  const pending = useRef(0);
  async function send(action: ClubAction): Promise<ClubResponse | null> {
    if (!remote) { setMessage('The shared club is unavailable.'); return null; }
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
      return { ...previous, [type]: sampleDraw(type, collectionNow, next.participantIds) };
    });
  }

  async function setJoined(next: boolean, type: MediaType = mediaType): Promise<boolean> {
    if (localMode) {
      const draw = localDraws[type];
      if (draw.status !== 'open') return false;
      const mine = localCollection.filter(item => item.contributorId === PREVIEW_ID && mediaTypeOf(item) === type).length;
      if (next && mine < MIN_SHELF_ITEMS) { setMessage(shelfTooShortMessage(type, mine)); return false; }
      const participantIds = next ? [...new Set([...draw.participantIds, PREVIEW_ID])] : draw.participantIds.filter(id => id !== PREVIEW_ID);
      reselectLocal(type, localCollection, { participantIds });
      return true;
    }
    return !!await send({ action: next ? 'join-draw' : 'leave-draw', mediaType: type });
  }

  /** Joins the latest started draw part-way through; the server draws the member something straight away (034). */
  async function joinStartedDraw(type: MediaType = mediaType): Promise<boolean> {
    if (localMode) return false;
    return !!await send({ action: 'join-started-draw', mediaType: type });
  }

  async function addRecommendation(input: ShelfItemInput): Promise<Game | null> {
    const kind = mediaTypeOf(input);
    if (localMode) {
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
    if (!localMode && !await send({ action: 'remove-item', itemId: id })) return;
    setRemovedNomination({ game, index });
    if (localMode) {
      const next = localCollection.filter(item => item.id !== id);
      setLocalCollection(next);
      const kind = mediaTypeOf(game);
      if (localDraws[kind].participantIds.includes(PREVIEW_ID)) reselectLocal(kind, next);
    }
    setSelectedId(collection.find(item => item.id !== id && mediaTypeOf(item) === mediaType)?.id || '');
    setMessage(`${game.title} was taken off your shelf.`, { undo: true });
  }

  async function undoRemoval(): Promise<boolean> {
    const removed = removedNomination;
    if (!removed) return false;
    const kind = mediaTypeOf(removed.game);
    const mine = shelves.filter(item => item.contributorId === meId && mediaTypeOf(item) === kind);
    if (mine.some(game => normalizeTitle(game.title) === normalizeTitle(removed.game.title))) {
      setMessage(`${removed.game.title} is already on your shelf.`);
      return false;
    }
    if (mine.length >= nominationLimit) {
      setMessage(`Your ${kind === 'music' ? 'album' : kind} shelf is full. Take something off before restoring this one.`);
      return false;
    }
    let saved: Game | null;
    if (localMode) {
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
    setSelectedId(saved.id);
    setMediaType(kind);
    setMessage(`${removed.game.title} is back on your shelf.`);
    return true;
  }

  async function runDraw(type: MediaType = mediaType): Promise<boolean> {
    if (localMode) {
      const draw = localDraws[type];
      try {
        const participants = members.filter(member => draw.participantIds.includes(member.id));
        const picks = draw.pickIds.flatMap(id => localCollection.find(item => item.id === id) ?? []);
        const consumedTitles = { [PREVIEW_ID]: localConsumed[type] ?? [] };
        const assignments = generateAssignments(participants, picks, { mediaType: type, consumedTitles });
        setLocalDraws(previous => ({ ...previous, [type]: { ...previous[type], status: 'drawn', assignments } }));
        setLocalUnwrapped(previous => ({ ...previous, [type]: false }));
        setLocalProgress(previous => ({ ...previous, [type]: 'Not started' })); setLocalReviews(previous => ({ ...previous, [type]: undefined }));
        setMessage('');
        return true;
      } catch (error) { setMessage(error instanceof Error ? error.message : 'The draw could not be completed. Check the communal shelf.'); return false; }
    }
    const result = await send({ action: 'draw', mediaType: type });
    if (result) setMessage('The draw has started. Everyone in it will see theirs next time they visit.');
    return !!result;
  }

  /** Organizer: opens a new draw for a media type, to share its join link. */
  async function createDraw(type: MediaType): Promise<boolean> {
    if (localMode) { resetDraw(type); return true; }
    return !!await send({ action: 'create-draw', mediaType: type });
  }

  /** Organizer: cancels the open draw of a media type without starting it. */
  async function cancelDraw(type: MediaType): Promise<boolean> {
    if (localMode) return false;
    return !!await send({ action: 'cancel-draw', mediaType: type });
  }

  /** Preview only: shared draws are permanent once saved. A new preview draw starts over. */
  function resetDraw(type: MediaType = mediaType) {
    if (!localMode) return;
    // As carry_over_participants (030): you stay in only if you finished or stopped and asked to.
    const stayIn = COMPLETED_PROGRESS.includes(localProgress[type] as Progress) && !!localEnrolNext[type];
    setLocalDraws(previous => ({ ...previous, [type]: sampleDraw(type, localCollection, previous[type].participantIds.filter(id => id !== PREVIEW_ID || stayIn)) }));
    setLocalEnrolNext(previous => ({ ...previous, [type]: undefined }));
    setLocalProgress(previous => ({ ...previous, [type]: 'Not started' })); setLocalUnwrapped(previous => ({ ...previous, [type]: false }));
    setLocalReviews(previous => ({ ...previous, [type]: undefined }));
    setMessage('Draw reset. Your shelves and notes are still saved.');
  }

  /** Swaps an assignment the member has already played, watched or heard for another from the same person. */
  async function rejectAssignment(type: MediaType = mediaType): Promise<boolean> {
    const assignment = draws[type].assignment;
    if (!assignment) return false;
    if (localMode) {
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
      setLocalReviews(previous => ({ ...previous, [type]: undefined }));
      return true;
    }
    return !!await send({ action: 'reject', assignmentId: assignment.id });
  }

  function reveal(type: MediaType = mediaType) {
    if (localMode) { setLocalUnwrapped(previous => ({ ...previous, [type]: true })); return; }
    const id = draws[type].assignment?.id;
    if (!id) return;
    setUnwrapped(previous => ({ ...previous, [id]: true }));
    try { localStorage.setItem(unwrappedKey(id), '1'); localStorage.setItem(revealShownKey(id), '1'); } catch { /* Session only. */ }
    // Now the club can see what it is.
    if (!snapshot?.drawn.some(entry => entry.id === id && entry.unwrappedAt)) void send({ action: 'unwrap', assignmentId: id });
  }

  async function setProgress(next: string, type: MediaType = mediaType): Promise<boolean> {
    if (localMode) { setLocalProgress(previous => ({ ...previous, [type]: next })); return true; }
    const id = draws[type].assignment?.id;
    return !!id && !!await send({ action: 'progress', assignmentId: id, progress: next as never });
  }

  /** Once their item is finished: whether to put the member in the next draw of its type (030). */
  async function setEnrolNext(enrol: boolean, type: MediaType = mediaType): Promise<boolean> {
    if (localMode) { setLocalEnrolNext(previous => ({ ...previous, [type]: enrol })); return true; }
    const id = draws[type].assignment?.id;
    return !!id && !!await send({ action: 'enrol-next', assignmentId: id, enrol });
  }

  /** Rates and reviews the member's finished or stopped item, for the whole club to see. */
  async function saveReview(review: ReviewInput, type: MediaType = mediaType): Promise<boolean> {
    if (localMode) { setLocalReviews(previous => ({ ...previous, [type]: { ...review, body: review.body.trim(), updatedAt: new Date().toISOString() } })); return true; }
    const id = draws[type].assignment?.id;
    return !!id && !!await send({ action: 'review', assignmentId: id, review });
  }

  /** Takes the member's review down. */
  async function removeReview(type: MediaType = mediaType): Promise<boolean> {
    if (localMode) { setLocalReviews(previous => ({ ...previous, [type]: undefined })); return true; }
    const id = draws[type].assignment?.id;
    return !!id && !!await send({ action: 'remove-review', assignmentId: id });
  }

  async function addNote(body: string, type: MediaType = mediaType): Promise<boolean> {
    if (localMode) { setLocalNotes(previous => ({ ...previous, [type]: [...(previous[type] ?? []), body] })); return true; }
    const id = draws[type].assignment?.id;
    return !!id && !!await send({ action: 'note', assignmentId: id, body });
  }

  async function saveRoom(design: RoomDesign): Promise<boolean> {
    if (localMode) { setLocalDesign(design); return true; }
    return !!await send({ action: 'save-room', design });
  }

  /** Stands a shelf unit in your room and saves it, so you can start filling that shelf. */
  async function addShelfToRoom(type: MediaType): Promise<boolean> {
    if (myRoom.shelves[type] !== undefined) return true;
    const placed = addShelf(myRoom, type);
    if (typeof placed === 'string') { setMessage(placed); return false; }
    if (!await saveRoom(placed)) return false;
    setMessage(`${MEDIA_SHELF_NAMES[type]} added to your room.`);
    return true;
  }

  /** Organizer only: a new join code; the old code and its links stop working. */
  async function resetJoinCode(): Promise<boolean> {
    return !!await send({ action: 'reset-join-code' });
  }

  function clearDraft() { setDraft(emptyDraft(mediaType)); }

  function changeMediaType(next: MediaType) {
    setMediaType(next);
    setSelectedId(collection.find(item => mediaTypeOf(item) === next)?.id || '');
  }

  /**
   * Opens a panel over the current scene in the room.
   * With `atCommunalShelf`, from a member's room it first walks to the communal shelf (a
   * different place, so a real navigation) and pops the panel over it on arrival.
   */
  function openPanel(id: RoomPanelId, options?: { atCommunalShelf?: boolean }) {
    setShowForm(false);
    setInspectedId(null);
    if (options?.atCommunalShelf && roomOwnerId) { pendingPanel.current = id; router.push('/collection'); return; }
    setPanel(id);
  }
  /** Opens the Drawn panel on whose room this is, bringing `focus` (a history entry) forward. */
  function openDrawn(focus: string | null = null) {
    setDrawnFocus(focus);
    openPanel('drawn');
  }
  /** The panel to pop over the room just arrived at, if one was asked for on the way. */
  const takePendingPanel = useCallback(() => { const id = pendingPanel.current; pendingPanel.current = null; return id; }, []);

  /** The member has finished or skipped the intro walkthrough. The preview only shows it on request. */
  const introDone = mode !== 'club' || !!snapshot?.me.introDone;
  /** Records that the intro walkthrough is finished or skipped, so it doesn't greet this member again. */
  async function finishIntro() {
    if (mode !== 'club' || snapshot?.me.introDone) return;
    setSnapshot(previous => previous && { ...previous, me: { ...previous.me, introDone: true } });
    await send({ action: 'finish-intro' });
  }

  return { mode, preview, solo, busy, snapshot, refresh, meId, isOrganizer, drawState, nominationLimit, labels,
    inspectedId, setInspectedId, boxFace, setBoxFace, travelling, setTravelling, scenePresentation, setScenePresentation, collection, addRecommendation,
    mediaType, changeMediaType, draft, setDraft, clearDraft, removedNomination, removeNomination, undoRemoval, user, members, games, selectedId, setSelectedId,
    joined, setJoined, joinStartedDraw, myAssignment, runDraw, resetDraw, revealed, reveal, progress, setProgress, setEnrolNext, notes, addNote, saveReview, removeReview,
    resetJoinCode, createDraw, cancelDraw, showForm, setShowForm, panel, setPanel, openPanel, takePendingPanel, drawnHistory, clubWrapped, roomDrawn, stillWrapped, drawnFocus, setDrawnFocus, openDrawn, computerOpen, setComputerOpen, unwrapOnArrival, setUnwrapOnArrival, notice, setMessage, ready, webgl, reducedMotion, activeMembers, isLocked,
    // Personal rooms and per-type draws.
    shelves, draws, roomOwnerId, roomOwner, ownRoom, myRoomHref, addVisit, rooms, roomDesign, myRoom, addShelfToRoom, editingDesign, setEditingDesign, saveRoom, rejectAssignment, sceneInsets, setSceneInsets, atShelf, setAtShelf, minShelfItems,
    introDone, finishIntro };
}

const ClubContext = createContext<ReturnType<typeof useClubState> | null>(null);

export function ClubProvider({ children, user, mode, initialSnapshot }: { children: ReactNode; user: AuthUser | null; mode: ClubMode; initialSnapshot: ClubSnapshot | null }) {
  const state = useClubState(user, mode, initialSnapshot);
  return <ClubContext.Provider value={state}>{children}</ClubContext.Provider>;
}

export function useClub() {
  const club = useContext(ClubContext);
  if (!club) throw new Error('Club components must be rendered inside ClubProvider.');
  return club;
}
