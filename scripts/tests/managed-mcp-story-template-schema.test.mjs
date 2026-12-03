/**
 * DG-466: `story_template_schema` serves the story template (story design) JSON Schema, every key
 * with a one-line description, to any key holder, statically. The schema cannot drift from the
 * check story_template_write runs: the served object is the one `validateTemplate` interprets,
 * and this file proves both directions on real designs:
 *
 * - every key the validator accepts is in the schema: each closed object of an accepted design,
 *   given one key the schema does not name, is refused;
 * - the schema names no key the validator refuses: every key path the schema names is used by
 *   an accepted design, except the listed context rules the check adds beside the schema
 *   (`CONTEXT_REFUSALS`), each proven refused and stated in the key's description.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import {
  TEMPLATE_SCHEMA,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { describeAuthoringCapabilities } from "../../server/managed/mcp/authoring-capabilities.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { STORY_GUIDE } from "../../server/managed/mcp/story-guide.mjs";

const NAME = "story_template_schema";
const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PERSON = { id: ID(1), objectId: ID(101) };

// ── The schema as a tree of key paths ─────────────────────────────────────────────────────────
// A path is the keys from the root joined by `.`: `*` for any entry of a map, `[]` for an array
// item. An `anyOf` merges its branches into one path; a `oneOf` keeps each branch apart (`|n`),
// since exactly one holds, so a key of one branch is not taken for a key of another.

const resolve = (node) => {
  while (node && typeof node === "object" && typeof node.$ref === "string") {
    assert.match(node.$ref, /^#\/\$defs\/[A-Za-z-]+$/, node.$ref);
    node = TEMPLATE_SCHEMA.$defs[node.$ref.slice("#/$defs/".length)];
    assert.ok(node, "every reference resolves");
  }
  return node;
};

function schemaTree() {
  const nodes = new Map();
  const at = (path) => {
    if (!nodes.has(path))
      nodes.set(path, {
        keys: new Map(),
        map: false,
        closed: false,
        branches: [],
      });
    return nodes.get(path);
  };
  const visit = (raw, path) => {
    const node = resolve(raw);
    if (!node || typeof node !== "object") return;
    const entry = at(path);
    for (const branch of node.anyOf ?? []) visit(branch, path);
    (node.oneOf ?? []).forEach((branch, index) => {
      entry.branches.push({
        path: `${path}|${index}`,
        schema: resolve(branch),
      });
      visit(branch, `${path}|${index}`);
    });
    for (const [key, sub] of Object.entries(node.properties ?? {})) {
      if (!entry.keys.has(key)) entry.keys.set(key, []);
      entry.keys.get(key).push(sub);
      visit(sub, `${path}.${key}`);
    }
    if (node.additionalProperties === false) entry.closed = true;
    if (
      node.additionalProperties &&
      typeof node.additionalProperties === "object"
    ) {
      entry.map = true;
      visit(node.additionalProperties, `${path}.*`);
    }
    if (node.items) visit(node.items, `${path}[]`);
  };
  visit(TEMPLATE_SCHEMA, "");
  return nodes;
}

const TREE = schemaTree();
const SCHEMA_KEYS = [...TREE].flatMap(([path, entry]) =>
  [...entry.keys.keys()].map((key) => `${path}.${key}`),
);

/** The one `oneOf` branch a value takes: its required keys present, its constants met. */
function branchOf(entry, value) {
  const fits = entry.branches.filter(({ schema }) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return schema.type !== "object";
    if ((schema.required ?? []).some((key) => !Object.hasOwn(value, key)))
      return false;
    return Object.entries(value).every(([key, item]) => {
      const sub = schema.properties?.[key];
      if (!sub) return false;
      if (Object.hasOwn(sub, "const")) return item === sub.const;
      if (sub.enum && typeof item !== "object") return sub.enum.includes(item);
      return true;
    });
  });
  assert.equal(fits.length, 1, `one branch fits ${JSON.stringify(value)}`);
  return fits[0].path;
}

/**
 * Every object of a design with its schema path and its place (keys from the root): the key
 * paths it uses go to `used`; a key the schema does not name at its place is a failure.
 */
function walk(value, path = "", place = [], seen = []) {
  let entry = TREE.get(path);
  if (entry?.branches.length) {
    path = branchOf(entry, value);
    entry = TREE.get(path);
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      walk(item, `${path}[]`, [...place, index], seen),
    );
    return seen;
  }
  if (!value || typeof value !== "object" || !entry) return seen;
  seen.push({ path, place, entry });
  for (const [key, item] of Object.entries(value)) {
    const next = entry.keys.has(key)
      ? `${path}.${key}`
      : entry.map
        ? `${path}.*`
        : assert.fail(`${path}.${key} is not in the schema`);
    walk(item, next, [...place, key], seen);
  }
  return seen;
}

/** The key paths a design really holds (not merely the keys its schema node offers). */
function heldKeys(design) {
  const held = new Set();
  for (const { path, place, entry } of walk(design)) {
    const value = place.reduce((node, key) => node[key], design);
    for (const key of Object.keys(value))
      if (entry.keys.has(key)) held.add(`${path}.${key}`);
  }
  return held;
}

const errorsOf = (design) =>
  validateTemplate(design).filter((d) => d.severity === "error");

// ── Accepted designs: the shipped ones and variants that use every remaining key ──────────────

const corporate = () =>
  parse(read("tests/fixtures/design/corporate.story-template.yaml"));
const SHIPPED = [
  "tests/fixtures/design/corporate.story-template.yaml",
  "tests/fixtures/design/deck-rebuild.story-template.yaml",
  "pack/neutral/workspace/templates/corporate.story-template.yaml",
].map((path) => ({ label: path, design: parse(read(path)) }));

/** The corporate fixture with every optional key it leaves out, each with a legal value. */
function complete(background) {
  const design = corporate();
  design.printSize = { width: 960, height: 540 };
  design.printOutline = false;
  design["theme-version"] = "1.0.0";
  design.zones = {
    art: {
      content: { art: "contrail-top" },
      on: "cover",
      anchor: "top-right",
      size: 0.5,
      bleed: true,
      flip: false,
      every: 2,
      alternate: true,
      description: "A placement for the test.",
    },
    mark: {
      content: { logo: "primary" },
      on: "layout:cover",
      rect: { x: 10, y: 10, w: 100, h: 50 },
    },
    note: { content: { text: "footnote" }, on: "chapter", anchor: "bottom" },
  };
  design.waitingScreen = {
    source: "--- {#s-waiting layout=cover}\n# Waiting\n",
  };
  design.stage = { transition: "fade", background };
  design.title = { keyPhrase: "accent" };
  design.layouts.cover.regions.title.align = "center";
  design.primitives.card.description = "A card with a title and a body.";
  // One attribute of each type, with every optional key its type takes.
  design.primitives.probe = {
    form: "leaf",
    parents: ["@region"],
    attributes: {
      label: { type: "string", max: 40, required: false, default: "Label" },
      tone: { type: "enum", values: ["a", "b"], required: false, default: "a" },
      count: { type: "int", min: 0, max: 9, required: false, default: 1 },
      icon: { type: "icon", required: false },
      pictures: { type: "image-list", max: 3, required: false },
      wide: { type: "boolean", required: false, default: false },
    },
  };
  design.motion = {
    ...design.motion,
    exits: ["disappear"],
    speeds: { fast: 200, base: 400, slow: 700 },
    easings: ["standard", "enter", "exit"],
    meaning: { continue: "fade", explore: "zoom", goto: "slide" },
  };
  design.vocabulary.panels.card = {
    ...design.vocabulary.panels.card,
    ink: "ink",
    border: "muted",
    borderWidth: 2,
  };
  design.vocabulary.table = {
    ...design.vocabulary.table,
    firstColumn: { ink: "ink-strong", weight: "bold" },
  };
  design.parts.master.html = "<div></div>";
  return design;
}

const VARIANTS = [
  ...SHIPPED,
  {
    label: "complete, a colour surround",
    design: complete({ kind: "colour", colour: "surface-dark-deep" }),
  },
  {
    label: "complete, a gradient surround",
    design: complete({
      kind: "gradient",
      from: "surface-dark",
      to: "surface-dark-deep",
      angle: 90,
    }),
  },
  {
    label: "complete, an image surround",
    design: complete({
      kind: "image",
      artwork: "cover-a",
      colour: "surface-dark",
    }),
  },
];

/**
 * Keys the schema allows at a path that the check refuses in one context, beside the schema:
 * each with a design using it, the refusal, and the description that states the rule.
 */
const CONTEXT_REFUSALS = Object.freeze({
  ".contrast.forbidden[].minPx": {
    design: () => {
      const design = corporate();
      design.contrast.forbidden[0].minPx = 24;
      return design;
    },
    refusal: /A forbidden pair takes no minPx/,
    described: [
      TEMPLATE_SCHEMA.$defs.pairs.items.properties.minPx,
      /allowed pair/,
    ],
  },
  ".contrast.forbidden[].weight": {
    design: () => {
      const design = corporate();
      design.contrast.forbidden[0].weight = "bold";
      return design;
    },
    refusal: /A forbidden pair takes no weight/,
    described: [
      TEMPLATE_SCHEMA.$defs.pairs.items.properties.weight,
      /allowed pair/,
    ],
  },
});

// ── The tool ──────────────────────────────────────────────────────────────────────────────────

test("story_template_schema is a static read for any key holder: the schema the check interprets", async () => {
  const touched = [];
  // Adapters that record any use: the tool must call none of them.
  const spy = (name) =>
    new Proxy(
      {},
      {
        get: (_target, key) =>
          typeof key === "string" && key !== "then"
            ? () => {
                touched.push(`${name}.${key}`);
                return undefined;
              }
            : undefined,
      },
    );
  for (const adapters of [
    {},
    {
      reads: spy("reads"),
      writes: spy("writes"),
      copies: spy("copies"),
      admin: {
        gate: async () => {
          touched.push("admin.gate");
          throw new Error("never asked");
        },
      },
    },
  ]) {
    const tools = createManagedTools(adapters);
    touched.length = 0; // what composing the registry reads is not the call's
    const entry = tools.find(({ name }) => name === NAME);
    assert.ok(entry, "offered whatever the composition passes");
    assert.equal(entry.write, false);
    assert.equal(entry.group, "admin");
    assert.equal(groupOf(NAME), "admin");
    assert.equal(entry.annotations.readOnlyHint, true);
    assert.equal(entry.annotations.idempotentHint, true);
    assert.deepEqual(entry.inputSchema.properties, {});
    assert.equal(entry.inputSchema.additionalProperties, false);
    const protocol = createMcpProtocol({ tools });
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: NAME, arguments: {} },
      },
      {
        // A person who is no administrator: the schema answers them too.
        actor: PERSON,
        bodyBytes: 64,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.notEqual(response.result.isError, true);
    const value = JSON.parse(response.result.content[0].text);
    assert.equal(value.kind, "story-template");
    assert.equal(value.schemaVersion, "1");
    assert.deepEqual(value.schema, TEMPLATE_SCHEMA);
    assert.deepEqual(
      value.schema,
      JSON.parse(read("schema/story-template.v1.json")),
      "the published contract",
    );
    const refused = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: NAME, arguments: { kind: "theme" } },
      },
      {
        actor: PERSON,
        bodyBytes: 64,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.equal(refused.result.isError, true);
    assert.equal(
      JSON.parse(refused.result.content[0].text).code,
      "invalid-request",
    );
  }
  assert.deepEqual(touched, [], "no adapter, gate or service is asked");
});

test("the capability descriptor and the contract list the schema read for mcp.connect alone", () => {
  const tools = createManagedTools({});
  const { entries } = describeAuthoringCapabilities(tools);
  assert.deepEqual(
    entries.find(
      ({ category, id }) => category === "schema" && id === "story-template",
    ),
    {
      category: "schema",
      id: "story-template",
      versions: ["1"],
      operations: [NAME],
    },
  );
  const contract = JSON.parse(read("schema/managed-api.v1.json"))[
    "x-managed-mcp"
  ];
  const entry = contract.tools.find(({ name }) => name === NAME);
  assert.deepEqual(
    { ...entry, authorization: undefined },
    {
      name: NAME,
      group: "admin",
      operations: [],
      actions: ["mcp.connect"],
      authorization: undefined,
    },
  );
  assert.match(entry.authorization, /Any key holder/);
});

// ── The schema itself ─────────────────────────────────────────────────────────────────────────

test("every key of the story template schema has a one-line description", () => {
  const missing = [];
  const check = (node, path) => {
    if (Array.isArray(node))
      return node.forEach((item, index) => check(item, `${path}/${index}`));
    if (!node || typeof node !== "object") return;
    for (const [key, sub] of Object.entries(node)) {
      if (key === "properties") {
        for (const [name, property] of Object.entries(sub)) {
          const ok =
            typeof property.description === "string" &&
            property.description.trim().length > 0 &&
            !property.description.includes("\n");
          if (!ok) missing.push(`${path}/properties/${name}`);
          check(property, `${path}/properties/${name}`);
        }
      } else if (key === "anyOf" && node.properties) {
        // A branch restating the type of a key its object declares (for a strict validator)
        // is no key of its own; the object's declaration carries the description.
        for (const branch of sub)
          for (const name of Object.keys(branch.properties ?? {}))
            assert.ok(
              Object.hasOwn(node.properties, name),
              `${path}: ${name} restated`,
            );
      } else if (!["enum", "const", "required"].includes(key))
        check(sub, `${path}/${key}`);
    }
  };
  check(TEMPLATE_SCHEMA, "#");
  assert.deepEqual(missing, []);
  assert.ok(SCHEMA_KEYS.length > 250, `${SCHEMA_KEYS.length} key paths`);
});

test("the schema names no key the validator refuses: accepted designs use every key", () => {
  const used = new Set();
  for (const { label, design } of VARIANTS) {
    assert.deepEqual(errorsOf(design), [], label);
    for (const key of heldKeys(design)) used.add(key);
  }
  const unused = SCHEMA_KEYS.filter(
    (key) => !used.has(key) && !Object.hasOwn(CONTEXT_REFUSALS, key),
  );
  assert.deepEqual(
    unused,
    [],
    "every schema key is used by an accepted design",
  );
  for (const [key, { design, refusal, described }] of Object.entries(
    CONTEXT_REFUSALS,
  )) {
    assert.ok(SCHEMA_KEYS.includes(key), key);
    assert.equal(used.has(key), false, `${key} is a context refusal`);
    const errors = errorsOf(design());
    assert.ok(
      errors.some(({ message }) => refusal.test(message)),
      `${key}: ${JSON.stringify(errors)}`,
    );
    const [node, rule] = described;
    assert.match(node.description, rule, `${key} states the rule`);
  }
  assert.match(
    TEMPLATE_SCHEMA.properties.contrast.properties.forbidden.description,
    /takes no `minPx` or `weight`/,
  );
});

// Guard: this behaviour predates DG-466 (the validator already refused unnamed keys), so it passes without the fix.
test("every key the validator accepts is in the schema: an unnamed key in any closed object is refused", () => {
  let checked = 0;
  for (const { label, design } of VARIANTS) {
    for (const { place, entry } of walk(design)) {
      if (!entry.closed || entry.map) continue;
      const changed = structuredClone(design);
      place.reduce((node, key) => node[key], changed)["not-a-key"] = true;
      assert.notDeepEqual(
        errorsOf(changed),
        [],
        `${label}: /${place.join("/")} takes an unnamed key`,
      );
      checked++;
    }
  }
  assert.ok(checked > 500, `${checked} closed objects checked`);
});

// ── Where an agent finds it ───────────────────────────────────────────────────────────────────

test("the story template tools, the story guide, the skill and the docs name story_template_schema", () => {
  const tools = createManagedTools({
    reads: {},
    writes: {},
    copies: {},
    admin: { gate: async () => {} },
  });
  const description = (name) =>
    tools.find((entry) => entry.name === name).description;
  assert.match(description("story_template_read"), /story_template_schema/);
  assert.match(description("story_template_write"), /story_template_schema/);
  assert.doesNotMatch(description("theme_read"), /story_template_schema/);
  assert.doesNotMatch(description("theme_write"), /story_template_schema/);
  assert.ok(
    STORY_GUIDE.steps.some((step) => step.includes(NAME)),
    "the story guide",
  );
  assert.match(
    read("mcp/skills/atlas-stories/SKILL.md"),
    /story_template_schema/,
  );
  assert.match(read("docs/managed-mcp.md"), /^\| `story_template_schema` +\|/m);
});
