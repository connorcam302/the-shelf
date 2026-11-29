'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { demoGames, demoMembers, generateAssignments, upgradeDemoGames, DEMO_SEED_VERSION, type Game, type Assignment, type Member } from '@/lib/club';
import type { ShelfLabels, ShelfProps } from './shelf-scene';
import type { GameSearchResult } from '@/lib/igdb-types';
import { clubStorageKey, type AuthUser } from '@/lib/auth/user';
import { COLLECTION_SEED_VERSION, mediaTypeOf, upgradeMediaCollection, type MediaType } from '@/lib/media';
import { roundMonthName, type ClubAction, type ClubResponse, type ClubSnapshot, type NominationInput } from '@/lib/club-api';

export type RecommendationDraft = { title: string; creator: string; catalogGame: GameSearchResult | null; platforms: string[]; hours: string; note: string; coverFile: File | null };
const emptyDraft = (type: MediaType = 'game'): RecommendationDraft => ({ title: '', creator: '', catalogGame: null, platforms: ['PC'], hours: type === 'game' ? '10' : type === 'film' ? '120' : '45', note: '', coverFile: null });
type RemovedNomination = { game: Game; index: number };

/**
 * preview: the unconfigured development server; fictional members, saved in this browser.
 * club: a verified member; every change goes through the member API and PostgreSQL.
 * closed: signed out, not a member, or the club is unavailable. No club data at all.
 */
export type ClubMode = 'preview' | 'club' | 'closed';

type SavedState = { collectionSeedVersion?: number; removedNominations?: RemovedNomination[]; seedVersion?: number; games: Game[]; joined: boolean; assignments: Assignment[]; revealed: boolean; progress: string; reflections: string[] };
const PREVIEW_ID = 'you';
const unwrappedKey = (assignmentId: string) => `game-shelf-unwrapped:${assignmentId}`;

function useClubState(user: AuthUser | null, mode: ClubMode, initialSnapshot: ClubSnapshot | null) {
  const preview = mode === 'preview';
  const storageKey = clubStorageKey();
  const [snapshot, setSnapshot] = useState<ClubSnapshot | null>(initialSnapshot);
  const [busy, setBusy] = useState(false);
  const [localCollection, setLocalCollection] = useState<Game[]>(() => preview ? upgradeMediaCollection(demoGames) : []);
  const [mediaType, setMediaType] = useState<MediaType>('game');
  const [drafts, setDrafts] = useState<Partial<Record<MediaType, RecommendationDraft>>>({});
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [boxFace, setBoxFace] = useState<'front' | 'back'>('back');
  const [travelling, setTravelling] = useState(false);
  const [scenePresentation, setScenePresentation] = useState<ShelfProps | null>(null);
  const [selectedId, setSelectedId] = useState(() => preview ? demoGames[0].id : initialSnapshot?.collection.find(item => mediaTypeOf(item) === 'game')?.id ?? '');
  const [view, setView] = useState<'3d' | '2d'>('2d');
  const [localJoined, setLocalJoined] = useState(false);
  const [localAssignments, setLocalAssignments] = useState<Assignment[]>([]);
  const [localRevealed, setLocalRevealed] = useState(false);
  const [localProgress, setLocalProgress] = useState('Not started');
  const [reflections, setReflections] = useState<string[]>([]);
  const [unwrapped, setUnwrapped] = useState<Record<string, boolean>>({});
  const [showForm, setShowForm] = useState(false);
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
    ? demoMembers.map(member => member.id === PREVIEW_ID && user ? { ...member, name: user.name, initials: user.initials } : member)
    : snapshot?.members ?? [], [preview, user, snapshot?.members]);
  const collection = preview ? localCollection : snapshot?.collection ?? [];
  const games = useMemo(() => collection.filter(item => mediaTypeOf(item) === 'game'), [collection]);
  const joined = preview ? localJoined : !!snapshot?.participantIds.includes(meId);
  const activeMembers = preview ? members.filter(m => m.id !== PREVIEW_ID || joined) : members.filter(m => snapshot?.participantIds.includes(m.id));
  const myAssignment: Pick<Assignment, 'gameId' | 'contributorId'> | undefined = preview
    ? localAssignments.find(a => a.recipientId === PREVIEW_ID)
    : snapshot?.assignment ?? undefined;
  const isOrganizer = preview || snapshot?.me.role === 'organizer';
  /** Draw state: open (accepting changes), drawn, closed (deadline passed, not drawn) or none (no round). */
  const drawState: 'open' | 'drawn' | 'closed' | 'none' = preview ? (localAssignments.length ? 'drawn' : 'open')
    : !round ? 'none' : round.status !== 'open' ? 'drawn' : round.open ? 'open' : 'closed';
  const isLocked = drawState !== 'open';
  const revealPending = !preview && drawState === 'drawn' && !round?.revealed;
  const revealed = preview ? localRevealed : !!snapshot?.assignment && !!unwrapped[snapshot.assignment.id];
  const progress = preview ? localProgress : snapshot?.assignment?.progress ?? 'Not started';
  const notes = useMemo(() => preview ? reflections.map((body, index) => ({ id: String(index), body, spoiler: false })) : snapshot?.notes ?? [], [preview, reflections, snapshot?.notes]);
  const nominationLimit = round?.maxNominations ?? 3;
  const roundName = preview ? 'October' : round ? roundMonthName(round) : 'This month';
  const roundTitle = preview ? 'October 2026' : round?.title ?? 'No round yet';
  const labels = useMemo<ShelfLabels>(() => ({ meId, roundName, names: Object.fromEntries(members.map(member => [member.id, member.name])) }), [meId, roundName, members]);

  useEffect(() => {
    try {
      if (preview) {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const state = JSON.parse(saved) as SavedState;
          if (Array.isArray(state.games) && state.games.length && state.games.every(g => typeof g.id === 'string' && typeof g.title === 'string' && Array.isArray(g.platforms))) {
            setLocalCollection(upgradeMediaCollection(upgradeDemoGames(state.games, state.seedVersion), state.collectionSeedVersion)); setSelectedId(state.games[0].id); setLocalJoined(Boolean(state.joined));
            setRemovedNominations(Array.isArray(state.removedNominations) ? state.removedNominations.filter(item => item.game?.contributorId === PREVIEW_ID && typeof item.game.id === 'string' && Array.isArray(item.game.platforms)) : []);
            setLocalAssignments(Array.isArray(state.assignments) ? state.assignments : []);
            setLocalRevealed(Boolean(state.revealed)); setLocalProgress(state.progress || 'Not started');
            setReflections(Array.isArray(state.reflections) ? state.reflections : []);
          }
        }
      }
      const canvas = document.createElement('canvas');
      const supported = !!canvas.getContext('webgl2');
      setWebgl(supported);
      const savedView = localStorage.getItem('game-shelf-view');
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setReducedMotion(reduced);
      setView(supported && !reduced && (savedView === '3d' || !savedView) ? '3d' : '2d');
    } catch { if (preview) setMessage('Browser storage is unavailable. You can still explore this session.'); }
    setReady(true);
  }, [storageKey, preview]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      setReducedMotion(media.matches);
      if (media.matches) setView('2d');
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!ready || !preview) return;
    try { localStorage.setItem(storageKey, JSON.stringify({ seedVersion: DEMO_SEED_VERSION, collectionSeedVersion: COLLECTION_SEED_VERSION, games: localCollection, joined: localJoined, assignments: localAssignments, revealed: localRevealed, progress: localProgress, reflections, removedNominations })); }
    catch { setMessage('Your browser storage is full. These changes are available for this session only.'); }
  }, [localCollection, localJoined, localAssignments, localRevealed, localProgress, reflections, removedNominations, ready, storageKey, preview]);

  // Unwrapping is a per-device presentation choice; the assignment itself lives in PostgreSQL.
  const assignmentId = snapshot?.assignment?.id;
  useEffect(() => {
    if (!assignmentId) return;
    try { if (localStorage.getItem(unwrappedKey(assignmentId)) === '1') setUnwrapped(previous => ({ ...previous, [assignmentId]: true })); } catch { /* Session only. */ }
  }, [assignmentId]);

  const refresh = useCallback(async () => {
    if (mode !== 'club') return;
    try {
      const response = await fetch('/api/club', { cache: 'no-store' });
      if (response.status === 401 || response.status === 403) { window.location.reload(); return; }
      const result = await response.json() as ClubResponse;
      if (response.ok && result.snapshot) setSnapshot(result.snapshot);
    } catch { /* Keep the last good snapshot; the next action reports connection problems. */ }
  }, [mode]);

  // Pick up other members' nominations and draws when returning to the tab.
  useEffect(() => {
    if (mode !== 'club') return;
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [mode, refresh]);

  // A drawn round's assignment becomes readable at reveal_at; fetch it then without a reload.
  const revealAt = revealPending ? round?.revealAt : undefined;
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

  async function setJoined(next: boolean): Promise<boolean> {
    if (preview) { if (!isLocked) setLocalJoined(next); return true; }
    return !!await send({ action: next ? 'join' : 'leave' });
  }

  async function addRecommendation(input: NominationInput): Promise<Game | null> {
    if (preview) {
      const game: Game = { ...input, id: crypto.randomUUID(), contributorId: PREVIEW_ID };
      setLocalCollection(previous => [...previous, game]);
      return game;
    }
    const result = await send({ action: 'nominate', nomination: input });
    const kind = mediaTypeOf(input);
    return result?.snapshot?.collection.filter(item => item.contributorId === result.snapshot!.me.id && mediaTypeOf(item) === kind && item.title === input.title).at(-1) ?? null;
  }

  async function removeNomination(id: string) {
    const index = collection.findIndex(game => game.id === id && game.contributorId === meId);
    if (index < 0 || isLocked) return;
    const game = collection[index];
    if (!preview && !await send({ action: 'remove', nominationId: id })) return;
    setRemovedNominations(previous => [...previous, { game, index }]);
    if (preview) setLocalCollection(previous => previous.filter(item => item.id !== id));
    setSelectedId(collection.find(item => item.id !== id && mediaTypeOf(item) === mediaType)?.id || '');
    setMessage(`${game.title} was removed. You can undo this below.`);
  }

  async function undoRemoval(): Promise<boolean> {
    const removed = removedNominations.at(-1);
    if (!removed || isLocked) return false;
    const kind = mediaTypeOf(removed.game);
    const unit = collection.filter(item => mediaTypeOf(item) === kind);
    if (unit.some(game => game.contributorId === meId && game.title.trim().toLocaleLowerCase() === removed.game.title.trim().toLocaleLowerCase())) {
      setMessage(`${removed.game.title} is already on your shelf. The original recommendation is still kept for Undo.`);
      return false;
    }
    if (unit.filter(game => game.contributorId === meId).length >= nominationLimit) {
      setMessage(`Your ${nominationLimit === 3 ? 'three' : nominationLimit} ${kind === 'game' ? 'nomination' : 'recommendation'} slots are full. Remove a ${kind === 'music' ? 'album' : kind} before restoring this recommendation.`);
      return false;
    }
    let restoredId = removed.game.id;
    if (preview) {
      setLocalCollection(previous => {
        if (previous.some(game => game.id === removed.game.id)) return previous;
        const restored = [...previous]; restored.splice(Math.min(removed.index, restored.length), 0, removed.game); return restored;
      });
    } else {
      const { id: _id, contributorId: _contributor, ...input } = removed.game;
      const saved = await addRecommendation(input);
      if (!saved) return false;
      restoredId = saved.id;
    }
    setRemovedNominations(previous => previous.slice(0, -1));
    setSelectedId(restoredId);
    setMediaType(kind);
    setMessage(`${removed.game.title} is back on the shelf.`);
    return true;
  }

  async function runDraw(): Promise<boolean> {
    if (preview) {
      try {
        setLocalAssignments(generateAssignments(activeMembers, games)); setLocalRevealed(false);
        setMessage('');
        return true;
      } catch (error) { setMessage(error instanceof Error ? error.message : 'The draw could not be completed. Check the nominations.'); return false; }
    }
    const result = await send({ action: 'draw' });
    if (result) setMessage(result.snapshot?.round?.revealed ? 'The draw is saved.' : 'The draw is saved. Assignments stay hidden until the reveal time.');
    return !!result;
  }

  /** Preview only: shared draws are permanent once saved. */
  function resetDraw() {
    if (!preview) return;
    setLocalAssignments([]); setLocalRevealed(false); setLocalProgress('Not started');
    setMessage('Demo draw reset. Your games and playthrough notes are still saved.');
  }

  function reveal() {
    if (preview) { setLocalRevealed(true); return; }
    const id = snapshot?.assignment?.id;
    if (!id) return;
    setUnwrapped(previous => ({ ...previous, [id]: true }));
    try { localStorage.setItem(unwrappedKey(id), '1'); } catch { /* Session only. */ }
  }

  async function setProgress(next: string) {
    if (preview) { setLocalProgress(next); return; }
    if (await send({ action: 'progress', progress: next as never })) setMessage('Your progress was saved.');
  }

  async function addNote(body: string): Promise<boolean> {
    if (preview) { setReflections(previous => [...previous, body]); return true; }
    return !!await send({ action: 'note', body });
  }

  async function createInvitation(): Promise<string | null> {
    return (await send({ action: 'invite' }))?.invitationUrl ?? null;
  }

  async function revokeInvitation(invitationId: string): Promise<boolean> {
    return !!await send({ action: 'revoke-invitation', invitationId });
  }

  async function openRound(input: { month: string; submissionDeadline: string; revealAt: string }): Promise<boolean> {
    const result = await send({ action: 'open-round', ...input });
    if (result) { setRemovedNominations([]); setMessage(`${result.snapshot?.round?.title ?? 'The new round'} is open for nominations.`); }
    return !!result;
  }

  function clearDraft() { setDraft(emptyDraft(mediaType)); }

  function changeMediaType(next: MediaType) {
    setMediaType(next);
    setSelectedId(collection.find(item => mediaTypeOf(item) === next)?.id || '');
  }

  function changeView(next: '3d' | '2d') {
    setView(next);
    try { localStorage.setItem('game-shelf-view', next); } catch { /* Session preference still applies. */ }
  }

  return { mode, preview, busy, snapshot, refresh, meId, isOrganizer, round, roundName, roundTitle, drawState, revealPending, nominationLimit, labels,
    inspectedId, setInspectedId, boxFace, setBoxFace, travelling, setTravelling, scenePresentation, setScenePresentation, collection, addRecommendation,
    mediaType, changeMediaType, draft, setDraft, clearDraft, removedNominations, removeNomination, undoRemoval, user, members, games, selectedId, setSelectedId,
    view, joined, setJoined, myAssignment, runDraw, resetDraw, revealed, reveal, progress, setProgress, notes, addNote,
    createInvitation, revokeInvitation, openRound, showForm, setShowForm, message, setMessage, ready, webgl, reducedMotion, activeMembers, isLocked, changeView };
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
