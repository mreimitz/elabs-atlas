/**
 * DG-288 part a: the pure story resolver (server/managed/story-resolution.mjs) over an
 * in-memory lookup. The policy-checked lookup, the route and the database are covered by the
 * DB suite scripts/integration/managed-story-manifest.test.mjs.
 *
 * The fixture stories are the RS-26 study 2/3 ones (tests/fixtures/stories/); their study keys
 * (`link: govlib#se-gov`) are rewritten to `ws/<uuid>` references, the only form the resolver
 * follows.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  ASSET_SCENE_KINDS,
  PLACEHOLDER_STATUSES,
  STORY_BUDGETS,
  compileStorySource,
  createStoryResolution,
  placeholder,
  referenceStatus,
  resolveStory,
  storyReadiness,
  wsReference,
} from "../../server/managed/story-resolution.mjs";
// DG-292's additions by namespace, so this file still loads with the fix reverted.
import * as storyResolution from "../../server/managed/story-resolution.mjs";
import { DOCUMENT_BUDGETS } from "../../server/managed/document-references.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { validateManifest } = (
  await runnerImport(`${root}src/story-player/navigation.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const STORIES = `${root}tests/fixtures/stories/`;
const FILES = {
  host: "reuse-host.md",
  govlib: "reuse-governance-library.md",
  platform: "reuse-platform-section.md",
  study1: "linked-section-host.md",
  lib: "linked-section-library.md",
  loop: "linked-section-cycle.md",
  "lib-exit-removed": "compat/linked-section-library-v2-exit-removed.md",
};
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ID = Object.fromEntries(
  Object.keys(FILES).map((k, i) => [k, uuid(i + 1)]),
);
const KEY = Object.fromEntries(Object.entries(ID).map(([k, v]) => [v, k]));
const ws = (text) =>
  text.replace(/link: ([\w-]+)#/g, (_, key) => `link: ws/${ID[key]}#`);
const fixture = (key) => ws(readFileSync(STORIES + FILES[key], "utf8"));

/**
 * An in-memory store of stories and assets: `texts` story key to text (default the fixtures),
 * `deny` keys the reader may not read, `trash` keys in the Trash the reader could read,
 * `assets` extra documents by id. Records every lookup.
 */
function memory({ texts = {}, deny = [], trash = [], assets = {} } = {}) {
  const calls = [];
  const lookup = async (input) => {
    calls.push(input);
    const key = KEY[input.documentId];
    const target = (rev) => ({
      documentId: input.documentId,
      revisionId: rev,
      publicationId: `${rev}-p`,
    });
    if (assets[input.documentId]) {
      const asset = assets[input.documentId];
      if (asset.kind !== input.kind || asset.deny) return null;
      if (asset.trash) return { status: "withdrawn", target: target("a-r1") };
      return {
        status: "published",
        target: target(`${input.documentId}-r1`),
        ...(asset.text === undefined ? {} : { text: asset.text }),
      };
    }
    if (!key || deny.includes(key) || input.kind !== "story") return null;
    if (trash.includes(key))
      return { status: "withdrawn", target: target(`${key}-r1`) };
    return {
      status: "published",
      target: target(`${key}-r1`),
      text: texts[key] ?? fixture(key),
      pins: [],
    };
  };
  return { lookup, calls };
}
const resolve = (key, store = memory(), extra = {}) =>
  resolveStory({
    root: {
      documentId: ID[key] ?? uuid(999),
      revisionId: `${key}-root`,
      text: extra.text ?? fixture(key),
      pins: extra.pins,
    },
    lookup: store.lookup,
    budgets: extra.budgets,
    compile: extra.compile,
  });
const byId = (list) => new Map(list.map((e) => [e.id, e]));
const nav = (name) =>
  JSON.parse(readFileSync(`${STORIES}nav/${name}.manifest.json`, "utf8"));
/** The structural problems of the consumer's validator (explanations are authored content). */
const structural = (manifest) =>
  validateManifest({
    story: "s",
    resolvedAt: "2026-11-06T00:00:00.000Z",
    ...manifest,
  }).filter((p) => p.code !== "explanation-missing");

test("budgets are the document resolver's, plus its 99 pins per source", () => {
  assert.deepEqual(STORY_BUDGETS, { ...DOCUMENT_BUDGETS, pins: 99 });
  assert.deepEqual(PLACEHOLDER_STATUSES, [
    "restricted",
    "withdrawn",
    "missing",
    "cycle",
    "too-deep",
    "over-budget",
  ]);
  assert.deepEqual(wsReference(`ws/${uuid(1)}#se-gov`), {
    documentId: uuid(1),
    fragment: "se-gov",
  });
  assert.equal(wsReference("atlas:diagrams/x"), null);
  assert.equal(wsReference("govlib#se-gov"), null);
});

test("the producer compiles the study 2 host into the graph the navigation fixtures hold", async () => {
  const out = await resolve("host");
  const fixtureNav = nav("host");
  const keys = (list) => list.map((e) => e.id).sort();
  assert.deepEqual(keys(out.scenes), keys(fixtureNav.scenes));
  assert.deepEqual(keys(out.sections), keys(fixtureNav.sections));
  const shape = (s) => ({
    id: s.id,
    parent: s.parent,
    scenes: s.scenes,
    details: s.details,
    complete: s.complete,
  });
  assert.deepEqual(
    out.sections.map(shape).sort((a, b) => a.id.localeCompare(b.id)),
    fixtureNav.sections.map(shape).sort((a, b) => a.id.localeCompare(b.id)),
  );
  const edge = (c) => [c.id, c.from, c.to, c.meaning, c.label, c.via].join();
  assert.deepEqual(
    out.connections.map(edge).sort(),
    fixtureNav.connections.map(edge).sort(),
  );
  assert.deepEqual(out.routes, fixtureNav.routes);
  assert.deepEqual(out.diagnostics, []);
  assert.deepEqual(structural(out), []);
  // Every readable entry has the one readable status and its source revision.
  for (const entry of [...out.scenes, ...out.sections]) {
    assert.equal(entry.status, "ok");
    assert.ok(entry.documentId && entry.revisionId, entry.id);
  }
  const scene = byId(out.scenes);
  assert.equal(scene.get("in-plat/in-pgov/s-how").documentId, ID.govlib);
  assert.equal(scene.get("in-plat/in-pgov/s-how").revisionId, "govlib-r1");
  assert.equal(scene.get("s-open").documentId, ID.host);
  assert.deepEqual(scene.get("sc-demo").capabilities, ["show"]);
});

test("repeated instances: one embed each, the source charged once per revision and parsed once", async () => {
  const store = memory();
  const out = await resolve("host", store);
  assert.equal(out.usage.embeds, 4);
  assert.equal(out.usage.lookups, 4);
  assert.equal(out.usage.parses, 3);
  const bytes = (key) => Buffer.byteLength(fixture(key), "utf8");
  assert.equal(out.usage.sourceBytes, bytes("govlib") + bytes("platform"));
  // Resolved bytes: each distinct (revision, section) once, however many instances use it.
  const host = (instances) => `---
title: H
story:
  sections:
${instances
  .map((id) => `    - { link: "ws/${ID.lib}#se-gov", id: ${id}, exits: {} }\n`)
  .join("")}  routes:
    - { id: rt-h, title: H, default: true, stops: [s-a] }
---

--- {#s-a}
# A
`;
  const one = await resolve("h", memory(), { text: host(["in-a"]) });
  const two = await resolve("h", memory(), { text: host(["in-a", "in-b"]) });
  assert.equal(one.usage.embeds, 1);
  assert.equal(two.usage.embeds, 2);
  assert.equal(two.usage.sourceBytes, one.usage.sourceBytes);
  const rootGrowth =
    Buffer.byteLength(host(["in-a", "in-b"])) -
    Buffer.byteLength(host(["in-a"]));
  assert.equal(two.usage.resolvedBytes, one.usage.resolvedBytes + rootGrowth);
  assert.ok(one.usage.resolvedBytes > Buffer.byteLength(host(["in-a"])));
});

test("revisionKind (P37): a draft root or draft source presents as draft, a publication as publication", async () => {
  const store = memory();
  const draftLookup = async (input) => {
    const hit = await store.lookup(input);
    return hit && input.documentId === ID.lib
      ? { ...hit, status: "draft" }
      : hit;
  };
  const out = await resolveStory({
    root: {
      documentId: ID.study1,
      revisionId: "study1-head",
      revisionKind: "draft",
      text: fixture("study1"),
    },
    lookup: draftLookup,
  });
  const scene = byId(out.scenes);
  assert.equal(scene.get("s-open").revisionKind, "draft");
  assert.equal(scene.get("in-first/s-why").revisionKind, "draft");
  assert.equal(scene.get("in-loop/s-l").revisionKind, "publication");
  const published = await resolve("study1");
  assert.ok(published.scenes.every((s) => s.revisionKind === "publication"));
});

test("criterion 1-3: a restricted shared section is exactly { id, status, fallback } and the rest of the story stays readable", async () => {
  const out = await resolve("host", memory({ deny: ["platform"] }));
  const section = byId(out.sections).get("in-plat");
  assert.deepEqual(Object.keys(section).sort(), ["fallback", "id", "status"]);
  assert.deepEqual(section, {
    id: "in-plat",
    status: "restricted",
    fallback: "",
  });
  // Nothing of the restricted source reaches the manifest: no member, title, nested
  // instance, connection or id.
  const text = JSON.stringify(out);
  for (const leak of [
    ID.platform,
    "Platform essentials",
    "s-p-intro",
    "in-pgov",
    "cn-plive",
    "platform-r1",
  ])
    assert.ok(!text.includes(leak), leak);
  // The rest resolves: both governance instances and every top-level scene.
  const sections = byId(out.sections);
  assert.equal(sections.get("in-first").status, "ok");
  assert.equal(sections.get("in-recap").status, "ok");
  assert.ok(byId(out.scenes).get("in-recap/s-how"));
  assert.deepEqual(out.diagnostics, [
    {
      code: "L-311",
      severity: "error",
      stage: "references",
      message: "in-plat cannot be shown: it is not available.",
      key: "in-plat",
      repair: "Pin an older version or remove the link.",
    },
  ]);
  // The route keeps the placeholder as a stop; the consumer shows it.
  assert.deepEqual(out.routes[0].stops, [
    "s-open",
    "in-first",
    "s-mid",
    "in-plat",
    "in-recap",
    "s-close",
  ]);
  assert.deepEqual(structural(out), []);
});

test("an unknown, an unreadable and a wrong-kind target are the same placeholder and the same diagnostic", async () => {
  const shapes = [];
  for (const store of [
    memory({ deny: ["govlib"] }),
    memory({ assets: { [ID.govlib]: { kind: "diagram" } } }),
  ]) {
    const out = await resolve("study1", store, {
      text: fixture("study1").replaceAll(ID.lib, ID.govlib),
    });
    shapes.push(
      JSON.stringify([byId(out.sections).get("in-first"), out.diagnostics[0]]),
    );
  }
  const unknown = await resolve("study1", memory(), {
    text: fixture("study1").replaceAll(ID.lib, uuid(77)),
  });
  shapes.push(
    JSON.stringify([
      byId(unknown.sections).get("in-first"),
      unknown.diagnostics[0],
    ]),
  );
  assert.equal(new Set(shapes).size, 1, shapes.join("\n"));
});

test("criterion 4: a section whose source is in the Trash is withdrawn; nothing of it is read", async () => {
  const store = memory({ trash: ["govlib"] });
  const out = await resolve("host", store);
  const sections = byId(out.sections);
  for (const key of ["in-first", "in-recap", "in-plat/in-pgov"])
    assert.deepEqual(sections.get(key), {
      id: key,
      status: "withdrawn",
      fallback: "",
    });
  assert.equal(sections.get("in-plat").status, "ok");
  assert.deepEqual(
    out.diagnostics.map((d) => [d.code, d.key, d.severity]),
    [
      ["L-313", "in-first", "warn"],
      ["L-313", "in-plat/in-pgov", "warn"],
      ["L-313", "in-recap", "warn"],
    ],
  );
  assert.ok(!JSON.stringify(out).includes("Why governance"));
});

test("a readable source without the shared section is missing, as is a link that is not ws/", async () => {
  const out = await resolve("study1", memory(), {
    text: fixture("study1").replace(`${ID.lib}#se-gov`, `${ID.lib}#se-none`),
  });
  assert.deepEqual(byId(out.sections).get("in-first"), {
    id: "in-first",
    status: "missing",
    fallback: "",
  });
  assert.equal(byId(out.sections).get("in-recap").status, "ok");
  const raw = await resolve("study1", memory(), {
    text: readFileSync(STORIES + FILES.study1, "utf8"),
  });
  assert.deepEqual(
    raw.sections.map((s) => s.status),
    ["missing", "missing", "missing"],
  );
});

test("cycle: an instance of a story already on the link path is a cycle placeholder section", async () => {
  const store = memory();
  const out = await resolve("study1", store);
  assert.deepEqual(byId(out.sections).get("in-loop/in-again"), {
    id: "in-loop/in-again",
    status: "cycle",
    fallback: "",
  });
  assert.deepEqual(byId(out.sections).get("in-loop").scenes, [
    "in-loop/s-l",
    "in-loop/in-again",
  ]);
  assert.equal(out.diagnostics[0].code, "L-312");
  // The cycle is refused before the lookup: loop is read once.
  assert.equal(store.calls.filter((c) => c.documentId === ID.loop).length, 1);
  assert.deepEqual(structural(out), []);
});

/**
 * A chain of stories n1 -> n2 -> ... each linking the next one's section; with `backTo`, the
 * last one links back to n<backTo>'s section (instance id `in-back`).
 */
function chain(length, { backTo } = {}) {
  const texts = {};
  for (let i = 1; i <= length; i++) {
    const next =
      i < length
        ? `    - link: ws/${uuid(100 + i + 1)}#se-x\n      id: in-${i + 1}\n      exits: {}\n`
        : backTo
          ? `    - link: ws/${uuid(100 + backTo)}#se-x\n      id: in-back\n      exits: {}\n`
          : "";
    texts[uuid(100 + i)] = `---
title: N${i}
story:
  sections:
    - id: se-x
      title: X${i}
      scenes: [s-${i}${next ? `, ${i < length ? `in-${i + 1}` : "in-back"}` : ""}]
      exits: [done]
${next}  routes:
    - { id: rt-x, title: X, default: true, stops: [se-x] }
---

--- {#s-${i}}
# Scene ${i}
`;
  }
  const calls = [];
  const lookup = async (input) => {
    calls.push(input.documentId);
    const text = texts[input.documentId];
    return text
      ? {
          status: "published",
          target: {
            documentId: input.documentId,
            revisionId: `${input.documentId}-r`,
            publicationId: null,
          },
          text,
          pins: [],
        }
      : null;
  };
  const top = `---
title: Top
story:
  sections:
    - link: ws/${uuid(101)}#se-x
      id: in-1
      exits: {}
  routes:
    - { id: rt-t, title: T, default: true, stops: [s-top, in-1] }
---

--- {#s-top}
# Top
`;
  return { top, texts, lookup, calls };
}

test("cycle through three stories: A links B links C links A is one cycle placeholder and one L-312", async () => {
  const { texts, lookup, calls } = chain(3, { backTo: 1 });
  const out = await resolveStory({
    root: {
      documentId: uuid(101),
      revisionId: "n1-root",
      text: texts[uuid(101)],
    },
    lookup,
  });
  const sections = byId(out.sections);
  assert.equal(sections.get("in-2").status, "ok");
  assert.equal(sections.get("in-2/in-3").status, "ok");
  assert.deepEqual(sections.get("in-2/in-3/in-back"), {
    id: "in-2/in-3/in-back",
    status: "cycle",
    fallback: "",
  });
  assert.deepEqual(
    out.diagnostics.map((d) => [d.code, d.key]),
    [["L-312", "in-2/in-3/in-back"]],
  );
  // The rest of the story resolves: every scene of A, B and C is readable.
  assert.deepEqual(
    out.scenes.map((s) => [s.id, s.status]),
    [
      ["s-1", "ok"],
      ["in-2/s-2", "ok"],
      ["in-2/in-3/s-3", "ok"],
    ],
  );
  // The cycle is refused before any lookup: A (the root) is never looked up.
  assert.deepEqual(calls, [uuid(102), uuid(103)]);
  assert.deepEqual(structural(out), []);
});

test("too-deep: an instance inside a section at depth 3 is a too-deep placeholder; nothing below is read", async () => {
  const { top, lookup, calls } = chain(5);
  const out = await resolveStory({
    root: { documentId: uuid(100), revisionId: "top", text: top },
    lookup,
  });
  const sections = byId(out.sections);
  assert.equal(sections.get("in-1").status, "ok");
  assert.equal(sections.get("in-1/in-2").status, "ok");
  assert.equal(sections.get("in-1/in-2/in-3").status, "ok");
  assert.deepEqual(sections.get("in-1/in-2/in-3/in-4"), {
    id: "in-1/in-2/in-3/in-4",
    status: "too-deep",
    fallback: "",
  });
  assert.ok(!calls.includes(uuid(104)) && !calls.includes(uuid(105)));
  assert.deepEqual(
    out.diagnostics.map((d) => [d.code, d.key]),
    [["L-314", "in-1/in-2/in-3/in-4"]],
  );
  assert.ok(byId(out.scenes).get("in-1/in-2/in-3/s-3"));
  // The deepest readable scene key has three instance segments, the consumer's bound; the
  // too-deep placeholder one level below it is a section entry the validator accepts.
  assert.deepEqual(structural(out), []);
});

test("over-budget: the embed after the budget, a source over sourceBytes and a section over resolvedBytes", async () => {
  const embeds = memory();
  const out = await resolve("host", embeds, { budgets: { embeds: 2 } });
  const sections = byId(out.sections);
  assert.equal(sections.get("in-first").status, "ok");
  assert.equal(sections.get("in-plat").status, "ok");
  assert.deepEqual(sections.get("in-plat/in-pgov"), {
    id: "in-plat/in-pgov",
    status: "over-budget",
    fallback: "",
  });
  assert.equal(sections.get("in-recap").status, "over-budget");
  assert.equal(embeds.calls.length, 2);
  assert.ok(out.diagnostics.every((d) => d.code === "L-315"));

  const bytes = Buffer.byteLength(fixture("govlib"), "utf8");
  const source = await resolve("host", memory(), {
    budgets: { sourceBytes: bytes },
  });
  assert.equal(byId(source.sections).get("in-first").status, "ok");
  assert.equal(byId(source.sections).get("in-plat").status, "over-budget");

  const resolved = await resolve("host", memory(), {
    budgets: { resolvedBytes: Buffer.byteLength(fixture("host"), "utf8") },
  });
  assert.ok(
    resolved.sections.every((s) => s.status === "over-budget"),
    JSON.stringify(resolved.sections),
  );
});

test("pins: at most the budget of distinct documents per source text; a repeated one costs no slot", async () => {
  const store = memory();
  const out = await resolve("host", store, { budgets: { pins: 1 } });
  const sections = byId(out.sections);
  assert.equal(sections.get("in-first").status, "ok");
  assert.equal(sections.get("in-recap").status, "ok");
  assert.equal(sections.get("in-plat").status, "over-budget");
});

test("a pinned reference hands its pin to the lookup; an unpinned one hands null", async () => {
  const store = memory();
  const pin = { reference: `ws/${ID.lib}`, revisionId: "lib-r0" };
  await resolve("study1", store, { pins: [pin] });
  const byDoc = new Map(store.calls.map((c) => [c.documentId, c.pin]));
  assert.deepEqual(byDoc.get(ID.lib), pin);
  assert.equal(byDoc.get(ID.loop), null);
});

test("exit compatibility: an exit the source no longer declares is L-316, its mapping dropped and the connection through it suspended", async () => {
  const store = memory({
    texts: {
      govlib: fixture("lib-exit-removed").replace(
        "  routes:",
        `  connections:
    - { id: cn-live, from: s-why, exit: deep, meaning: explore, label: "See it live" }
    - { id: cn-done, from: s-why, exit: done, meaning: goto, label: "Done" }
  routes:`,
      ),
    },
  });
  const out = await resolve("host", store);
  const first = byId(out.sections).get("in-first");
  assert.equal(first.status, "ok");
  // `done` is no longer declared: no completion, never retargeted.
  assert.equal(first.complete, null);
  assert.ok(
    out.diagnostics.some(
      (d) => d.code === "L-316" && d.key === "in-first" && d.exit === "done",
    ),
  );
  // `deep` is still declared and mapped: its connection resolves; `cn-done` is suspended.
  const ids = out.connections.map((c) => c.id);
  assert.ok(ids.includes("in-first/cn-live"));
  assert.ok(!ids.includes("in-first/cn-done"));
  assert.ok(
    out.diagnostics.some(
      (d) =>
        d.code === "L-316" &&
        d.connectionId === "in-first/cn-done" &&
        d.severity === "warn",
    ),
  );
});

const ASSET = `---
title: Assets
story:
  scenes:
    - type: diagram
      id: sc-arch
      title: Architecture
      ref: ws/${uuid(201)}#view-main
      fallback: The stack diagram
      notes: Point at the engine.
      beats:
        - { id: bt-src, label: Sources, focus: [a] }
        - { id: bt-eng, label: Engine, focus: [b] }
    - type: image
      id: sc-pic
      title: Picture
      ref: ws/${uuid(202)}
      fallback: A screenshot
      notes: Secret presenter note.
    - type: diagram
      id: sc-old
      title: Old
      ref: atlas:diagrams/old
    - type: document-excerpt
      id: sc-doc
      title: Excerpt
      ref: ws/${uuid(203)}
  routes:
    - { id: rt-a, title: A, default: true, stops: [s-open, sc-arch, sc-pic, sc-old, sc-doc] }
---

--- {#s-open}
# Opening

::notes
Say hello.
::
`;

test("asset scenes: readable ones carry show and open-in-atlas and the asset's revision; others are placeholders with the author's fallback", async () => {
  const store = memory({
    assets: {
      [uuid(201)]: { kind: "diagram" },
      [uuid(202)]: { kind: "image", deny: true },
      [uuid(203)]: { kind: "doc", trash: true },
    },
  });
  const out = await resolve("assets", store, { text: ASSET });
  const scene = byId(out.scenes);
  assert.deepEqual(scene.get("sc-arch"), {
    id: "sc-arch",
    status: "ok",
    type: "diagram",
    title: "Architecture",
    beats: 2,
    beatIds: ["bt-src", "bt-eng"],
    notes: "Point at the engine.",
    fallback: "The stack diagram",
    capabilities: ["show", "open-in-atlas"],
    documentId: uuid(201),
    revisionId: `${uuid(201)}-r1`,
    revisionKind: "publication",
    publicationId: `${uuid(201)}-r1-p`,
    fragment: "view-main",
  });
  // Study 6: a restricted scene keeps only the fallback; its notes are dropped.
  assert.deepEqual(scene.get("sc-pic"), {
    id: "sc-pic",
    status: "restricted",
    fallback: "A screenshot",
  });
  assert.ok(!JSON.stringify(out).includes("Secret presenter note"));
  assert.deepEqual(scene.get("sc-old"), {
    id: "sc-old",
    status: "missing",
    fallback: "",
  });
  assert.equal(scene.get("sc-doc").status, "withdrawn");
  // Notes per scene: the slide's own `::notes`.
  assert.equal(scene.get("s-open").notes, "Say hello.");
  assert.deepEqual(scene.get("s-open").capabilities, ["show"]);
  assert.deepEqual(
    store.calls.map((c) => c.kind),
    ["diagram", "image", "doc"],
  );
  assert.equal(ASSET_SCENE_KINDS.illustration, "diagram");
  assert.equal(out.usage.embeds, 4);
});

const CHART_STORY = `---
kind: k
template: t
story:
  scenes:
    - { type: chart, id: sc-steps, title: Orders, ref: ws/${uuid(301)}, notes: Wait here. }
    - { type: chart, id: sc-again, ref: ws/${uuid(301)} }
    - { type: chart, id: sc-plain, ref: ws/${uuid(302)} }
    - { type: chart, id: sc-broken, ref: ws/${uuid(303)} }
    - { type: chart, id: sc-diagram, ref: ws/${uuid(304)}, fallback: Orders rose. }
  routes:
    - { id: rt-a, title: A, default: true, stops: [sc-steps, sc-again, sc-plain, sc-broken, sc-diagram] }
---
`;

test("DG-558 chart scenes: the beats are the chart's own steps, read once per revision and charged to the source bytes", async () => {
  const stepped = CHART_STARTERS["chart-only"];
  const steps = ["step-overview", "step-target", "step-lowest"];
  const plain = stepped.slice(0, stepped.indexOf("\nsteps:") + 1);
  const broken = "chart: 1\nform: [";
  const store = memory({
    assets: {
      [uuid(301)]: { kind: "chart", text: stepped },
      [uuid(302)]: { kind: "chart", text: plain },
      [uuid(303)]: { kind: "chart", text: broken },
      [uuid(304)]: { kind: "diagram" },
    },
  });
  const out = await resolve("charts", store, { text: CHART_STORY });
  const scene = byId(out.scenes);
  assert.deepEqual(scene.get("sc-steps"), {
    id: "sc-steps",
    status: "ok",
    type: "chart",
    title: "Orders",
    beats: 3,
    beatIds: steps,
    notes: "Wait here.",
    capabilities: ["show", "open-in-atlas"],
    documentId: uuid(301),
    revisionId: `${uuid(301)}-r1`,
    revisionKind: "publication",
    publicationId: `${uuid(301)}-r1-p`,
  });
  assert.deepEqual(scene.get("sc-again").beatIds, steps);
  assert.equal(scene.get("sc-again").title, "Chart");
  for (const id of ["sc-plain", "sc-broken"]) {
    assert.equal(scene.get(id).status, "ok", id);
    assert.ok(!("beats" in scene.get(id)), id);
    assert.ok(!("beatIds" in scene.get(id)), id);
  }
  assert.deepEqual(scene.get("sc-diagram"), {
    id: "sc-diagram",
    status: "restricted",
    fallback: "Orders rose.",
  });
  const bytes = [stepped, plain, broken].reduce(
    (sum, text) => sum + Buffer.byteLength(text),
    0,
  );
  assert.equal(out.usage.sourceBytes, bytes);

  const tight = await resolve("charts", store, {
    text: CHART_STORY,
    budgets: { sourceBytes: Buffer.byteLength(stepped) },
  });
  const cut = byId(tight.scenes);
  assert.equal(cut.get("sc-steps").beats, 3);
  assert.equal(cut.get("sc-again").beats, 3);
  assert.equal(cut.get("sc-plain").status, "over-budget");
});

/** The beat ids a story with one chart scene gets, and its usage, for a chart `revisionId`. */
async function oneChart(revisionId, text) {
  const out = await resolveStory({
    root: {
      documentId: uuid(999),
      revisionId: "one-chart-root",
      text: `---
story:
  scenes:
    - { type: chart, id: sc-one, ref: ws/${uuid(310)} }
  routes:
    - { id: rt-a, title: A, default: true, stops: [sc-one] }
---
`,
    },
    lookup: async ({ documentId }) => ({
      status: "published",
      target: { documentId, revisionId, publicationId: `${revisionId}-p` },
      ...(text === undefined ? {} : { text }),
    }),
  });
  assert.equal(out.scenes[0].status, "ok");
  return { beatIds: out.scenes[0].beatIds, usage: out.usage };
}

// A stored revision never changes. These tests give one revision id a second text, which the
// server never does: the first text's steps coming back shows that the second was not parsed.
test("DG-558 chart scenes: a later resolve of the same revision does not parse the chart again, and is charged as before", async () => {
  const stepped = CHART_STARTERS["chart-only"];
  const steps = ["step-overview", "step-target", "step-lowest"];
  const other = stepped.replaceAll("step-overview", "step-other");
  const first = await oneChart("again-r1", stepped);
  assert.deepEqual(first.beatIds, steps);
  const second = await oneChart("again-r1", other);
  assert.deepEqual(second.beatIds, steps);
  assert.equal(second.usage.sourceBytes, Buffer.byteLength(other));
  // Another revision is read on its own.
  const next = await oneChart("again-r2", other);
  assert.deepEqual(next.beatIds, ["step-other", ...steps.slice(1)]);
  // An unreadable chart is remembered too, an answer without a text is not.
  assert.equal((await oneChart("again-r3", "chart: [")).beatIds, undefined);
  assert.equal((await oneChart("again-r3", stepped)).beatIds, undefined);
  assert.equal((await oneChart("again-r4")).beatIds, undefined);
  assert.deepEqual((await oneChart("again-r4", stepped)).beatIds, steps);
});

test("DG-558 chart scenes: the remembered steps are bounded, and the least recently shown revision goes first", async () => {
  const limit = storyResolution.CHART_BEATS_CACHE_ENTRIES;
  assert.ok(limit >= 256 && limit <= 4096);
  const stepped = CHART_STARTERS["chart-only"];
  const steps = ["step-overview", "step-target", "step-lowest"];
  await oneChart("bound-kept", stepped);
  await oneChart("bound-dropped", stepped);
  for (let i = 0; i < limit - 1; i++) {
    if (i === limit - 2)
      assert.deepEqual((await oneChart("bound-kept", "x")).beatIds, steps);
    await oneChart(`bound-${i}`, "x");
  }
  assert.deepEqual((await oneChart("bound-kept", "x")).beatIds, steps);
  assert.equal((await oneChart("bound-dropped", "x")).beatIds, undefined);
});

test("DG-539 whiteboard scenes: the beats are the board's own walkthrough steps; a board without steps has one position", async () => {
  const board = readFileSync(
    new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
    "utf8",
  );
  const plain = board.slice(0, board.indexOf("\nsteps:") + 1);
  const texts = { [uuid(321)]: board, [uuid(322)]: plain };
  const out = await resolveStory({
    root: {
      documentId: uuid(999),
      revisionId: "boards-root",
      text: `---
story:
  scenes:
    - { type: whiteboard, id: sc-walk, ref: ws/${uuid(321)}, title: Walk }
    - { type: whiteboard, id: sc-plain, ref: ws/${uuid(322)} }
  routes:
    - { id: rt-a, title: A, default: true, stops: [sc-walk, sc-plain] }
---
`,
    },
    lookup: async ({ documentId }) => ({
      status: "published",
      target: {
        documentId,
        revisionId: `${documentId}-board-r1`,
        publicationId: `${documentId}-board-r1-p`,
      },
      text: texts[documentId],
    }),
  });
  const scene = byId(out.scenes);
  assert.equal(scene.get("sc-walk").status, "ok");
  assert.equal(scene.get("sc-walk").type, "whiteboard");
  assert.equal(scene.get("sc-walk").beats, 3);
  assert.deepEqual(scene.get("sc-walk").beatIds, ["st-1", "st-2", "st-3"]);
  assert.equal(scene.get("sc-plain").status, "ok");
  assert.ok(!("beats" in scene.get("sc-plain")));
  assert.equal(
    out.usage.sourceBytes,
    Buffer.byteLength(board) + Buffer.byteLength(plain),
  );
});

test("DG-292 mode: explore omits every scene's notes key, present and no mode keep the DG-288 payload, placeholders unchanged", async () => {
  const store = memory({
    assets: {
      [uuid(201)]: { kind: "diagram" },
      [uuid(202)]: { kind: "image", deny: true },
      [uuid(203)]: { kind: "doc", trash: true },
    },
  });
  const { usage: _usage, ...manifest } = await resolve("assets", store, {
    text: ASSET,
  });
  assert.deepEqual(storyResolution.STORY_MODES, ["explore", "present"]);
  // No mode is today's payload: notes on readable scenes that author them.
  assert.equal(storyResolution.manifestForMode(manifest), manifest);
  assert.equal(storyResolution.manifestForMode(manifest, "present"), manifest);
  assert.equal(byId(manifest.scenes).get("s-open").notes, "Say hello.");
  assert.equal(
    byId(manifest.scenes).get("sc-arch").notes,
    "Point at the engine.",
  );

  const before = JSON.stringify(manifest);
  const explore = storyResolution.manifestForMode(manifest, "explore");
  // Absent, not empty: no scene has the key at all, and no note text survives anywhere.
  assert.ok(explore.scenes.every((scene) => !Object.hasOwn(scene, "notes")));
  assert.ok(!JSON.stringify(explore).includes('"notes"'));
  assert.ok(!JSON.stringify(explore).includes("Say hello."));
  assert.ok(!JSON.stringify(explore).includes("Point at the engine."));
  // Everything else is the same resolution: statuses, placeholders, routes, diagnostics.
  const strip = ({ notes: _notes, ...rest }) => rest;
  assert.deepEqual(explore.scenes, manifest.scenes.map(strip));
  assert.deepEqual(byId(explore.scenes).get("sc-pic"), {
    id: "sc-pic",
    status: "restricted",
    fallback: "A screenshot",
  });
  assert.deepEqual({ ...explore, scenes: null }, { ...manifest, scenes: null });
  // The input manifest is not mutated.
  assert.equal(JSON.stringify(manifest), before);

  for (const bad of ["", "Explore", "check", "presenter", null, 1])
    assert.throws(
      () => storyResolution.manifestForMode(manifest, bad),
      (e) => e instanceof StoreError && e.code === "invalid-input",
      String(bad),
    );
});

test("DG-292 mode: a shared section's slide notes reach present and never explore", async () => {
  // The study 1 host and library with presenter notes on every slide.
  const NOTE = {
    "s-open": "Open with the question.",
    "s-close": "Close on the next step.",
    "s-why": "Ask who owns the data.",
    "s-how": "Show the approval flow.",
  };
  const withNotes = (text) =>
    text.replace(/^(--- \{#([\w-]+)\}\n# .*)$/gm, (line, _heading, id) =>
      NOTE[id] ? `${line}\n\n::notes\n${NOTE[id]}\n::` : line,
    );
  const store = memory({ texts: { lib: withNotes(fixture("lib")) } });
  const { usage: _usage, ...manifest } = await resolve("study1", store, {
    text: withNotes(fixture("study1")),
  });
  const scene = byId(manifest.scenes);
  // Present (and no mode): the shared section's slides carry the library's notes per instance.
  for (const m of [
    manifest,
    storyResolution.manifestForMode(manifest, "present"),
  ]) {
    assert.equal(byId(m.scenes).get("in-first/s-why").notes, NOTE["s-why"]);
    assert.equal(byId(m.scenes).get("in-recap/s-how").notes, NOTE["s-how"]);
    assert.equal(byId(m.scenes).get("s-open").notes, NOTE["s-open"]);
  }
  assert.equal(scene.get("in-first/s-why").status, "ok");
  const explore = storyResolution.manifestForMode(manifest, "explore");
  const text = JSON.stringify(explore);
  assert.ok(!text.includes('"notes"'), "no notes key anywhere");
  for (const note of Object.values(NOTE)) assert.ok(!text.includes(note), note);
  assert.deepEqual(
    explore.scenes.map((e) => [e.id, e.status]),
    manifest.scenes.map((e) => [e.id, e.status]),
  );
  assert.deepEqual(explore.sections, manifest.sections);
});

test("DG-292 mode: the service refuses an unknown mode as invalid-input before it reads anything", async () => {
  const touched = [];
  const context = new Proxy(
    {},
    {
      get(_target, name) {
        touched.push(name);
        throw new Error(`context.${String(name)} read`);
      },
    },
  );
  const service = createStoryResolution({ context });
  for (const mode of ["", "check", "EXPLORE"])
    await assert.rejects(
      service.manifest({ actor: {}, documentId: uuid(1), mode }),
      (e) => e instanceof StoreError && e.code === "invalid-input",
    );
  assert.deepEqual(touched, []);
});

test("beats are positions: a slide with n reveal builds has n + 1; one position sends no beats", async () => {
  const compile = (text) => {
    const src = compileStorySource(text);
    src.story.scenes[0].beats = [
      { id: null, label: null, step: 2, focus: [], line: null },
      { id: null, label: null, step: 3, focus: [], line: null },
    ];
    return src;
  };
  const out = await resolve("x", memory(), {
    text: "---\ntitle: X\n---\n\n--- {#s-a}\n# A\n\n--- {#s-b}\n# B\n",
    compile,
  });
  const scene = byId(out.scenes);
  assert.equal(scene.get("s-a").beats, 3);
  assert.equal(scene.get("s-a").beatIds, undefined);
  assert.equal("beats" in scene.get("s-b"), false);
  assert.deepEqual(out.routes, [
    { id: "rt-default", title: "", default: true, stops: ["s-a", "s-b"] },
  ]);
});

test("a root whose envelope cannot be read is invalid-content", async () => {
  await assert.rejects(
    resolve("bad", memory(), {
      text: "---\ntitle: [\n---\n\n--- {#s-a}\n# A\n",
    }),
    (e) => e instanceof StoreError && e.code === "invalid-content",
  );
});

test("check mode: readiness per route from the resolved placeholders", async () => {
  const out = await resolve("study1", memory({ deny: ["lib"] }));
  const readiness = storyReadiness({ ...out, story: "s", resolvedAt: "" });
  assert.deepEqual(readiness, [
    {
      route: "rt-main",
      ready: false,
      problems: [
        { class: "restricted", key: "in-first" },
        { class: "restricted", key: "in-recap" },
      ],
    },
    {
      route: "rt-cycle",
      ready: false,
      problems: [{ class: "over-budget", key: "in-loop/in-again" }],
    },
  ]);
  const ok = await resolve("host");
  assert.ok(
    storyReadiness({ ...ok, story: "s", resolvedAt: "" }).every((r) => r.ready),
  );
});

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * A resolver result as the service sends it, checked against the closed StoryManifest schema.
 * The in-memory store names revisions and publications `<key>-r1`; only those three id
 * fields are mapped to stable UUIDs so the schema's `uuid` format applies, every other value
 * is checked as produced.
 */
function schemaChecked(out) {
  const ids = new Map();
  const asUuid = (value) => {
    if (UUID_RE.test(value)) return value;
    if (!ids.has(value)) ids.set(value, uuid(900000 + ids.size));
    return ids.get(value);
  };
  const entry = (e) =>
    Object.fromEntries(
      Object.entries(e).map(([k, v]) => [
        k,
        ["documentId", "revisionId", "publicationId"].includes(k)
          ? asUuid(v)
          : v,
      ]),
    );
  const { usage, ...rest } = out;
  assert.ok(usage);
  return validateManagedModel("StoryManifest", {
    story: uuid(999),
    revisionId: uuid(998),
    resolvedAt: "2026-11-06T00:00:00.000Z",
    ...rest,
    scenes: rest.scenes.map(entry),
    sections: rest.sections.map(entry),
  });
}

test("every resolved fixture is a valid StoryManifest", async () => {
  const outs = [
    await resolve("host"),
    await resolve("study1"),
    await resolve("study1", memory({ deny: ["lib"] })),
    await resolve("host", memory(), { budgets: { embeds: 2 } }),
    await resolve(
      "assets",
      memory({
        assets: {
          [uuid(201)]: { kind: "diagram" },
          [uuid(202)]: { kind: "image", deny: true },
          [uuid(203)]: { kind: "doc", trash: true },
        },
      }),
      { text: ASSET },
    ),
  ];
  const deep = chain(5);
  outs.push(
    await resolveStory({
      root: { documentId: uuid(100), revisionId: "top", text: deep.top },
      lookup: deep.lookup,
    }),
  );
  for (const out of outs) assert.doesNotThrow(() => schemaChecked(out));
});

test("over-long text is clamped to the schema's limits, never refused", async () => {
  const long = (c, n) => c.repeat(n);
  const text = `---
title: "${long("T", 500)}"
story:
  scenes:
    - type: diagram
      id: sc-long
      title: "${long("L", 500)}"
      ref: ws/${uuid(201)}
      fallback: "${long("F", 2500)}"
    - type: diagram
      id: sc-frag
      title: Fragment
      ref: ws/${uuid(201)}#${long("f", 500)}
    - type: diagram
      id: sc-gone
      title: Gone
      ref: ws/${uuid(202)}
      fallback: "${long("G", 2500)}"
  sections:
    - link: ws/${ID.lib}#se-gov
      id: in-long
      title: "${long("S", 500)}"
      exits: {}
  routes:
    - id: rt-l
      title: "${long("R", 500)}"
      default: true
      stops: [s-a, sc-long, sc-gone, in-long]
  connections:
    - id: cn-l
      from: s-a
      to: sc-long
      meaning: continue
      label: "${long("C", 500)}"
---

--- {#s-a}
# ${long("H", 500)}
`;
  const out = await resolve(
    "long",
    memory({
      assets: {
        [uuid(201)]: { kind: "diagram" },
        [uuid(202)]: { kind: "diagram", deny: true },
      },
    }),
    { text },
  );
  assert.doesNotThrow(() => schemaChecked(out));
  const scene = byId(out.scenes);
  assert.equal(out.title, long("T", 400));
  assert.equal(scene.get("sc-long").title, long("L", 400));
  assert.equal(scene.get("sc-frag").fragment, long("f", 400));
  assert.equal(scene.get("s-a").title.length <= 400, true);
  assert.deepEqual(scene.get("sc-gone"), {
    id: "sc-gone",
    status: "restricted",
    fallback: long("G", 2000),
  });
  assert.equal(byId(out.sections).get("in-long").title, long("S", 400));
  assert.equal(out.routes[0].title, long("R", 400));
  assert.equal(out.connections[0].label, long("C", 400));
  // A code point is never split.
  assert.equal(
    placeholder("a", "restricted", long("\u{1F600}", 2001)).fallback,
    long("\u{1F600}", 2000),
  );
});

test("beat ids are clamped to the schema: at most 256, each at most 64 characters", async () => {
  const compile = (text) => {
    const src = compileStorySource(text);
    // A story-owned scene type with beats (an asset scene would need a readable ref).
    src.story.scenes[0].type = "demo";
    src.story.scenes[0].beats = Array.from({ length: 300 }, (_, i) => ({
      id: i === 0 ? long65 : `bt-${i}`,
      label: null,
      step: i + 1,
      focus: [],
      line: null,
    }));
    return src;
  };
  const long65 = "b".repeat(65);
  const out = await resolve("x", memory(), {
    text: "---\ntitle: X\n---\n\n--- {#s-a}\n# A\n",
    compile,
  });
  const scene = byId(out.scenes).get("s-a");
  assert.equal(scene.beats, 300);
  assert.equal(scene.beatIds.length, 256);
  assert.equal(scene.beatIds[0], "b".repeat(64));
  assert.equal(scene.beatIds[255], "bt-255");
  assert.doesNotThrow(() => schemaChecked(out));
});

test("keys are never clamped: an id the compiler refuses is not followed, so every key fits the schema", async () => {
  const tooLong = "x".repeat(65);
  const compile = (text, revisionId) => {
    const src = compileStorySource(text);
    if (!src.story) return src;
    // A compile hook (or a stale compiler) handing ids STORY_ID refuses: over 64 characters,
    // a `/` that would forge an instance path.
    const scenes = src.story.scenes.map((s) =>
      s.id === "s-a" && revisionId === "x-root" ? { ...s, id: tooLong } : s,
    );
    scenes.push({ ...scenes[0], id: "a/b" });
    return { ...src, story: { ...src.story, scenes } };
  };
  const out = await resolve("x", memory(), {
    text: "---\ntitle: X\n---\n\n--- {#s-a}\n# A\n\n--- {#s-b}\n# B\n",
    compile,
  });
  const keys = out.scenes.map((s) => s.id);
  assert.ok(!keys.includes(tooLong) && !keys.includes("a/b"), keys.join());
  assert.ok(keys.includes("s-b"));
  assert.doesNotThrow(() => schemaChecked(out));
  // The deepest key a compiled story can produce: four 64-character ids.
  const id64 = (c) => `${c}${"-".repeat(63)}`;
  assert.ok(
    [id64("a"), id64("b"), id64("c"), id64("d")].join("/").length <= 400,
  );
});

test("referenceStatus: publication-approved holds exactly the approved pins; an unpinned reference follows only in the other views", async () => {
  const hit = (name) => ({
    status: "published",
    target: { documentId: "d", revisionId: name, publicationId: `${name}-p` },
  });
  const probes = () => {
    const asked = [];
    const answer = (name, value) => async (arg) => {
      asked.push(name);
      return typeof value === "function" ? value(arg) : value;
    };
    return {
      asked,
      probe: {
        current: answer("current", hit("current")),
        publication: answer("publication", (id) =>
          id === "sealed-p" ? hit("sealed") : null,
        ),
        draft: answer("draft", hit("draft")),
        withdrawn: answer("withdrawn", null),
        trashed: answer("trashed", null),
      },
    };
  };
  const sealed = {
    reference: "ws/d",
    revisionId: "sealed",
    authority: {
      type: "publication",
      publicationId: "sealed-p",
      targetDocumentId: "d",
    },
  };
  // Approved view, no pin: not in the approved set, so restricted, and nothing is read.
  {
    const { probe, asked } = probes();
    assert.equal(
      await referenceStatus("publication-approved", null, probe),
      null,
    );
    assert.deepEqual(asked, []);
  }
  // Approved view with the approval's pin: the sealed publication, never the current one.
  {
    const { probe, asked } = probes();
    const got = await referenceStatus("publication-approved", sealed, probe);
    assert.equal(got.target.revisionId, "sealed");
    assert.ok(!asked.includes("current"));
  }
  // The live views follow an unpinned reference to the current publication.
  for (const view of ["publication-live", "revision-live", "revision-pinned"]) {
    const { probe } = probes();
    const got = await referenceStatus(view, null, probe);
    assert.equal(got.target.revisionId, "current", view);
  }
  // Without a readable publication, only the revision views fall back to the head draft.
  {
    const { probe } = probes();
    probe.current = async () => null;
    assert.equal(
      (await referenceStatus("revision-live", null, probe)).target.revisionId,
      "draft",
    );
    assert.equal(await referenceStatus("publication-live", null, probe), null);
  }
  await assert.rejects(
    referenceStatus("publication-whatever", null, probes().probe),
    (e) => e instanceof StoreError && e.code === "invalid-input",
  );
});

test("placeholder() always yields exactly three keys", () => {
  assert.deepEqual(placeholder("a", "restricted"), {
    id: "a",
    status: "restricted",
    fallback: "",
  });
  assert.deepEqual(placeholder("a", "missing", null), {
    id: "a",
    status: "missing",
    fallback: "",
  });
});

test("a presenter reads what an unfinished slide is missing; the audience's read never holds it", async () => {
  const text = [
    "---",
    "kind: customer-pitch",
    "title: Unfinished",
    "---",
    "--- {#s-open}",
    "# Open",
    "--- {#s-empty}",
    "# Pricing",
  ].join("\n");
  const start = text.indexOf("# Pricing");
  const resolved = await resolveStory({
    root: {
      documentId: uuid(90),
      revisionId: uuid(91),
      publicationId: null,
      revisionKind: "draft",
      text,
      diagnostics: [
        {
          code: "L-003",
          severity: "warning",
          message: "Stop 2, “Pricing”: the content area is empty.",
          range: [start, start + 9],
        },
        {
          code: "L-003",
          severity: "error",
          message: "Not an unfinished slide.",
          range: [start, start + 9],
        },
      ],
      pins: [],
    },
    lookup: async () => null,
  });
  const scene = (scenes, id) => scenes.find((s) => s.id === id);
  // In the presenter's own word, with no "Stop 2": the presenter stands on the scene.
  assert.equal(
    scene(resolved.scenes, "s-empty").unfinished,
    "The content area is empty.",
  );
  assert.equal(scene(resolved.scenes, "s-open").unfinished, undefined);
  const manifest = {
    ...resolved,
    story: uuid(90),
    revisionId: uuid(91),
    resolvedAt: new Date(0).toISOString(),
  };
  const shaped = (mode) =>
    scene(storyResolution.manifestForMode(manifest, mode).scenes, "s-empty");
  assert.equal(shaped("present").unfinished, "The content area is empty.");
  assert.equal(shaped(undefined).unfinished, "The content area is empty.");
  assert.ok(!Object.hasOwn(shaped("explore"), "unfinished"));
});

test("a slide's scene title is its first text, then its layout's name, never its id", async () => {
  const text = [
    "---",
    "kind: customer-pitch",
    "title: Titles",
    "---",
    "--- {#s-text layout=title-content}",
    "::content",
    "Only a sentence here",
    "::",
    "--- {#s-none layout=title-content}",
    "--- {#s-heading}",
    "# A heading",
  ].join("\n");
  const { scenes } = await resolveStory({
    root: {
      documentId: uuid(92),
      revisionId: uuid(93),
      publicationId: null,
      revisionKind: "draft",
      text,
      diagnostics: [],
      pins: [],
    },
    lookup: async () => null,
  });
  const title = (id) => scenes.find((s) => s.id === id).title;
  assert.equal(title("s-heading"), "A heading");
  assert.equal(title("s-text"), "Only a sentence here");
  assert.equal(title("s-none"), "Title content");
  for (const scene of scenes) assert.doesNotMatch(scene.title, /^s-/);
});

// DG-613: a stop links one scene or a whole route of another story, live (owner decisions C
// and D, 2026-12-19). The id names an owned section, a scene or a route of the source.
const PICKS = (target = "") => `---
title: Picks
story:
  sections:
    - link: ws/${ID.lib}#s-why${target}
      id: in-why
      title: "The why"
      exits:
        done: in-lib
    - link: ws/${ID.lib}#rt-lib
      id: in-lib
      exits:
        done: s-close
  routes:
    - { id: rt-main, title: Main, default: true, stops: [s-open, in-why, in-lib, s-close] }
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
`;
const LIB_LINKS = (text) =>
  text.replace(
    "  routes:",
    `  connections:
    - { id: cn-next, from: s-why, to: s-how, meaning: goto, label: "Next" }
    - { id: cn-deep, from: s-why, exit: deep, meaning: explore, label: "Go deep" }
  routes:`,
  );

test("DG-613: a linked scene is a one-scene instance, a linked route plays the route's scenes; both follow the source's publication", async () => {
  const store = memory({ texts: { lib: LIB_LINKS(fixture("lib")) } });
  const out = await resolve("host", store, { text: PICKS() });
  const sections = byId(out.sections);
  const source = {
    documentId: ID.lib,
    revisionId: "lib-r1",
    publicationId: "lib-r1-p",
  };
  assert.deepEqual(sections.get("in-why"), {
    id: "in-why",
    status: "ok",
    title: "The why",
    parent: null,
    scenes: ["in-why/s-why"],
    details: [],
    complete: "in-lib",
    ...source,
  });
  assert.deepEqual(sections.get("in-lib"), {
    id: "in-lib",
    status: "ok",
    title: "All",
    parent: null,
    scenes: ["in-lib/s-why", "in-lib/s-how"],
    details: [],
    complete: "s-close",
    ...source,
  });
  assert.deepEqual(
    out.scenes.map((s) => [s.id, s.title]),
    [
      ["s-open", "Opening"],
      ["s-close", "Close"],
      ["in-why/s-why", "Why governance"],
      ["in-lib/s-why", "Why governance"],
      ["in-lib/s-how", "How it works"],
    ],
  );
  // A connection between scenes the instance covers comes with it; one to a scene outside the
  // instance does not, nor one through a source exit (a scene or route declares only `done`).
  assert.deepEqual(
    out.connections.map((c) => c.id),
    ["in-lib/cn-next"],
  );
  assert.deepEqual(out.diagnostics, []);
  assert.deepEqual(structural(out), []);
  // Unpinned: the lookup is asked for the source's current publication.
  const libCalls = store.calls.filter((c) => c.documentId === ID.lib);
  assert.ok(libCalls.length > 0);
  assert.ok(libCalls.every((c) => c.pin === null));
});

test("DG-613: a scene or route instance declares only done; mapping another exit is L-316 and dropped", async () => {
  const text = PICKS().replace(
    "        done: in-lib",
    "        done: in-lib\n        deep: s-close",
  );
  const out = await resolve("host", memory(), { text });
  assert.equal(byId(out.sections).get("in-why").complete, "in-lib");
  assert.deepEqual(
    out.diagnostics
      .filter((d) => d.code === "L-316")
      .map((d) => [d.key, d.exit]),
    [["in-why", "deep"]],
  );
});

test("DG-613: an unreadable, a trashed or an unknown source scene or route is the placeholder that leaks nothing", async () => {
  const restricted = await resolve("host", memory({ deny: ["lib"] }), {
    text: PICKS(),
  });
  for (const id of ["in-why", "in-lib"])
    assert.deepEqual(byId(restricted.sections).get(id), {
      id,
      status: "restricted",
      fallback: "",
    });
  const text = JSON.stringify(restricted);
  for (const leak of [
    ID.lib,
    "Why governance",
    "How it works",
    "in-why/s-why",
    "in-lib/s-how",
    "lib-r1",
  ])
    assert.ok(!text.includes(leak), leak);
  assert.deepEqual(structural(restricted), []);

  const trashed = await resolve("host", memory({ trash: ["lib"] }), {
    text: PICKS(),
  });
  assert.deepEqual(
    trashed.sections.map((s) => [s.id, s.status]),
    [
      ["in-why", "withdrawn"],
      ["in-lib", "withdrawn"],
    ],
  );
  assert.ok(!JSON.stringify(trashed).includes("Why governance"));

  const unknown = await resolve("host", memory(), { text: PICKS("-gone") });
  assert.deepEqual(byId(unknown.sections).get("in-why"), {
    id: "in-why",
    status: "missing",
    fallback: "",
  });
  assert.equal(byId(unknown.sections).get("in-lib").status, "ok");
});

test("DG-613: a route through an owned section with details charges the details' bytes and keeps their connections", async () => {
  const lib = fixture("lib")
    .replace(
      "      scenes: [s-why, s-how]\n",
      "      scenes: [s-why, s-how]\n      details: [s-more]\n",
    )
    .replace(
      "  routes:",
      `  connections:
    - { id: cn-more, from: s-how, to: s-more, meaning: explore, label: "More" }
  routes:`,
    )
    .concat("\n--- {#s-more}\n# More detail\n\nThe long version.\n");
  const text = PICKS().replace(
    `    - link: ws/${ID.lib}#s-why
      id: in-why
      title: "The why"
      exits:
        done: in-lib
`,
    "",
  );
  const ok = await resolve("host", memory({ texts: { lib } }), { text });
  const route = byId(ok.sections).get("in-lib");
  assert.equal(route.status, "ok");
  assert.deepEqual(route.scenes, ["in-lib/s-why", "in-lib/s-how"]);
  assert.deepEqual(route.details, ["in-lib/s-more"]);
  assert.deepEqual(
    ok.connections.map((c) => c.id),
    ["in-lib/cn-more"],
  );
  // The route plays scenes and details, so it is charged for both: a resolvedBytes limit one
  // byte under the root plus all three scenes refuses it.
  const src = compileStorySource(lib);
  const bytes = (id) =>
    Buffer.byteLength(
      JSON.stringify(src.story.scenes.find((s) => s.id === id)),
    ) + Buffer.byteLength(src.notes.get(id) ?? "");
  const full =
    Buffer.byteLength(text) +
    ["s-why", "s-how", "s-more"].reduce((n, id) => n + bytes(id), 0);
  const fits = await resolve("host", memory({ texts: { lib } }), {
    text,
    budgets: { resolvedBytes: full },
  });
  assert.equal(byId(fits.sections).get("in-lib").status, "ok");
  const over = await resolve("host", memory({ texts: { lib } }), {
    text,
    budgets: { resolvedBytes: full - 1 },
  });
  assert.deepEqual(byId(over.sections).get("in-lib"), {
    id: "in-lib",
    status: "over-budget",
    fallback: "",
  });
});
