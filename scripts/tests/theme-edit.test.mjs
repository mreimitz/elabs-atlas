/**
 * DG-327 step 2: the theme editor's actions as splices of the draft's text
 * (src/design/theme-edit.mjs).
 *
 * - Storage: the editor's slide roles land on the stored keys (schema/theme.v1.json), the three
 *   document roles with no stored key are refused as "source-only", every other role keeps its id.
 * - Each action changes one span only: the text before and after the span is byte for byte the
 *   old text's, and every comment survives a run of twenty mixed actions.
 * - The snapshot: an action read from what the editor drew is refused ("changed") when the text
 *   holds another value there by now, and goes through when only another key moved.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import {
  ROLE_STORAGE,
  SHIPPED_FONTS,
  editThemeFont,
  editThemeLogo,
  editThemeRole,
  roleStorage,
  sameColour,
  storedRole,
  storedScheme,
  themeSourcePath,
} from "../../src/design/theme-edit.mjs";
import { sourcePlace } from "../../src/design/story-design-text.mjs";

const schema = JSON.parse(
  readFileSync(new URL("../../schema/theme.v1.json", import.meta.url), "utf8"),
);

const DRAFT = `# The summit theme: purple on the corporate theme.
theme: event
version: 1.1.0
extends: corporate
label: Summit 2026
brand:
  # The one highlight.
  accent: { light: "#7B2D8E", dark: "#B784C6" } # the summit purple
  accent-strong: "#5E1F6E"
slide:
  surface: "#FFFFFF" # content slides
fonts:
  display: Inter # headings
# Closing words stay.
`;

/** The text outside `span` is the old text's, byte for byte. */
function onlySpan(before, after, span) {
  const tail = after.length - span.to;
  assert.equal(after.slice(0, span.from), before.slice(0, span.from));
  assert.equal(after.slice(span.to), before.slice(before.length - tail));
}

/** Every comment in the text: a `#` at a line's start or after a space, then a space. */
const comments = (text) => text.match(/(?:^|(?<= ))# .*$/gm) ?? [];

test("every stored role key exists in the theme schema", () => {
  for (const [role, stored] of Object.entries(ROLE_STORAGE)) {
    if (stored === null) continue;
    const keys = Object.keys(schema.properties[stored.group].properties);
    assert.ok(keys.includes(stored.key), `${role} → ${stored.key}`);
    assert.equal(storedRole(stored.group, stored.key), role);
  }
  assert.deepEqual(roleStorage("brand.accent"), {
    group: "brand",
    key: "accent",
  });
  assert.equal(storedRole("brand", "accent"), "brand.accent");
  assert.equal(roleStorage("document.page"), null);
  assert.deepEqual(roleStorage("illustration.accent-2"), {
    group: "illustration",
    key: "accent-2",
  });
});

test("the fonts offered are families a theme may store", () => {
  const font = new RegExp(schema.$defs.font.pattern);
  for (const family of SHIPPED_FONTS) assert.match(family, font);
});

test("a stored value's scheme and the colour comparison", () => {
  assert.equal(storedScheme("#ABCDEF", "dark"), "#ABCDEF");
  assert.equal(storedScheme({ light: "#111111" }, "dark"), undefined);
  assert.equal(storedScheme({ dark: "#222222" }, "dark"), "#222222");
  assert.equal(storedScheme(undefined, "light"), undefined);
  assert.equal(sameColour("#abcdef", "#ABCDEF"), true);
  assert.equal(sameColour("#abcdef", undefined), false);
  assert.equal(sameColour(undefined, undefined), true);
  assert.equal(sameColour("var(--a)", "var(--a)"), true);
});

test("a slide role lands on its stored key and changes one span", () => {
  const result = editThemeRole(DRAFT, DRAFT, "slide.title", "both", "#19416C");
  assert.ok(result.ok);
  onlySpan(DRAFT, result.text, result.span);
  assert.equal(parse(result.text).slide["ink-strong"], "#19416C");
  assert.equal(parse(result.text).slide.surface, "#FFFFFF");
});

test("one scheme of a pair is one scalar; a reset of both removes the line", () => {
  const dark = editThemeRole(DRAFT, DRAFT, "brand.accent", "dark", "#C69AD3");
  assert.ok(dark.ok);
  onlySpan(DRAFT, dark.text, dark.span);
  assert.deepEqual(parse(dark.text).brand.accent, {
    light: "#7B2D8E",
    dark: "#C69AD3",
  });
  const reset = editThemeRole(
    dark.text,
    dark.text,
    "brand.accent",
    "both",
    null,
  );
  assert.ok(reset.ok);
  assert.equal(parse(reset.text).brand.accent, undefined);
  assert.match(reset.text, /# The one highlight\./);
});

test("a document role with no stored key is refused as source-only", () => {
  const result = editThemeRole(
    DRAFT,
    DRAFT,
    "document.page",
    "both",
    "#FFFFFF",
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "source-only");
});

test("an edit read from an older drawing is refused when the text moved there", () => {
  // Source changed the accent after the editor drew it.
  const moved = DRAFT.replace('light: "#7B2D8E"', 'light: "#123456"');
  const refused = editThemeRole(
    moved,
    DRAFT,
    "brand.accent",
    "light",
    "#8A35A0",
  );
  assert.deepEqual(
    { ok: refused.ok, reason: refused.reason },
    { ok: false, reason: "changed" },
  );
  // Another key moving never blocks an edit.
  const other = DRAFT.replace(
    'accent-strong: "#5E1F6E"',
    'accent-strong: "#000000"',
  );
  const through = editThemeRole(
    other,
    DRAFT,
    "brand.accent",
    "light",
    "#8A35A0",
  );
  assert.ok(through.ok);
  assert.equal(parse(through.text).brand["accent-strong"], "#000000");
});

test("a text that does not parse is refused as invalid, never thrown", () => {
  const broken = `${DRAFT}brand: [\n`;
  const result = editThemeRole(
    broken,
    DRAFT,
    "brand.accent",
    "both",
    "#000000",
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "invalid");
  const drawnBroken = editThemeFont(DRAFT, broken, "body", "Inter");
  assert.equal(drawnBroken.ok, false);
  assert.equal(drawnBroken.reason, "invalid");
});

test("fonts and logos are set and reset as one scalar each", () => {
  const body = editThemeFont(DRAFT, DRAFT, "body", "Source Sans 3");
  assert.ok(body.ok);
  onlySpan(DRAFT, body.text, body.span);
  assert.equal(parse(body.text).fonts.body, "Source Sans 3");
  const logo = editThemeLogo(body.text, body.text, "primary", "logo");
  assert.ok(logo.ok);
  onlySpan(body.text, logo.text, logo.span);
  assert.equal(parse(logo.text).logos.primary, "logo");
  const back = editThemeLogo(logo.text, logo.text, "primary", null);
  assert.ok(back.ok);
  assert.equal(parse(back.text).logos, undefined);
  const display = editThemeFont(back.text, back.text, "display", null);
  assert.ok(display.ok);
  assert.equal(parse(display.text).fonts.display, undefined);
  assert.match(display.text, /# Closing words stay\./);
});

test("twenty mixed actions keep every comment and change only their spans", () => {
  const before = comments(DRAFT);
  assert.equal(before.length, 6);
  const actions = [
    (t) => editThemeRole(t, t, "brand.accent", "light", "#8A35A0"),
    (t) => editThemeRole(t, t, "brand.accent", "dark", "#C69AD3"),
    (t) => editThemeRole(t, t, "slide.background", "dark", "#0E1824"),
    (t) => editThemeRole(t, t, "diagram.hero", "both", "#009845"),
    (t) => editThemeFont(t, t, "body", "Inter"),
    (t) => editThemeLogo(t, t, "inverse", "logo-inverse"),
    (t) => editThemeRole(t, t, "illustration.accent-2", "light", "#0A8F8B"),
    (t) => editThemeRole(t, t, "brand.accent-strong", "dark", "#CFA6DB"),
    (t) => editThemeRole(t, t, "slide.footer", "both", "#6B6B6B"),
    (t) => editThemeRole(t, t, "diagram.hero", "both", null),
  ];
  let text = DRAFT;
  for (let round = 0; round < 2; round += 1)
    for (const action of actions) {
      const result = action(text);
      assert.ok(result.ok, result.detail);
      onlySpan(text, result.text, result.span);
      parse(result.text);
      text = result.text;
    }
  for (const comment of before) assert.ok(text.includes(comment), comment);
  const read = parse(text);
  assert.deepEqual(read.brand.accent, { light: "#8A35A0", dark: "#C69AD3" });
  assert.equal(read.diagram, undefined);
  assert.equal(read.logos.inverse, "logo-inverse");
});

test("DG-327 (critic round 3): Open in Source lands on the refused role's or slot's line", () => {
  // An aliased role (the browser harness's source-only refusal), a slide role under its stored
  // key, a font and a logo slot.
  const text = `theme: event
extends: corporate
brand:
  contrast: &tone "#A0522D"
  link-visited: *tone
slide:
  surface: "#FFFFFF"
  ink-strong: "#19416C"
fonts:
  display: Inter
logos:
  inverse: logo-white
`;
  const lineOf = (key) =>
    text.split("\n").findIndex((line) => line.startsWith(key)) + 1;
  const at = (target) => sourcePlace(text, themeSourcePath(target)).line;
  assert.deepEqual(themeSourcePath("brand.link-visited"), [
    "brand",
    "link-visited",
  ]);
  assert.equal(at("brand.link-visited"), lineOf("  link-visited:"));
  assert.equal(at("slide.title"), lineOf("  ink-strong:"));
  assert.equal(at("display"), lineOf("  display:"));
  assert.equal(at("inverse"), lineOf("  inverse:"));
  // Not written yet: the nearest key on the way, so the cursor is where it would go.
  assert.equal(at("body"), lineOf("fonts:"));
  assert.equal(themeSourcePath("document.page"), null);
});
