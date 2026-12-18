// DG-321 D1 (RS-27 concept §3.2, H11): the React-free CSS of a content root
// (src/spec/theme-css.mjs). The output for the fixture theme `event` (over `corporate`, over base)
// equals the checked-in snapshot (the active pack's, DG-353) and holds no key outside brand-ui's THEME_TOKEN_NAMES and the
// extension schema (schema/theme.v1.json), both read independently of the emitter.
//
// After an intended change, rewrite the snapshot with
//   ATLAS_WRITE_THEME_SNAPSHOT=1 node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/theme-css.test.mjs
// and review its diff.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { THEME_TOKEN_NAMES } from "@elabs-ai/components-tokens";
import { parse } from "yaml";
import {
  createDesignIndex,
  mergeThemeLayers,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";
import { COLOUR_PATTERN } from "../../server/managed/theme-schema.mjs";
import {
  COLOUR,
  emitThemeRoot,
  themePropertyNames,
  themeRootProperties,
  themeRootStyle,
} from "../../src/spec/theme-css.mjs";
import {
  TYPEFACE_ROLES,
  typefaceProperty,
} from "../../src/spec/theme-typefaces.mjs";
import { packFixturesPath } from "./helpers/dialect-fixtures.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
// DG-353: a role the fixture leaves unset takes the active pack's default, so the expected output
// is the active pack's: `pack/<id>/checks/fixtures/design/` when the pack keeps one, else the
// base's (the neutral pack's defaults).
const PACK_SNAPSHOT = packFixturesPath("design/event.theme-root.snapshot.json");
const SNAPSHOT = existsSync(PACK_SNAPSHOT)
  ? pathToFileURL(PACK_SNAPSHOT).href
  : "tests/fixtures/design/event.theme-root.snapshot.json";
const themeSchema = JSON.parse(read("schema/theme.v1.json"));

const fixtureEffective = () =>
  resolveTheme(
    { kind: "diagram", data: { theme: "event" } },
    createDesignIndex({
      themes: [
        {
          publicationId: "p-corporate",
          createdAt: "1",
          manifest: parse(read("tests/fixtures/design/corporate.theme.yaml")),
        },
        {
          publicationId: "p-event",
          createdAt: "2",
          manifest: parse(read("tests/fixtures/design/event.theme.yaml")),
        },
      ],
    }),
  ).effective;

/** The names the schema allows: brand-ui's tokens, `--atlas-brand-<group>-<role>` and the typeface roles. */
const schemaNames = () => {
  const names = new Set(THEME_TOKEN_NAMES);
  for (const [group, spec] of Object.entries(themeSchema.properties))
    if (!["tokens", "artwork", "logos"].includes(group) && spec.properties)
      for (const [role, field] of Object.entries(spec.properties))
        // DG-550: the diagram look (`diagram.technical`, `diagram.visual`) is a style profile, not a colour role.
        if (field.$ref !== "#/$defs/diagram-look")
          names.add(`--atlas-brand-${group}-${role}`);
  // DG-549 part 2: a font role whose family has files draws through `--atlas-typeface-<role>`.
  for (const role of TYPEFACE_ROLES) names.add(typefaceProperty(role));
  return names;
};

test("the emitter's output for the fixture theme equals the checked-in snapshot", () => {
  const output = emitThemeRoot(fixtureEffective());
  const text = `${JSON.stringify(output, null, 2)}\n`;
  if (process.env.ATLAS_WRITE_THEME_SNAPSHOT === "1")
    writeFileSync(new URL(SNAPSHOT, root), text);
  assert.equal(text, read(SNAPSHOT));
});

test("the output holds no key outside THEME_TOKEN_NAMES and the extension schema", () => {
  const output = emitThemeRoot(fixtureEffective());
  const allowed = schemaNames();
  assert.deepEqual(Object.keys(output.attributes), ["data-atlas-theme"]);
  for (const scheme of ["light", "dark"]) {
    const names = Object.keys(output[scheme].properties);
    assert.ok(names.length > 0, scheme);
    for (const name of names)
      assert.ok(allowed.has(name), `${scheme}: ${name}`);
    assert.deepEqual(output[scheme].rejected, [], scheme);
  }
  for (const name of themePropertyNames())
    assert.ok(allowed.has(name), `the emitter's own list: ${name}`);
});

test("the fixture output: the theme's name, its overridden tokens per scheme, every role, quoted fonts", () => {
  const output = emitThemeRoot(fixtureEffective());
  assert.equal(output.attributes["data-atlas-theme"], "event");
  const { light, dark } = output;
  assert.equal(light.properties["--primary"], "oklch(0.55 0.2 300)");
  assert.equal(dark.properties["--primary"], "oklch(0.72 0.16 300)");
  assert.equal(
    Object.hasOwn(light.properties, "--card"),
    false,
    "a token nobody overrode is left to the page",
  );
  assert.equal(light.properties["--atlas-brand-brand-accent"], "#7B2D8E");
  assert.equal(dark.properties["--atlas-brand-brand-accent"], "#B784C6");
  assert.equal(light.properties["--atlas-brand-diagram-ground"], "#0E2340");
  assert.equal(dark.properties["--atlas-brand-illustration-wash"], "#1C2A2E");
  assert.equal(
    light.properties["--atlas-brand-fonts-display"],
    '"Source Sans 3"',
  );
  const roles = schemaNames();
  for (const name of roles)
    if (name.startsWith("--atlas-brand-"))
      assert.ok(
        Object.hasOwn(light.properties, name),
        `every role is emitted: ${name}`,
      );
  assert.equal(light.style, themeRootStyle(fixtureEffective(), "light"));
  assert.ok(
    light.style.startsWith(
      "--primary: oklch(0.55 0.2 300); --atlas-brand-brand-surface: ",
    ),
  );
});

test("the emitter never targets the app shell: no selector, no :root, no data-theme", () => {
  const output = emitThemeRoot(fixtureEffective());
  assert.deepEqual(Object.keys(output.attributes), ["data-atlas-theme"]);
  for (const scheme of ["light", "dark"]) {
    const text = [
      ...Object.entries(output[scheme].properties).flat(),
      output[scheme].style,
    ].join("\n");
    for (const shell of [":root", "data-theme", "{", "}", "<"])
      assert.equal(text.includes(shell), false, `${scheme}: ${shell}`);
  }
  const source = read("src/spec/theme-css.mjs").replace(
    /\/\*\*[\s\S]*?\*\//g,
    "",
  );
  assert.doesNotMatch(source, /:root|document\.|\bwindow\b|data-theme"/);
  assert.doesNotMatch(source, /from "react"/);
});

test("a value that could break out of a declaration is left out and reported", () => {
  const effective = mergeThemeLayers([
    {
      origin: "content",
      layer: {
        tokens: { light: { "--primary": "red; } body { color: red" } },
        brand: { accent: "#123456</style>" },
      },
    },
  ]);
  const { properties, rejected } = themeRootProperties(effective, "light");
  const names = properties.map(([name]) => name);
  assert.equal(names.includes("--primary"), false);
  assert.equal(names.includes("--atlas-brand-brand-accent"), false);
  // The roles that default to the unsafe accent (slide, document, diagram, illustration) are
  // left out with it.
  assert.deepEqual(rejected.slice(0, 2), [
    { name: "--primary", reason: "unsafe-value" },
    { name: "--atlas-brand-brand-accent", reason: "unsafe-value" },
  ]);
  assert.ok(rejected.some((r) => r.name === "--atlas-brand-slide-accent"));
  assert.ok(rejected.every((r) => r.reason === "unsafe-value"));
  for (const [name, value] of properties)
    assert.doesNotMatch(value, /[;{}<>]/, name);
  assert.deepEqual(themeRootProperties(effective, "sepia"), {
    properties: [],
    rejected: [],
  });
});

test("only the schema's grammars pass: colours for roles, family names for fonts, always quoted", () => {
  assert.equal(
    COLOUR,
    COLOUR_PATTERN,
    "the emitter's colour grammar is the schema's",
  );
  const cases = [
    ["url(https://x.example)", "a url"],
    ['red" onmouseover="alert(1)', "an attribute break-out"],
    ["red /*", "an open comment"],
  ];
  for (const [value, what] of cases) {
    const effective = mergeThemeLayers([
      {
        origin: "content",
        layer: {
          tokens: { light: { "--primary": value } },
          diagram: { ground: value },
        },
      },
    ]);
    const { properties, rejected } = themeRootProperties(effective, "light");
    const names = properties.map(([name]) => name);
    assert.equal(names.includes("--primary"), false, `token: ${what}`);
    assert.equal(
      names.includes("--atlas-brand-diagram-ground"),
      false,
      `role: ${what}`,
    );
    assert.deepEqual(
      rejected.filter((r) =>
        ["--primary", "--atlas-brand-diagram-ground"].includes(r.name),
      ),
      [
        { name: "--primary", reason: "unsafe-value" },
        { name: "--atlas-brand-diagram-ground", reason: "unsafe-value" },
      ],
      what,
    );
    for (const [, emitted] of properties)
      assert.equal(emitted.includes(value), false, what);
  }
  const font = mergeThemeLayers([
    {
      origin: "content",
      layer: { fonts: { display: 'Inter", x', body: "Source Sans 3" } },
    },
  ]);
  const { properties, rejected } = themeRootProperties(font, "light");
  const fonts = Object.fromEntries(
    properties.filter(([n]) => n.includes("-fonts-")),
  );
  assert.deepEqual(fonts, { "--atlas-brand-fonts-body": '"Source Sans 3"' });
  assert.deepEqual(rejected, [
    { name: "--atlas-brand-fonts-display", reason: "unsafe-value" },
  ]);
  // Plain numbers and lengths pass for base tokens (radius, weights), never for colour roles.
  const sized = mergeThemeLayers([
    {
      origin: "content",
      layer: {
        tokens: { light: { "--badge-radius": "0.5rem" } },
        diagram: { ground: "0.5rem" },
      },
    },
  ]);
  const out = themeRootProperties(sized, "light");
  assert.ok(
    out.properties.some(([n, v]) => n === "--badge-radius" && v === "0.5rem"),
  );
  assert.deepEqual(out.rejected, [
    { name: "--atlas-brand-diagram-ground", reason: "unsafe-value" },
  ]);
});

test("the base theme emits no token and every role at its default; the name falls back to base", () => {
  const output = emitThemeRoot(mergeThemeLayers([]));
  assert.equal(output.attributes["data-atlas-theme"], "base");
  assert.equal(
    Object.keys(output.light.properties).some(
      (name) => !name.startsWith("--atlas-brand-"),
    ),
    false,
  );
  assert.equal(
    emitThemeRoot({ ...mergeThemeLayers([]), name: "Bad Name" }).attributes[
      "data-atlas-theme"
    ],
    "base",
  );
});
