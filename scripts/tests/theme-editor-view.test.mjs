/**
 * DG-608 (C3 to C6, K2): the design system editor's view model (src/design/theme-editor-view.ts)
 * on the Design prototype's fixtures (base, corporate, and the event theme over corporate).
 *
 * - Search finds a role by name, hint, key or value (with or without "#"); an empty query finds
 *   every row.
 * - Changes (C4): a changed role says what it was (naming the other scheme when only that one
 *   changed); one put back to the published value, and one
 *   neither layer sets (inherited), is no change; removing an override that changes the colour
 *   is one; a theme not published yet marks nothing. "Only changed" counts exactly these.
 * - Picker suggestions (C5): the system's own values first, then the base's, never twice.
 * - Picker contrast (C5): on five ink and ground pairs, the ratio and verdict the picker shows
 *   (`contrastVerdict`, through `ContrastChip`) are the Colours page's (`coloursPart`'s pairs).
 * - Sample pictures (C6): each of the 2 schemes x 3 versions, plus Side by side, picks its
 *   pictures; a Draft address names the saved head, so a newer head is a new address.
 * - Coalescing (K2): five quick saves draw at most twice, the first and the last.
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { coloursPart } from "../../server/managed/design-system-colours-type.mjs";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const view = await server.ssrLoadModule("/src/design/theme-editor-view.ts");
const { ROLES, THEMES } = await server.ssrLoadModule(
  "/src/design/design-fixtures.ts",
);
const { contrastVerdict } = await server.ssrLoadModule(
  "/src/design/design-model.ts",
);

const withEvent = (values) =>
  THEMES.map((layer) =>
    layer.name === "event" ? { ...layer, values } : layer,
  );
const event = THEMES.find((layer) => layer.name === "event");

test("search finds a role by name, hint, key or value", () => {
  const accent = ROLES.find((role) => role.id === "brand.accent");
  const words = view.roleWords(accent, ["#7B2D8E", "#B784C6"]);
  assert.equal(view.matchesQuery("", words), true);
  assert.equal(view.matchesQuery("  ", words), true);
  assert.equal(view.matchesQuery("ACCENT", words), true);
  assert.equal(view.matchesQuery(accent.hint.slice(0, 6), words), true);
  assert.equal(view.matchesQuery("brand.acc", words), true);
  assert.equal(view.matchesQuery("#7b2d", words), true);
  assert.equal(view.matchesQuery("b784c6", words), true);
  assert.equal(view.matchesQuery("#123456", words), false);
  // A font row's words may hold no value yet (null): the others still match.
  assert.equal(view.matchesQuery("display", ["Display", null]), true);
  assert.equal(view.matchesQuery("Display font", ["Display", null]), false);
});

test("a changed role says what it was; reverted and inherited roles are no change", () => {
  const drafted = withEvent({
    // Changed: another accent than the publication.
    "brand.accent": { light: "#8A35A0", dark: "#B784C6" },
    // Reverted: the published value written again, in another case.
    "brand.accent-strong": { light: "#5e1f6e", dark: "#CFA6DB" },
  });
  const changes = view.colourChanges(ROLES, drafted, THEMES, "event");
  assert.ok(changes.has("brand.accent"));
  // Roles that follow the accent change with it, and are marked too; nothing else is.
  for (const id of changes.keys())
    if (id !== "brand.accent")
      assert.ok(
        ROLES.find((role) => role.id === id)?.follows,
        `${id} changed only by following`,
      );
  assert.deepEqual(changes.get("brand.accent"), { light: "#7B2D8E" });
  assert.equal(changes.has("brand.accent-strong"), false, "reverted");
  assert.equal(changes.has("brand.ink"), false, "inherited, untouched");
  assert.equal(
    view.wasText(changes.get("brand.accent"), "light"),
    "was #7B2D8E",
  );
  assert.equal(
    view.wasText(changes.get("brand.accent"), "dark"),
    "was #7B2D8E in light",
    "a change in one scheme still shows on the other, naming its scheme",
  );
  assert.equal(view.wasText(undefined, "light"), null);
  // Only a hex colour is upper-cased: a variable's name is case-sensitive (reviewer N6).
  assert.equal(view.wasText({ light: " #5e1f6e " }, "light"), "was #5E1F6E");
  assert.equal(
    view.wasText({ light: "oklch(0.55 0.2 300)" }, "light"),
    "was oklch(0.55 0.2 300)",
  );
  assert.equal(
    view.wasText({ dark: "var(--brand-Accent)" }, "light"),
    "was var(--brand-Accent) in dark",
  );
});

test("nothing changed marks nothing, and Only changed counts the marked rows", () => {
  assert.equal(
    view.colourChanges(ROLES, THEMES, THEMES, "event").size,
    0,
    "the publication against itself",
  );
  const removed = withEvent({
    "brand.accent-strong": event.values["brand.accent-strong"],
  });
  const changes = view.colourChanges(ROLES, removed, THEMES, "event");
  assert.ok(changes.has("brand.accent"), "removing an override is a change");
  assert.deepEqual(changes.get("brand.accent"), {
    light: "#7B2D8E",
    dark: "#B784C6",
  });
  const marked = ROLES.filter(
    (role) => view.wasText(changes.get(role.id), "light") !== null,
  );
  assert.equal(marked.length, changes.size);
});

test("a theme not published yet marks nothing", () => {
  const fresh = [
    ...THEMES,
    {
      name: "fresh",
      label: "Fresh",
      version: "0.1.0",
      extends: "corporate",
      values: { "brand.accent": { light: "#112233" } },
    },
  ];
  assert.equal(view.colourChanges(ROLES, fresh, THEMES, "fresh").size, 0);
  assert.equal(view.colourChanges(ROLES, fresh, null, "fresh").size, 0);
});

test("the picker offers the system's own colours first, then the base's, each once", () => {
  const drafted = withEvent({
    "brand.accent": { light: "#8A35A0" },
    // The base's surface, written by the system: offered once, as its own.
    "brand.accent-strong": { light: "#ffffff" },
  });
  const offered = view.pickerSuggestions(ROLES, drafted, "event", "light");
  assert.deepEqual(
    offered.slice(0, 2).map((one) => [one.value, one.from]),
    [
      ["#8A35A0", "own"],
      ["#ffffff", "own"],
    ],
  );
  const firstBase = offered.findIndex((one) => one.from === "base");
  assert.ok(firstBase > 0);
  assert.ok(offered.slice(firstBase).every((one) => one.from === "base"));
  const folded = offered.map((one) => one.value.toUpperCase());
  assert.equal(new Set(folded).size, folded.length, "no colour twice");
  assert.equal(folded.filter((one) => one === "#FFFFFF").length, 1);
  assert.match(offered[firstBase].label, /^Base · /);
});

test("the picker's contrast is the Colours page's on five pairs, in both schemes", () => {
  const colours = {
    surface: { light: "#ffffff", dark: "#1b2028" },
    "surface-alt": { light: "#f2f3f5", dark: "#232a33" },
    "surface-dark": { light: "#272e38", dark: "#11151a" },
    ink: { light: "#3d434b", dark: "#d9dde2" },
    muted: { light: "#8a9099", dark: "#5f646a" },
    accent: { light: "#4f5a00", dark: "#b9cc4f" },
    highlight: "#d0e268",
  };
  const effective = mergeThemeLayers([
    { origin: "theme", layer: { brand: colours } },
  ]);
  const { pairs } = coloursPart({ effective });
  const kindOf = new Map(pairs.inks.map((ink) => [ink.role, ink.kind]));
  const hex = (key, scheme) =>
    typeof colours[key] === "string" ? colours[key] : colours[key][scheme];
  // Text and graphics, light and dark grounds, passing and failing: muted on the quiet ground
  // fails as text in light, and highlight on the surface fails as a graphic.
  const FIVE = [
    ["ink", "surface"],
    ["muted", "surface-alt"],
    ["accent", "surface"],
    ["highlight", "surface-dark"],
    ["highlight", "surface"],
  ];
  const verdicts = [];
  for (const [ink, ground] of FIVE) {
    const cell = pairs.cells.find(
      (c) => c.ink === `brand.${ink}` && c.ground === `brand.${ground}`,
    );
    assert.ok(cell, `${ink} on ${ground} is in the matrix`);
    for (const scheme of ["light", "dark"]) {
      const verdict = contrastVerdict(
        hex(ink, scheme),
        hex(ground, scheme),
        kindOf.get(`brand.${ink}`),
      );
      assert.equal(verdict.measurable, true);
      assert.equal(
        Math.round(verdict.ratio * 100) / 100,
        cell[scheme].ratio,
        `${ink} on ${ground}, ${scheme}: the same ratio`,
      );
      assert.equal(
        verdict.passes,
        cell[scheme].passes,
        `${ink} on ${ground}, ${scheme}: the same verdict`,
      );
      verdicts.push(verdict.passes);
    }
  }
  assert.ok(
    verdicts.includes(true) && verdicts.includes(false),
    "both verdicts",
  );
});

test("each scheme and version choice picks its pictures, the draft's naming the head", () => {
  const base = {
    head: "h2",
    publishedVersion: "1.0.0",
    themeName: "event",
    samples: ["s1"],
  };
  const pick = (scheme, version) =>
    view.samplePictures({ ...base, scheme, version }).map((one) => one.address);
  assert.deepEqual(pick("light", "draft"), ["draft/h2/light/s1"]);
  assert.deepEqual(pick("dark", "draft"), ["draft/h2/dark/s1"]);
  assert.deepEqual(pick("light", "published"), [
    "published/event@1.0.0/light/s1",
  ]);
  assert.deepEqual(pick("dark", "published"), [
    "published/event@1.0.0/dark/s1",
  ]);
  assert.deepEqual(pick("light", "compare"), [
    "draft/h2/light/s1",
    "published/event@1.0.0/light/s1",
  ]);
  assert.deepEqual(pick("dark", "compare"), [
    "draft/h2/dark/s1",
    "published/event@1.0.0/dark/s1",
  ]);
  assert.deepEqual(pick("both", "draft"), [
    "draft/h2/light/s1",
    "draft/h2/dark/s1",
  ]);
  assert.deepEqual(pick("both", "published"), [
    "published/event@1.0.0/light/s1",
    "published/event@1.0.0/dark/s1",
  ]);
  assert.deepEqual(pick("both", "compare"), [
    "draft/h2/light/s1",
    "draft/h2/dark/s1",
    "published/event@1.0.0/light/s1",
    "published/event@1.0.0/dark/s1",
  ]);
  const newer = view.samplePictures({
    ...base,
    head: "h3",
    scheme: "light",
    version: "draft",
  });
  assert.deepEqual(
    newer.map((one) => one.address),
    ["draft/h3/light/s1"],
  );
  // Nothing published: Compare and Published draw only what exists.
  const unpublished = { ...base, publishedVersion: null };
  assert.deepEqual(
    view
      .samplePictures({ ...unpublished, scheme: "light", version: "compare" })
      .map((one) => one.version),
    ["draft"],
  );
  assert.deepEqual(
    view.samplePictures({
      ...unpublished,
      scheme: "light",
      version: "published",
    }),
    [],
  );
});

test("five quick saves draw at most twice: the first at once, the last when they settle", () => {
  let now = 0;
  const timers = new Map();
  let next = 0;
  const timer = {
    set: (run, ms) => {
      next += 1;
      timers.set(next, { at: now + ms, run });
      return next;
    },
    clear: (handle) => timers.delete(handle),
  };
  // Runs every timer due by then in time order, the clock at each one's moment, so a timer a
  // run arms is run too when it falls inside the step.
  const advance = (ms) => {
    const until = now + ms;
    for (;;) {
      const [due] = [...timers]
        .filter(([, entry]) => entry.at <= until)
        .sort((a, b) => a[1].at - b[1].at);
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = until;
  };
  const drawn = [];
  const heads = view.createCoalescer((head) => drawn.push(head), 800, timer);
  for (const head of ["h1", "h2", "h3", "h4", "h5"]) {
    heads.push(head);
    advance(200);
  }
  advance(2000);
  assert.deepEqual(drawn, ["h1", "h5"]);
  // A save after the run settles draws at once.
  heads.push("h6");
  assert.deepEqual(drawn, ["h1", "h5", "h6"]);
  // The same head again draws nothing.
  advance(2000);
  heads.push("h6");
  assert.deepEqual(drawn, ["h1", "h5", "h6"]);
  heads.cancel();
});
