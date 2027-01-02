import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createAuthoringServices } from "../../server/managed/authoring-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { authoringTools } from "../../server/managed/mcp/authoring-tools.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { provePublicationAudience } from "../../server/managed/policy.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { mergeIntoCurrent } from "../../server/managed/proposal-merge.mjs";
import { StoreError, storeError } from "../../server/managed/store-errors.mjs";
import { countedColours } from "../../src/spec/brand-rules.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { brandFacts } from "../../server/managed/brand-mode.mjs";
import {
  publicBrandCheck,
  requireMoveIntoPublic,
} from "../../server/managed/brand-public.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import {
  answers,
  brandWorld,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";
import { HASH, NOW, fixture } from "./managed-policy-fixtures.mjs";

/**
 * DG-610: what a save, a restore, a create and a copy do with the brand line and the custom
 * colours of a text (docs/managed-platform-contract.md, "Brand mode and Public"). The real content
 * services and the real content engine, over the policy fixture's facts and a transaction double
 * that keeps what is written.
 */
const sha = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
const work = await mkdtemp(join(tmpdir(), "atlas-brand-save-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const contentCompatibility = createContentCompatibility({
  loadEngine: () => engine,
});

/** A diagram with this brand line (none: null) and these fills, one a box. */
const diagram = (brand, ...fills) =>
  [
    'diagram: "1"',
    ...(brand === null ? [] : [`brand: ${brand}`]),
    "title: Plan # the title",
    "nodes:",
    "  - id: a",
    ...fills.map((fill, n) => `  - id: b${n}\n    fill: "${fill}" # ours`),
    "",
  ].join("\n");
const ON = diagram(null),
  OFF = diagram("off", "#ff6600"),
  BROKEN = diagram("nope", "#ff6600"),
  UNREADABLE = "nodes: [\n";
const NAMES = [
  ...["alice-personal", "bob-personal", "team"],
  ...["T", "shared", "draft", "r7", "r8", "p7", "p8", "alice", "bob", "carol"],
];
const AT = "2026-12-31T00:00:00.000Z";

/**
 * `shared` of `kind`: its head `head`, its version r7 `earlier` and its publication `published`.
 * bob may change it, carol (and alice) only read its folder. A private one is alice's alone.
 */
function world({
  kind = "diagram",
  visibility = "shared",
  head = ON,
  earlier = ON,
  published = ON,
} = {}) {
  const ids = new Map(NAMES.map((name) => [name, randomUUID()]));
  const id = (name) => ids.get(name) ?? name;
  const named = (value, key) => {
    // `shared` is a document's name and a visibility.
    if (typeof value === "string")
      return key === "visibility" ? value : id(value);
    if (Array.isArray(value)) return value.map((item) => named(item));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [id(k), named(v, k)]),
      );
    return value;
  };
  const { facts, actors } = named(fixture());
  facts.administrator = null;
  facts.limits.maxClosureBytes = 1_000_000;
  facts.assetGrants = {};
  const documentId = id("shared"),
    document = facts.documents[documentId];
  Object.assign(document, {
    kind,
    title: "Plan",
    visibility,
    createdAt: AT,
    updatedAt: AT,
    ...(visibility === "private" && {
      publicationId: null,
      authorId: id("alice"),
    }),
  });
  for (const [name, yaml] of [
    ["draft", head],
    ["r7", earlier],
    ["r8", published],
  ])
    Object.assign(facts.revisions[id(name)], {
      yaml,
      sourceBytes: Buffer.from(yaml),
      contentHash: sha(yaml),
      byteLength: Buffer.byteLength(yaml),
      actorId: document.authorId,
      createdAt: AT,
      summary: name,
      schemaVersion: "1",
      rendererVersion: "fixture",
      diagnostics: [],
      dependencies: [],
      assetIds: [],
      parentRevisionId: null,
      restoredFromRevisionId: null,
      manifest: {
        version: 2,
        registrationSnapshot: null,
        catalogSnapshots: [],
      },
    });
  facts.publications[id("p8")].displayMetadata = {
    status: "recorded",
    kind,
    title: "Plan",
    summary: "",
  };
  const people = Object.fromEntries(
    ["alice", "bob", "carol"].map((name) => [
      name,
      { ...actors[id(name)], sessionId: randomUUID() },
    ]),
  );
  // What was written, in order; a transaction that fails takes its own back.
  const audits = [],
    written = [];
  const undoing = async (run) => {
    const before = [audits.length, written.length];
    try {
      return await run();
    } catch (error) {
      [audits.length, written.length] = before;
      throw error;
    }
  };
  const present = (row) =>
    Object.fromEntries(
      Object.entries(row).filter(([, value]) => value !== undefined),
    );
  const stored = (key, of, added) => {
    const yaml = Buffer.from(added.sourceBytes).toString();
    written.push(yaml);
    return (facts.revisions[key] = {
      valid: true,
      ...facts.revisions[id("r8")],
      lineage: null,
      reviewBasePublicationId: null,
      ...present(added),
      id: key,
      documentId: of,
      yaml,
      contentHash: sha(added.sourceBytes),
      byteLength: added.sourceBytes.length,
      dependencies: added.dependencies.map((pin) => ({
        ...pin,
        hashMeaning: "yaml-bytes",
      })),
    });
  };
  const tx = {
    policyEpoch: 9,
    canWrite: () => true,
    write() {},
    query: async () => ({ rows: [{ locked: true }], rowCount: 1 }),
    attempt: undoing,
    audit: { append: async (row) => void audits.push(row) },
    idempotency: {
      lockOnly: async () => {},
      getBounded: async () => ({ record: null, metadataBytes: 0 }),
      putBounded: async () => ({ metadataBytes: 0 }),
    },
    overrideBases: { list: async () => [] },
    comments: { chartAnchorThreads: async () => [] },
    assetUploads: {
      listUsable: async () => [],
      linkedInDocument: async () => [],
      filedInMedia: async () => [],
      byteLengths: async () => ({}),
    },
    sessions: {
      getValid: async ({ id: session }) => ({
        id: session,
        subjectId: Object.values(people).find((p) => p.sessionId === session)
          .id,
      }),
    },
    readModels: {
      subjects: { get: async ({ id: key }) => facts.subjects[key] },
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0, headers: 0 }),
        subjects: { get: async ({ id: key }) => facts.subjects[key] },
        folders: { areaSlots: async () => [] },
        catalogs: { readRegistrationSlots: async () => ({ slots: [] }) },
        documents: {
          getProjectionRecord: async ({ id: key }) => facts.documents[key],
        },
      }),
    },
    documents: {
      get: async (key) => {
        if (!facts.documents[key]) throw new StoreError("not-found");
        return facts.documents[key];
      },
      publishedAsBase: async () => null,
      ownedChartIds: async () => [],
      lockIds: async () => {},
      lockMany: async () => {},
      createWithRevision: async ({ revision: added, ...made }) => {
        const key = made.id ?? randomUUID(),
          headRevisionId = randomUUID();
        stored(headRevisionId, key, added);
        return (facts.documents[key] = {
          ...document,
          lineage: null,
          publishedAs: null,
          ...present(made),
          id: key,
          headRevisionId,
          publicationId: null,
          authorId: made.ownerId,
          version: "1",
        });
      },
      append: async ({ revision: added }) => {
        const key = randomUUID();
        stored(key, documentId, added);
        document.headRevisionId = key;
        document.version = String(Number(document.version) + 1);
        return document;
      },
    },
    revisions: { get: async (key) => facts.revisions[key] },
    publications: { get: async (key) => facts.publications[key] },
    designRecords: { packagePublications: async () => [] },
    // No template is published: a story is saved as a draft with that as its error.
    presentationTemplates: { publications: async () => [] },
    documentBlocks: { pinned: async () => [], heads: async () => [] },
    chartConversions: {
      list: async () => [],
      counterparts: async () => [],
      authored: async () => new Map(),
      blocks: async () => new Map(),
      busy: async () => null,
    },
  };
  // As the store does: whatever is thrown inside comes out as its own error.
  const mapped = async (run) => {
    try {
      return await run();
    } catch (error) {
      throw storeError(error, "callback");
    }
  };
  const services = createContentServices({
    store: {
      read: (fn) => mapped(() => fn({ ...tx, canWrite: () => false })),
      transaction: (fn) => mapped(() => undoing(() => fn(tx))),
    },
    tenantId: id("T"),
    contentCompatibility,
    clock: () => NOW,
    factsLoader: {
      load: async (_tx, { resource }) => {
        const known = { document: facts.documents, revision: facts.revisions };
        if (known[resource?.kind] && !known[resource.kind][resource.id])
          throw new StoreError("not-found");
        return { ...structuredClone(facts), readRemaining: {} };
      },
    },
  });
  const writer = visibility === "private" ? "alice" : "bob";
  const common = (person = writer) => ({
    actor: people[person],
    documentId,
    requestId: "req",
    ifMatch: aggregateEtag({
      tenantId: id("T"),
      kind: "document",
      id: documentId,
      version: document.version,
    }),
  });
  const headOf = (key = documentId) =>
    facts.revisions[facts.documents[key].headRevisionId];
  return {
    audits,
    written,
    document,
    head: headOf,
    save: (yaml, person, over = {}) =>
      services.save({
        ...common(person),
        input: {
          expectedRevisionId: document.headRevisionId,
          yaml,
          schemaVersion: yaml.startsWith('diagram: "2"') ? "2" : "1",
          summary: "",
        },
        ...over,
      }),
    restore: () =>
      services.restoreRevision({
        ...common(),
        input: {
          expectedRevisionId: document.headRevisionId,
          revisionId: id("r7"),
          summary: "",
        },
      }),
    create: (yaml, folder = "alice-personal") =>
      services.create({
        actor: people[folder === "team" ? "bob" : "alice"],
        requestId: "req",
        input: {
          folderId: id(folder),
          title: "New",
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
      }),
    /** The first version of an import's chain, whose brand mode the import records itself. */
    createFirstOfChain: async (yaml, options) => {
      const prepared = await services.preparedCommands.prepareCreate(
        {
          actor: people.alice,
          requestId: "req",
          input: {
            folderId: id("alice-personal"),
            title: "New",
            kind,
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
        },
        options,
      );
      return undoing(() =>
        services.preparedCommands.execute(tx, {
          actor: people.alice,
          prepared,
        }),
      );
    },
    copy: () =>
      services.copy({
        actor: people.alice,
        requestId: "req",
        destinationFolderId: id("alice-personal"),
        input: { sourcePublicationId: id("p8") },
      }),
    /** An assistant's partial edit: the MCP tool `compose_set` over the same services. */
    compose(target, patch) {
      const tools = authoringTools({
        tool: (definition) => definition,
        envelope: (bytes) => bytes,
        reads: {
          getDocument: async () => ({ value: document }),
          getRevision: async () => headOf(),
        },
        writes: {
          saveRevision: async (input) => ({
            value: await services.save(input),
            etag: "etag",
          }),
        },
        validation: createAuthoringServices({
          loadEngine: () => engine,
          catalog: { readAll: async () => ({ entries: [], images: {} }) },
        }),
      });
      return tools
        .find(({ name }) => name === "compose_set")
        .run({
          actor: people[writer],
          requestId: "req",
          state: {},
          args: {
            documentId,
            etag: common().ifMatch,
            expectedRevisionId: document.headRevisionId,
            target,
            patch,
          },
        });
    },
  };
}
/** A document's text without the anchors a save gives its blocks. */
const unanchored = (yaml) => yaml.replace(/ \{#[\w-]+\}$/gm, "");
const errorOf = async (run) => {
  try {
    await run;
  } catch (error) {
    return error;
  }
  assert.fail("nothing was refused");
};
/** Both answers, HTTP and MCP, to a refusal for `rule`; nothing of the world `w` was written. */
async function refused(w, run, rule) {
  const before = w.head().id,
    error = await errorOf(run);
  assert.equal(error.code, "invalid-input", error.stack);
  assert.equal(error.rule, rule);
  assert.deepEqual([w.head().id, w.written, w.audits], [before, [], []]);
  const bodies = answers(error);
  for (const body of bodies) {
    assert.equal(body.code, "invalid-request");
    assert.equal(body.rule, rule);
    assert.equal(Object.hasOwn(body, "brandRefusal"), false);
  }
  return bodies;
}
const actions = (w) =>
  w.audits.map(({ action }) => action).filter((a) => a.includes(".brand-"));

for (const visibility of ["private", "shared"]) {
  test(`back on brand with colours left is refused, ${visibility}: HTTP and MCP name them`, async () => {
    for (const [head, line] of [
      [OFF, null],
      [OFF, "on"],
      // Breaking the line, or the file, first is no way round.
      [BROKEN, null],
      [UNREADABLE, null],
    ]) {
      const w = world({ visibility, head });
      for (const body of await refused(
        w,
        w.save(diagram(line, "#ff6600", "rgb(1, 2, 3)", "#FF6600")),
        "brand-colours-left",
      ))
        assert.deepEqual(body.brandColours, {
          values: ["#ff6600", "rgb(1, 2, 3)"],
          more: false,
        });
    }
  });

  test(`an off-brand diagram is saved and opened unchanged, comments included, ${visibility}`, async () => {
    const w = world({ visibility });
    await w.save(OFF);
    assert.equal(w.head().yaml, OFF);
    assert.equal(Buffer.from(w.head().sourceBytes).toString(), OFF);
    assert.equal(w.head().valid, true);
    assert.deepEqual(w.head().diagnostics, []);
    assert.deepEqual(actions(w), ["document.brand-off"]);
    // Without its colours it goes back on brand.
    await w.save(ON);
    assert.equal(w.head().yaml, ON);
    assert.deepEqual(actions(w), ["document.brand-off", "document.brand-on"]);
  });
}

/** A story with these front matter lines and this text on its slide. */
const story = (front, body = "Words", title = "Deck") =>
  `---\nkind: customer-pitch\ntemplate: corporate\ntitle: ${title}\ncustomer: Example\n${front}---\n\n--- {#s-a layout=title-content}\n# One\n\n${body}\n`;
const COLOURED = '<span style="color: #1f5f32">Live</span>';
const WAITING = `waitingScreen:\n  source: |\n    --- {#s-w layout=title-content}\n    # Soon\n\n    ${COLOURED}\n`;

test("a story goes back on brand as a diagram does: refused while a colour is left, by save and restore", async () => {
  const off = story("brand: off\n", COLOURED);
  for (const visibility of ["private", "shared"])
    for (const head of [
      off,
      story("brand: nope\n", COLOURED),
      "---\nbrand: off\ntitle: [\n---\n# One\n",
    ])
      for (const [text, values] of [
        [story("", COLOURED), ["#1f5f32"]],
        [story("brand: on\n", COLOURED), ["#1f5f32"]],
        [story(WAITING), ["#1f5f32"]],
        [story("subtitle: '#ff6600'\n"), ["#ff6600"]],
      ]) {
        const saved = world({ kind: "story", visibility, head }),
          answer = await refused(saved, saved.save(text), "brand-colours-left");
        for (const body of answer)
          assert.deepEqual(body.brandColours, { values, more: false });
        const restored = world({
          kind: "story",
          visibility,
          head,
          earlier: text,
        });
        assert.deepEqual(
          await refused(restored, restored.restore(), "brand-colours-left"),
          answer,
        );
      }
});

test("a story without a colour left goes back on brand, a number in a nested title too", async () => {
  const nested =
    "story:\n  id: st-a\n  scenes:\n    - { id: s-a, title: 'Ticket #1234' }\n";
  for (const text of [story(""), story(nested, "Ticket #1234")]) {
    const w = world({
      kind: "story",
      visibility: "private",
      head: story("brand: off\n", COLOURED),
    });
    await w.save(text);
    assert.equal(w.written.length, 1);
    assert.deepEqual(actions(w), ["document.brand-on"]);
  }
  // Nothing is asked of a story that stays off brand, or was on brand already.
  for (const [head, text] of [
    [story("brand: off\n"), story("brand: off\n", COLOURED)],
    [story(""), story("", COLOURED)],
  ]) {
    const w = world({ kind: "story", visibility: "private", head });
    await w.save(text);
    assert.equal(w.written.length, 1);
  }
});

test("who may not write a story learns nothing, and a stale save of one is stale first", async () => {
  const w = world({ kind: "story", head: story("brand: off\n", COLOURED) }),
    text = story("", COLOURED);
  for (const body of answers(await errorOf(w.save(text, "carol"))))
    assert.doesNotMatch(JSON.stringify(body), /1f5f32|brand/);
  const ifMatch = aggregateEtag({
    tenantId: randomUUID(),
    kind: "document",
    id: randomUUID(),
    version: "1",
  });
  assert.equal(
    (await errorOf(w.save(text, "bob", { ifMatch }))).code,
    "precondition-failed",
  );
  assert.deepEqual(w.written, []);
});

test("the messages of a colour left name both kinds and what to do in each", async () => {
  const w = world({ kind: "story", head: story("brand: off\n", COLOURED) });
  const [http, mcp] = await refused(
    w,
    w.save(story("", COLOURED)),
    "brand-colours-left",
  );
  for (const body of [http, mcp])
    assert.match(body.error, /^This diagram or story still holds custom/);
  assert.match(mcp.hint, /fill and titleFill: write a fill name\./);
  assert.match(mcp.hint, /In a story .*waiting screen.*class of the design/);
});

test("the list of colours is cut at 20 and says so; each is one short, visible line", async () => {
  const w = world({ head: OFF }),
    hex = (n) => `#0000${String(n + 10)}`;
  for (const body of await refused(
    w,
    w.save(diagram(null, ...Array.from({ length: 21 }, (_, n) => hex(n)))),
    "brand-colours-left",
  )) {
    assert.equal(body.brandColours.values.length, 20);
    assert.equal(body.brandColours.values[19], hex(19));
    assert.equal(body.brandColours.more, true);
  }
  for (const body of await refused(
    w,
    w.save(diagram(null, `rgb(1, \\u202E${"2".repeat(500)})`)),
    "brand-colours-left",
  )) {
    const [value] = body.brandColours.values;
    assert.ok(value.length <= 120);
    assert.doesNotMatch(value, /\u202E/);
  }
});

test("restoring an earlier version and an assistant's partial edit get the answer of a save", async () => {
  const earlier = diagram(null, "#ff6600");
  const saved = world({ head: OFF });
  const answer = await refused(
    saved,
    saved.save(earlier),
    "brand-colours-left",
  );
  const restored = world({ head: OFF, earlier });
  assert.deepEqual(
    await refused(restored, restored.restore(), "brand-colours-left"),
    answer,
  );
  // The head's colours are errors already, so the edit itself adds none and is sent to the save.
  const edited = world({ visibility: "private", head: BROKEN });
  assert.deepEqual(
    await refused(
      edited,
      edited.compose("", { brand: "on" }),
      "brand-colours-left",
    ),
    answer,
  );
});

test("an assistant's edit that only takes the brand line away names the colours left", async () => {
  const w = world({ head: OFF });
  const [, mcp] = await refused(
    w,
    w.compose("", { brand: null }),
    "brand-colours-left",
  );
  assert.deepEqual(mcp.brandColours, { values: ["#ff6600"], more: false });
  // Another error of an edit is still the edit's own to refuse.
  const other = await errorOf(w.compose("", { nodes: 3 }));
  assert.equal(other.rule, undefined);
});

test("who may not write learns nothing of the head, and a stale save is stale first", async () => {
  const w = world({ head: OFF }),
    text = diagram(null, "#123456");
  const error = await errorOf(w.save(text, "carol"));
  for (const body of answers(error)) {
    assert.notEqual(body.rule, "brand-colours-left");
    assert.equal(Object.hasOwn(body, "brandColours"), false);
    assert.doesNotMatch(JSON.stringify(body), /ff6600|123456|brand/);
  }
  const stale = await errorOf(
    w.save(text, "bob", {
      ifMatch: aggregateEtag({
        tenantId: randomUUID(),
        kind: "document",
        id: randomUUID(),
        version: "1",
      }),
    }),
  );
  assert.equal(stale.code, "precondition-failed");
  // What is told is of the text sent, never of the head.
  for (const body of await refused(
    w,
    w.save(text, "bob"),
    "brand-colours-left",
  ))
    assert.doesNotMatch(JSON.stringify(body), /ff6600/);
  assert.deepEqual(w.written, []);
});

test("a malformed brand line is refused on create and on a shared save, by its own message", async () => {
  for (const [kind, text] of [
    ["diagram", diagram("nope")],
    ["doc", "---\ntitle: A\nbrand: nope\n---\n# A\n"],
  ]) {
    const shared = world({ kind, head: kind === "doc" ? "# A\n" : ON });
    for (const run of [
      () => shared.save(text),
      () => shared.create(text),
      () => shared.create(text, "team"),
    ])
      for (const body of await refused(shared, run(), "brand-line-invalid")) {
        assert.match(body.error, /nope/);
        assert.match(body.error, /brand: off/);
      }
  }
});

test("a private draft keeps a malformed brand line as an error", async () => {
  for (const [kind, head, text] of [
    ["diagram", ON, diagram("nope")],
    ["doc", "# A\n", "---\ntitle: A\nbrand: nope\n---\n# A\n"],
  ]) {
    const w = world({ kind, visibility: "private", head });
    await w.save(text);
    assert.equal(unanchored(w.head().yaml), text);
    assert.equal(w.head().valid, false, kind);
    const errors = w
      .head()
      .diagnostics.filter(({ severity }) => severity === "error");
    assert.equal(errors.length, 1, JSON.stringify(errors));
    assert.equal(errors[0].code, "not-in-enum");
    // A diagram's compiler messages are stored without what stands in the text.
    if (kind === "doc") assert.match(errors[0].message, /nope/);
    assert.deepEqual(actions(w), []);
  }
});

test("a colour added to an on-brand diagram is an error in a private draft, and not shared", async () => {
  const text = diagram(null, "#ff6600"),
    draft = world({ visibility: "private" });
  await draft.save(text);
  assert.equal(draft.head().yaml, text);
  assert.equal(draft.head().valid, false);
  const shared = world();
  assert.equal((await errorOf(shared.save(text))).code, "invalid-content");
  assert.deepEqual(shared.written, []);
});

const GO_ON =
  /^Content failed validation: Use a theme fill name \([^)]*\baccent\b[^)]*\), not a colour\. To allow custom colours in this diagram, write "brand: off" at its top level\./;
const OTHERS = "The diagram has other errors as well.";

test("a diagram refused for a colour says so and how to go on, over HTTP and over MCP", async () => {
  const title = [
    'diagram: "2"',
    "kind: marketecture",
    "regions:",
    "  - type: band",
    "    title: Kundenplan",
    "    titlePlacement: cell",
    '    titleFill: "rgb(255, 102, 0)"',
    "    children: [One]",
    "",
  ].join("\n");
  for (const [name, line, run] of [
    ["save", 6, (w) => w.save(diagram(null, "#ff6600", "#00ff66"))],
    ["create", 6, (w) => w.create(diagram(null, "#ff6600"))],
    ["create in a team", 6, (w) => w.create(diagram(null, "#ff6600"), "team")],
    ["a title's colour", 7, (w) => w.save(title)],
  ]) {
    const w = world(),
      before = w.head().id,
      error = await errorOf(run(w));
    assert.equal(error.code, "invalid-content", name);
    assert.deepEqual([w.head().id, w.written, w.audits], [before, [], []]);
    const bodies = answers(error, writeError);
    assert.equal(bodies.length, 2);
    for (const body of bodies) {
      assert.equal(body.code, "validation-failed");
      assert.match(body.error, GO_ON, name);
      assert.ok(!body.error.includes(OTHERS), name);
      assert.doesNotMatch(
        JSON.stringify(body),
        /ff6600|00ff66|255|kundenplan|nodes|regions/i,
      );
    }
    const [{ problems }] = bodies;
    assert.equal(problems.length, 1, "two colours are one sentence");
    assert.deepEqual([problems[0].line, problems[0].sceneId], [line, null]);
  }
});

test("a restore of a version with a colour names it too", async () => {
  const w = world({ earlier: diagram(null, "#ff6600") });
  for (const body of answers(await errorOf(w.restore()), writeError))
    assert.match(body.error, GO_ON);
  assert.deepEqual(w.written, []);
});

test("a colour beside another error: the refusal says that there is more", async () => {
  for (const text of [
    diagram(null, "#ff6600", "accnt"),
    `${diagram(null, "#ff6600")}zones: 5\n`,
  ]) {
    const w = world();
    for (const body of answers(await errorOf(w.save(text)), writeError)) {
      assert.match(body.error, GO_ON);
      assert.ok(body.error.endsWith(OTHERS), body.error);
      assert.doesNotMatch(JSON.stringify(body), /ff6600|accnt|zones/);
    }
    assert.deepEqual(w.written, []);
  }
});

test("other invalid content is refused in the words it had", async () => {
  for (const [name, text] of [
    ["a misspelt fill name", diagram(null, "accnt")],
    ["a wrong type", `${ON}zones: 5\n`],
    ["no YAML", UNREADABLE],
  ]) {
    const w = world();
    for (const body of answers(await errorOf(w.save(text)), writeError)) {
      assert.equal(body.code, "validation-failed", name);
      assert.equal(body.error, "Content failed validation.", name);
      assert.equal(Object.hasOwn(body, "problems"), false, name);
    }
    assert.deepEqual(w.written, []);
  }
});

test("a merged text that is on brand with a custom colour is never written", async () => {
  // Each side alone is right: one goes back on brand, the other gives a box its colour. An
  // approval saves the merge as the document's owner does, then publishes that revision; it
  // answers these refusals as a merge conflict (brand-review-publication.test.mjs).
  const clean = diagram("off", "accent"),
    onBrand = clean.replace("brand: off\n", ""),
    coloured = diagram("off", "#ff6600");
  for (const [base, current, submitted, rule] of [
    [clean, coloured, onBrand, "brand-colours-left"],
    [clean, onBrand, coloured, null],
  ]) {
    const merged = mergeIntoCurrent({
      kind: "diagram",
      base,
      current,
      submitted,
    });
    assert.equal(merged.outcome, "merged");
    assert.doesNotMatch(merged.text, /brand:/);
    assert.match(merged.text, /#ff6600/);
    const w = world({ head: current, published: current });
    if (rule) await refused(w, w.save(merged.text), rule);
    else
      assert.equal(
        (await errorOf(w.save(merged.text))).code,
        "invalid-content",
      );
    assert.deepEqual(w.written, []);
  }
});

test("an illustration's own colours and a document's coloured HTML still save on brand", async () => {
  const illustration = [
    'diagram: "2"',
    "kind: illustration",
    "title: Drawing",
    "svg: |",
    '  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="10" height="10" fill="#ff0000"/></svg>',
    "",
  ].join("\n");
  const doc = '# A\n\n<b style="color:#ff0000">A</b>\n';
  for (const visibility of ["private", "shared"])
    for (const [kind, text, off] of [
      [
        "diagram",
        illustration,
        illustration.replace("title:", "brand: off\ntitle:"),
      ],
      ["doc", doc, `---\nbrand: off\n---\n${doc}`],
    ]) {
      // Over an off-brand head: no custom colour is left in either.
      const w = world({ kind, visibility, head: off });
      await w.save(text);
      assert.ok(w.head().yaml.includes("#ff0000"));
      assert.equal(w.head().valid, true, JSON.stringify(w.head().diagnostics));
      assert.deepEqual(actions(w), ["document.brand-on"]);
    }
});

test("a new document or a copy written off brand is one audit row, and none on brand", async () => {
  const doc = "# A\n";
  for (const [kind, text, expected] of [
    ["diagram", OFF, ["document.brand-off"]],
    ["diagram", ON, []],
    ["doc", `---\nbrand: off\n---\n${doc}`, ["document.brand-off"]],
    ["doc", doc, []],
  ]) {
    const made = world({ kind, head: text });
    await made.create(text);
    assert.deepEqual(made.written.map(unanchored), [text]);
    assert.deepEqual(actions(made), expected);
    const copied = world({ kind, head: text, published: text });
    await copied.copy();
    assert.equal(copied.written.length, 1);
    assert.deepEqual(actions(copied), expected);
    for (const w of [made, copied])
      for (const row of w.audits.filter((a) => a.action.includes(".brand-"))) {
        assert.notEqual(row.resourceId, w.document.id);
        assert.deepEqual(row.details, {
          revisionId: w.head(row.resourceId).id,
        });
      }
  }
});

test("the first version of an imported chain leaves the brand row to the import", async () => {
  for (const [options, expected] of [
    [{ revisionKind: "import" }, ["document.brand-off"]],
    [{ revisionKind: "import", brandAudit: false }, []],
  ]) {
    const w = world({ head: OFF });
    await w.createFirstOfChain(OFF, options);
    assert.deepEqual(w.written, [OFF]);
    assert.deepEqual(actions(w), expected);
  }
});

test("a diagram goes to Public only once each diagram it embeds is published there itself", () => {
  const { facts } = fixture();
  const place = (name, revisionId, yaml) => {
    facts.documents[name] = {
      ...facts.documents.shared,
      id: name,
      kind: "diagram",
      folderId: "public-team",
      headRevisionId: revisionId,
      publicationId: null,
    };
    facts.revisions[revisionId] = {
      ...facts.revisions.k1,
      id: revisionId,
      documentId: name,
      yaml,
      dependencies: [],
    };
  };
  place("outer", "o1", ON);
  place("inner", "i1", OFF);
  facts.revisions.o1.dependencies = [
    {
      documentId: "inner",
      revisionId: "i1",
      reference: "ws/inner",
      kind: "diagram",
      hashMeaning: "yaml-bytes",
      contentHash: HASH,
    },
  ];
  const proof = () =>
    provePublicationAudience({
      targetDocumentId: "outer",
      revisionId: "o1",
      facts,
    });
  // A draft in the same Public folder: not published, so the outer one may not go.
  assert.deepEqual(
    [proof().allowed, proof().code],
    [false, "audience-unproven"],
  );
  facts.proposals.iq = {
    ...facts.proposals.kq,
    id: "iq",
    targetDocumentId: "inner",
    submittedDocumentId: "inner",
    submittedRevisionId: "i1",
  };
  facts.publications.ip = {
    ...facts.publications.kp,
    id: "ip",
    documentId: "inner",
    revisionDocumentId: "inner",
    revisionId: "i1",
    proposalId: "iq",
  };
  facts.documents.inner.publicationId = "ip";
  assert.equal(proof().allowed, true, JSON.stringify(proof()));
  // Published, but where not everyone who reads Public may read it.
  facts.documents.inner.folderId = "team";
  assert.equal(proof().code, "audience-unproven");
});

test("colours are counted under an organization pack's spellings, as the normalizer reads them", () => {
  const aliases = {
    keys: {
      boxes: "nodes",
      parts: "children",
      paint: "fill",
      top: "titleFill",
    },
  };
  const data = {
    boxes: [
      { id: "a", paint: "#111", top: "#222", parts: [{ paint: "#333" }] },
      // The canonical key wins over its other spelling.
      { id: "b", fill: "#444", paint: "#555" },
    ],
  };
  assert.deepEqual(countedColours(data, aliases), [
    "#111",
    "#222",
    "#333",
    "#444",
  ]);
  assert.deepEqual(countedColours(data, { keys: {} }), []);
  assert.deepEqual(
    countedColours({ ...data, nodes: [{ fill: "#666" }] }, aliases),
    ["#666"],
  );
});

test("a mapping that stands under a list key first is still counted where it is a box", () => {
  // `regions: &a {…}` and `nodes: [*a]`, as YAML hands an alias on: one object.
  const box = { id: "b", title: "B", fill: "#f00" };
  assert.deepEqual(
    countedColours({ diagram: "1", brand: "off", regions: box, nodes: [box] }),
    ["#f00"],
  );
  assert.deepEqual(
    countedColours({ nodes: [{ id: "a", children: box }, box] }),
    ["#f00"],
  );
});

test("a counted colour is at most 120 characters and never ends in half a character", () => {
  const counted = (fill) => countedColours({ nodes: [{ fill }] })[0];
  const long = counted(`rgb(${"1".repeat(500)})`);
  assert.equal(long.length, 120);
  const split = counted(`rgb(${"1".repeat(115)}\u{1F600}${"1".repeat(50)})`);
  assert.equal(split.length, 119);
  assert.ok(split.isWellFormed());
});

test("a text whose brand line cannot be read is never public, whatever the settings", async () => {
  const both = { offBrandPublic: true, folderSystemsPublic: true },
    documentId = idOf("shared"),
    folderId = idOf("public-team");
  for (const settings of [{}, both])
    for (const text of [BROKEN, diagram("false"), UNREADABLE]) {
      const facts = brandFacts("diagram", text);
      const w = brandWorld({
        settings,
        members: {
          folderPublications: {
            sourceBytes: async (ids) =>
              new Map(ids.map((id) => [id, { sourceBytes: text }])),
          },
          query: async () => ({
            rows: [
              {
                id: documentId,
                revision_id: idOf("r8"),
                kind: "diagram",
                folder_id: idOf("team"),
                trashed: false,
              },
            ],
          }),
        },
      });
      const c = createServiceContext(w.config),
        state = await c.authenticate(w.tx, w.actor);
      const check = publicBrandCheck(w.tx, c, w.actor, state);
      const refusal = await check({ documentId, facts, folderId });
      assert.equal(refusal?.rule, "off-brand-public", text);
      assert.equal(refusal.brandRefusal.redraw, false);
      // Sharing with people is not Public.
      assert.equal(
        await check({ documentId, facts, folderId: idOf("team") }),
        null,
      );
      // What is published already does not move there either.
      const moved = await outcome(() =>
        requireMoveIntoPublic(w.tx, c, w.actor, state, {
          facts: w.facts,
          resource: { kind: "document", id: documentId },
          destinationFolderId: folderId,
        }),
      );
      assert.equal(moved.error?.rule, "off-brand-public", text);
      // The sentence is true, and the state that chose it is no field of the answer.
      const unreadable = text === UNREADABLE;
      for (const error of [refusal, moved.error]) {
        const bodies = answers(error);
        for (const body of bodies) {
          assert.match(
            body.error,
            unreadable
              ? /text of an asset cannot be read/
              : /brand line of an asset cannot be read.*"brand: on" or "brand: off"/,
          );
          assert.deepEqual(Object.keys(body.brandRefusal).sort(), [
            ...["colourValues", "designSystem", "documentId"],
            ...["redraw", "setting"],
          ]);
        }
        assert.match(
          bodies[1].hint,
          unreadable ? /YAML/ : /neither on nor off/,
        );
        for (const told of [bodies[0].error, bodies[1].error, bodies[1].hint])
          assert.doesNotMatch(told, /is off brand|does not allow off-brand/);
        // What a folder's preview hands on as JSON (`brandBlocker`).
        assert.deepEqual(
          Object.keys(JSON.parse(JSON.stringify(error.brandRefusal))).length,
          5,
        );
      }
    }
  // The setting does allow a text that says it is off.
  const w = brandWorld({ settings: both }),
    c = createServiceContext(w.config),
    state = await c.authenticate(w.tx, w.actor);
  assert.equal(
    await publicBrandCheck(
      w.tx,
      c,
      w.actor,
      state,
    )({ documentId, facts: brandFacts("diagram", OFF), folderId }),
    null,
  );
});
