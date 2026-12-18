/**
 * DG-224 (amendment 2026-10-31, S23): story parts in a document, without a database.
 *
 * - The grammar: `::scene` and `::section` are embed directives (`EMBED_DIRECTIVES`), leaf only,
 *   `::scene` needs a scene id; the existing `::story` fixtures parse byte-identically to the
 *   base parser (scripts/tests/fixtures/story-directive-parse.json was written by the parser of
 *   f83ff007c, before story parts).
 * - The server (server/managed/story-parts.mjs and `resolveEmbeds`' `storyPart` hook): which
 *   scenes a part shows (the default route, a section, one scene), and that a scene the reader
 *   may not read is exactly the DG-288 placeholder, nothing of its target.
 * - The client: the strict guard of `ResolvedEmbed.scenes`, the body model, and the drawing
 *   (the same placeholder as the stage's placeholder adapter).
 *
 * The policy-checked lookup and real assets are the DB suite
 * scripts/integration/managed-story-parts.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-parts.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  EMBED_DIRECTIVES,
  STORY_PART_DIRECTIVES,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  directiveAccepts,
  wrongKindMessage,
} from "../../server/managed/document-pins.mjs";
import { resolveEmbeds } from "../../server/managed/document-resolution.mjs";
import { storyInlineReferenceText } from "../../server/managed/story-embeds.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  STORY_PART_SCENES,
  createStoryParts,
  partScenes,
  scenePart,
  sectionKeys,
} from "../../server/managed/story-parts.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STORY = id(1);
const DIAGRAM = id(2);
const IMAGE = id(3);
const DOC = id(9);
const parse = (text) => parseDocumentBody(text, documentBodyStart(text));

/** tests/fixtures/stories/minimal-mixed.md with its two `ws/` references made real ids. */
const MIXED = readFileSync(
  `${root}tests/fixtures/stories/minimal-mixed.md`,
  "utf8",
)
  .replace("ws/fixture-til-layers", `ws/${DIAGRAM}`)
  .replace("ws/fixture-lineage-image", `ws/${IMAGE}`);
const ARCH_TITLE = "The architecture";
const ARCH_EXPLANATION = "How the parts of the platform connect.";
const ARCH_FALLBACK = "The architecture diagram as a picture";

/**
 * The story resolver's lookup: the image is readable, the diagram only when `diagram` is set
 * (else the reader may not read it). Records every call.
 */
function storyLookup({ diagram = false } = {}) {
  const calls = [];
  const lookup = async (input) => {
    calls.push(input);
    const target = (n) => ({
      documentId: input.documentId,
      kind: input.kind,
      title: `Asset ${n}`,
      revisionId: id(100 + n),
      publicationId: id(200 + n),
    });
    if (input.documentId === IMAGE && input.kind === "image")
      return { status: "published", target: target(3), text: "", pins: [] };
    if (diagram && input.documentId === DIAGRAM && input.kind === "diagram")
      return { status: "published", target: target(2), text: "", pins: [] };
    return null;
  };
  return { lookup, calls };
}

/** The document resolver's hit for the story (a readable story part target). */
const storyHit = (text = MIXED, status = "published", kind = "story") => ({
  status,
  target: {
    documentId: STORY,
    kind,
    title: "A minimal mixed story",
    revisionId: id(101),
    publicationId: status === "draft" ? null : id(201),
  },
  follows: true,
  text,
  pins: [],
  path: [STORY],
});
const directiveOf = (line) => parse(`${line}\n`).directives[0];

// The grammar -----------------------------------------------------------------

test("::scene and ::section are embed directives, leaf only, and take a story", () => {
  assert.ok(EMBED_DIRECTIVES.includes("scene"));
  assert.ok(EMBED_DIRECTIVES.includes("section"));
  assert.deepEqual([...STORY_PART_DIRECTIVES], ["scene", "section"]);
  const D = `ws/${STORY}`;
  const cases = [
    [`::scene{ref=${D} scene=sc-arch}`, { scene: "sc-arch" }, []],
    [`::section{ref=${D}}`, undefined, []],
    [
      `::section{ref=${D} section=platform-tour}`,
      { section: "platform-tour" },
      [],
    ],
    [`::scene{ref=${D}}`, undefined, ["missing-prop"]],
    [`::scene{ref=${D} scene=Bad}`, undefined, ["bad-id"]],
    [`::section{ref=${D} section=X}`, undefined, ["bad-id"]],
    [
      `::scene{ref=${D} scene=s-a step=st-abc}`,
      { scene: "s-a" },
      ["unknown-prop"],
    ],
  ];
  for (const [line, fragment, codes] of cases) {
    const parsed = parse(`${line}\n`);
    assert.equal(parsed.directives.length, 1, line);
    assert.deepEqual(parsed.directives[0].fragment, fragment, line);
    assert.deepEqual(parsed.directives[0].ref, {
      form: "ws",
      documentId: STORY,
    });
    assert.deepEqual(
      parsed.diagnostics.map((d) => d.code),
      codes,
      line,
    );
  }
  const block = parse(`:::section{ref=${D}}\nbody\n:::\n`);
  assert.deepEqual(
    block.diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "wrong-type",
        "section has no block form; write ::section{…} on one line.",
      ],
    ],
  );
  // Only a story is a story part's target; the save-time message names the directive.
  for (const name of ["scene", "section"]) {
    assert.equal(directiveAccepts({ name }, "story"), true);
    for (const kind of ["diagram", "doc", "image", "project", "product"])
      assert.equal(directiveAccepts({ name }, kind), false, `${name} ${kind}`);
    assert.equal(
      wrongKindMessage({ name }),
      "::scene and ::section take a story, not this kind of item.",
    );
  }
  assert.equal(directiveAccepts({ name: "story" }, "story"), false);
});

/**
 * The active pack's refusal of a callout icon outside its block icon set: the pack words it (its
 * illustration set's `documents.iconRule`, or the base line icons' rule under a pack without
 * one, DG-356). A recorded parse names it `ICON_RULE_MARK` instead, so one hash holds for every
 * pack.
 */
const ICON_RULE = (() => {
  const probe = ':::callout{icon="illustration/x"}\nx\n:::\n';
  const [refusal] = parse(probe).diagnostics;
  assert.equal(refusal?.code, "bad-ref");
  return refusal.message;
})();
const ICON_RULE_MARK = "<the active pack's callout icon rule>";
/** `parsed` as JSON, the pack's icon rule wording replaced by its mark. */
const recordedJson = (parsed) =>
  JSON.stringify(parsed).replaceAll(
    JSON.stringify(ICON_RULE).slice(1, -1),
    ICON_RULE_MARK,
  );

test("the existing ::story fixtures parse byte-identically to the parser before story parts", () => {
  const expected = JSON.parse(
    readFileSync(
      `${root}scripts/tests/fixtures/story-directive-parse.json`,
      "utf8",
    ),
  );
  // Four files and five directives before DG-351; the organization's pilot deck (one file, one
  // directive) is checked by the active pack (pack/<id>/checks/story-parts.test.mjs).
  assert.equal(expected.length, 3);
  assert.equal(
    expected.reduce((n, file) => n + file.story.length, 0),
    4,
    "four ::story directives",
  );
  for (const { file, sha256, story } of expected) {
    const text = readFileSync(`${root}${file}`, "utf8");
    const parsed = parse(text);
    // The recorded hash covers the diagnostics' wording, with the pack's icon rule as its mark.
    assert.equal(
      createHash("sha256").update(recordedJson(parsed)).digest("hex"),
      sha256,
      file,
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(parsed.directives.filter((d) => d.name === "story")),
      ),
      story,
      file,
    );
  }
});

// The server: which scenes a part shows ------------------------------------------

test("::section without a section shows the default route's scenes; a restricted scene is the bare placeholder", async () => {
  const { lookup } = storyLookup();
  const storyPart = createStoryParts({ lookup });
  const out = await storyPart({
    directive: directiveOf(`::section{ref=ws/${STORY}}`),
    hit: storyHit(),
  });
  // rt-tech is the default route: s-open, sc-arch, sc-demo, s-end. sc-detail is off it.
  assert.deepEqual(
    out.scenes.map((s) => [s.id, s.status]),
    [
      ["s-open", "ok"],
      ["sc-arch", "restricted"],
      ["sc-demo", "ok"],
      ["s-end", "ok"],
    ],
  );
  assert.equal(out.moreScenes, undefined);
  const arch = out.scenes[1];
  assert.deepEqual(arch, {
    id: "sc-arch",
    status: "restricted",
    fallback: ARCH_FALLBACK,
  });
  const json = JSON.stringify(out);
  assert.ok(!json.includes(DIAGRAM), "no id of the restricted target");
  assert.ok(!json.includes(ARCH_EXPLANATION), "no explanation");
  assert.ok(!json.includes(`"title":"${ARCH_TITLE}"`), "no title of it");
  // A readable scene: what its thumbnail needs, nothing of the stage (no notes, ref, fallback).
  assert.deepEqual(out.scenes[2], {
    id: "sc-demo",
    status: "ok",
    type: "demo",
    title: "The live app",
    documentId: STORY,
    revisionId: id(101),
    publicationId: id(201),
    revisionKind: "publication",
  });
  assert.ok(!json.includes("example.invalid"), "no demo address");
});

test("the same section with the diagram readable lists it with its title", async () => {
  const { lookup } = storyLookup({ diagram: true });
  const out = await createStoryParts({ lookup })({
    directive: directiveOf(`::section{ref=ws/${STORY}}`),
    hit: storyHit(),
  });
  assert.deepEqual(out.scenes[1], {
    id: "sc-arch",
    status: "ok",
    type: "diagram",
    title: ARCH_TITLE,
    documentId: DIAGRAM,
    revisionId: id(102),
    publicationId: id(202),
    revisionKind: "publication",
  });
});

test("::scene shows its one scene, a missing placeholder for an unknown one; a draft story is read as a draft", async () => {
  const { lookup } = storyLookup();
  const storyPart = createStoryParts({ lookup });
  const one = await storyPart({
    directive: directiveOf(`::scene{ref=ws/${STORY} scene=sc-detail}`),
    hit: storyHit(MIXED, "draft"),
  });
  assert.deepEqual(one, {
    scenes: [
      {
        id: "sc-detail",
        status: "ok",
        type: "image",
        title: "Detail: lineage",
        documentId: IMAGE,
        revisionId: id(103),
        publicationId: id(203),
        revisionKind: "publication",
      },
    ],
  });
  const slide = await storyPart({
    directive: directiveOf(`::scene{ref=ws/${STORY} scene=s-open}`),
    hit: storyHit(MIXED, "draft"),
  });
  assert.equal(slide.scenes[0].revisionKind, "draft");
  assert.equal(slide.scenes[0].publicationId, undefined);
  const missing = await storyPart({
    directive: directiveOf(`::scene{ref=ws/${STORY} scene=no-such}`),
    hit: storyHit(),
  });
  assert.deepEqual(missing, {
    scenes: [{ id: "no-such", status: "missing", fallback: "" }],
  });
  const restricted = await storyPart({
    directive: directiveOf(`::scene{ref=ws/${STORY} scene=sc-arch}`),
    hit: storyHit(),
  });
  assert.deepEqual(restricted, {
    scenes: [{ id: "sc-arch", status: "restricted", fallback: ARCH_FALLBACK }],
  });
});

test("a story without a default route shows no scenes on ::section; an unknown section none", async () => {
  const { lookup } = storyLookup();
  const storyPart = createStoryParts({ lookup });
  const noDefault = MIXED.replace("default: true", "default: false");
  assert.notEqual(noDefault, MIXED);
  assert.deepEqual(
    await storyPart({
      directive: directiveOf(`::section{ref=ws/${STORY}}`),
      hit: {
        ...storyHit(noDefault),
        target: { ...storyHit().target, revisionId: id(111) },
      },
    }),
    { scenes: [] },
  );
  assert.deepEqual(
    await storyPart({
      directive: directiveOf(`::section{ref=ws/${STORY} section=no-such}`),
      hit: storyHit(),
    }),
    { scenes: [] },
  );
  // Text that is no story at all lists nothing (never a stage error in a document).
  assert.deepEqual(
    await storyPart({
      directive: directiveOf(`::section{ref=ws/${STORY}}`),
      hit: {
        ...storyHit("not a story"),
        target: { ...storyHit().target, revisionId: id(112) },
      },
    }),
    { scenes: [] },
  );
});

test("a part never sends more of an unreadable scene than the placeholder's three keys", () => {
  assert.deepEqual(
    scenePart({
      id: "sc-x",
      status: "restricted",
      fallback: "Shown instead",
      title: "Secret",
      type: "diagram",
      documentId: DIAGRAM,
    }),
    { id: "sc-x", status: "restricted", fallback: "Shown instead" },
  );
  assert.deepEqual(scenePart({ id: "sc-y", status: "over-budget" }), {
    id: "sc-y",
    status: "over-budget",
    fallback: "",
  });
});

test("sectionKeys flattens owned sections and keeps a shared section as its instance", () => {
  const story = {
    sections: [
      { id: "se-a", kind: "owned", scenes: ["s-1", "se-b", "in-l"] },
      { id: "se-b", kind: "owned", scenes: ["s-2", "s-3"] },
      { id: "in-l", kind: "linked", scenes: [] },
      { id: "se-loop", kind: "owned", scenes: ["se-loop", "s-4"] },
    ],
  };
  assert.deepEqual(sectionKeys(story, "se-a"), ["s-1", "s-2", "s-3", "in-l"]);
  assert.deepEqual(sectionKeys(story, "in-l"), ["in-l"]);
  assert.deepEqual(sectionKeys(story, "se-loop"), ["s-4"]);
  assert.equal(sectionKeys(story, "nope"), null);
  // A section's scenes, a readable instance expanded, an unreadable one its placeholder.
  const scene = (key) => ({ id: key, status: "ok", type: "slide", title: key });
  const manifest = {
    scenes: ["s-1", "s-2", "s-3", "in-l/s-9"].map(scene),
    sections: [
      { id: "in-l", status: "ok", scenes: ["in-l/s-9"], details: [] },
      { id: "in-x", status: "restricted", fallback: "Elsewhere" },
    ],
    routes: [{ id: "rt", default: true, stops: ["s-1", "in-x"] }],
  };
  assert.deepEqual(
    partScenes(
      { name: "section", fragment: { section: "se-a" } },
      manifest,
      story,
    ).map((s) => s.id),
    ["s-1", "s-2", "s-3", "in-l/s-9"],
  );
  assert.deepEqual(partScenes({ name: "section" }, manifest, story), [
    scene("s-1"),
    { id: "in-x", status: "restricted", fallback: "Elsewhere" },
  ]);
});

test("a part lists at most 60 scenes and counts the rest", async () => {
  const slides = Array.from(
    { length: STORY_PART_SCENES + 5 },
    (_, i) => `--- {#s-${i + 1}}\n# Slide ${i + 1}\n`,
  ).join("\n");
  const text = `---\nkind: customer-pitch\ntemplate: corporate\ntitle: "Many"\n---\n\n${slides}`;
  const out = await createStoryParts({ lookup: storyLookup().lookup })({
    directive: directiveOf(`::section{ref=ws/${STORY}}`),
    hit: storyHit(text),
  });
  assert.equal(STORY_PART_SCENES, 60);
  assert.equal(out.scenes.length, 60);
  assert.equal(out.moreScenes, 5);
  assert.equal(out.scenes[0].id, "s-1");
});

test("story parts share one budget pool: a story's text is charged once; one that does not fit is null", async () => {
  const bytes = Buffer.byteLength(MIXED, "utf8");
  const storyPart = createStoryParts({
    lookup: storyLookup().lookup,
    budgets: { sourceBytes: bytes + 10 },
  });
  const first = await storyPart({
    directive: directiveOf(`::section{ref=ws/${STORY}}`),
    hit: storyHit(),
  });
  assert.equal(first.scenes.length, 4);
  // The same revision again is not charged again.
  const again = await storyPart({
    directive: directiveOf(`::scene{ref=ws/${STORY} scene=s-open}`),
    hit: storyHit(),
  });
  assert.equal(again.scenes[0].status, "ok");
  // Another revision of the same size does not fit what is left.
  const other = {
    ...storyHit(),
    target: { ...storyHit().target, revisionId: id(150) },
  };
  assert.equal(
    await storyPart({
      directive: directiveOf(`::section{ref=ws/${STORY}}`),
      hit: other,
    }),
    null,
  );
});

// The server: resolveEmbeds with the hook ----------------------------------------

const documentReferences = (embeds) => ({
  view: "live",
  documentId: DOC,
  revisionId: id(900),
  publicationId: null,
  changedSinceApproval: 0,
  embeds,
  images: [],
});

async function resolveDoc(text, { hit = storyHit(), storyPart } = {}) {
  return resolveEmbeds({
    text,
    pins: [],
    path: [DOC],
    lookup: async ({ documentId }) => (documentId === STORY ? hit : null),
    storyPart:
      storyPart === undefined
        ? createStoryParts({ lookup: storyLookup().lookup })
        : storyPart,
  });
}

test("resolveEmbeds gives a readable story part its scenes, valid against the contract", async () => {
  const text = `# Doc\n\n::section{ref=ws/${STORY}}\n\n::scene{ref=ws/${STORY} scene=sc-arch}\n\n::diagram{ref=ws/${DIAGRAM}}\n`;
  const { embeds } = await resolveDoc(text);
  assert.deepEqual(
    embeds.map((e) => [e.name, e.status, e.scenes?.length]),
    [
      ["section", "published", 4],
      ["scene", "published", 1],
      ["diagram", "restricted", undefined],
    ],
  );
  assert.deepEqual(embeds[1].scenes, [
    { id: "sc-arch", status: "restricted", fallback: ARCH_FALLBACK },
  ]);
  const model = documentReferences(embeds);
  assert.deepEqual(validateManagedModel("DocumentReferences", model), model);
  // The contract refuses a placeholder that carries anything of its target.
  const leaky = structuredClone(model);
  leaky.embeds[1].scenes[0].title = ARCH_TITLE;
  assert.throws(() => validateManagedModel("DocumentReferences", leaky));
});

test("resolveEmbeds: no hook, a withdrawn story or a non-story target carries no scenes; a story past the pool is over-budget", async () => {
  const text = `# Doc\n\n::section{ref=ws/${STORY}}\n`;
  const without = await resolveDoc(text, { storyPart: null });
  assert.equal(without.embeds[0].status, "published");
  assert.equal("scenes" in without.embeds[0], false);
  const withdrawn = await resolveDoc(text, {
    hit: storyHit(MIXED, "withdrawn"),
  });
  assert.equal(withdrawn.embeds[0].status, "withdrawn");
  assert.equal("scenes" in withdrawn.embeds[0], false);
  const diagram = await resolveDoc(text, {
    hit: storyHit("diagram: {}", "published", "diagram"),
  });
  // A part of a kind ::section does not take is restricted, as any such part: nothing of it.
  assert.deepEqual(diagram.embeds[0], {
    directive: 0,
    name: "section",
    reference: `ws/${STORY}`,
    status: "restricted",
  });
  const full = await resolveDoc(text, {
    storyPart: createStoryParts({
      lookup: storyLookup().lookup,
      budgets: { sourceBytes: 10 },
    }),
  });
  assert.deepEqual(
    full.embeds.map((e) => [e.status, "target" in e, "scenes" in e]),
    [["over-budget", false, false]],
  );
});

// DG-224 (RS-18 template contract): a story's `::slide{ref= n=}` is a story part too -----------

/** A host story (the slide-body grammar) whose one slide names `lines`, projected as a read does. */
const hostStory = (lines) =>
  storyInlineReferenceText(
    [
      "---",
      "title: Host",
      "---",
      "--- {#s-host layout=title-content}",
      "# Host",
      ...lines,
      "",
    ].join("\n"),
  );

test("DG-224: a story's ::slide shows the scene of slide n of the story it names; n defaults to 1; an unknown n is missing", async () => {
  const storyPart = createStoryParts({ lookup: storyLookup().lookup });
  const second = await storyPart({
    directive: directiveOf(`::slide{ref=ws/${STORY} n=2}`),
    hit: storyHit(MIXED, "draft"),
  });
  assert.deepEqual(
    second.scenes.map((s) => [s.id, s.status, s.type, s.revisionKind]),
    [["s-end", "ok", "slide", "draft"]],
  );
  const first = await storyPart({
    directive: directiveOf(`::slide{ref=ws/${STORY}}`),
    hit: storyHit(),
  });
  assert.deepEqual(
    first.scenes.map((s) => [s.id, s.status]),
    [["s-open", "ok"]],
  );
  for (const n of ["9", "0", "x"])
    assert.deepEqual(
      await storyPart({
        directive: directiveOf(`::slide{ref=ws/${STORY} n=${n}}`),
        hit: storyHit(),
      }),
      { scenes: [{ id: "", status: "missing", fallback: "" }] },
      n,
    );
});

test("DG-224: resolveEmbeds reports a story's root ::slide like ::scene, with its n; not in a Markdown document", async () => {
  const text = hostStory([
    `::slide{ref=ws/${STORY} n=2}`,
    `::slide{ref=ws/${STORY}}`,
    `::scene{ref=ws/${STORY} scene=sc-arch}`,
  ]);
  const resolve = (options) =>
    resolveEmbeds({
      text,
      pins: [],
      path: [DOC],
      lookup: async ({ documentId }) =>
        documentId === STORY ? storyHit() : null,
      storyPart: createStoryParts({ lookup: storyLookup().lookup }),
      ...options,
    });
  const { embeds } = await resolve({ story: true });
  assert.deepEqual(
    embeds.map((e) => [
      e.name,
      e.n,
      e.reference,
      e.status,
      e.scenes?.map((s) => [s.id, s.status]),
    ]),
    [
      ["slide", "2", `ws/${STORY}`, "published", [["s-end", "ok"]]],
      ["slide", "1", `ws/${STORY}`, "published", [["s-open", "ok"]]],
      [
        "scene",
        undefined,
        `ws/${STORY}`,
        "published",
        [["sc-arch", "restricted"]],
      ],
    ],
  );
  const model = documentReferences(embeds);
  assert.deepEqual(validateManagedModel("DocumentReferences", model), model);
  // A slide of a story the reader may not read is the bare restricted entry, as any part.
  const closed = await resolve({ story: true, lookup: async () => null });
  assert.deepEqual(closed.embeds[0], {
    directive: 0,
    name: "slide",
    reference: `ws/${STORY}`,
    n: "2",
    status: "restricted",
  });
  // A slide naming a diagram is restricted too: ::slide takes a story only.
  assert.equal(directiveAccepts({ name: "slide" }, "diagram"), false);
  assert.equal(directiveAccepts({ name: "slide" }, "story"), true);
  // Without `story` (a Markdown document, the save-time walk) a ::slide is no embed.
  assert.deepEqual(
    (await resolve({})).embeds.map((e) => e.name),
    ["scene"],
  );
});

// The client ----------------------------------------------------------------------

const embedsModule = await load("src/managed/document-embeds.ts");
const { parseDocumentReferences, documentBodyModel } = embedsModule;

test("the client guard keeps a story part's scenes and refuses anything more", async () => {
  const text = `# Doc\n\n::section{ref=ws/${STORY}}\n\n::scene{ref=ws/${STORY} scene=sc-arch caption="One scene"}\n`;
  const { embeds } = await resolveDoc(text);
  const model = documentReferences(embeds);
  const parsed = parseDocumentReferences(structuredClone(model));
  assert.deepEqual(parsed.embeds[0].scenes, model.embeds[0].scenes);
  assert.deepEqual(parsed.embeds[1].scenes, model.embeds[1].scenes);
  // DG-558: a chart is a scene type like any other.
  const withChart = structuredClone(model);
  withChart.embeds[0].scenes[0].type = "chart";
  assert.equal(
    parseDocumentReferences(withChart).embeds[0].scenes[0].type,
    "chart",
  );
  // DG-539: so is a whiteboard.
  const withBoard = structuredClone(model);
  withBoard.embeds[0].scenes[0].type = "whiteboard";
  assert.equal(
    parseDocumentReferences(withBoard).embeds[0].scenes[0].type,
    "whiteboard",
  );
  const refused = [
    (m) => (m.embeds[1].scenes[0].title = ARCH_TITLE),
    (m) => (m.embeds[1].scenes[0].status = "hidden"),
    (m) => (m.embeds[0].scenes[0].ref = "https://example.invalid"),
    (m) => (m.embeds[0].scenes[0].type = "spreadsheet"),
    (m) => (m.embeds[0].moreScenes = 0),
    (m) => {
      delete m.embeds[0].scenes;
      m.embeds[0].moreScenes = 2;
    },
    (m) => (m.embeds[0].scenes = Array(61).fill(m.embeds[0].scenes[0])),
    (m) => {
      m.embeds[0].name = "diagram";
    },
  ];
  for (const change of refused) {
    const bad = structuredClone(model);
    change(bad);
    assert.throws(
      () => parseDocumentReferences(bad),
      undefined,
      String(change),
    );
  }
  const body = documentBodyModel(text, parsed);
  assert.deepEqual(
    body.embeds.map((e) => [
      e.directive,
      e.state,
      e.target.kind,
      e.scenes.length,
    ]),
    [
      ["section", "published", "story", 4],
      ["scene", "published", "story", 1],
    ],
  );
  assert.equal(body.embeds[1].attributes.scene, "sc-arch");
  assert.equal(body.embeds[1].attributes.caption, "One scene");
});

test("the document draws the stage's placeholder for an unreadable scene, never its title", async () => {
  const { StoryPart, ScenePlaceholder, sceneThumbnailSource } = await load(
    "src/managed/figures/story-part.tsx",
  );
  const { DocumentEmbed } = await load(
    "src/managed/figures/document-embed.tsx",
  );
  const { createPlaceholderAdapter } = await load(
    "src/story-player/placeholder-adapter.ts",
  );
  const { UNAVAILABLE_TITLE } = await load("src/story-player/navigation.ts");
  const text = `# Doc\n\n::section{ref=ws/${STORY}}\n`;
  const { embeds } = await resolveDoc(text);
  const parsed = parseDocumentReferences(documentReferences(embeds));
  const entry = documentBodyModel(text, parsed).embeds[0];
  const html = renderToStaticMarkup(h(DocumentEmbed, { entry }));
  assert.equal(html, renderToStaticMarkup(h(StoryPart, { entry })));
  assert.ok(html.includes('data-card="story-section"'));
  assert.equal(html.match(/data-scene-status="ok"/g).length, 3);
  assert.equal(html.match(/data-scene-status="restricted"/g).length, 1);
  assert.ok(html.includes(UNAVAILABLE_TITLE));
  assert.ok(html.includes(ARCH_FALLBACK));
  assert.ok(
    !html.includes(`>${ARCH_TITLE}<`),
    "no title of the restricted scene",
  );
  assert.ok(html.includes("The live app"));
  // The same placeholder as the stage's adapter: classes, role, accessible name and text.
  const scene = entry.scenes[1];
  const dom = new JSDOM(
    "<!doctype html><div id=stage></div><div id=doc></div>",
  );
  const stage = dom.window.document.getElementById("stage");
  createPlaceholderAdapter(scene).render(stage);
  const doc = dom.window.document.getElementById("doc");
  doc.innerHTML = renderToStaticMarkup(h(ScenePlaceholder, { scene }));
  const shape = (el) =>
    [...el.querySelectorAll("*")].map((node) => [
      node.tagName,
      node.className
        .split(/\s+/)
        .filter((c) => c.startsWith("story-placeholder"))
        .join(" "),
      node.getAttribute("role"),
      node.getAttribute("aria-label"),
      node.getAttribute("tabindex"),
      node.children.length ? null : node.textContent,
    ]);
  // DG-290: the stage frames the card (one wrapper filling the scene); compare inside it.
  const frame = stage.firstElementChild;
  assert.equal(frame.getAttribute("data-slot"), "story-stage-placeholder");
  assert.deepEqual(shape(doc), shape(frame));
  // The one place a readable scene's thumbnail is chosen (DG-226 swaps its picture in there).
  assert.deepEqual(sceneThumbnailSource(entry.scenes[0]), {
    kind: "tile",
    label: "Slide",
    title: "A minimal mixed story",
  });
});

test("one placeholder card: the stage and a document's story part both draw the stage's card", async () => {
  const { ScenePlaceholder } = await load("src/managed/figures/story-part.tsx");
  const {
    createPlaceholderAdapter,
    mountPlaceholderCard,
    scenePlaceholderCard,
  } = await load("src/story-player/placeholder-adapter.ts");
  // The document part draws no placeholder of its own: no card classes, no heading text, and
  // the card comes from the stage's adapter module.
  const source = readFileSync(
    `${root}src/managed/figures/story-part.tsx`,
    "utf8",
  );
  assert.ok(!source.includes("story-placeholder"), "no own card classes");
  assert.ok(!source.includes("UNAVAILABLE_TITLE"), "no own heading");
  assert.ok(!source.includes("Content unavailable"), "no own heading text");
  assert.match(
    source,
    /import\s*\{[^}]*\bscenePlaceholderCard\b[^}]*\}\s*from\s*"\.\.\/\.\.\/story-player\/placeholder-adapter"/,
  );
  const dom = new JSDOM("<!doctype html><body></body>");
  const document = dom.window.document;
  for (const [status, fallback] of [
    ["restricted", "Ask the owner <b>&</b> for access"],
    ["withdrawn", ""],
    ["missing", "   "],
  ]) {
    const scene = { id: "sc-x", status, fallback };
    // The stage draws exactly the card, inside its DG-290 frame and with its own token classes.
    const host = document.createElement("div");
    createPlaceholderAdapter(scene).render(host);
    const frame = host.firstElementChild;
    assert.equal(host.children.length, 1, status);
    assert.equal(frame.getAttribute("data-slot"), "story-stage-placeholder");
    assert.equal(frame.children.length, 1, status);
    const stage = document.createElement("div");
    stage.append(frame.firstElementChild.cloneNode(true));
    for (const el of stage.querySelectorAll("*"))
      el.className = el.className
        .split(/\s+/)
        .filter((c) => c.startsWith("story-placeholder"))
        .join(" ");
    const card = mountPlaceholderCard(document, scenePlaceholderCard(fallback));
    assert.equal(stage.innerHTML, card.outerHTML, status);
    // The document draws the same card, only framed (its own layout classes, the status).
    const part = document.createElement("div");
    part.innerHTML = renderToStaticMarkup(h(ScenePlaceholder, { scene }));
    const root = part.firstElementChild;
    assert.equal(root.getAttribute("data-scene-status"), status);
    root.removeAttribute("data-scene-status");
    for (const el of [root, ...root.querySelectorAll("*")])
      el.className = el.className
        .split(/\s+/)
        .filter((c) => c.startsWith("story-placeholder"))
        .join(" ");
    assert.equal(part.innerHTML, stage.innerHTML, status);
  }
});

test("a story part without scenes (an older answer) keeps the status placeholder", async () => {
  const { DocumentEmbed } = await load(
    "src/managed/figures/document-embed.tsx",
  );
  const text = `# Doc\n\n::scene{ref=ws/${STORY} scene=s-open}\n`;
  const { embeds } = await resolveDoc(text, { storyPart: null });
  const parsed = parseDocumentReferences(documentReferences(embeds));
  const entry = documentBodyModel(text, parsed).embeds[0];
  assert.equal(entry.scenes, undefined);
  const html = renderToStaticMarkup(h(DocumentEmbed, { entry }));
  assert.ok(html.includes("Story scene"));
  assert.ok(!html.includes("data-card"));
});

test("DG-224: the client guard keeps a story's ::slide entry with its n and refuses n anywhere else", async () => {
  const text = hostStory([
    `::slide{ref=ws/${STORY} n=2}`,
    `::scene{ref=ws/${STORY} scene=sc-arch}`,
  ]);
  const { embeds } = await resolveEmbeds({
    text,
    pins: [],
    path: [DOC],
    lookup: async ({ documentId }) =>
      documentId === STORY ? storyHit() : null,
    storyPart: createStoryParts({ lookup: storyLookup().lookup }),
    story: true,
  });
  const model = documentReferences(embeds);
  const parsed = parseDocumentReferences(structuredClone(model));
  assert.deepEqual(parsed.embeds[0], model.embeds[0]);
  assert.equal(parsed.embeds[0].n, "2");
  assert.equal("n" in parsed.embeds[1], false);
  const refused = [
    (m) => delete m.embeds[0].n,
    (m) => (m.embeds[0].n = ""),
    (m) => (m.embeds[1].n = "1"),
    (m) => (m.embeds[0].scenes[0].status = "hidden"),
  ];
  for (const change of refused) {
    const bad = structuredClone(model);
    change(bad);
    assert.throws(
      () => parseDocumentReferences(bad),
      undefined,
      String(change),
    );
  }
  // The contract says the same.
  const noN = structuredClone(model);
  noN.embeds[0].n = "";
  assert.throws(() => validateManagedModel("DocumentReferences", noN));
});
