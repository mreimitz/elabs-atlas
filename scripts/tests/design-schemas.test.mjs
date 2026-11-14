// DG-320 (RS-27 concept §3.1, §3.4, §3.6): the theme and document-design schemas, their plain
// refusals, the shared zone definition, and the additive widening of the story-template schema.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { parse } from "yaml";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import { THEME_TOKEN_NAMES as CONTRACT_NAMES } from "@elabs-ai/components-tokens";
import {
  THEME_SCHEMA,
  checkThemeChain,
  parseTheme,
  validateTheme,
} from "../../server/managed/theme.mjs";
import { THEME_TOKEN_NAMES } from "../../server/managed/theme-schema.mjs";
import {
  organizationName,
  packReservedThemeNames,
} from "../../server/managed/organization.mjs";
import {
  DOCUMENT_DESIGN_SCHEMA,
  parseDocumentDesign,
  validateDocumentDesign,
} from "../../server/managed/document-design.mjs";
import { ZONE_DEFS } from "../../server/managed/design-zone-schema.mjs";
import {
  SCHEMA_KEYWORDS,
  TEMPLATE_SCHEMA,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { pathToFileURL } from "node:url";
import {
  corporateAt100 as sampleAt100,
  corporateTest110 as sampleTest110,
} from "../../tests/fixtures/presentation-contract/corporate-sample-versions.mjs";
import {
  hasTestFixture,
  testFixturePath,
} from "./helpers/dialect-fixtures.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const fixture = async (name) =>
  parse(await read(`tests/fixtures/design/${name}`));
const ajv = new Ajv2020({ strict: true, allErrors: true });
const ajvTheme = ajv.compile(THEME_SCHEMA);
const ajvDocument = ajv.compile(DOCUMENT_DESIGN_SCHEMA);
const ajvTemplate = ajv.compile(TEMPLATE_SCHEMA);
const messages = (diagnostics) => diagnostics.map((d) => d.message);

const corporate = await fixture("corporate.theme.yaml");
const event = await fixture("event.theme.yaml");
const whitepaper = await fixture("whitepaper.document-design.yaml");
const themes = { corporate, event };
const lookup = (name) => themes[name] ?? null;

function keywordsOf(node, out = new Set()) {
  if (Array.isArray(node)) node.forEach((item) => keywordsOf(item, out));
  else if (node && typeof node === "object")
    for (const [key, value] of Object.entries(node)) {
      out.add(key);
      // Children of these hold names, not keywords.
      if (key === "properties" || key === "$defs")
        Object.values(value).forEach((item) => keywordsOf(item, out));
      else if (key !== "enum" && key !== "const" && key !== "required")
        keywordsOf(value, out);
    }
  return out;
}

test("the published schema files equal their managed sources", async () => {
  for (const [file, schema] of [
    ["schema/theme.v1.json", THEME_SCHEMA],
    ["schema/document-design.v1.json", DOCUMENT_DESIGN_SCHEMA],
    ["schema/story-template.v1.json", TEMPLATE_SCHEMA],
  ])
    assert.deepEqual(JSON.parse(await read(file)), schema, file);
});

test("the schemas use only keywords the built-in interpreter knows", () => {
  for (const schema of [THEME_SCHEMA, DOCUMENT_DESIGN_SCHEMA])
    for (const key of keywordsOf(schema))
      assert.ok(SCHEMA_KEYWORDS.includes(key), key);
});

test("the theme schema names exactly the brand-ui contract tokens", () => {
  assert.deepEqual([...THEME_TOKEN_NAMES], [...CONTRACT_NAMES]);
  assert.equal(THEME_TOKEN_NAMES.length, 241);
  assert.deepEqual(
    THEME_SCHEMA.properties.tokens.properties.light.propertyNames.enum,
    [...CONTRACT_NAMES],
  );
});

test("both theme fixtures validate, by the interpreter and by Ajv", async () => {
  for (const [name, theme] of Object.entries(themes)) {
    assert.deepEqual(validateTheme(theme, { lookup }), [], name);
    assert.equal(ajvTheme(theme), true, JSON.stringify(ajvTheme.errors));
  }
  const { manifest, diagnostics } = parseTheme(
    await read("tests/fixtures/design/event.theme.yaml"),
    { lookup },
  );
  assert.deepEqual(diagnostics, []);
  assert.equal(manifest.extends, "corporate");
});

test("the document design fixture validates, by the interpreter and by Ajv", async () => {
  assert.deepEqual(validateDocumentDesign(whitepaper), []);
  assert.equal(
    ajvDocument(whitepaper),
    true,
    JSON.stringify(ajvDocument.errors),
  );
  const { manifest } = parseDocumentDesign(
    await read("tests/fixtures/design/whitepaper.document-design.yaml"),
  );
  assert.equal(manifest.family, "whitepaper");
});

test("a theme with an unknown token key is refused with a plain sentence", () => {
  const theme = { ...event, tokens: { light: { "--brand-nope": "#123456" } } };
  assert.equal(ajvTheme(theme), false);
  assert.deepEqual(messages(validateTheme(theme, { lookup })), [
    "--brand-nope is not a base token. A theme may override only the 241 tokens of @elabs-ai/components-tokens@6.0.0, and --brand-nope is not one of them.",
  ]);
  const scheme = { ...event, tokens: { dusk: { "--primary": "#123456" } } };
  assert.deepEqual(messages(validateTheme(scheme)), [
    "tokens takes the schemes light and dark only; dusk is not a scheme.",
  ]);
});

test("a colour outside tokens and the extension groups is refused with a plain sentence", () => {
  const top = { ...event, accent: "#7B2D8E" };
  assert.equal(ajvTheme(top), false);
  assert.deepEqual(messages(validateTheme(top, { lookup })), [
    "accent is not part of a theme. A theme holds colours only under tokens (light, dark) or an extension group (brand, slide, document, diagram, illustration); fonts, logos and artwork have their own groups.",
  ]);
  const role = { ...event, diagram: { background: "#000000" } };
  assert.equal(ajvTheme(role), false);
  assert.match(
    messages(validateTheme(role))[0],
    /^background is not a diagram role\. The diagram roles are ground, hero, other,/,
  );
  const bad = { ...event, brand: { accent: "green; color: red" } };
  assert.equal(ajvTheme(bad), false);
  assert.deepEqual(messages(validateTheme(bad)), [
    "brand.accent must be a colour (#RRGGBB, oklch(), rgb(), hsl() or var(--token)), or a light and a dark colour.",
  ]);
  const scheme = { ...event, brand: { accent: { dusk: "#123456" } } };
  assert.equal(ajvTheme(scheme), false);
  assert.equal(validateTheme(scheme).length, 1);
});

test("extends deeper than 2 is refused with a plain sentence", () => {
  const third = { theme: "gala", version: "1.0.0", extends: "event" };
  assert.equal(ajvTheme(third), true, "depth is beyond the schema");
  assert.deepEqual(messages(validateTheme(third, { lookup })), [
    "gala extends event, which itself extends corporate. A theme extends base or a theme that extends base: at most 2 levels.",
  ]);
  assert.deepEqual(
    messages(checkThemeChain({ ...third, extends: "missing" }, lookup)),
    ["gala extends missing, which is not a readable theme."],
  );
  assert.deepEqual(
    messages(validateTheme({ ...third, extends: "gala" }, { lookup })),
    ["A theme cannot extend itself."],
  );
  assert.deepEqual(
    messages(validateTheme({ ...corporate, theme: "base" }, { lookup })),
    ["base is the shipped theme's name; a stored theme needs another name."],
  );
  // DG-320 fix round 1: the active pack's theme family names (`theme.reservedNames`) are reserved
  // too; the default pack's own name and migration 081 are pack/<id>/checks/design-schemas.test.mjs.
  for (const name of packReservedThemeNames)
    assert.deepEqual(
      messages(validateTheme({ ...corporate, theme: name }, { lookup })),
      [
        `${name} is the name of the shipped ${organizationName} theme; a stored theme needs another name.`,
      ],
    );
});

test("a document design refuses an unknown family, a stray colour and a page zone outside the page", () => {
  assert.deepEqual(
    messages(validateDocumentDesign({ ...whitepaper, family: "brochure" })),
    ["family must be plain or whitepaper, the fixed document layouts."],
  );
  assert.deepEqual(
    messages(validateDocumentDesign({ ...whitepaper, accent: "#009845" })),
    [
      "accent is not part of a document design. Colours, fonts and logos go under overrides.",
    ],
  );
  assert.deepEqual(
    messages(
      validateDocumentDesign({
        ...whitepaper,
        overrides: { tokens: { light: { "--nope": "1px" } } },
      }),
    ),
    [
      "--nope is not a base token. A document design may override only the 241 tokens of @elabs-ai/components-tokens@6.0.0, and --nope is not one of them.",
    ],
  );
  const zones = {
    wide: {
      content: { art: "streak-light" },
      on: "layout:cover",
      rect: { x: 0, y: 0, w: 1.5, h: 1 },
    },
  };
  assert.deepEqual(messages(validateDocumentDesign({ ...whitepaper, zones })), [
    "Zone wide: a document has no layouts, so a document zone is on cover, chapter or every.",
    "Zone wide: a document zone's rect is in page shares from 0 to 1, and w is 1.5.",
  ]);
});

test("one zone definition is shared by the story and document design schemas", () => {
  for (const name of Object.keys(ZONE_DEFS)) {
    assert.deepEqual(TEMPLATE_SCHEMA.$defs[name], ZONE_DEFS[name], name);
    assert.deepEqual(DOCUMENT_DESIGN_SCHEMA.$defs[name], ZONE_DEFS[name], name);
  }
  const unplaced = {
    zones: { a: { content: { logo: "primary" }, on: "every" } },
  };
  assert.equal(ajvDocument({ ...whitepaper, ...unplaced }), false);
  assert.equal(
    validateDocumentDesign({ ...whitepaper, ...unplaced }).length,
    1,
  );
});

// Every story template Atlas stores today: the fixture versions of the corporate one and the
// shipped seeds (the base templates with the active pack's layered over them; the default pack's
// corporate seed is asserted by pack/<id>/checks/design-schemas.test.mjs).
async function storedTemplates() {
  // The two fixture versions derived from the neutral 1.1.2 sample, under every pack.
  const out = {
    "sample corporate 1.0.0": sampleAt100(),
    "sample corporate 1.1.0-test": sampleTest110(),
  };
  // The fixture versions of the corporate template ship with the active pack, when it has them.
  const versions =
    "tests/fixtures/presentation-contract/corporate-versions.mjs";
  if (hasTestFixture(versions)) {
    const { corporateAt100, corporateTest110 } = await import(
      pathToFileURL(testFixturePath(versions)).href
    );
    out["fixture corporate 1.0.0"] = corporateAt100();
    out["fixture corporate 1.1.0-test"] = corporateTest110();
  }
  // DG-348: the base templates with the active organization pack's layered over them.
  const templates = `${layeredWorkspace()}/templates`;
  for (const file of await readdir(templates))
    if (file.endsWith(".story-template.yaml"))
      out[`workspace ${file}`] = await readFile(`${templates}/${file}`, "utf8");
  return out;
}

test("every stored story template still validates against the widened schema", async () => {
  const templates = await storedTemplates();
  assert.ok(Object.keys(templates).length >= 2);
  for (const [name, text] of Object.entries(templates)) {
    assert.deepEqual(parseTemplate(text).diagnostics, [], name);
    assert.equal(
      ajvTemplate(parse(text)),
      true,
      `${name}: ${JSON.stringify(ajvTemplate.errors)}`,
    );
  }
});
