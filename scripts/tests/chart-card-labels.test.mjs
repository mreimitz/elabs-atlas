/**
 * DG-554: where the labels under a key-figure card's track sit (src/chart/chart-card-labels.mjs).
 * A zone label is written whole and inside the track, or not at all; labels never run into each
 * other; the zone holding the value is always labelled; the narrowest zones lose theirs first.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  TRACK_LABEL_GAP,
  clampLabel,
  placeZoneLabels,
} from "../../src/chart/chart-card-labels.mjs";

const zonesOf = (cuts, holder) =>
  cuts.slice(0, -1).map((from, index) => ({
    from,
    to: cuts[index + 1],
    holds: index === holder,
  }));

/** Every written label inside the track, in order, at least the gap apart. */
function assertReadable(zones, sizes, width, placed) {
  const shown = placed
    .map((place, index) => ({ ...place, index, size: sizes[index] }))
    .filter((place) => place.shown);
  for (const place of shown) {
    assert.ok(
      place.left >= -0.5,
      `label ${place.index} starts inside the track`,
    );
    assert.ok(
      place.left + place.size <= width + 0.5,
      `label ${place.index} ends inside the track (${place.left} + ${place.size} > ${width})`,
    );
  }
  for (let at = 1; at < shown.length; at += 1)
    assert.ok(
      shown[at].left >=
        shown[at - 1].left + shown[at - 1].size + TRACK_LABEL_GAP - 0.5,
      `labels ${shown[at - 1].index} and ${shown[at].index} keep apart`,
    );
}

test("clampLabel keeps a label inside the track", () => {
  assert.equal(clampLabel(-20, 50, 240), 0);
  assert.equal(clampLabel(215, 50, 240), 190);
  assert.equal(clampLabel(100, 50, 240), 100);
  // A label wider than the track starts at its start.
  assert.equal(clampLabel(30, 300, 240), 0);
});

test("on a wide track every zone is labelled, centred under its zone", () => {
  const zones = zonesOf([0, 0.4, 0.7, 1], 1);
  const sizes = [53, 38, 50];
  const placed = placeZoneLabels(zones, sizes, 480);
  assert.deepEqual(
    placed.map((place) => place.shown),
    [true, true, true],
  );
  assert.equal(placed[0].left, 0.2 * 480 - 53 / 2);
  assert.equal(placed[1].left, 0.55 * 480 - 38 / 2);
  assertReadable(zones, sizes, 480, placed);
});

test("a narrow zone at the track's end keeps its whole label inside the track", () => {
  // The value sits in the last, narrow zone: its label is wider than the zone.
  const zones = zonesOf([0, 0.85, 0.93, 1], 2);
  const sizes = [53, 38, 50];
  for (const width of [208, 288, 448]) {
    const placed = placeZoneLabels(zones, sizes, width);
    assert.equal(
      placed[2].shown,
      true,
      `the value's zone is labelled at ${width}`,
    );
    assertReadable(zones, sizes, width, placed);
  }
});

test("labels that would run into each other are pushed apart, not dropped, when they fit", () => {
  const zones = zonesOf([0, 0.45, 0.55, 1], 0);
  const sizes = [50, 38, 50];
  const placed = placeZoneLabels(zones, sizes, 288);
  assert.deepEqual(
    placed.map((place) => place.shown),
    [true, true, true],
  );
  assertReadable(zones, sizes, 288, placed);
});

test("when not all fit, the narrowest zone loses its label, never the value's zone", () => {
  const sizes = [60, 60, 60];
  const width = 170;
  const free = placeZoneLabels(zonesOf([0, 0.4, 0.6, 1], 0), sizes, width);
  assert.deepEqual(
    free.map((place) => place.shown),
    [true, false, true],
  );
  assertReadable(zonesOf([0, 0.4, 0.6, 1], 0), sizes, width, free);
  const held = placeZoneLabels(zonesOf([0, 0.4, 0.6, 1], 1), sizes, width);
  assert.equal(held[1].shown, true);
  assert.equal(held.filter((place) => place.shown).length, 2);
  assertReadable(zonesOf([0, 0.4, 0.6, 1], 1), sizes, width, held);
});

test("a track too short for the value's own label still writes it, from the start", () => {
  const zones = zonesOf([0, 0.5, 1], 1);
  const placed = placeZoneLabels(zones, [80, 80], 60);
  assert.deepEqual(placed, [
    { shown: false, left: 0 },
    { shown: true, left: 0 },
  ]);
});

test("across widths and zone splits, written labels stay whole, apart and inside", () => {
  const splits = [
    [0, 0.33, 0.66, 1],
    [0, 0.1, 0.2, 1],
    [0, 0.8, 0.9, 1],
    [0, 0.05, 0.95, 1],
    [0, 0.25, 0.5, 0.75, 1],
  ];
  for (const cuts of splits)
    for (let holder = 0; holder < cuts.length - 1; holder += 1)
      for (let width = 160; width <= 520; width += 40) {
        const zones = zonesOf(cuts, holder);
        const sizes = zones.map((_, index) => [50, 38, 53, 48][index % 4]);
        const placed = placeZoneLabels(zones, sizes, width);
        assert.equal(placed[holder].shown, true);
        assertReadable(zones, sizes, width, placed);
      }
});
