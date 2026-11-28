'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { demoGames, demoMembers, upgradeDemoGames, DEMO_SEED_VERSION, type Game, type Assignment } from '@/lib/club';
import type { ShelfProps } from './shelf-scene';
import type { GameSearchResult } from '@/lib/igdb-types';
import { clubStorageKey, type AuthUser } from '@/lib/auth/user';
import { COLLECTION_SEED_VERSION, mediaTypeOf, upgradeMediaCollection, type MediaType } from '@/lib/media';

export type RecommendationDraft = { title: string; creator: string; catalogGame: GameSearchResult | null; platforms: string[]; hours: string; note: string; coverFile: File | null };
const emptyDraft = (type: MediaType = 'game'): RecommendationDraft => ({ title: '', creator: '', catalogGame: null, platforms: ['PC'], hours: type === 'game' ? '10' : type === 'film' ? '120' : '45', note: '', coverFile: null });
type RemovedNomination = { game: Game; index: number };

type SavedState = { collectionSeedVersion?: number; removedNominations?: RemovedNomination[]; seedVersion?: number; games: Game[]; joined: boolean; assignments: Assignment[]; revealed: boolean; progress: string; reflections: string[] };

function useClubState(user: AuthUser | null) {
  const storageKey = clubStorageKey(user?.id);
  const members = demoMembers.map(member => member.id === 'you' && user ? { ...member, name: user.name, initials: user.initials } : member);
  const [collection, setCollection] = useState<Game[]>(() => upgradeMediaCollection(demoGames));
  const games = useMemo(() => collection.filter(item => mediaTypeOf(item) === 'game'), [collection]);
  const [mediaType, setMediaType] = useState<MediaType>('game');
  const [drafts, setDrafts] = useState<Partial<Record<MediaType, RecommendationDraft>>>({});
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [boxFace, setBoxFace] = useState<'front' | 'back'>('back');
  const [travelling, setTravelling] = useState(false);
  const [scenePresentation, setScenePresentation] = useState<ShelfProps | null>(null);
  const [selectedId, setSelectedId] = useState(demoGames[0].id);
  const [view, setView] = useState<'3d' | '2d'>('2d');
  const [joined, setJoined] = useState(false);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [progress, setProgress] = useState('Not started');
  const [reflections, setReflections] = useState<string[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [message, setMessage] = useState('');
  const draft = drafts[mediaType] ?? emptyDraft(mediaType);
  const setDraft = (update: React.SetStateAction<RecommendationDraft>) => setDrafts(previous => ({ ...previous, [mediaType]: typeof update === 'function' ? update(previous[mediaType] ?? emptyDraft(mediaType)) : update }));
  const [removedNominations, setRemovedNominations] = useState<RemovedNomination[]>([]);
  const [ready, setReady] = useState(false);
  const [webgl, setWebgl] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const activeMembers = members.filter(m => m.id !== 'you' || joined);
  const isLocked = assignments.length > 0;


  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const state = JSON.parse(saved) as SavedState;
        if (Array.isArray(state.games) && state.games.length && state.games.every(g => typeof g.id === 'string' && typeof g.title === 'string' && Array.isArray(g.platforms))) {
          setCollection(upgradeMediaCollection(upgradeDemoGames(state.games, state.seedVersion), state.collectionSeedVersion)); setSelectedId(state.games[0].id); setJoined(Boolean(state.joined));
          setRemovedNominations(Array.isArray(state.removedNominations) ? state.removedNominations.filter(item => item.game?.contributorId === 'you' && typeof item.game.id === 'string' && Array.isArray(item.game.platforms)) : []);
          setAssignments(Array.isArray(state.assignments) ? state.assignments : []);
          setRevealed(Boolean(state.revealed)); setProgress(state.progress || 'Not started');
          setReflections(Array.isArray(state.reflections) ? state.reflections : []);
        }
      }
      const canvas = document.createElement('canvas');
      const supported = !!canvas.getContext('webgl2');
      setWebgl(supported);
      const savedView = localStorage.getItem('game-shelf-view');
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setReducedMotion(reduced);
      setView(supported && !reduced && (savedView === '3d' || !savedView) ? '3d' : '2d');
    } catch { setMessage('Browser storage is unavailable. You can still explore this session.'); }
    setReady(true);
  }, [storageKey]);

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
    if (!ready) return;
    try { localStorage.setItem(storageKey, JSON.stringify({ seedVersion: DEMO_SEED_VERSION, collectionSeedVersion: COLLECTION_SEED_VERSION, games: collection, joined, assignments, revealed, progress, reflections, removedNominations })); }
    catch { setMessage('Your browser storage is full. These changes are available for this session only.'); }
  }, [collection, joined, assignments, revealed, progress, reflections, removedNominations, ready, storageKey]);

  function removeNomination(id: string) {
    const index = collection.findIndex(game => game.id === id && game.contributorId === 'you');
    if (index < 0 || isLocked) return;
    const game = collection[index];
    setRemovedNominations(previous => [...previous, { game, index }]);
    setCollection(previous => previous.filter(item => item.id !== id));
    setSelectedId(collection.find(item => item.id !== id && mediaTypeOf(item) === mediaType)?.id || '');
    setMessage(`${game.title} was removed. You can undo this below.`);
  }

  function undoRemoval() {
    const removed = removedNominations.at(-1);
    if (!removed || isLocked) return false;
    const kind = mediaTypeOf(removed.game);
    const unit = collection.filter(item => mediaTypeOf(item) === kind);
    if (unit.some(game => game.contributorId === 'you' && game.title.trim().toLocaleLowerCase() === removed.game.title.trim().toLocaleLowerCase())) {
      setMessage(`${removed.game.title} is already on your shelf. The original recommendation is still kept for Undo.`);
      return false;
    }
    if (unit.filter(game => game.contributorId === 'you').length >= 3) {
      setMessage(`Your three ${kind === 'game' ? 'nomination' : 'recommendation'} slots are full. Remove a ${kind === 'music' ? 'album' : kind} before restoring this recommendation.`);
      return false;
    }
    setCollection(previous => {
      if (previous.some(game => game.id === removed.game.id)) return previous;
      const restored = [...previous]; restored.splice(Math.min(removed.index, restored.length), 0, removed.game); return restored;
    });
    setRemovedNominations(previous => previous.slice(0, -1));
    setSelectedId(removed.game.id);
    setMediaType(kind);
    setMessage(`${removed.game.title} is back on the shelf.`);
    return true;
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

  return { inspectedId, setInspectedId, boxFace, setBoxFace, travelling, setTravelling, scenePresentation, setScenePresentation, collection, setCollection, mediaType, changeMediaType, draft, setDraft, clearDraft, removedNominations, removeNomination, undoRemoval, user, members, games, selectedId, setSelectedId, view, joined, setJoined, assignments, setAssignments, revealed, setRevealed, progress, setProgress, reflections, setReflections, showForm, setShowForm, message, setMessage, ready, webgl, reducedMotion, activeMembers, isLocked, changeView };
}

const ClubContext = createContext<ReturnType<typeof useClubState> | null>(null);

export function ClubProvider({ children, user }: { children: ReactNode; user: AuthUser | null }) {
  const state = useClubState(user);
  return <ClubContext.Provider value={state}>{children}</ClubContext.Provider>;
}

export function useClub() {
  const club = useContext(ClubContext);
  if (!club) throw new Error('Club components must be rendered inside ClubProvider.');
  return club;
}
