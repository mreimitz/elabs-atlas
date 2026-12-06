/**
 * DG-554: where the drawn labels under a key-figure card's track sit. Pure and React free, so
 * the rule is tested without a browser (scripts/tests/chart-card-labels.test.mjs); the
 * component (`Track` in chart-card-forms.tsx) measures the labels and the track and draws
 * what this returns.
 *
 * A label is never cut short: it is written whole, or not at all.
 * - Each zone label is centred under its zone and kept inside the track.
 * - Labels that would run into each other are pushed apart, in the zones' order, with a gap
 *   between; a label stays its zone's label only while it covers the zone's centre or its own
 *   centre lies inside the zone.
 * - As many labels are written as fit that way. The zone that holds the value is always
 *   labelled; when not all fit, the labels of the narrowest zones are the ones dropped. The
 *   card's text alternative names every zone, so a dropped label loses nothing.
 */

/** The least space, in pixels, between two labels. */
export const TRACK_LABEL_GAP = 8;

/** Measured widths are fractional: a rounding error never drops a label. */
const EPSILON = 0.5;

/**
 * Keeps a label of `size` pixels, wanted at `start`, inside a track of `width` pixels.
 * @param {number} start
 * @param {number} size
 * @param {number} width
 */
export function clampLabel(start, size, width) {
  return Math.min(Math.max(start, 0), Math.max(0, width - size));
}

/**
 * Places the labels of `shown` (zone indexes, low to high) or returns null when they do not
 * all fit as their zones' labels.
 * @param {{ from: number; to: number }[]} zones
 * @param {number[]} sizes
 * @param {number} width
 * @param {number} gap
 * @param {number[]} shown
 */
function arrange(zones, sizes, width, gap, shown) {
  const lefts = shown.map((index) => {
    const centre = ((zones[index].from + zones[index].to) / 2) * width;
    return clampLabel(centre - sizes[index] / 2, sizes[index], width);
  });
  // Push to the right past each label before, then back to the left inside the track.
  for (let at = 1; at < shown.length; at += 1)
    lefts[at] = Math.max(lefts[at], lefts[at - 1] + sizes[shown[at - 1]] + gap);
  for (let at = shown.length - 1; at >= 0; at -= 1) {
    const limit =
      at === shown.length - 1
        ? width - sizes[shown[at]]
        : lefts[at + 1] - gap - sizes[shown[at]];
    lefts[at] = Math.min(lefts[at], limit);
  }
  const fits = shown.every((index, at) => {
    const left = lefts[at];
    const size = sizes[index];
    const start = zones[index].from * width;
    const end = zones[index].to * width;
    const centre = (start + end) / 2;
    const middle = left + size / 2;
    const covers = left <= centre + EPSILON && left + size >= centre - EPSILON;
    const inside = middle >= start - EPSILON && middle <= end + EPSILON;
    return (
      left >= -EPSILON && left + size <= width + EPSILON && (covers || inside)
    );
  });
  return fits ? lefts : null;
}

/**
 * @param {{ from: number; to: number; holds: boolean }[]} zones 0 to 1 along the track, low
 *   to high
 * @param {number[]} sizes the width of each zone's label, in pixels
 * @param {number} width the width of the track, in pixels
 * @param {number} [gap]
 * @returns {{ shown: boolean; left: number }[]} per zone, in the zones' order
 */
export function placeZoneLabels(zones, sizes, width, gap = TRACK_LABEL_GAP) {
  const all = zones.map((_, index) => index);
  const holder = zones.findIndex((zone) => zone.holds);
  const span = (index) => zones[index].to - zones[index].from;
  // Every choice of labels to write, the most labels first, then the widest zones.
  const choices = [];
  for (let mask = 0; mask < 1 << all.length; mask += 1) {
    const shown = all.filter((index) => mask & (1 << index));
    if (holder >= 0 && !shown.includes(holder)) continue;
    choices.push(shown);
  }
  const breadth = (shown) => shown.reduce((sum, index) => sum + span(index), 0);
  choices.sort((a, b) => b.length - a.length || breadth(b) - breadth(a));
  for (const shown of choices) {
    const lefts = arrange(zones, sizes, width, gap, shown);
    if (!lefts) continue;
    const result = zones.map(() => ({ shown: false, left: 0 }));
    shown.forEach((index, at) => {
      result[index] = { shown: true, left: lefts[at] };
    });
    return result;
  }
  // Only on a track too short for the value's own zone label: it is written all the same,
  // from the track's start.
  return zones.map((_, index) => ({
    shown: index === holder,
    left:
      index === holder
        ? clampLabel(
            ((zones[index].from + zones[index].to) / 2) * width -
              sizes[index] / 2,
            sizes[index],
            width,
          )
        : 0,
  }));
}
