/**
 * Where the card of the interface guide stands, so it never hides the control a step
 * explains. Plain geometry without DOM, tested in Node; `ui/guide-card.ts` measures and applies it.
 *
 * The card's home is the bottom centre of the city (the window's CSS), moved sideways out of the way of the compass
 * and the map. It leaves home when it covers the control of the step there (small windows: the button "Ask your
 * agent" of the building card, the compass on a phone), or the compass and the map themselves because the city is too
 * narrow to pass them. Then it goes
 *
 *   - to the top of the city (below the filter bar of a lens where it cannot pass it), or
 *   - up from home just far enough to stand above the compass and the map ("raised"),
 *
 * whichever covers least: of the control first, then of the compass, the map and the filter bar (`keep`), then of the
 * building card (`soft`: it may be covered, but it is what the guide talks about). At equal cost home wins, then the
 * top. When no place leaves the control free, the card takes the one that covers least of it (where a large control
 * such as the building card is only touched at its edge, the ring runs under the card); a control wholly under the
 * card is then named in the card's note (`GuideCard`), instead of silently showing no ring.
 *
 * The card holds a place as long as it fits, so the guide's clock (four times a second) never makes it jump back and
 * forth. A new step starts again from home: the card moves when the user moved on, or when the window changed so that
 * its place no longer fits.
 */

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export type GuidePlace = "bottom" | "top" | "raised";

export interface GuidePlaceInput {
  /** The card where the window's CSS puts it (bottom centre of the city), before any move. */
  home: Box;
  /** The city: the card stays inside it. */
  within: Box;
  /** The control of the step (null: none, or the whole city, which no place can leave free). */
  target: Box | null;
  /** What the card keeps clear of, wherever it stands: compass and map, the filter bar (visible ones only). */
  keep: Box[];
  /** What it rather does not cover when it moves: the building card. */
  soft?: Box[];
  /** The place it has now; null for a new step (it starts again from home). */
  current: GuidePlace | null;
}

export interface GuidePlacement {
  place: GuidePlace;
  /** Moved this far to the right (px). */
  dx: number;
  /** Moved this far up (px). */
  dy: number;
  /** How much of the control (with the ring around it) the card covers there: 0 none, 1 all. */
  cover: number;
}

/** The ring lies this far around its control (border, shadow and its pulse): the card keeps clear of all of it. */
export const RING_MARGIN = 8;
/** Distance of the card from the top of the city, from the filter bar and from the map when it stands next to them. */
export const GAP = 10;
/** Covering the compass, the map or the filter bar weighs like covering this much of the control. */
const KEEP_WEIGHT = 0.5;
/** Covering the building card when away from home weighs like covering this much of the control. */
const SOFT_WEIGHT = 0.2;
/**
 * The card may touch what it keeps clear of this much (a share of that box) without counting as standing on it: at its
 * home beside the map it overlaps the empty corner of the box by a few pixels where the city is narrow.
 */
const TOUCH = 0.15;
/** At equal cover home wins. */
const AWAY = 0.01;

/**
 * How far the card moves to the right so it does not cover `obstacle` (0 when they do not meet), at most as far as the
 * right edge of `within` allows (minus a margin).
 */
export function clearShift(card: Box, obstacle: Box, within: Box, margin = 8): number {
  if (!meets(card, obstacle)) return 0;
  const wanted = obstacle.right + margin - card.left;
  return Math.max(0, Math.min(wanted, within.right - margin - card.right));
}

/** The place of the card for the control `target` (see the head of this module). */
export function guidePlace(input: GuidePlaceInput): GuidePlacement {
  const { home, within, target, keep, current } = input;
  const soft = input.soft ?? [];
  const ring = target ? grow(target, RING_MARGIN) : null;
  const candidates: (GuidePlacement & { box: Box })[] = [];
  const add = (place: GuidePlace, dy: number) => {
    let box = move(home, 0, -dy);
    // Away from home only upwards, and not out of the city.
    if (place !== "bottom" && (dy <= 0 || box.top < within.top + GAP - 0.5)) return;
    let dx = 0;
    for (const k of keep) {
      const step = clearShift(box, k, within);
      dx += step;
      box = move(box, step, 0);
    }
    candidates.push({ place, dx, dy, box, cover: ring ? covered(box, ring) : 0 });
  };
  const middle = (within.top + within.bottom) / 2;
  const across = (k: Box) => k.left < home.right && k.right > home.left;
  add("bottom", 0);
  // The top of the city; where something it keeps clear of stands up there across its width, right below that too.
  const top = within.top + GAP;
  add("top", home.top - top);
  const below = Math.max(top, ...keep.filter((k) => k.bottom < middle && across(k)).map((k) => k.bottom + GAP));
  if (below > top) add("top", home.top - below);
  // Up from home until it stands above what it keeps clear of down there (the compass and the map).
  const above = Math.min(home.bottom, ...keep.filter((k) => k.top >= middle && across(k)).map((k) => k.top - GAP));
  if (above < home.bottom) add("raised", home.bottom - above);

  // Standing on the compass, the map or the filter bar counts against a place (also at home: a narrow city leaves no
  // room beside the map, and a phone shows the card at the top then).
  const blocks = (c: { box: Box }) => keep.some((k) => covered(c.box, k) > TOUCH);
  const crowds = (c: { place: GuidePlace; box: Box }) => c.place !== "bottom" && soft.some((k) => covered(c.box, k) > TOUCH);
  // It holds the place it has as long as that leaves the control and the rest free.
  const held = candidates.find((c) => c.place === current && c.cover === 0 && !blocks(c) && !crowds(c));
  if (held) return strip(held);
  let best = candidates[0]!;
  let bestScore = Infinity;
  for (const c of candidates) {
    const score = c.cover + (blocks(c) ? KEEP_WEIGHT : 0) + (crowds(c) ? SOFT_WEIGHT : 0) + (c.place !== "bottom" ? AWAY : 0);
    if (score < bestScore - 1e-9) {
      best = c;
      bestScore = score;
    }
  }
  return strip(best);
}

function strip(c: GuidePlacement): GuidePlacement {
  return { place: c.place, dx: c.dx, dy: c.dy, cover: c.cover };
}

function meets(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function move(b: Box, dx: number, dy: number): Box {
  return { left: b.left + dx, right: b.right + dx, top: b.top + dy, bottom: b.bottom + dy };
}

function grow(b: Box, by: number): Box {
  return { left: b.left - by, right: b.right + by, top: b.top - by, bottom: b.bottom + by };
}

/** The share of `of` that `card` covers. */
function covered(card: Box, of: Box): number {
  const w = Math.min(card.right, of.right) - Math.max(card.left, of.left);
  const h = Math.min(card.bottom, of.bottom) - Math.max(card.top, of.top);
  if (w <= 0 || h <= 0) return 0;
  const area = (of.right - of.left) * (of.bottom - of.top);
  return area > 0 ? (w * h) / area : 0;
}
