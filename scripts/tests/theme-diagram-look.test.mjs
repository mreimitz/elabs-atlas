/**
 * DG-550: the diagram look a theme carries (`diagram.technical`, `diagram.visual`), a partial
 * style profile merged over the shipped profile of that lens.
 *
 * - D5: a look naming an identity field, or a wrong value, is refused by theme validation with
 *   the field's path; a valid look and the colour roles beside it pass.
 * - Merging: nearest layer first, key by key; a profile is never changed in place.
 * - D1: a theme without a look resolves exactly as before (no `diagramLook` key, the default
 *   theme stays the default, the same cache key), and the shipped profiles are the base texts.
 * - A theme with a look carries it to the content theme and its key, and the drawn profiles take
 *   it; a merged profile that breaks the profile contract keeps the shipped one.
 * - D3 (pack check): an edition's own profiles become the base package's look; the base profiles
 *   plus that look alone draw every look field the edition's files draw. A value a look cannot
 *   hold is refused at build, never lost.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/theme-diagram-look.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse as parseYaml } from "yaml";
import {
  DIAGRAM_LOOK_RULES,
  applyDiagramLook,
  cleanDiagramLook,
  diagramLookIssues,
  lookFromProfiles,
  mergeDiagramLooks,
} from "../../src/spec/theme-diagram-look.mjs";
import {
  SHIPPED_BASE,
  mergeThemeLayers,
} from "../../src/spec/theme-resolution.mjs";
import {
  contentThemeKey,
  diagramLookOf,
  resolveContentTheme,
} from "../../src/themes/content-root.mjs";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import { validateTheme } from "../../server/managed/theme.mjs";
import { editionLook } from "../../server/organization-pack-plugin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const baseText = (id) =>
  readFileSync(`${root}/src/style/profiles/${id}.yaml`, "utf8");

const THEME = { theme: "look-probe", version: "1.0.0", extends: "base" };
const messages = (diagram) =>
  validateTheme({ ...THEME, diagram }).map((d) => [d.path, d.message]);

test("D5: a valid look and the colour roles beside it pass theme validation", () => {
  assert.deepEqual(
    messages({
      hero: "#ff0000",
      visual: {
        zones: { radius: 2, accents: { sources: "var(--primary)" } },
        boxes: { title: { weight: 500, align: "left" } },
        flows: { data: { width: 2, dash: "6 4" }, arrowheads: "none" },
      },
      technical: {
        roles: { hero: { fill: "#123456" } },
        pills: { enabled: false },
      },
    }),
    [],
  );
});

test("D5: an identity field, a wrong value or an empty look is refused with its path", () => {
  const [identity] = messages({ technical: { profile: "x" } });
  assert.match(identity[1], /^diagram\.technical takes ground, typography/);
  assert.match(identity[1], /profile is not one of them/);
  for (const field of ["title", "lens", "owners", "vocabulary"])
    assert.ok(
      !Object.hasOwn(DIAGRAM_LOOK_RULES.fields, field),
      `${field} is not part of a look`,
    );
  assert.deepEqual(messages({ visual: { zones: { radius: 40 } } }), [
    [
      "/diagram/visual/zones/radius",
      "diagram.visual.zones.radius must be a number from 0 to 32.",
    ],
  ]);
  assert.equal(
    messages({ visual: { roles: { hero: { fill: "oklch(1 0 0)" } } } }).length,
    1,
  );
  assert.match(messages({ visual: {} })[0][1], /holds one or more of/);
  assert.equal(
    messages({ visual: { boxes: { title: { weight: 650 } } } }).length,
    1,
  );
});

test("the look's own check agrees with the schema and ignores prototype keys", () => {
  assert.deepEqual(diagramLookIssues({ zones: { radius: 4 } }), []);
  assert.equal(diagramLookIssues({ zones: { radius: 33 } }).length, 1);
  assert.equal(diagramLookIssues({ nope: 1 }).length, 1);
  const hostile = JSON.parse(
    '{"__proto__":{"polluted":true},"zones":{"radius":3}}',
  );
  assert.deepEqual(cleanDiagramLook(hostile), { zones: { radius: 3 } });
  const merged = applyDiagramLook({ zones: { radius: 6 } }, hostile);
  assert.equal({}.polluted, undefined);
  assert.equal(merged.zones.radius, 3);
});

test("looks merge nearest first, key by key, and never change a profile in place", () => {
  const near = { visual: { zones: { radius: 2 } } };
  const far = {
    visual: { zones: { radius: 9, accentHeight: 3 } },
    technical: { pills: { enabled: false } },
  };
  assert.deepEqual(mergeDiagramLooks([near, undefined, far]), {
    visual: { zones: { radius: 2, accentHeight: 3 } },
    technical: { pills: { enabled: false } },
  });
  assert.equal(mergeDiagramLooks([undefined, {}, null]), null);
  const profile = Object.freeze({
    zones: Object.freeze({ radius: 6, accentHeight: 4 }),
    title: "kept",
  });
  const out = applyDiagramLook(profile, { zones: { radius: 1 } });
  assert.deepEqual(out, {
    zones: { radius: 1, accentHeight: 4 },
    title: "kept",
  });
  assert.equal(applyDiagramLook(profile, undefined), profile);
  assert.equal(applyDiagramLook(profile, { title: "changed" }), profile);
});

test("D1: a theme without a look resolves exactly as before", () => {
  assert.equal(
    SHIPPED_BASE.diagramLook,
    undefined,
    "the neutral pack has no look",
  );
  const effective = mergeThemeLayers(
    [{ origin: "plain", layer: { diagram: { hero: "#ff0000" } } }],
    SHIPPED_BASE,
    { name: "plain", version: "1.0.0" },
  );
  assert.equal(Object.hasOwn(effective, "diagramLook"), false);
  const corporate = resolveContentTheme(CORPORATE_THEME);
  assert.equal(
    corporate,
    resolveContentTheme(null),
    "the default stays the default",
  );
  assert.equal(contentThemeKey(CORPORATE_THEME), "");
  assert.equal(diagramLookOf(CORPORATE_THEME), null);
  const resolved = resolveContentTheme(effective);
  assert.equal(Object.hasOwn(resolved, "diagramLook"), false);
  // The key of a theme without a look is the one DG-549 computed: name and a hash of both schemes.
  let hash = 5381;
  const text = JSON.stringify([resolved.light, resolved.dark]);
  for (let i = 0; i < text.length; i += 1)
    hash = (Math.imul(hash, 33) ^ text.charCodeAt(i)) >>> 0;
  assert.equal(
    contentThemeKey(effective),
    `${resolved.name}.${hash.toString(36)}`,
  );
});

test("D1: the shipped profiles are the base texts when the pack has no look", async () => {
  const { BUILTIN_PROFILES } = await load("src/style/builtins.ts");
  const { loadProfiles } = await load("src/style/load-profiles.ts");
  const plain = loadProfiles(
    new Map([
      ["atlas-clean", baseText("atlas-clean")],
      ["marketecture", baseText("marketecture")],
    ]),
  );
  assert.deepEqual(plain.issues, []);
  assert.deepEqual(BUILTIN_PROFILES, plain.profiles);
});

test("a theme's look reaches its content theme, its key and the drawn profiles", async () => {
  const look = {
    visual: { zones: { radius: 14 }, roles: { hero: { fill: "#112233" } } },
  };
  const effective = mergeThemeLayers(
    [
      {
        origin: "child",
        layer: { diagram: { technical: { pills: { enabled: false } } } },
      },
      {
        origin: "parent",
        layer: {
          diagram: { ...look, technical: { pills: { enabled: true } } },
        },
      },
    ],
    SHIPPED_BASE,
    { name: "child", version: "1.0.0" },
  );
  assert.deepEqual(effective.diagramLook, {
    visual: look.visual,
    technical: { pills: { enabled: false } },
  });
  const without = mergeThemeLayers(
    [{ origin: "child", layer: {} }],
    SHIPPED_BASE,
    {
      name: "child",
      version: "1.0.0",
    },
  );
  assert.notEqual(contentThemeKey(effective), contentThemeKey(without));
  const carried = diagramLookOf(effective);
  assert.deepEqual(carried, effective.diagramLook);
  assert.ok(Object.isFrozen(carried.visual.zones));
  // A published snapshot stores the resolved theme; it reads back with its look.
  const stored = JSON.parse(JSON.stringify(resolveContentTheme(effective)));
  assert.deepEqual(diagramLookOf(stored), effective.diagramLook);

  const { BUILTIN_PROFILES } = await load("src/style/builtins.ts");
  const { profilesWithLook } = await load("src/style/theme-look.ts");
  assert.equal(profilesWithLook(BUILTIN_PROFILES, null), BUILTIN_PROFILES);
  const drawn = profilesWithLook(BUILTIN_PROFILES, carried);
  assert.equal(
    profilesWithLook(BUILTIN_PROFILES, carried),
    drawn,
    "cached by look",
  );
  const visual = drawn.get("marketecture");
  assert.equal(visual.zones.radius, 14);
  assert.equal(visual.roles.hero.fill, "#112233");
  assert.equal(visual.title, BUILTIN_PROFILES.get("marketecture").title);
  assert.equal(drawn.get("atlas-clean").pills.enabled, false);
  assert.equal(BUILTIN_PROFILES.get("marketecture").zones.radius, 6);
});

test("under the application's theme a visual diagram draws the non-colour fields its theme's look sets", async () => {
  const {
    BUILTIN_PROFILES,
    profilesWithLook,
    THEME_LOOK,
    profileShape,
    resolveStyle,
    themeBindingFor,
    DiagramStyleProvider,
    LanePanelNode,
  } = await load("scripts/tests/helpers/theme-look-entry.ts");
  const { createElement: h } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const look = Object.freeze({
    visual: {
      zones: { radius: 0 },
      boxes: { title: { weight: 400 } },
      flows: { data: { width: 5, dash: "6 5" }, control: { marker: "none" } },
      roles: { hero: { fill: "#112233" } },
    },
  });
  const styled = (profiles) =>
    resolveStyle({ theme: themeBindingFor("light"), profiles });
  const plain = styled(BUILTIN_PROFILES);
  const themed = styled(
    profilesWithLook(BUILTIN_PROFILES, look, { drawn: true }),
  );
  // Both lenses follow the application's theme, so no colour of the look is drawn...
  assert.equal(themed.visual.ground.followTheme, true);
  assert.deepEqual(themed.visual[THEME_LOOK], look.visual);
  // ...and of the rest only what the look wrote: a field it left out keeps the lens's drawing.
  assert.deepEqual(profileShape(plain.visual), {
    flows: { data: {}, control: {} },
  });
  assert.deepEqual(profileShape(themed.visual), {
    zoneRadius: 0,
    titleWeight: 400,
    flows: { data: { width: 5, dash: "6 5" }, control: { marker: "none" } },
  });
  // The edition's look (builtins) is merged but not drawn under the application's theme.
  assert.equal(
    profilesWithLook(BUILTIN_PROFILES, look).get("marketecture")[THEME_LOOK],
    undefined,
  );
  assert.equal(
    JSON.stringify(themed.visual).includes("atlas.themeLook"),
    false,
    "no JSON sees the record",
  );
  // A fixed profile draws all of its own.
  const fixed = {
    ...themed.visual,
    ground: { ...themed.visual.ground, followTheme: false },
  };
  assert.equal(profileShape(fixed).zoneRadius, 0);
  assert.equal(profileShape(fixed).flows.data.width, 5);
  assert.equal(profileShape(fixed).titleAlign, fixed.boxes.title.align);
  // A lane panel draws the look's radius; without a look, its class's radius as before.
  const panel = (value) =>
    renderToStaticMarkup(
      h(
        DiagramStyleProvider,
        { value },
        h(LanePanelNode, { data: { title: "Lane", role: "sources" } }),
      ),
    );
  assert.match(panel(themed), /border-radius:0(px)?[;"]/);
  assert.doesNotMatch(panel(plain), /style=/);
});

test("D3 (pack check): an edition's profiles become its base package's look", async () => {
  const visual = parseYaml(baseText("marketecture"));
  visual.profile = "edition-visual";
  visual.title = "Edition visual";
  visual.zones.radius = 10;
  visual.roles.hero.fill = "#0a3d62";
  visual.flows.arrowheads = "none";
  visual.boxes.title.align = "left";
  const technical = parseYaml(baseText("atlas-clean"));
  technical.pills.enabled = !technical.pills.enabled;
  const { stringify } = await import("yaml");
  const texts = {
    marketecture: stringify(visual),
    "atlas-clean": stringify(technical),
  };
  const look = editionLook(texts);
  assert.deepEqual(look, {
    visual: {
      roles: { hero: { fill: "#0a3d62" } },
      zones: { radius: 10 },
      boxes: { title: { align: "left" } },
      flows: { arrowheads: "none" },
    },
    technical: { pills: { enabled: technical.pills.enabled } },
  });
  // The base profiles plus that look alone draw what the edition's files draw.
  const { loadProfiles } = await load("src/style/load-profiles.ts");
  const { profilesWithLook } = await load("src/style/theme-look.ts");
  const base = loadProfiles(
    new Map([
      ["atlas-clean", baseText("atlas-clean")],
      ["marketecture", baseText("marketecture")],
    ]),
  ).profiles;
  const fromLook = profilesWithLook(base, look);
  const lookFields = (profile) => cleanDiagramLook(profile);
  assert.deepEqual(
    lookFields(fromLook.get("marketecture")),
    lookFields(visual),
  );
  assert.deepEqual(
    lookFields(fromLook.get("atlas-clean")),
    lookFields(technical),
  );
  // The base package carries it: every theme's effective look starts from it.
  const editionBase = { ...SHIPPED_BASE, diagramLook: look };
  const effective = mergeThemeLayers(
    [{ origin: "t", layer: { diagram: { visual: { zones: { radius: 3 } } } } }],
    editionBase,
  );
  assert.equal(effective.diagramLook.visual.zones.radius, 3);
  assert.equal(effective.diagramLook.visual.roles.hero.fill, "#0a3d62");
  // A pack with no profiles of its own has no look.
  assert.equal(editionLook({}), null);
});

test("D3: an edition value a look cannot hold is refused at build, never lost", () => {
  const visual = parseYaml(baseText("marketecture"));
  visual.roles.hero.fill = "oklch(0.5 0.1 200)";
  assert.deepEqual(
    lookFromProfiles(
      { marketecture: parseYaml(baseText("marketecture")) },
      { marketecture: visual },
    ).leftOut,
    ["marketecture.roles.hero.fill"],
  );
  assert.throws(
    () => editionLook({ marketecture: JSON.stringify(visual) }, "edition"),
    /dialect\.profiles draws marketecture\.roles\.hero\.fill/,
  );
});

test("an effective theme with a look stays inside the API contract's EffectiveTheme", async () => {
  const { default: Ajv2020 } = await import("ajv/dist/2020.js");
  const { default: addFormats } = await import("ajv-formats");
  const { presentResolution } =
    await import("../../server/managed/design-resolution.mjs");
  const api = JSON.parse(
    readFileSync(`${root}/schema/managed-api.v1.json`, "utf8"),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema({ $id: "managed-api", components: api.components });
  const valid = ajv.compile({
    $ref: "managed-api#/components/schemas/EffectiveTheme",
  });
  const effective = mergeThemeLayers(
    [
      {
        origin: "theme:harbour",
        layer: { diagram: { visual: { zones: { radius: 14 } } } },
      },
    ],
    SHIPPED_BASE,
    { name: "harbour", version: "1.0.0" },
  );
  assert.deepEqual(effective.diagramLook, {
    visual: { zones: { radius: 14 } },
  });
  const answer = presentResolution({
    theme: { name: "harbour", version: "1.0.0", publicationId: null },
    design: null,
    package: null,
    chain: [],
    problems: [],
    defaults: [],
    effective,
  });
  assert.equal(valid(answer), true, JSON.stringify(valid.errors));
  assert.deepEqual(answer.effective.diagramLook, effective.diagramLook);
});
