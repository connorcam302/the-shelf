import { assignPairedItems, canReceive, choosePairing, normalizeTitle, type Game, type Member, type PairingResult, type PastPairing } from './club';
import type { MediaType } from './media';

/**
 * The communal shelf for one draw: an equal share of each participant's own shelf, chosen after
 * the draw's pairing so that every recipient's contributor offers something they can receive.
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
  /** Pairings from the club's recent draws of this media type, avoided as in drawAssignments. */
  recentPairings?: PastPairing[];
  /** Earlier rounds whose pairings count as recent. Defaults to DEFAULT_PAIRING_HISTORY_ROUNDS. */
  historyRounds?: number;
};

export type CommunalShelf = {
  picks: Game[];
  shares: Record<string, number>;
  /** A complete draw exists for these picks. Always false with fewer than two participants. */
  drawable: boolean;
  /**
   * The recipient→contributor pairing the picks were chosen for, or null when none exists.
   * Secret until the reveal: never store it where members can read it or send it to a browser.
   */
  pairing: PairingResult | null;
  /** Why no draw is possible, when it isn't (the draw's own explanation). */
  problem?: string;
};

/**
 * Reserved items for a pairing: one per contributor that their paired recipient can receive, with
 * distinct titles. Prefers titles nobody else could put on the shelf, then titles that aren't on it
 * already because someone gives their whole shelf, so the reserve rarely forces a duplicate title.
 */
function reserveItems(input: CommunalShelfInput, pairing: PairingResult, items: readonly Game[], shares: Readonly<Record<string, number>>,
  sizes: Readonly<Record<string, number>>, random: () => number): Map<string, Game> {
  const owners = new Map<string, Set<string>>();
  for (const item of items) {
    const title = normalizeTitle(item.title);
    if (!owners.has(title)) owners.set(title, new Set());
    owners.get(title)!.add(item.contributorId);
  }
  const forced = new Map<string, Set<string>>(); // title → participants who give all their items
  for (const item of items) {
    if (shares[item.contributorId] < sizes[item.contributorId]) continue;
    const title = normalizeTitle(item.title);
    if (!forced.has(title)) forced.set(title, new Set());
    forced.get(title)!.add(item.contributorId);
  }
  const onlyFrom = (title: string, contributorId: string, among: Map<string, Set<string>>) =>
    [...(among.get(title) ?? [])].every(owner => owner === contributorId);
  const tiers: ((item: Game) => boolean)[] = [
    item => onlyFrom(normalizeTitle(item.title), item.contributorId, owners),
    item => onlyFrom(normalizeTitle(item.title), item.contributorId, forced),
  ];
  const options = { mediaType: input.mediaType, consumedTitles: input.consumedTitles, random };
  const members = [...input.participants];
  for (const tier of tiers) {
    const assignments = assignPairedItems(members, items.filter(tier), pairing.pairings, options);
    if (assignments) return new Map(assignments.map(({ contributorId, gameId }) => [contributorId, items.find(item => item.id === gameId)!]));
  }
  return new Map(pairing.pairings.map(({ contributorId, itemId }) => [contributorId, items.find(item => item.id === itemId)!]));
}

/**
 * A random communal shelf with fair shares, chosen for a pairing picked first.
 *
 * 1. choosePairing() decides who gets whose media: a pairing that repeats as few recent pairings
 *    as possible, where every contributor has something their recipient can receive.
 * 2. The shelf is an equal share of each participant's own shelf (fairShares), random, avoiding
 *    duplicate titles, with each contributor's share including an item their recipient can
 *    receive and no reserved title shared by two recipients. So a complete draw always exists.
 *
 * The draw itself (drawAssignments) later chooses a pairing again from these picks, as good as this
 * one, and gives each recipient a random receivable item from their contributor's picks.
 */
export function selectCommunalShelf(input: CommunalShelfInput): CommunalShelf {
  const random = input.random ?? Math.random;
  const ids = new Set(input.participants.map(member => member.id));
  const items = input.items.filter(item => ids.has(item.contributorId));
  const owned = new Map<string, Game[]>(input.participants.map(member => [member.id, []]));
  for (const item of items) owned.get(item.contributorId)!.push(item);
  const order = shuffled(input.participants.map(member => member.id), random);
  const sizes = Object.fromEntries(order.map(id => [id, owned.get(id)!.length]));
  const shares = fairShares(sizes, input.perMember, order);

  let pairing: PairingResult | null = null;
  let problem: string | undefined;
  if (input.participants.length >= 2) {
    try {
      pairing = choosePairing([...input.participants], [...items], { mediaType: input.mediaType, consumedTitles: input.consumedTitles,
        recentPairings: input.recentPairings, historyRounds: input.historyRounds, random });
    } catch (error) { problem = error instanceof Error ? error.message : String(error); }
  }
  const reserved = pairing ? reserveItems(input, pairing, items, shares, sizes, random) : new Map<string, Game>();
  if (pairing) pairing = { ...pairing, pairings: pairing.pairings.map(pair => ({ ...pair, itemId: reserved.get(pair.contributorId)!.id })) };

  const used = new Set([...reserved.values()].map(item => normalizeTitle(item.title)));
  const picks: Game[] = [];
  // Members with the least choice pick first, so a duplicate title is never forced on someone giving everything.
  const pickingOrder = [...order].sort((a, b) => (sizes[a] - shares[a]) - (sizes[b] - shares[b]));
  for (const id of pickingOrder) {
    const own = reserved.get(id);
    if (own) picks.push(own);
    const candidates = shuffled(owned.get(id)!.filter(item => item !== own), random);
    // Titles another participant already put on the shelf go last, so they only fill a share.
    candidates.sort((a, b) => Number(used.has(normalizeTitle(a.title))) - Number(used.has(normalizeTitle(b.title))));
    for (const item of candidates.slice(0, shares[id] - (own ? 1 : 0))) { picks.push(item); used.add(normalizeTitle(item.title)); }
  }
  return { picks, shares, drawable: !!pairing, pairing, ...(problem ? { problem } : {}) };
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
