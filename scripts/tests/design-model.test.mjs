/**
 * DG-322: the Design prototype's pure model (src/design/design-model.ts) on its fixtures.
 *
 * - Theme resolution: the nearest layer wins, an unset role follows its parent role, and the
 *   layer that wrote the value is named; a draft override replaces only its own scheme.
 * - Contrast: WCAG ratios, the floored "x.x:1" text, and the AA thresholds per kind.
 * - Colour forms: hex, `oklch`, `oklab`, `rgb` and `hsl` measure as a browser paints them; a token,
 *   a translucent surface or unreadable text is "Not measured", never a number or a pass.
 * - Copy names: `-copy`, then `-copy-2`; duplicating a layout inserts it after the original.
 * - Keyboard nudges: arrows 1 px, Shift 10, Alt resizes, the box stays on the canvas.
 * - Source: the YAML reads back to the same model; a broken line keeps the last good model and
 *   names the line.
 * - Undo (fix round 2): each step undoes and redoes; a quick run in one group is one step, a
 *   pause or a seal splits it; a new step clears Redo; Mod+Z, Mod+Shift+Z and Ctrl+Y map to the
 *   commands; a typed geometry value outside the slide is kept on it and names its range.
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const model = await server.ssrLoadModule("/src/design/design-model.ts");
const fixtures = await server.ssrLoadModule("/src/design/design-fixtures.ts");
const { ROLES, THEMES, STORY_DESIGNS } = fixtures;

test("the nearest theme layer wins and names who wrote the value", () => {
  const accent = model.resolveRole(
    ROLES,
    THEMES,
    "event",
    "brand.accent",
    "light",
  );
  assert.equal(accent.value.toUpperCase(), "#7B2D8E");
  assert.equal(accent.writtenBy, "event");
  assert.equal(accent.overridden, true);
  const ink = model.resolveRole(ROLES, THEMES, "event", "brand.ink", "light");
  assert.notEqual(ink.writtenBy, "event");
  assert.equal(ink.overridden, false);
});

test("a role the theme leaves unset follows its parent role", () => {
  const following = ROLES.find(
    (role) =>
      role.follows && THEMES.every((theme) => !theme.values[role.id]?.light),
  );
  assert.ok(following, "the fixtures hold a following role no layer writes");
  const own = model.resolveRole(
    ROLES,
    THEMES,
    "corporate",
    following.id,
    "light",
  );
  const parent = model.resolveRole(
    ROLES,
    THEMES,
    "corporate",
    following.follows,
    "light",
  );
  assert.equal(own.value, parent.value);
  assert.equal(own.overridden, false);
});

test("a draft override changes only its own scheme", () => {
  const layered = THEMES.map((theme) =>
    theme.name === "event"
      ? {
          ...theme,
          values: { ...theme.values, "brand.highlight": { light: "#112233" } },
        }
      : theme,
  );
  assert.equal(
    model.resolveRole(ROLES, layered, "event", "brand.highlight", "light")
      .value,
    "#112233",
  );
  assert.equal(
    model.resolveRole(ROLES, layered, "event", "brand.highlight", "dark").value,
    model.resolveRole(ROLES, THEMES, "event", "brand.highlight", "dark").value,
  );
});

test("theme variables carry one CSS variable per role", () => {
  const variables = model.themeVariables(ROLES, THEMES, "corporate", "light");
  assert.equal(Object.keys(variables).length, ROLES.length);
  assert.ok(variables["--atlas-brand-accent"]);
  assert.ok(
    Object.keys(variables).some((name) =>
      name.startsWith("--atlas-brand-slide-"),
    ),
  );
});

// Checked by hand from what a browser paints: Chromium's canvas draws each `oklch` below as the
// pixel beside it, and the WCAG formula on that pixel, on white, gives the value pinned here.
const CORPORATE_ON_WHITE = [
  ["oklch(0.471 0.089 224.4)", [0, 101, 128], 6.62, "AA graphics 6.6:1"],
  ["oklch(0.523 0.087 220.7)", [28, 117, 141], 5.28, "AA graphics 5.2:1"],
  ["oklch(0.594 0.163 150)", [2, 152, 69], 3.76, "AA graphics 3.7:1"],
  ["oklch(0.373 0.086 251.7)", [25, 66, 108], 10.31, "AA graphics 10.3:1"],
];

test("a colour measures in the form the theme holds it, as a browser paints it", () => {
  for (const [form, pixel, ratio, label] of CORPORATE_ON_WHITE) {
    const hex = `#${pixel.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    const measured = model.contrastRatio(form, "#FFFFFF");
    assert.ok(Math.abs(measured - ratio) < 0.02, `${form}: ${measured}`);
    assert.ok(Math.abs(measured - model.contrastRatio(hex, "#FFFFFF")) < 0.02);
    assert.equal(
      model.contrastLabel(
        model.contrastVerdict(form, "#FFFFFF", "graphic"),
        "graphic",
      ),
      label,
    );
  }
  const parsed = (text) => {
    const { r, g, b, alpha } = model.parseColour(text);
    return [r, g, b].map((v) => Math.round(v * 255)).concat(alpha);
  };
  assert.deepEqual(parsed("#abc"), [170, 187, 204, 1]);
  assert.deepEqual(parsed("#AABBCC"), [170, 187, 204, 1]);
  assert.deepEqual(parsed("rgb(10 20 30)"), [10, 20, 30, 1]);
  assert.deepEqual(parsed("rgb(10, 20, 30)"), [10, 20, 30, 1]);
  assert.deepEqual(parsed("rgb(100% 0% 300)"), [255, 0, 255, 1]);
  assert.deepEqual(parsed("rgb(none 20 30)"), [0, 20, 30, 1]);
  assert.deepEqual(parsed("hsl(120 100% 25%)"), [0, 128, 0, 1]);
  assert.deepEqual(parsed("hsl(-240, 100%, 25%)"), [0, 128, 0, 1]);
  assert.deepEqual(parsed("hsl(0.5turn 100% 50%)"), [0, 255, 255, 1]);
  assert.deepEqual(parsed("oklab(1 0 0)"), [255, 255, 255, 1]);
  assert.deepEqual(parsed("oklch(0% 0 0)"), [0, 0, 0, 1]);
  // Out of gamut: channels clamp one by one; Chromium's canvas paints this pixel too.
  assert.deepEqual(parsed("oklch(0.6 0.4 150)").slice(0, 3), [0, 179, 0]);
  assert.equal(model.parseColour("rgba(10, 20, 30, 0.25)").alpha, 0.25);
  assert.equal(model.parseColour("rgb(10 20 30 / 25%)").alpha, 0.25);
  assert.equal(model.parseColour("#00000080").alpha, 128 / 255);
  assert.equal(model.parseColour("#0008").alpha, 136 / 255);
});

test("a translucent colour is composited on an opaque surface; a translucent surface is not measured", () => {
  // Half black on white paints as 127.5 grey in every channel.
  const half = model.contrastRatio("rgb(0 0 0 / 0.5)", "#FFFFFF");
  const grey = model.contrastRatio("rgb(127.5 127.5 127.5)", "#FFFFFF");
  assert.ok(Math.abs(half - grey) < 1e-9);
  // Never as if it were opaque, which would read 21:1.
  assert.ok(half < 4.5);
  assert.equal(model.contrastRatio("#00000000", "#FFFFFF"), 1);
  for (const surface of ["#FFFFFF80", "rgb(255 255 255 / 0.5)", "#FFF0"]) {
    const verdict = model.contrastVerdict("#000000", surface, "text");
    assert.equal(verdict.measurable, false, surface);
    assert.equal(verdict.reason, "translucent", surface);
  }
  assert.equal(model.luminance("rgb(0 0 0 / 0.5)"), null);
  assert.equal(model.luminance("#000000"), 0);
});

test("a colour that cannot be measured says so, and never gets a number or a pass", () => {
  for (const [ink, surface, reason] of [
    ["var(--foreground)", "#FFFFFF", "token"],
    ["#000000", "var(--background)", "token"],
    ["var(--foreground)", "var(--background)", "token"],
    ["oklch(foo)", "#FFFFFF", "unread"],
    ["#000000", "oklch(from red l c h)", "unread"],
    ["rgb(1, 2, 3 / 0.5)", "#FFFFFF", "unread"],
    ["hsl(1e999 50% 50%)", "#FFFFFF", "unread"],
  ]) {
    const verdict = model.contrastVerdict(ink, surface, "text");
    assert.equal(verdict.measurable, false, `${ink} on ${surface}`);
    assert.equal(verdict.reason, reason, `${ink} on ${surface}`);
    assert.equal(verdict.ratio, null);
    assert.equal(verdict.ratioText, null);
    assert.equal(verdict.passes, false);
    assert.equal(model.contrastRatio(ink, surface), null);
    assert.equal(model.contrastLabel(verdict, "text"), "Not measured");
  }
});

test("no colour the schema's pattern allows gives a non-finite ratio, nor any text a person types", () => {
  const forms = [
    "#abc",
    "#abcd",
    "#aabbcc",
    "#aabbccdd",
    "oklch(0.5 0.1 200)",
    "oklch(50% 25% 2rad / 50%)",
    "oklch(none none none)",
    "oklab(0.5 0.1 -0.1)",
    "rgb(1 2 3)",
    "rgba(1, 2, 3, 0.5)",
    "hsl(1 2% 3%)",
    "hsla(1, 2%, 3%, 50%)",
    "var(--foreground)",
    // Through the pattern's character class, and not colours.
    "oklch(foo)",
    "oklch(1e999 0 0)",
    "oklab(. . .)",
    "rgb(,,,)",
    "rgb(/)",
    "rgb(1 2 3 / )",
    "rgb(1 2 3 / x)",
    "hsl(1 2 3 / 4 / 5)",
    "hsl(- + .)",
    // Half-typed drafts and other text that never passes the pattern.
    "",
    " ",
    "#",
    "#12",
    "#12345",
    "#ggg",
    "red",
    "oklch(",
    "var(--",
  ];
  for (const ink of forms)
    for (const surface of [...forms, "#FFFFFF"]) {
      const ratio = model.contrastRatio(ink, surface);
      assert.ok(
        ratio === null || (Number.isFinite(ratio) && ratio >= 1 && ratio <= 21),
        `${ink} on ${surface}: ${ratio}`,
      );
      for (const kind of ["text", "large", "graphic"]) {
        const verdict = model.contrastVerdict(ink, surface, kind);
        assert.equal(verdict.measurable, ratio !== null);
        assert.ok(!model.contrastLabel(verdict, kind).includes("NaN"));
      }
    }
});

test("a folded row never lets one scheme's pass speak for an unmeasured one", () => {
  const entry = (scheme, ink, surface) => ({ scheme, ink, surface });
  const pick = (light, dark, kind = "text") =>
    model.foldedContrast([light, dark], kind).scheme;
  const good = (scheme) => entry(scheme, "#000000", "#FFFFFF");
  const weak = (scheme) => entry(scheme, "#767676", "#FFFFFF");
  const bad = (scheme) => entry(scheme, "#FFFFFF", "#FFFFFF");
  const token = (scheme) => entry(scheme, "var(--foreground)", "#FFFFFF");
  // Both measured: the weaker, wherever it comes.
  assert.equal(pick(good("light"), weak("dark")), "dark");
  assert.equal(pick(weak("light"), good("dark")), "light");
  // One unmeasured, in either place: never the other scheme's pass.
  assert.equal(pick(good("light"), token("dark")), "dark");
  assert.equal(pick(token("light"), good("dark")), "light");
  // A real failure still comes first.
  assert.equal(pick(bad("light"), token("dark")), "light");
  assert.equal(pick(token("light"), bad("dark")), "dark");
  // Neither measured: the row still has one to show.
  assert.equal(pick(token("light"), token("dark")), "light");
});

test("contrast ratios and verdicts follow WCAG", () => {
  assert.equal(model.contrastRatio("#000000", "#FFFFFF").toFixed(1), "21.0");
  assert.equal(model.contrastRatio("#FFFFFF", "#FFFFFF"), 1);
  const muted = model.contrastVerdict("#A9B3B6", "#FFFFFF", "text");
  assert.equal(muted.passes, false);
  assert.equal(muted.threshold, 4.5);
  assert.match(muted.ratioText, /^\d+\.\d:1$/);
  assert.equal(
    model.contrastVerdict("#767676", "#FFFFFF", "text").passes,
    true,
  );
  assert.equal(
    model.contrastVerdict("#949494", "#FFFFFF", "graphic").passes,
    true,
  );
  // Floored, never rounded up past a threshold: 4.49 reads 4.4, not 4.5.
  const near = model.contrastVerdict("#777777", "#FFFFFF", "text");
  assert.ok(Number(near.ratioText.slice(0, -2)) <= near.ratio);
});

test("colour values are checked and normalised", () => {
  // DG-327: every form a theme stores; the cases live in theme-colour.test.mjs.
  assert.equal(model.isColour("#abc"), true);
  assert.equal(model.isColour("#abcdef"), true);
  assert.equal(model.isColour("abcdef"), false);
  assert.equal(model.isColour("#abcd"), true);
  assert.equal(model.normalizeColour("#abc"), "#AABBCC");
  assert.equal(model.normalizeColour("var(--accent)"), "var(--accent)");
});

test("copy names count up", () => {
  assert.equal(model.copyName(["cover"], "cover"), "cover-copy");
  assert.equal(
    model.copyName(["cover", "cover-copy"], "cover"),
    "cover-copy-2",
  );
  assert.equal(
    model.copyName(["cover", "cover-copy", "cover-copy-2"], "cover"),
    "cover-copy-3",
  );
});

test("duplicating a layout inserts the copy after the original", () => {
  const design = STORY_DESIGNS.find((entry) => entry.name === "corporate");
  const index = design.model.layouts.findIndex(
    (layout) => layout.name === "two-column",
  );
  const result = model.duplicateLayout(design.model, "two-column");
  assert.ok(result);
  assert.equal(result.name, "two-column-copy");
  assert.equal(result.model.layouts.length, design.model.layouts.length + 1);
  assert.equal(result.model.layouts[index + 1].name, "two-column-copy");
  assert.deepEqual(
    result.model.layouts[index + 1].regions,
    design.model.layouts[index].regions,
  );
  assert.equal(model.duplicateLayout(design.model, "missing"), null);
  const again = model.duplicateLayout(result.model, "two-column");
  assert.equal(again.name, "two-column-copy-2");
});

test("keyboard nudges move, resize and stay on the canvas", () => {
  const rect = { x: 100, y: 100, w: 400, h: 200 };
  assert.deepEqual(model.nudgeRect(rect, "ArrowRight", {}), {
    ...rect,
    x: 101,
  });
  assert.deepEqual(model.nudgeRect(rect, "ArrowDown", { shift: true }), {
    ...rect,
    y: 110,
  });
  assert.deepEqual(model.nudgeRect(rect, "ArrowRight", { alt: true }), {
    ...rect,
    w: 401,
  });
  assert.deepEqual(
    model.nudgeRect(rect, "ArrowUp", { alt: true, shift: true }),
    { ...rect, h: 190 },
  );
  assert.equal(model.nudgeRect(rect, "Enter", {}), null);
  const edge = model.nudgeRect({ x: 0, y: 0, w: 100, h: 100 }, "ArrowLeft", {
    shift: true,
  });
  assert.equal(edge.x, 0);
  const clamped = model.clampRect({ x: 1900, y: -5, w: 4, h: 2000 });
  assert.ok(clamped.x + clamped.w <= model.CANVAS.width);
  assert.ok(clamped.y >= 0 && clamped.y + clamped.h <= model.CANVAS.height);
  assert.ok(clamped.w >= 24);
});

test("versions count up in minor steps and read short", () => {
  assert.equal(model.nextMinor("1.0.0"), "1.1.0");
  assert.equal(model.nextMinor("1.4.0"), "1.5.0");
  assert.equal(model.shortVersion("1.4.0"), "1.4");
  assert.equal(model.shortVersion("1.4.2"), "1.4.2");
  assert.equal(model.shortVersion("2.0"), "2.0");
  assert.equal(model.shortVersion("1.1.0"), "1.1");
  assert.equal(model.shortVersion("1.2.0-rc.1"), "1.2.0-rc.1");
});

test("a version's time reads as a person says it, never as the stored timestamp", () => {
  const now = new Date("2026-11-08T15:00:00");
  const when = (value) => model.versionWhen(value, now);
  assert.equal(when("2026-11-08T14:59:40"), "Just now");
  assert.equal(when("2026-11-08T14:48:00"), "12 min ago");
  assert.equal(when("2026-11-08T10:00:00"), "5 h ago");
  assert.equal(when("2026-11-07T10:00:00"), "Yesterday");
  assert.equal(when("2026-10-12T10:00:00"), "12 Oct");
  assert.equal(when("2025-10-12T10:00:00"), "12 Oct 2025");
  // The prototype's fixtures already read as a person says it; anything else stays as it is.
  assert.equal(when("30 Oct"), "30 Oct");
  assert.equal(when("Yesterday"), "Yesterday");
  assert.equal(when(""), "");
});

test("fix 3.7: after someone else publishes N, the draft proposes N+1", () => {
  assert.deepEqual(model.draftVersions("1.4.0", false), {
    theirs: null,
    proposed: "1.5.0",
  });
  assert.deepEqual(model.draftVersions("1.4.0", true), {
    theirs: "1.5.0",
    proposed: "1.6.0",
  });
  assert.deepEqual(model.draftVersions("1.0.0", true), {
    theirs: "1.1.0",
    proposed: "1.2.0",
  });
});

test("fix 3.6: a contrast chip names one level and the colour's own ratio", () => {
  const label = (ink, surface, kind) =>
    model.contrastLabel(model.contrastVerdict(ink, surface, kind), kind);
  assert.equal(label("#1F5F3A", "#FFFFFF", "graphic"), "AA graphics 7.6:1");
  assert.equal(
    label("#A9B3B6", "#FFFFFF", "graphic"),
    "Below AA graphics 2.1:1",
  );
  assert.equal(label("#000000", "#FFFFFF", "text"), "AAA 21.0:1");
  assert.equal(label("#767676", "#FFFFFF", "text"), "AA 4.5:1");
  assert.equal(label("#A9B3B6", "#FFFFFF", "text"), "Below AA 2.1:1");
  for (const kind of ["text", "large", "graphic"])
    assert.doesNotMatch(
      label("#1F5F3A", "#FFFFFF", kind),
      /\d:1 .*\d:1/,
      `${kind}: one ratio only`,
    );
});

test("large text reaches AAA at WCAG's 4.5:1, so a stronger pair never reads as the lesser", () => {
  const verdictAt = (ratio) => ({
    measurable: true,
    ratio,
    ratioText: `${Math.floor(ratio * 10) / 10}:1`,
    threshold: 3,
    passes: ratio >= 3,
  });
  const large = (ratio) => model.contrastLabel(verdictAt(ratio), "large");
  assert.equal(large(3.7), "AA large 3.7:1");
  // WCAG: "computed values should not be rounded", so 4.499 is not 4.5.
  assert.match(large(4.499), /^AA large /);
  assert.equal(large(4.5), "AAA large 4.5:1");
  assert.equal(large(10.4), "AAA large 10.4:1");
  assert.match(large(2.9), /^Below AA /);
  // Measured from colours, not only a given ratio.
  const verdict = model.contrastVerdict("#000000", "#FFFFFF", "large");
  assert.equal(model.contrastLabel(verdict, "large"), "AAA large 21.0:1");
  // Text and graphics keep their own thresholds.
  assert.equal(
    model.contrastLabel({ ...verdictAt(4.6), threshold: 4.5 }, "text"),
    "AA 4.6:1",
  );
  assert.equal(
    model.contrastLabel(verdictAt(10.4), "graphic"),
    "AA graphics 10.4:1",
  );
});

test("counts read in the right number, and drafts name their changes", () => {
  assert.equal(model.plural(1, "story", "stories"), "1 story");
  assert.equal(model.plural(6, "story", "stories"), "6 stories");
  assert.equal(model.plural(0, "document", "documents"), "0 documents");
  assert.equal(model.changeSummary(0), "no changes");
  assert.equal(model.changeSummary(2), "2 changed");
  const design = STORY_DESIGNS.find((entry) => entry.name === "corporate");
  const base = design.model;
  assert.equal(model.storyChangeCount(base, base), 0);
  const layout = base.layouts[1];
  const zone = layout.regions[0];
  const moved = model.moveZone(base, layout.name, zone.id, {
    ...zone.rect,
    x: zone.rect.x + 5,
  });
  assert.equal(model.storyChangeCount(base, moved), 1);
  const copied = model.duplicateLayout(moved, layout.name);
  assert.equal(model.storyChangeCount(base, copied.model), 2);
  assert.equal(
    model.storyChangeCount(base, { ...base, layouts: base.layouts.slice(1) }),
    1,
  );
});

test("the canvas fits its pane by width and height", () => {
  assert.equal(model.fitScale({ width: 960, height: 1080 }, false), 0.5);
  assert.equal(model.fitScale({ width: 1920, height: 540 }, false), 0.5);
  assert.equal(model.fitScale({ width: 960, height: 100 }, true), 0.5);
  assert.equal(model.fitScale({ width: 0, height: 0 }, false), 0.4);
});

test("undo and redo walk the history one step at a time", () => {
  let history = model.emptyHistory();
  history = model.recordStep(history, { left: 96, selected: null });
  history = model.recordStep(history, { left: 97, selected: "title" });
  const first = model.undoStep(history, { left: 98, selected: "title" });
  assert.deepEqual(first.state, { left: 97, selected: "title" });
  const second = model.undoStep(first.history, first.state);
  assert.deepEqual(second.state, { left: 96, selected: null });
  assert.equal(model.undoStep(second.history, second.state), null);
  const again = model.redoStep(second.history, second.state);
  assert.deepEqual(again.state, { left: 97, selected: "title" });
  const last = model.redoStep(again.history, again.state);
  assert.deepEqual(last.state, { left: 98, selected: "title" });
  assert.equal(model.redoStep(last.history, last.state), null);
});

test("a quick run of nudges on one part is one step; a pause, a seal or another part splits it", () => {
  const nudge = (history, left, group, now) =>
    model.recordStep(history, left, { group, now, pause: 600 });
  let history = model.emptyHistory();
  history = nudge(history, 96, "nudge:title", 0);
  history = nudge(history, 97, "nudge:title", 100);
  history = nudge(history, 98, "nudge:title", 650);
  assert.deepEqual(history.past, [96], "three quick nudges are one step");
  history = nudge(history, 99, "nudge:title", 1400);
  assert.deepEqual(history.past, [96, 99], "a pause starts a new step");
  history = model.sealHistory(history);
  history = nudge(history, 100, "nudge:title", 1450);
  assert.deepEqual(
    history.past,
    [96, 99, 100],
    "a seal (blur) starts a new step",
  );
  history = nudge(history, 120, "nudge:footer", 1460);
  assert.deepEqual(
    history.past,
    [96, 99, 100, 120],
    "another part is its own step",
  );
  history = model.recordStep(history, 130, { now: 1470, pause: 600 });
  history = model.recordStep(history, 131, { now: 1475, pause: 600 });
  assert.equal(history.past.length, 6, "ungrouped steps never merge");
});

test("a new step after an undo clears what Redo could bring back", () => {
  let history = model.recordStep(model.emptyHistory(), "a");
  const undone = model.undoStep(history, "b");
  assert.equal(undone.history.future.length, 1);
  history = model.recordStep(undone.history, "a");
  assert.equal(history.future.length, 0);
  assert.equal(model.redoStep(history, "c"), null);
});

test("redo and undo reveal the part their step changed, not what was open meanwhile", () => {
  const reveal = (current, target) => ({
    ...current,
    selected: target.selected,
  });
  let history = model.recordStep(model.emptyHistory(), {
    left: 96,
    selected: "title",
  });
  // After the edit the person moved on to another part, then undid.
  const undone = model.undoStep(
    history,
    { left: 98, selected: "body" },
    reveal,
  );
  assert.deepEqual(undone.state, { left: 96, selected: "title" });
  // Selection moved again before Redo; Redo still shows the edited part.
  const redone = model.redoStep(
    undone.history,
    { left: 96, selected: null },
    reveal,
  );
  assert.deepEqual(redone.state, { left: 98, selected: "title" });
  const back = model.undoStep(redone.history, redone.state, reveal);
  assert.deepEqual(back.state, { left: 96, selected: "title" });
});

test("the undo keys: Mod+Z undoes, Mod+Shift+Z and Ctrl+Y redo", () => {
  const key = (k, mods = {}) =>
    model.undoKey({
      key: k,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...mods,
    });
  assert.equal(key("z", { metaKey: true }), "undo");
  assert.equal(key("z", { ctrlKey: true }), "undo");
  assert.equal(key("Z", { metaKey: true, shiftKey: true }), "redo");
  assert.equal(key("z", { ctrlKey: true, shiftKey: true }), "redo");
  assert.equal(key("y", { ctrlKey: true }), "redo");
  assert.equal(key("y", { metaKey: true }), null);
  assert.equal(key("z"), null);
  assert.equal(key("z", { metaKey: true, altKey: true }), null);
});

test("a typed geometry value off the slide is kept on it and names the allowed range", () => {
  const rect = { x: 96, y: 120, w: 1200, h: 120 };
  const left = model.clampGeometry(rect, "x", 961);
  assert.equal(left.rect.x, 720);
  assert.deepEqual(left.clamped, { min: 0, max: 720 });
  const fine = model.clampGeometry(rect, "x", 500);
  assert.equal(fine.rect.x, 500);
  assert.equal(fine.clamped, null);
  const narrow = model.clampGeometry(rect, "w", 4);
  assert.equal(narrow.rect.w, 24);
  assert.deepEqual(narrow.clamped, { min: 24, max: 1920 });
});
