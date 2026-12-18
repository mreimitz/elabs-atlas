/**
 * DG-227 part a: the hosted MCP story facade (one tool `story`, verbs contract, read, create,
 * write and validate; contract 4.0.0 removed the six story_* tools) over fake route adapters. They forward the person and their arguments to
 * the services the HTTP routes use (stories.contract, stories.manifest, stories.createStory,
 * a dry-run writes.saveRevision), answer the shared story compiler's diagnostics, and a
 * create into Public goes to the person's Personal top unless editLive (DG-315 owner
 * decision 2026-11-05). The policy-checked services themselves are covered by the DB suite
 * managed-story-create.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import corporate from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { MOTION_DEFAULTS } from "../../server/managed/story-compile.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  PUBLIC_GUARDED_TOOLS,
  PUBLIC_GUARDED_VERBS,
} from "../../server/managed/mcp/public-edit.mjs";
import { facadeProblems } from "../../server/managed/mcp/facades.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import {
  STORY_CONTRACT_SECTIONS,
  STORY_DIAGNOSTICS,
  STORY_TEXT_MAX_BYTES,
} from "../../server/managed/mcp/story-tools.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const now = Date.now();
const actor = {
  id: ID(100),
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
};
const requestId = ID(999);

const PUBLIC_ROOT = ID(1);
const PUBLIC_ASSETS = ID(2);
const PERSONAL = ID(3);
const TEAM = ID(4);
const STORY = ID(10);
const DIAGRAM = ID(11);
const HEAD = ID(20);
const CREATED = ID(30);

const fixture = (name) =>
  readFileSync(
    new URL(`../../tests/fixtures/presentations/${name}`, import.meta.url),
    "utf8",
  );
/** DG-321 D2: the effective theme the contract service answers next to the contract. */
const EFFECTIVE_THEME = Object.freeze({
  theme: { name: "corporate", version: "1.1.0" },
  problems: [],
});

/** Valid against the corporate contract: one slide s-a. */
const VALID = fixture("lint/valid-minimal.md");
/** One error, L-002 (unknown layout). */
const INVALID = fixture("lint/L-002-unknown-layout.md");

const FOLDERS = new Map([
  [PUBLIC_ROOT, { id: PUBLIC_ROOT, parentId: null, slot: "public-root" }],
  [
    PUBLIC_ASSETS,
    { id: PUBLIC_ASSETS, parentId: PUBLIC_ROOT, slot: "public-assets" },
  ],
  [PERSONAL, { id: PERSONAL, parentId: null }],
  [TEAM, { id: TEAM, parentId: null }],
]);

/** Fake adapters; `overrides` replaces a method by name. */
function world(overrides = {}) {
  const calls = [];
  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "unit", key: Buffer.alloc(32, 5) }] }),
  );
  const method = (name, value) => async (argument) => {
    calls.push([name, argument]);
    if (overrides[name]) return overrides[name](argument);
    return typeof value === "function"
      ? value(argument)
      : structuredClone(value);
  };
  const documentOf = (id, kind) => ({
    id,
    folderId: TEAM,
    title: "Pitch",
    kind,
    visibility: "shared",
    headRevisionId: HEAD,
    publicationId: null,
    deletedAt: null,
  });
  const reads = {
    getDocument: method("getDocument", ({ documentId }) => {
      if (documentId === STORY)
        return { value: documentOf(STORY, "story"), etag: ETAG };
      if (documentId === DIAGRAM)
        return { value: documentOf(DIAGRAM, "diagram"), etag: ETAG };
      throw new StoreError("not-found");
    }),
    getRevision: method("getRevision", ({ revisionId }) => ({
      id: revisionId,
      yaml: VALID,
    })),
    getFolder: method("getFolder", ({ folderId }) => {
      const folder = FOLDERS.get(folderId);
      if (!folder) throw new StoreError("not-found");
      return { value: folder };
    }),
  };
  const writes = {
    saveRevision: method("saveRevision", {
      dryRun: true,
      valid: true,
      diagnostics: [],
    }),
  };
  const stories = {
    contract: method("contract", ({ template, version }) => {
      if (template !== "corporate") throw new StoreError("not-found");
      return {
        template,
        version: version ?? "1.0.0",
        publicationId: ID(40),
        documentId: ID(41),
        contract: corporate,
        theme: EFFECTIVE_THEME,
      };
    }),
    manifest: method("manifest", {
      scenes: [
        { id: "s-a", status: "ok", title: "A valid title", notes: "secret" },
        {
          id: "sc-x",
          status: "restricted",
          fallback: "A picture",
          title: "Hidden title",
        },
      ],
      sections: [],
    }),
    createStory: method("createStory", ({ input, dryRun }) =>
      dryRun
        ? { dryRun: true, valid: true, diagnostics: [] }
        : {
            value: {
              id: CREATED,
              folderId: input.folderId,
              title: input.title,
              kind: "story",
              headRevisionId: ID(31),
            },
            etag: ETAG,
          },
    ),
  };
  const personal = {
    pagination,
    tenantId: TENANT,
    personal: method("personal", {
      root: { value: { id: PERSONAL }, etag: ETAG },
      items: [],
      nextPosition: null,
      exhausted: true,
      policyVersion: "7",
    }),
  };
  return { calls, reads, writes, stories, personal };
}

const toolsOf = (adapters) =>
  new Map(createManagedTools(adapters).map((tool) => [tool.name, tool]));
const OLD_STORY_TOOLS = [
  "story_contract",
  "story_read",
  "story_create",
  "story_write",
  "story_validate",
  "story_render",
];
// The arguments one verb takes: the facade's input schema with the verb's own `if/then` branch.
const verbSchema = (tools, verb) => {
  const schema = tools.get("story").inputSchema;
  const branch = schema.allOf.find(
    (rule) => rule.if.properties.verb.const === verb,
  ).then;
  const own = Object.fromEntries(
    Object.entries(schema.properties).filter(
      ([key]) => key !== "verb" && branch.properties[key] !== false,
    ),
  );
  return { properties: own, required: branch.required };
};
const run = (tools, name, args, state = {}) =>
  tools.get(name).run({ actor, args, requestId, state });
const named = (calls, name) => calls.filter(([n]) => n === name);
const SERVICES = new Set([
  "contract",
  "manifest",
  "createStory",
  "saveRevision",
]);

test("the story facade exists only with a story adapter, with its verbs' costs and write hints", async () => {
  const { reads, writes, stories, personal } = world();
  const without = toolsOf({ reads, writes, personal });
  assert.equal(without.has("story"), false);
  const partial = toolsOf({
    reads,
    writes,
    personal,
    stories: { contract() {}, manifest() {} },
  });
  assert.equal(partial.has("story"), false);
  const tools = toolsOf({ reads, writes, personal, stories });
  // Contract 4.0.0: the six story_* tools are gone, with no alias.
  for (const name of OLD_STORY_TOOLS) assert.equal(tools.has(name), false);
  const story = tools.get("story");
  assert.deepEqual(facadeProblems(story), []);
  assert.deepEqual(
    Object.entries(story.facade.verbs).map(([verb, spec]) => [
      verb,
      spec.cost,
      spec.hint,
      story.costFor({ verb }),
      story.writeFor({ verb }),
    ]),
    [
      ["contract", 2, "read", 2, false],
      ["read", 3, "read", 3, false],
      ["create", 4, "write", 4, true],
      ["from-document", 5, "write", 5, true],
      ["write", 2, "write", 2, true],
      ["validate", 4, "read", 4, false],
      ["render", 6, "read", 6, false],
      // DG-335 E3: getStoryReadiness and importStoryTemplate.
      ["readiness", 3, "read", 3, false],
      ["import-template", 6, "write", 6, true],
    ],
  );
  // Verb create is a Public-guarded create: it takes editLive.
  const create = verbSchema(tools, "create");
  assert.equal(create.properties.editLive.type, "boolean");
  assert.deepEqual(create.required, ["title", "text"]);
  // Its folder check follows the same rule (lead ruling, review round 1).
  assert.equal(
    verbSchema(tools, "validate").properties.editLive.type,
    "boolean",
  );
  // Another verb's argument is refused by the published input schema.
  const { validate } = compileInput(story.inputSchema);
  assert.equal(validate({ verb: "contract", template: "corporate" }), true);
  assert.equal(
    validate({ verb: "contract", template: "corporate", text: "x" }),
    false,
  );
});

test("story verb contract reads the named template, or the one a story names, and filters sections", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf(adapters);
  const byName = await run(tools, "story", {
    verb: "contract",
    template: "corporate",
    sections: ["canvas", "layouts"],
  });
  assert.deepEqual(named(calls, "contract")[0][1], {
    actor,
    template: "corporate",
    version: null,
  });
  assert.deepEqual(Object.keys(byName.contract), ["canvas", "layouts"]);
  assert.deepEqual(byName.contract.layouts, corporate.layouts);
  assert.equal(byName.publicationId, ID(40));
  const byStory = await run(tools, "story", {
    verb: "contract",
    documentId: STORY,
  });
  assert.deepEqual(named(calls, "contract")[1][1], {
    actor,
    template: "corporate",
    version: null,
  });
  assert.deepEqual(byStory.contract, corporate);
  // Exactly one of template and documentId; version only with template.
  for (const args of [
    {},
    { template: "corporate", documentId: STORY },
    { documentId: STORY, version: "1.0.0" },
  ])
    await assert.rejects(
      run(tools, "story", { verb: "contract", ...args }),
      { name: "ToolArgumentError" },
      JSON.stringify(args),
    );
  // A diagram is not a story: not-found, before any contract read.
  const before = named(calls, "contract").length;
  await assert.rejects(
    run(tools, "story", { verb: "contract", documentId: DIAGRAM }),
    {
      code: "not-found",
    },
  );
  assert.equal(named(calls, "contract").length, before);
});

test("story verb contract keeps the effective theme by default and leaves it out unless sections names it", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf(adapters);
  // No sections: the whole answer, as GET /api/v1/story-contract serves it.
  const whole = await run(tools, "story", {
    verb: "contract",
    template: "corporate",
  });
  assert.deepEqual(whole.theme, EFFECTIVE_THEME);
  assert.deepEqual(whole.contract, corporate);
  // sections without "theme": no theme key at all.
  const without = await run(tools, "story", {
    verb: "contract",
    template: "corporate",
    sections: ["canvas"],
  });
  assert.equal(Object.hasOwn(without, "theme"), false);
  assert.deepEqual(Object.keys(without.contract), ["canvas"]);
  assert.equal(without.publicationId, ID(40));
  // "theme" alone: the theme and an empty contract.
  const only = await run(tools, "story", {
    verb: "contract",
    template: "corporate",
    sections: ["theme"],
  });
  assert.deepEqual(only.theme, EFFECTIVE_THEME);
  assert.deepEqual(only.contract, {});
  const both = await run(tools, "story", {
    verb: "contract",
    template: "corporate",
    sections: ["layouts", "theme"],
  });
  assert.deepEqual(both.theme, EFFECTIVE_THEME);
  assert.deepEqual(Object.keys(both.contract), ["layouts"]);
  // The input schema names "theme" next to the contract sections, and nothing else new.
  const names = verbSchema(tools, "contract").properties.sections.items.enum;
  assert.deepEqual(names, [...STORY_CONTRACT_SECTIONS, "theme"]);
  assert.equal(named(calls, "contract").length, 4);
});

test("story verb contract answers the design's six motion keys, the section 1 defaults filled in (RS-32 motion contract section 9)", async () => {
  const parsed = parseTemplate(
    readFileSync(
      new URL(
        "../../pack/neutral/workspace/templates/corporate.story-template.yaml",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const shipped = contractFromManifest(parsed.manifest);
  const { calls, ...adapters } = world({
    contract: ({ template }) => ({
      template,
      version: "1.0.0",
      publicationId: ID(40),
      documentId: ID(41),
      contract: shipped,
      theme: EFFECTIVE_THEME,
    }),
  });
  const answer = await run(toolsOf(adapters), "story", {
    verb: "contract",
    template: "corporate",
    sections: ["motion"],
  });
  assert.equal(named(calls, "contract").length, 1);
  assert.deepEqual(Object.keys(answer.contract), ["motion"]);
  const { motion } = answer.contract;
  assert.deepEqual(Object.keys(motion).sort(), [
    "animations",
    "easings",
    "exits",
    "meaning",
    "speeds",
    "transitions",
  ]);
  // The shipped design names no exits, speeds or easings: section 1's defaults.
  assert.deepEqual(motion.exits, ["disappear"]);
  assert.deepEqual(motion.speeds, { ...MOTION_DEFAULTS.speeds });
  assert.deepEqual(motion.easings, [...MOTION_DEFAULTS.easings]);
  assert.deepEqual(motion.meaning, parsed.manifest.motion.meaning ?? {});
});

test("story verb read answers the text, slides, diagnostics and the readable scenes without their notes", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf(adapters);
  const result = await run(tools, "story", { verb: "read", documentId: STORY });
  assert.equal(result.text, VALID);
  assert.equal(result.etag, ETAG);
  assert.equal(result.revisionId, HEAD);
  assert.equal(result.valid, true);
  assert.equal(result.diagnosticCount, 0);
  assert.deepEqual(result.slides, [
    { index: 0, id: "s-a", layout: "title-content", title: "A valid title" },
  ]);
  assert.deepEqual(result.story.scenes, ["s-a"]);
  assert.deepEqual(result.readable, {
    scenes: [
      { id: "s-a", status: "ok", title: "A valid title" },
      { id: "sc-x", status: "restricted", fallback: "A picture" },
    ],
    sections: [],
  });
  assert.doesNotMatch(JSON.stringify(result.readable), /secret|Hidden title/);
  assert.deepEqual(named(calls, "manifest")[0][1], {
    actor,
    documentId: STORY,
    view: "revision-live",
    mode: "explore",
  });
  // A story whose envelope cannot be resolved still reads, with readable null.
  const broken = world({
    manifest: () => {
      throw new StoreError("invalid-content");
    },
  });
  const { calls: _c, ...brokenAdapters } = broken;
  assert.equal(
    (
      await run(toolsOf(brokenAdapters), "story", {
        verb: "read",
        documentId: STORY,
      })
    ).readable,
    null,
  );
  // Any other kind is not-found.
  await assert.rejects(
    run(tools, "story", { verb: "read", documentId: DIAGRAM }),
    {
      code: "not-found",
    },
  );
});

test("story verb create forwards the person, folder, title and text to createStory and answers the document", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf(adapters);
  const result = await run(tools, "story", {
    verb: "create",
    folderId: TEAM,
    title: "Pitch",
    text: VALID,
  });
  assert.deepEqual(named(calls, "createStory")[0][1], {
    actor,
    input: { folderId: TEAM, title: "Pitch", yaml: VALID },
    requestId,
  });
  assert.deepEqual(result, {
    verb: "create",
    document: {
      id: CREATED,
      folderId: TEAM,
      title: "Pitch",
      kind: "story",
      headRevisionId: ID(31),
    },
    valid: true,
    diagnosticCount: 0,
    diagnostics: [],
  });
  // Without folderId: the top of the person's Personal area.
  await run(tools, "story", { verb: "create", title: "Mine", text: VALID });
  assert.equal(named(calls, "createStory")[1][1].input.folderId, PERSONAL);
  // dryRun is forwarded and writes nothing of its own.
  const dry = await run(tools, "story", {
    verb: "create",
    folderId: TEAM,
    title: "Pitch",
    text: VALID,
    dryRun: true,
  });
  assert.equal(named(calls, "createStory")[2][1].dryRun, true);
  assert.deepEqual(dry, {
    verb: "create",
    dryRun: true,
    valid: true,
    diagnosticCount: 0,
    diagnostics: [],
  });
});

test("story verb from-document builds the story from a readable Markdown document and creates it as verb create does", async () => {
  // The document id the fixture story names as its source.
  const DOC = "11111111-2222-4333-8444-555555555555";
  const dir = "../../tests/fixtures/stories/from-document/";
  const source = readFileSync(
    new URL(`${dir}source.md`, import.meta.url),
    "utf8",
  );
  const expected = readFileSync(
    new URL(`${dir}expected.story.md`, import.meta.url),
    "utf8",
  );
  // The shipped corporate design, which has the from-document slide kind.
  const design = contractFromManifest(
    parseTemplate(
      readFileSync(
        new URL(
          "../../pack/neutral/workspace/templates/corporate.story-template.yaml",
          import.meta.url,
        ),
        "utf8",
      ),
    ).manifest,
  );
  const { calls, ...adapters } = world({
    getDocument: ({ documentId }) => {
      if (documentId === DOC)
        return {
          value: {
            id: DOC,
            folderId: TEAM,
            title: "Order platform",
            kind: "doc",
            headRevisionId: HEAD,
          },
          etag: ETAG,
        };
      if (documentId === DIAGRAM)
        return {
          value: { id: DIAGRAM, kind: "diagram", headRevisionId: HEAD },
          etag: ETAG,
        };
      throw new StoreError("not-found");
    },
    getRevision: () => ({ id: HEAD, yaml: source }),
    contract: ({ template, version }) => ({
      template: template ?? "corporate",
      version: version ?? "1.0.0",
      publicationId: ID(40),
      documentId: ID(41),
      contract: design,
      theme: EFFECTIVE_THEME,
    }),
  });
  const tools = toolsOf(adapters);
  const result = await run(tools, "story", {
    verb: "from-document",
    documentId: DOC,
    folderId: TEAM,
  });
  // The document is read at its head revision, the design is the tenant's default.
  assert.equal(named(calls, "getRevision")[0][1].revisionId, HEAD);
  assert.deepEqual(named(calls, "contract")[0][1], {
    actor,
    tenantDefault: true,
    version: null,
    theme: false,
  });
  // The create is verb create's: the built text, the document's title.
  assert.deepEqual(named(calls, "createStory")[0][1], {
    actor,
    input: { folderId: TEAM, title: "Order platform", yaml: expected },
    requestId,
  });
  assert.equal(result.verb, "from-document");
  assert.equal(result.valid, true);
  assert.equal(result.document.id, CREATED);
  assert.equal(result.sourceDocumentId, DOC);
  assert.deepEqual(result.placeholders, ["next-step"]);
  assert.equal(result.slides[0].id, "s-cover");
  assert.equal(result.slides.at(-1).layout, "end");
  assert.equal(result.text, undefined);
  // dryRun answers the text that would be created; title names the story and its cover.
  const dry = await run(tools, "story", {
    verb: "from-document",
    documentId: DOC,
    title: "Events",
    template: "corporate",
    dryRun: true,
  });
  assert.equal(dry.dryRun, true);
  assert.equal(
    dry.text,
    expected
      .replace('title: "Order platform: from batch to events"', "title: Events")
      .replace("# Order platform: from batch to events", "# Events"),
  );
  assert.equal(named(calls, "createStory")[1][1].input.title, "Events");
  assert.equal(named(calls, "contract")[1][1].template, "corporate");
  // DG-547: packageVersion pins the theme package; version the template alone; never both.
  const asked = named(calls, "contract").length;
  const pinned = await run(tools, "story", {
    verb: "from-document",
    documentId: DOC,
    template: "corporate",
    packageVersion: "2.1.0",
    dryRun: true,
  });
  assert.match(pinned.text, /^package-version: 2\.1\.0$/m);
  assert.doesNotMatch(pinned.text, /^template-version:/m);
  assert.ok(
    named(calls, "contract")
      .slice(asked)
      .every(([, query]) => query.packageVersion === "2.1.0"),
    "the design and the check of the built text are read at the pinned package",
  );
  const legacy = await run(tools, "story", {
    verb: "from-document",
    documentId: DOC,
    template: "corporate",
    version: "1.0.0",
    dryRun: true,
  });
  assert.match(legacy.text, /^template-version: 1\.0\.0$/m);
  assert.doesNotMatch(legacy.text, /^package-version:/m);
  await assert.rejects(
    run(tools, "story", {
      verb: "from-document",
      documentId: DOC,
      version: "1.0.0",
      packageVersion: "2.1.0",
    }),
    { name: "ToolArgumentError" },
  );
  // Another kind is not-found and an unknown heading invalid-request; neither creates.
  const before = named(calls, "createStory").length;
  await assert.rejects(
    run(tools, "story", { verb: "from-document", documentId: DIAGRAM }),
    { code: "not-found" },
  );
  await assert.rejects(
    run(tools, "story", {
      verb: "from-document",
      documentId: DOC,
      headings: ["No such section"],
    }),
    { name: "ToolArgumentError" },
  );
  assert.equal(named(calls, "createStory").length, before);
});

test("story verb create refuses an invalid story with the compiler's diagnostics, and an oversize text before any call", async () => {
  const invalid = world({
    createStory: () => {
      throw new StoreError("invalid-content");
    },
  });
  const { calls, ...adapters } = invalid;
  const tools = toolsOf(adapters);
  const state = {};
  await assert.rejects(
    run(
      tools,
      "story",
      { verb: "create", folderId: TEAM, title: "Pitch", text: INVALID },
      state,
    ),
    { code: "invalid-content" },
  );
  assert.equal(state.diagnosis.valid, false);
  assert.equal(state.diagnosis.diagnosticCount, 1);
  assert.equal(state.diagnosis.diagnostics[0].code, "L-002");
  assert.equal(state.diagnosis.diagnostics[0].severity, "error");
  // The tool's error answer carries the diagnosis.
  assert.deepEqual(
    tools.get("story").errorExtra({ ...state, verb: "create" }),
    state.diagnosis,
  );
  const before = calls.filter(([n]) => SERVICES.has(n)).length;
  await assert.rejects(
    run(tools, "story", {
      verb: "create",
      folderId: TEAM,
      title: "Pitch",
      text: "x".repeat(STORY_TEXT_MAX_BYTES + 1),
    }),
    { code: "content-too-large" },
  );
  assert.equal(calls.filter(([n]) => SERVICES.has(n)).length, before);
});

test("story verb create into a Public folder creates at the Personal top unless editLive (DG-315)", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf(adapters);
  const redirected = await run(tools, "story", {
    verb: "create",
    folderId: PUBLIC_ASSETS,
    title: "Pitch",
    text: VALID,
  });
  assert.equal(named(calls, "createStory")[0][1].input.folderId, PERSONAL);
  assert.equal(redirected.live, false);
  assert.equal(redirected.createdIn, "personal");
  assert.equal(redirected.requestedFolderId, PUBLIC_ASSETS);
  assert.deepEqual(redirected.next, {
    tool: "proposal_submit",
    targetFolderId: PUBLIC_ASSETS,
    submittedDocumentId: CREATED,
    submittedRevisionId: ID(31),
    expectedPublicationId: null,
  });
  assert.match(redirected.message, /Public is unchanged/);
  // With editLive the create goes into the Public folder itself.
  const live = await run(tools, "story", {
    verb: "create",
    folderId: PUBLIC_ASSETS,
    title: "Pitch",
    text: VALID,
    editLive: true,
  });
  assert.equal(named(calls, "createStory")[1][1].input.folderId, PUBLIC_ASSETS);
  assert.equal(live.live, true);
  assert.equal(live.document.folderId, PUBLIC_ASSETS);
  // A folder outside Public is created in as given, without the Public fields.
  const team = await run(tools, "story", {
    verb: "create",
    folderId: TEAM,
    title: "Pitch",
    text: VALID,
  });
  assert.equal(named(calls, "createStory")[2][1].input.folderId, TEAM);
  assert.equal(team.live, undefined);
  assert.equal(team.createdIn, undefined);
});

test("story verb validate checks a Public folder's create where verb create would make it", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf(adapters);
  const redirected = await run(tools, "story", {
    verb: "validate",
    folderId: PUBLIC_ASSETS,
    text: VALID,
  });
  const [, personal] = named(calls, "createStory")[0];
  assert.equal(personal.dryRun, true);
  assert.equal(personal.input.folderId, PERSONAL);
  assert.equal(redirected.checked, "create");
  assert.equal(redirected.live, false);
  assert.equal(redirected.next, undefined);
  assert.equal(redirected.createdIn, undefined);
  const live = await run(tools, "story", {
    verb: "validate",
    folderId: PUBLIC_ASSETS,
    text: VALID,
    editLive: true,
  });
  const [, inPublic] = named(calls, "createStory")[1];
  assert.equal(inPublic.dryRun, true);
  assert.equal(inPublic.input.folderId, PUBLIC_ASSETS);
  assert.equal(live.live, true);
  // documentId with a Public folderId is still "not both", not a save check.
  await assert.rejects(
    run(tools, "story", {
      verb: "validate",
      text: VALID,
      documentId: STORY,
      folderId: PUBLIC_ASSETS,
    }),
    { name: "ToolArgumentError" },
  );
  assert.equal(named(calls, "createStory").length, 2);
});

test("DG-596 M7: story validate takes :value and :calc and reports their problems as warnings", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf(adapters);
  const text = VALID.replace(
    'Body\n:::\n:::card{title="Two"}',
    ':value[1000]{name="Net"} :calc[{Nett} * 2] :calc[PREVIOUS({Net})] :calc[{Net} * 2]\n:::\n:::card{title="Two"}',
  );
  assert.notEqual(text, VALID);
  const checked = await run(tools, "story", { verb: "validate", text });
  assert.equal(checked.valid, true, JSON.stringify(checked.diagnostics));
  const warnings = checked.diagnostics.filter(
    (item) => item.stage === "dialect" && item.severity === "warn",
  );
  assert.deepEqual(
    warnings.map((item) => item.code),
    ["unknown-reference", "order-function"],
  );
  assert.match(warnings[0].message, /Nothing here is called \{Nett\}/);
  assert.match(warnings[1].message, /PREVIOUS works in charts only/);
  assert.equal(
    warnings[0].range.line,
    text
      .split("\n")
      .indexOf(text.split("\n").find((line) => line.includes("{Nett}"))) + 1,
  );
  // The working text has none.
  const plain = await run(tools, "story", { verb: "validate", text: VALID });
  assert.equal(
    plain.diagnostics.filter(
      (item) => item.stage === "dialect" && item.severity === "warn",
    ).length,
    0,
  );
  assert.equal(calls.filter(([name]) => name === "saveRevision").length, 0);
});

test("story verb validate checks the text alone, as a save of a story, or as a create in a folder", async () => {
  const { calls, ...adapters } = world({
    saveRevision: () => ({
      dryRun: true,
      valid: false,
      diagnostics: [
        {
          stage: "dependencies",
          code: "dependency-unreadable",
          severity: "error",
          path: "story.scenes[0]",
          message: "A scene cannot be read.",
        },
        // The compiler's own stages are not repeated.
        { stage: "brand", code: "L-002", severity: "error", message: "x" },
      ],
    }),
  });
  const tools = toolsOf(adapters);
  const text = await run(tools, "story", { verb: "validate", text: INVALID });
  assert.equal(text.valid, false);
  assert.equal(text.checked, "text");
  assert.equal(text.referencesResolved, false);
  assert.deepEqual(
    text.diagnostics.map((d) => d.code),
    ["L-002"],
  );
  assert.equal(
    calls.filter(([n]) => SERVICES.has(n) && n !== "contract").length,
    0,
  );

  const save = await run(tools, "story", {
    verb: "validate",
    text: VALID,
    documentId: STORY,
  });
  const [, saved] = named(calls, "saveRevision")[0];
  assert.deepEqual(saved, {
    actor,
    documentId: STORY,
    input: {
      expectedRevisionId: HEAD,
      yaml: VALID,
      schemaVersion: "1",
      summary: "",
    },
    ifMatch: ETAG,
    requestId,
    dryRun: true,
  });
  assert.equal(save.checked, "save");
  assert.equal(save.referencesResolved, true);
  assert.equal(save.valid, false);
  assert.deepEqual(
    save.diagnostics.map((d) => [d.code, d.stage, d.severity]),
    [["dependency-unreadable", "dependencies", "error"]],
  );

  const create = await run(tools, "story", {
    verb: "validate",
    text: VALID,
    folderId: TEAM,
  });
  const [, created] = named(calls, "createStory")[0];
  assert.equal(created.dryRun, true);
  assert.deepEqual(created.input, {
    folderId: TEAM,
    title: "Story check",
    yaml: VALID,
  });
  assert.deepEqual(
    { valid: create.valid, checked: create.checked },
    { valid: true, checked: "create" },
  );

  await assert.rejects(
    run(tools, "story", {
      verb: "validate",
      text: VALID,
      documentId: STORY,
      folderId: TEAM,
    }),
    { name: "ToolArgumentError" },
  );
  await assert.rejects(
    run(tools, "story", { verb: "validate", text: VALID, documentId: DIAGRAM }),
    { code: "not-found" },
  );
});

test("story verb contract by documentId of a story naming no design answers the tenant's default, as its save compiles; with no default, not-found", async () => {
  const UNNAMED = VALID.replace(/^template: corporate\n/m, "");
  assert.notEqual(UNNAMED, VALID);
  const worldOf = (text, contract) => {
    const asked = [];
    const { ...adapters } = world();
    adapters.reads = {
      ...adapters.reads,
      getRevision: async (args) => ({
        ...(await world().reads.getRevision(args)),
        yaml: text,
      }),
    };
    adapters.stories = {
      ...adapters.stories,
      contract: async (args) => {
        asked.push(args);
        return contract(args);
      },
    };
    return { asked, tools: toolsOf(adapters) };
  };
  const theDefault = ({ tenantDefault }) => {
    if (!tenantDefault) throw new StoreError("not-found");
    return {
      template: "corporate",
      version: "1.0.0",
      publicationId: ID(40),
      contract: corporate,
      theme: null,
    };
  };
  const unnamed = worldOf(UNNAMED, theDefault);
  const answer = await run(unnamed.tools, "story", {
    verb: "contract",
    documentId: STORY,
  });
  assert.equal(answer.template, "corporate");
  assert.deepEqual(answer.contract, corporate);
  assert.deepEqual(unnamed.asked, [
    { actor, tenantDefault: true, version: null },
  ]);
  // No default set, or one the person may not read.
  const without = worldOf(UNNAMED, () => {
    throw new StoreError("not-found");
  });
  await assert.rejects(
    run(without.tools, "story", { verb: "contract", documentId: STORY }),
    { code: "not-found" },
  );
  // A story that names a design reads that one, with a default set or not.
  const naming = worldOf(VALID, ({ template }) => ({
    template,
    version: "1.0.0",
    publicationId: ID(40),
    contract: corporate,
    theme: null,
  }));
  await run(naming.tools, "story", { verb: "contract", documentId: STORY });
  assert.deepEqual(naming.asked, [
    { actor, template: "corporate", version: null },
  ]);
});

test("story verb validate agrees with a save on a story naming no design: the tenant's default, or L-001 without one (DG-329)", async () => {
  const UNNAMED = VALID.replace(/^template: corporate\n/m, "");
  assert.notEqual(UNNAMED, VALID);
  const asked = [];
  const worldWith = (contract) => {
    const { ...adapters } = world();
    adapters.stories = {
      ...adapters.stories,
      contract: async (args) => {
        asked.push(args);
        return contract(args);
      },
    };
    return toolsOf(adapters);
  };
  const withDefault = worldWith(({ tenantDefault }) => {
    if (!tenantDefault) throw new StoreError("not-found");
    return { template: "corporate", version: "1.0.0", contract: corporate };
  });
  const defaulted = await run(withDefault, "story", {
    verb: "validate",
    text: UNNAMED,
  });
  assert.equal(defaulted.valid, true, JSON.stringify(defaulted.diagnostics));
  assert.deepEqual(defaulted.diagnostics, []);
  assert.deepEqual(asked, [
    { actor, tenantDefault: true, version: null, theme: false },
  ]);
  // The default's contract still checks the text: a layout it does not have is refused.
  const wrongLayout = await run(withDefault, "story", {
    verb: "validate",
    text: INVALID.replace(/^template: corporate\n/m, ""),
  });
  assert.equal(wrongLayout.valid, false);
  assert.ok(wrongLayout.diagnostics.some((d) => d.code !== "L-001"));
  // No default (or one the person may not read): refused for the missing name, as a save is.
  const without = worldWith(() => {
    throw new StoreError("not-found");
  });
  const refused = await run(without, "story", {
    verb: "validate",
    text: UNNAMED,
  });
  assert.equal(refused.valid, false);
  assert.deepEqual(
    refused.diagnostics.map((d) => [d.code, d.message]),
    [["L-001", "The front matter names no template."]],
  );
  // A story that names a design never takes the default, even with one set.
  asked.length = 0;
  const named = await run(withDefault, "story", {
    verb: "validate",
    text: VALID,
  });
  assert.equal(named.valid, false, "the fake answers the default only");
  assert.deepEqual(asked, [
    { actor, template: "corporate", version: null, theme: false },
  ]);
});

test("DG-547: a story pinning its theme package version is validated, and its contract read, at that version", async () => {
  const PINNED = VALID.replace(
    /^template: corporate$/m,
    "template: corporate\npackage-version: 2.1.0",
  );
  assert.notEqual(PINNED, VALID);
  const { calls, ...adapters } = world({
    getRevision: () => ({ id: HEAD, yaml: PINNED }),
  });
  const tools = toolsOf(adapters);
  await run(tools, "story", { verb: "validate", text: PINNED });
  assert.deepEqual(named(calls, "contract")[0][1], {
    actor,
    template: "corporate",
    version: null,
    packageVersion: "2.1.0",
    theme: false,
  });
  await run(tools, "story", { verb: "contract", documentId: STORY });
  assert.deepEqual(named(calls, "contract")[1][1], {
    actor,
    template: "corporate",
    version: null,
    packageVersion: "2.1.0",
  });
});

test("a story with no readable template reports L-001, and the diagnostics list is bounded", async () => {
  const { ...adapters } = world();
  const tools = toolsOf(adapters);
  const unknown = await run(tools, "story", {
    verb: "validate",
    text: VALID.replace("template: corporate", "template: harbour"),
  });
  assert.equal(unknown.valid, false);
  assert.deepEqual(
    unknown.diagnostics.map((d) => d.code),
    ["L-001"],
  );
  // Many slides with an unknown layout: every one is counted, at most the bound listed.
  const slide = (n) =>
    `--- {#s-${n} layout=title-3-content}\n# Title ${n}\n## Sub\n`;
  const many = `${INVALID.split("--- {#s-a")[0]}${Array.from(
    { length: STORY_DIAGNOSTICS + 5 },
    (_, n) => slide(n),
  ).join("\n")}`;
  const bounded = await run(tools, "story", { verb: "validate", text: many });
  assert.ok(
    bounded.diagnosticCount > STORY_DIAGNOSTICS,
    bounded.diagnosticCount,
  );
  assert.equal(bounded.diagnostics.length, STORY_DIAGNOSTICS);
});

/** A save that stores: the revision with its text, as the revision route answers it. */
const stored = ({ documentId, input, dryRun }) =>
  dryRun
    ? { dryRun: true, valid: true, diagnostics: [] }
    : {
        value: { id: ID(21), documentId, yaml: input.yaml, kind: "mcp" },
        etag: `"${"b".repeat(43)}"`,
      };
/** A fake of the content engine's dispatch: appends each operation's `line` to the text. */
const appending = (calls) => ({
  storyOperations: async (text, operations) => {
    calls.push(["storyOperations", { text, operations }]);
    let current = text;
    for (const [index, operation] of operations.entries()) {
      if (operation.op === "refuse")
        return {
          ok: false,
          reason: "unknown-scene",
          message: "The story has no scene sc-none.",
          index,
        };
      current += operation.line;
    }
    return {
      ok: true,
      text: current,
      changed: current !== text,
      previews: ["p"],
    };
  },
});
const WRITE = { documentId: STORY, etag: ETAG, expectedRevisionId: HEAD };

test("story verb write takes exactly one of text and operations, is a guarded save, and bounds the operations", async () => {
  const { calls, ...adapters } = world();
  const tools = toolsOf({ ...adapters, flow: appending(calls) });
  const schema = verbSchema(tools, "write");
  assert.deepEqual(schema.required, [
    "documentId",
    "etag",
    "expectedRevisionId",
  ]);
  assert.equal(schema.properties.operations.maxItems, 64);
  assert.equal(schema.properties.editLive.type, "boolean");
  assert.ok(PUBLIC_GUARDED_VERBS.story.includes("write"));
  assert.deepEqual(
    PUBLIC_GUARDED_TOOLS.filter((name) => name.startsWith("story")),
    [],
  );
  for (const args of [
    { ...WRITE },
    { ...WRITE, text: VALID, operations: [{ op: "add", line: "x" }] },
  ])
    await assert.rejects(run(tools, "story", { verb: "write", ...args }), {
      name: "ToolArgumentError",
      issues: ["Give exactly one of text and operations."],
    });
  await assert.rejects(
    run(tools, "story", {
      verb: "write",
      ...WRITE,
      text: "x".repeat(STORY_TEXT_MAX_BYTES + 1),
    }),
    { code: "content-too-large" },
  );
  // Refused before any read or service.
  assert.deepEqual(calls, []);
});

test("story verb write saves the whole text as the studio's save, with revision fields and no text back", async () => {
  const { calls, ...adapters } = world({ saveRevision: stored });
  const tools = toolsOf(adapters);
  const text = `${VALID}\n`;
  const result = await run(tools, "story", {
    verb: "write",
    ...WRITE,
    text,
    summary: "Tightened the opening",
  });
  assert.deepEqual(named(calls, "saveRevision")[0][1], {
    actor,
    documentId: STORY,
    input: {
      expectedRevisionId: HEAD,
      yaml: text,
      schemaVersion: "1",
      summary: "Tightened the opening",
    },
    ifMatch: ETAG,
    requestId,
  });
  assert.deepEqual(result.revision, {
    id: ID(21),
    documentId: STORY,
    kind: "mcp",
  });
  assert.equal(result.etag, `"${"b".repeat(43)}"`);
  assert.equal(result.valid, true);
  assert.deepEqual(
    result.slides.map((slide) => slide.id),
    ["s-a"],
  );
});

test("story verb write applies operations to the named revision's text and saves exactly what the text path saves", async () => {
  const { calls, ...adapters } = world({ saveRevision: stored });
  const tools = toolsOf({ ...adapters, flow: appending(calls) });
  const operations = [
    { op: "add", line: "\nOne" },
    { op: "add", line: "\nTwo" },
  ];
  const viaOperations = await run(tools, "story", {
    verb: "write",
    ...WRITE,
    operations,
  });
  assert.deepEqual(named(calls, "storyOperations")[0][1], {
    text: VALID,
    operations,
  });
  assert.deepEqual(named(calls, "getRevision")[0][1], {
    actor,
    documentId: STORY,
    revisionId: HEAD,
  });
  const viaText = await run(tools, "story", {
    verb: "write",
    ...WRITE,
    text: `${VALID}\nOne\nTwo`,
  });
  const [first, second] = named(calls, "saveRevision").map(
    ([, input]) => input,
  );
  assert.equal(first.input.yaml, `${VALID}\nOne\nTwo`);
  assert.deepEqual(first, second);
  const { previews, ...rest } = viaOperations;
  assert.deepEqual(previews, ["p"]);
  assert.deepEqual(rest, viaText);
});

test("a refused operation refuses the whole verb write with its index, and nothing is saved", async () => {
  const { calls, ...adapters } = world({ saveRevision: stored });
  const tools = toolsOf({ ...adapters, flow: appending(calls) });
  const state = {};
  await assert.rejects(
    run(
      tools,
      "story",
      {
        verb: "write",
        ...WRITE,
        operations: [{ op: "add", line: "x" }, { op: "refuse" }],
      },
      state,
    ),
    {
      name: "ToolArgumentError",
      issues: ["Operation 1: The story has no scene sc-none."],
    },
  );
  assert.deepEqual(state.diagnosis.operation, {
    index: 1,
    op: "refuse",
    reason: "unknown-scene",
    message: "The story has no scene sc-none.",
  });
  assert.match(state.diagnosis.hint, /^Nothing was saved\./);
  assert.doesNotMatch(state.diagnosis.hint, /DG-|RS-/);
  assert.deepEqual(named(calls, "saveRevision"), []);
});

test("story verb write refuses another kind, an unreadable story and a missing engine without saving", async () => {
  const { calls, ...adapters } = world({ saveRevision: stored });
  const withEngine = toolsOf({ ...adapters, flow: appending(calls) });
  await assert.rejects(
    run(withEngine, "story", {
      verb: "write",
      ...WRITE,
      documentId: DIAGRAM,
      text: VALID,
    }),
    { code: "not-found" },
  );
  // A story the person may not read (a reader's of another's draft included) is not-found.
  await assert.rejects(
    run(withEngine, "story", {
      verb: "write",
      ...WRITE,
      documentId: ID(12),
      text: VALID,
    }),
    { code: "not-found" },
  );
  // Operations need the revision's text: an unreadable revision is not-found.
  const { calls: hidden, ...hiddenAdapters } = world({
    getRevision: () => {
      throw new StoreError("not-found");
    },
  });
  await assert.rejects(
    run(toolsOf({ ...hiddenAdapters, flow: appending(hidden) }), "story", {
      verb: "write",
      ...WRITE,
      operations: [{ op: "add", line: "x" }],
    }),
    { code: "not-found" },
  );
  assert.deepEqual(named(hidden, "storyOperations"), []);
  // Without the content engine the operations path is unavailable, the text path still saves.
  const withoutEngine = toolsOf(adapters);
  await assert.rejects(
    run(withoutEngine, "story", {
      verb: "write",
      ...WRITE,
      operations: [{ op: "add", line: "x" }],
    }),
    { code: "unavailable" },
  );
  assert.deepEqual(named(calls, "saveRevision"), []);
  assert.equal(withoutEngine.has("story"), true);
});

test("story verb write: an unchanged text and a dry run write nothing, an invalid story answers its diagnostics", async () => {
  const { calls, ...adapters } = world({ saveRevision: stored });
  const tools = toolsOf(adapters);
  const same = await run(tools, "story", {
    verb: "write",
    ...WRITE,
    text: VALID,
  });
  assert.deepEqual(same, { verb: "write", unchanged: true, revisionId: HEAD });
  // The save still proves the etag, revision and right to save, as a dry run.
  assert.equal(named(calls, "saveRevision")[0][1].dryRun, true);
  const dry = await run(tools, "story", {
    verb: "write",
    ...WRITE,
    text: `${VALID}\n`,
    dryRun: true,
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.valid, true);
  assert.equal(named(calls, "saveRevision")[1][1].dryRun, true);
  const { calls: refusedCalls, ...refusing } = world({
    saveRevision: () => {
      throw new StoreError("invalid-content");
    },
  });
  const state = {};
  await assert.rejects(
    run(
      toolsOf(refusing),
      "story",
      { verb: "write", ...WRITE, text: INVALID },
      state,
    ),
    { code: "invalid-content" },
  );
  assert.equal(state.diagnosis.valid, false);
  assert.deepEqual(
    state.diagnosis.diagnostics.map((d) => d.code),
    ["L-002"],
  );
  assert.equal(named(refusedCalls, "saveRevision").length, 1);
});

test("a refusal caused by a missing or non-text argument says so, with no interpolated placeholder, and saves nothing", async () => {
  const { calls, ...adapters } = world({ saveRevision: stored });
  const interpolating = {
    storyOperations: async (_text, operations) => {
      calls.push(["storyOperations", operations]);
      return {
        ok: false,
        reason: "unknown-scene",
        message: `The story has no scene ${operations[0].id}.`,
        index: 0,
      };
    },
  };
  const tools = toolsOf({ ...adapters, flow: interpolating });
  for (const operation of [
    { op: "setSceneNotes", id: { not: "text" }, notes: "x" },
    { op: "setSceneNotes", notes: "x" },
  ]) {
    const state = {};
    await assert.rejects(
      run(
        tools,
        "story",
        { verb: "write", ...WRITE, operations: [operation] },
        state,
      ),
      {
        name: "ToolArgumentError",
        issues: [
          "Operation 0 (setSceneNotes): an argument is missing or is not text; verb read lists the ids.",
        ],
      },
    );
    assert.deepEqual(state.diagnosis.operation, {
      index: 0,
      op: "setSceneNotes",
      reason: "unknown-scene",
      message:
        "Operation 0 (setSceneNotes): an argument is missing or is not text; verb read lists the ids.",
    });
    assert.doesNotMatch(
      JSON.stringify(state.diagnosis),
      /\[object Object\]|undefined/,
    );
  }
  assert.deepEqual(named(calls, "saveRevision"), []);
});

test("story verb write operations on a Public story save into the Personal copy's head, like a text write", async () => {
  const COPY = ID(60);
  const COPY_HEAD = ID(61);
  const PUBLICATION = ID(50);
  const publicStory = {
    id: STORY,
    folderId: PUBLIC_ASSETS,
    title: "Pitch",
    kind: "story",
    visibility: "shared",
    headRevisionId: HEAD,
    publicationId: PUBLICATION,
    deletedAt: null,
  };
  const copy = {
    id: COPY,
    folderId: PERSONAL,
    title: "Pitch (copy)",
    kind: "story",
    visibility: "private",
    headRevisionId: COPY_HEAD,
    publicationId: null,
    deletedAt: null,
  };
  const copyEtag = `"${"c".repeat(43)}"`;
  const { calls, ...adapters } = world({
    saveRevision: stored,
    getDocument: ({ documentId }) => {
      if (documentId === STORY) return { value: publicStory, etag: ETAG };
      if (documentId === COPY) return { value: copy, etag: copyEtag };
      throw new StoreError("not-found");
    },
  });
  const tools = toolsOf({
    ...adapters,
    flow: appending(calls),
    proposals: {
      getPublishedDocument: async () => ({
        document: publicStory,
        publication: { id: PUBLICATION, revisionId: HEAD },
      }),
    },
    copies: {
      createCopy: async ({ input }) => {
        calls.push(["createCopy", input]);
        return { value: { id: COPY }, etag: copyEtag };
      },
    },
    reads: {
      ...adapters.reads,
      pagination: adapters.personal.pagination,
      tenantId: TENANT,
      listDocuments: async () => ({
        items: [],
        nextPosition: null,
        exhausted: true,
        policyVersion: "7",
      }),
    },
  });
  const operations = [{ op: "add", line: "\nOne" }];
  const result = await run(tools, "story", {
    verb: "write",
    ...WRITE,
    operations,
  });
  assert.deepEqual(named(calls, "createCopy")[0][1], {
    sourcePublicationId: PUBLICATION,
  });
  assert.equal(result.live, false);
  assert.equal(result.savedTo.documentId, COPY);
  assert.equal(result.copiedFrom.documentId, STORY);
  // The operations ran on the copy's head, and the save went to the copy, not to Public.
  const [, applied] = named(calls, "storyOperations")[0];
  assert.deepEqual(applied, { text: VALID, operations });
  assert.ok(
    named(calls, "getRevision").some(
      ([, input]) =>
        input.documentId === COPY && input.revisionId === COPY_HEAD,
    ),
  );
  const saves = named(calls, "saveRevision");
  assert.equal(saves.length, 1);
  assert.equal(saves[0][1].documentId, COPY);
  assert.equal(saves[0][1].input.expectedRevisionId, COPY_HEAD);
  assert.equal(saves[0][1].input.yaml, `${VALID}\nOne`);
});

// DG-227 slide operations: the story facade's description (verb write) names the thirteen slide operations the
// shared dispatch joined and the three behaviours a client cannot guess from their names.
test("the story facade's description names verb write's slide operations and their limits", () => {
  const { reads, writes, stories, personal } = world();
  const { description } = toolsOf({ reads, writes, personal, stories }).get(
    "story",
  );
  for (const op of [
    "insertSlide",
    "deleteSlide",
    "moveSlide",
    "setSlideHeader",
    "setSlideNotes",
    "setSlot",
    "appendSlot",
    "setBox",
    "insertBox",
    "deleteBox",
    "setEmbed",
    "replaceEmbed",
    "setFrontmatter",
  ])
    assert.match(description, new RegExp(`\\b${op}\\b`), op);
  assert.match(description, /setBox clamps an out-of-bounds geometry/);
  assert.match(description, /insertBox refuses one/);
  assert.match(description, /cannot create a missing slot/);
  assert.match(
    description,
    /insertSlide's after must be a slide on the default route/,
  );
});

test("story verb contract exposes the design stage as a selectable section", async () => {
  const stage = {
    background: {
      kind: "gradient",
      from: "surface-dark-deep",
      to: "surface-dark",
    },
    transition: "fade",
  };
  const tools = toolsOf(
    world({
      contract: () => ({
        template: "corporate",
        version: "1.0.0",
        publicationId: ID(40),
        documentId: ID(41),
        contract: { ...corporate, stage },
        theme: EFFECTIVE_THEME,
      }),
    }),
  );
  assert.ok(
    verbSchema(tools, "contract").properties.sections.items.enum.includes(
      "stage",
    ),
    "remote clients can select stage in the published input schema",
  );
  const result = await run(tools, "story", {
    verb: "contract",
    template: "corporate",
    sections: ["stage"],
  });
  assert.deepEqual(result.contract, { stage });
  assert.equal(Object.hasOwn(result, "theme"), false);
});

test("story verb contract exposes the authored waiting screen as a selectable section", async () => {
  const waitingScreen = {
    source: "--- {#s-waiting layout=cover}\n# Waiting\n",
  };
  const tools = toolsOf(
    world({
      contract: () => ({
        template: "corporate",
        version: "1.0.0",
        publicationId: ID(40),
        documentId: ID(41),
        contract: { ...corporate, waitingScreen },
        theme: EFFECTIVE_THEME,
      }),
    }),
  );
  assert.ok(
    verbSchema(tools, "contract").properties.sections.items.enum.includes(
      "waitingScreen",
    ),
  );
  const result = await run(tools, "story", {
    verb: "contract",
    template: "corporate",
    sections: ["waitingScreen"],
  });
  assert.deepEqual(result.contract, { waitingScreen });
  assert.equal(Object.hasOwn(result, "theme"), false);
});
