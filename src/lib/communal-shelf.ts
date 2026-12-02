import { canReceive, drawAssignments, normalizeTitle, type Game, type Member } from './club';
import type { MediaType } from './media';

/**
 * The communal shelf for one draw: an equal share of each participant's own shelf.
 *
 * Everyone contributes `perMember` items. Someone with fewer contributes all of
 * theirs, and the shortfall spills over, one item at a time, to participants who
 * still have spare items, so extra shares differ by at most one.
 */

/** Base share for a shelf of `size` items: everything, up to `perMember`. */
export const baseShare = (size: number, perMember: number) => Math.min(perMember, size);

/**
 * Shares for each participant, in `order` (the order the spill-over is handed out,
 * which callers shuffle). The total is min(perMember × participants, all items).
 */
export function fairShares(sizes: Readonly<Record<string, number>>, perMember: number, order: readonly string[]): Record<string, number> {
  if (!Number.isInteger(perMember) || perMember < 1) throw new Error('Each member’s share must be a whole number of one or more.');
  const shares: Record<string, number> = {};
  let shortfall = 0;
  for (const id of order) {
    shares[id] = baseShare(sizes[id] ?? 0, perMember);
    shortfall += perMember - shares[id];
  }
  while (shortfall > 0) {
    let given = false;
    for (const id of order) {
      if (shortfall === 0) break;
      if (shares[id] < (sizes[id] ?? 0)) { shares[id] += 1; shortfall -= 1; given = true; }
    }
    if (!given) break;
  }
  return shares;
}

/**
 * Whether `counts` is a fair split: everyone gives their base share, nobody gives
 * more than they have, the total is as large as it can be, and the spill-over is
 * even (nobody who could still give more has two fewer extras than someone else).
 * The database applies the same rule in game_shelf_private.replace_draw_picks.
 */
export function isFairSplit(sizes: Readonly<Record<string, number>>, counts: Readonly<Record<string, number>>, perMember: number): boolean {
  const ids = Object.keys(sizes);
  if (Object.keys(counts).some(id => !(id in sizes))) return false;
  let total = 0, available = 0, mostExtra = 0;
  for (const id of ids) {
    const size = sizes[id], count = counts[id] ?? 0, base = baseShare(size, perMember);
    if (!Number.isInteger(count) || count < base || count > size) return false;
    total += count; available += size; mostExtra = Math.max(mostExtra, count - base);
  }
  if (total !== Math.min(perMember * ids.length, available)) return false;
  return ids.every(id => {
    const count = counts[id] ?? 0;
    return count >= sizes[id] || count - baseShare(sizes[id], perMember) >= mostExtra - 1;
  });
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export type CommunalShelfInput = {
  participants: readonly Member[];
  /** Every item on the participants' own shelves of this media type; contributorId is the owner. */
  items: readonly Game[];
  perMember: number;
  mediaType?: MediaType;
  random?: () => number;
  consumedTitles?: Readonly<Record<string, ReadonlySet<string> | readonly string[]>>;
  /** Random samples to try before settling for one no complete draw can use. Default 50. */
  attempts?: number;
};

export type CommunalShelf = {
  picks: Game[];
  shares: Record<string, number>;
  /** A complete draw exists for these picks. Always false with fewer than two participants. */
  drawable: boolean;
};

function sample(input: CommunalShelfInput, random: () => number): Omit<CommunalShelf, 'drawable'> {
  const owned = new Map<string, Game[]>(input.participants.map(member => [member.id, []]));
  for (const item of input.items) owned.get(item.contributorId)?.push(item);
  const order = shuffled(input.participants.map(member => member.id), random);
  const sizes = Object.fromEntries(order.map(id => [id, owned.get(id)!.length]));
  const shares = fairShares(sizes, input.perMember, order);
  const used = new Set<string>();
  const picks: Game[] = [];
  // Members with the least choice pick first, so a duplicate title is never forced on someone giving everything.
  const pickingOrder = [...order].sort((a, b) => (sizes[a] - shares[a]) - (sizes[b] - shares[b]));
  for (const id of pickingOrder) {
    const candidates = shuffled(owned.get(id)!, random);
    // Titles another participant already put on the shelf go last, so they only fill a share.
    candidates.sort((a, b) => Number(used.has(normalizeTitle(a.title))) - Number(used.has(normalizeTitle(b.title))));
    for (const item of candidates.slice(0, shares[id])) { picks.push(item); used.add(normalizeTitle(item.title)); }
  }
  // The shelf shows picks in this order, so mix contributors rather than grouping them.
  return { picks: shuffled(picks, random), shares };
}

function canDraw(input: CommunalShelfInput, picks: Game[]): boolean {
  if (input.participants.length < 2) return false;
  try {
    drawAssignments([...input.participants], picks, { mediaType: input.mediaType, consumedTitles: input.consumedTitles, historyRounds: 0, repeatSearchLimit: 0 });
    return true;
  } catch { return false; }
}

/** A random communal shelf with fair shares, preferring one that a complete draw can use. */
export function selectCommunalShelf(input: CommunalShelfInput): CommunalShelf {
  const random = input.random ?? Math.random;
  const attempts = Math.max(1, input.attempts ?? 50);
  let last = sample(input, random);
  if (input.participants.length < 2) return { ...last, drawable: false };
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt) last = sample(input, random);
    if (canDraw(input, last.picks)) return { ...last, drawable: true };
  }
  return { ...last, drawable: false };
}

export type ReplacementInput = {
  recipient: Member;
  /** The contributor of the item being rejected; the replacement comes from them. */
  contributorId: string;
  mediaType: MediaType;
  /** This draw's communal shelf. shelfItemId links a pick to the shelf item it was copied from. */
  picks: readonly (Game & { shelfItemId?: string | null })[];
  /** Normalized titles currently assigned to anyone in this draw, including the rejected one. */
  assignedTitles: ReadonlySet<string>;
  /** The contributor's own shelf of this media type. */
  shelf: readonly Game[];
  /** Normalized titles the recipient has already consumed, including the rejected one. */
  consumed: ReadonlySet<string>;
  random?: () => number;
};

export type Replacement = { source: 'pick'; pickId: string } | { source: 'shelf'; itemId: string };

/**
 * Picks a replacement for an item the recipient has already consumed: another of the same
 * contributor's items on this communal shelf, otherwise one from the rest of their own shelf.
 * Returns null when the contributor has nothing else the recipient can receive.
 */
export function chooseReplacement(input: ReplacementInput): Replacement | null {
  const random = input.random ?? Math.random;
  const eligible = (item: Game) => item.contributorId === input.contributorId
    && !input.assignedTitles.has(normalizeTitle(item.title))
    && canReceive(input.recipient, item, input.mediaType, input.consumed);
  const fromPicks = shuffled(input.picks.filter(eligible), random)[0];
  if (fromPicks) return { source: 'pick', pickId: fromPicks.id };
  const onShelf = new Set(input.picks.flatMap(pick => pick.shelfItemId ? [pick.shelfItemId] : []));
  const pickedTitles = new Set(input.picks.filter(pick => pick.contributorId === input.contributorId).map(pick => normalizeTitle(pick.title)));
  const extra = shuffled(input.shelf.filter(item => !onShelf.has(item.id) && !pickedTitles.has(normalizeTitle(item.title)) && eligible(item)), random)[0];
  return extra ? { source: 'shelf', itemId: extra.id } : null;
}
