import { MEDIA_TYPES, type MediaType } from './media';

/**
 * The intro walkthrough a new member sees on first entering the club: a short, guided
 * setup that walks them through the room and does each step for real as they go.
 *
 * Steps that happen in a different place in the room name that place's route ('/room' meaning
 * your own room's address); the tour
 * walks there. Panels (Draws, Members) open over the room through `openPanel`.
 */
export const INTRO_STEPS = [
  { id: 'welcome', place: null },
  { id: 'room', place: '/room' },
  { id: 'shelf', place: '/room' },
  { id: 'draw', place: '/room' },
  { id: 'customise', place: '/room' },
  { id: 'friends', place: '/collection' },
  { id: 'done', place: null },
] as const satisfies readonly { id: string; place: `/${string}` | null }[];

export type IntroStepId = typeof INTRO_STEPS[number]['id'];
export const INTRO_STEP_COUNT = INTRO_STEPS.length;

export type IntroFacts = {
  /** Items on each of the member's own shelves. */
  sizes: Record<MediaType, number>;
  /** Items a shelf needs before its owner can join that shelf's draw. */
  minimum: number;
  /** Media types whose current draw the member has joined. */
  joined: MediaType[];
  /** Media types whose draw is open for joining right now. */
  open: MediaType[];
  /** The member has saved a room design of their own. */
  customised: boolean;
};

/** Shelves that hold enough to join their draw. */
export const readyShelves = (facts: Pick<IntroFacts, 'sizes' | 'minimum'>) => MEDIA_TYPES.filter(type => facts.sizes[type] >= facts.minimum);

/** Whether the member has already done what a step asks; steps with nothing to do count as done. */
export function introStepDone(id: IntroStepId, facts: IntroFacts): boolean {
  switch (id) {
    case 'shelf': return readyShelves(facts).length > 0;
    case 'draw': return facts.joined.length > 0;
    case 'customise': return facts.customised;
    default: return true;
  }
}

/** The draw step's situation: fill a shelf first, join one, already in, or nothing open to join. */
export function drawStepState(facts: IntroFacts): 'in' | 'can-join' | 'fill-first' | 'none-open' {
  if (facts.joined.length) return 'in';
  if (!facts.open.length) return 'none-open';
  return readyShelves(facts).some(type => facts.open.includes(type)) ? 'can-join' : 'fill-first';
}

/** A saved step index from storage, or the start. */
export function parseIntroStep(value: unknown): number {
  const step = typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(step) && step >= 0 && step < INTRO_STEP_COUNT ? step : 0;
}

/** sessionStorage key for the step a member is on, so a reload resumes the tour. */
export const introStepKey = (memberId: string) => `game-shelf-intro-step:${memberId}`;
