// DG-294 P1: the reusable section operations (src/spec/story-ops/section-ops.ts). The replay set
// tests/fixtures/stories/edits/section-operations.json (before, operation, after, preview) is the
// authoring-parity set the DG-227 MCP tools replay: every entry reproduces its after source byte
// for byte, is idempotent, leaves its input alone, and compiles with no story diagnostic. The
// tests below check the changed lines themselves and every refusal by its reason.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { compileStorySections } from "../../server/managed/story-compile.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { storyOf } from "./helpers/story-fixtures.mjs";
import {
  readTestFixture,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const ops = await server.ssrLoadModule(
  `${root}src/spec/story-ops/section-ops.ts`,
);
const {
  SECTION_OPERATIONS,
  insertSectionInstance,
  mapSectionExit,
  setSectionInput,
  makeSectionCopy,
  removeSection,
  replaceSection,
  selectionIslands,
} = ops;

const EDITS = "tests/fixtures/stories/edits/";
// The replay set: the base cases and the active pack's (section-operations-<name>.json in
// pack/<id>/checks/fixtures/stories/edits/), whose paths the layered lookup resolves.
const replay = (
  await Promise.all(
    testFixtureEntries(EDITS)
      .filter(({ name }) =>
        /^section-operations(-[a-z0-9-]+)?\.json$/.test(name),
      )
      .map(async ({ file }) => JSON.parse(await readFile(file, "utf8"))),
  )
).flat();
const argsOf = async (fixture) => {
  const { op, ...args } = structuredClone(fixture.operation);
  if (fixture.sourceFile)
    args.source.text = await readTestFixture(fixture.sourceFile);
  return { op, args };
};
/** The lines of `after` that are not in `before`, and the reverse (a line multiset diff). */
function lineDiff(before, after) {
  const count = (text) => {
    const map = new Map();
    for (const line of text.split("\n"))
      map.set(line, (map.get(line) ?? 0) + 1);
    return map;
  };
  const a = count(before);
  const b = count(after);
  const added = [];
  const removed = [];
  for (const [line, n] of b)
    for (let i = a.get(line) ?? 0; i < n; i++) added.push(line);
  for (const [line, n] of a)
    for (let i = b.get(line) ?? 0; i < n; i++) removed.push(line);
  return { added, removed };
}
const ID = /\b(?:s|sc|se|in|cn|rt)-[a-z0-9-]+\b/;
const gov = { title: "Governance", exits: ["done", "deep"] };
const brief = {
  title: "Customer brief",
  exits: ["done"],
  inputs: [
    { name: "customer", type: "text", label: "Customer name", required: true },
    { name: "logo", type: "asset", label: "Customer logo" },
  ],
};

test("every section operation fixture replays byte for byte with its preview, idempotent and pure", async () => {
  assert.ok(replay.length >= 8, `${replay.length} fixtures`);
  for (const fixture of replay) {
    const before = await readTestFixture(fixture.before);
    const expected = await readTestFixture(fixture.after);
    const { op, args } = await argsOf(fixture);
    const result = SECTION_OPERATIONS[op](before, args);
    assert.equal(result.ok, true, `${fixture.after}: ${result.message}`);
    assert.equal(result.text, expected, fixture.after);
    assert.equal(result.preview, fixture.preview, fixture.after);
    assert.doesNotMatch(
      result.preview,
      ID,
      `${fixture.after}: no ids in a preview`,
    );
    // Applied to its own result, the operation changes nothing.
    // (Removing an instance twice is a refusal: the second id is unknown.)
    const again = SECTION_OPERATIONS[op](result.text, args);
    if (op === "removeSection") {
      assert.equal(again.reason, "unknown-section", fixture.after);
    } else {
      assert.equal(again.ok, true, fixture.after);
      assert.equal(again.text, result.text, fixture.after);
      assert.equal(again.changed, null, fixture.after);
    }
    // The input file is never touched: the caller's kept copy is the exact cancel / undo.
    assert.equal(await readTestFixture(fixture.before), before);
    assert.deepEqual(storyOf(result.text).diagnostics, [], fixture.after);
    // The changed span covers every byte that differs.
    const { from, to } = result.changed;
    assert.equal(
      result.text.slice(0, from),
      before.slice(0, from),
      fixture.after,
    );
    assert.equal(
      result.text.slice(to),
      before.slice(before.length - (result.text.length - to)),
      fixture.after,
    );
  }
});

test("inserting between two connected scenes previews the original successor as the done destination; cancel leaves the source byte-identical", async () => {
  const before = await read(`${EDITS}section-host.md`);
  const kept = before;
  const result = insertSectionInstance(before, {
    id: "in-gov",
    link: "govlib#se-gov",
    after: "s-open",
    source: gov,
  });
  assert.equal(
    result.preview,
    "Inserts the shared section “Governance” after “Opening”. When it ends, the story continues to “Between the sections”.",
  );
  // Cancel: the caller keeps its text; nothing was written anywhere.
  assert.equal(before, kept);
  assert.equal(await read(`${EDITS}section-host.md`), kept);
  // After insertion: one instance block with the section id and the exit map, the stop, and
  // the continue connection retargeted; no scene body of the source.
  const { added, removed } = lineDiff(before, result.text);
  assert.deepEqual(added, [
    "  sections:",
    "    - id: in-gov",
    "      link: govlib#se-gov",
    "      exits:",
    "        done: s-mid",
    "      to: in-gov",
    "      stops: [s-open, in-gov, s-mid, s-close]",
  ]);
  assert.deepEqual(removed, [
    "      to: s-mid",
    "      stops: [s-open, s-mid, s-close]",
  ]);
  const library = await read(
    "tests/fixtures/stories/reuse-governance-library.md",
  );
  for (const body of ["# Why governance", "# How it works", "s-why", "s-how"]) {
    assert.ok(library.includes(body));
    assert.equal(result.text.includes(body), false, body);
  }
});

test("inserting at the end of a route says the story ends with it", async () => {
  const before = await read(`${EDITS}section-host.md`);
  const result = insertSectionInstance(before, {
    id: "in-last",
    link: "govlib#se-gov",
    after: "s-close",
    source: gov,
  });
  assert.equal(
    result.preview,
    "Inserts the shared section “Governance” after “Close”. When it ends, so does the story.",
  );
  // No local title: the instance shows its source's current one.
  assert.match(
    result.text,
    /- id: in-last\n {6}link: govlib#se-gov\n {6}exits: \{\}\n/,
  );
  // A local title is written only when the author gives one.
  const titled = insertSectionInstance(before, {
    id: "in-last",
    link: "govlib#se-gov",
    after: "s-close",
    source: gov,
    title: "Our governance",
  });
  assert.match(
    titled.text,
    /- id: in-last\n {6}title: "Our governance"\n {6}link: govlib#se-gov\n {6}exits: \{\}\n/,
  );
});

test("DG-626: a linked scene or route of another story is named as such in the preview; an unknown kind is refused", async () => {
  const before = await read(`${EDITS}section-host.md`);
  const scene = insertSectionInstance(before, {
    id: "in-scene",
    link: "govlib#se-gov",
    after: "s-open",
    source: { ...gov, kind: "scene" },
  });
  assert.equal(
    scene.preview,
    "Inserts the scene “Governance” of another story after “Opening”. When it ends, the story continues to “Between the sections”.",
  );
  const route = insertSectionInstance(before, {
    id: "in-route",
    link: "govlib#se-gov",
    after: "s-close",
    source: { ...gov, kind: "route" },
  });
  assert.equal(
    route.preview,
    "Inserts the route “Governance” of another story after “Close”. When it ends, so does the story.",
  );
  // The kind changes only the words: the written YAML is the same as for a shared section.
  const section = insertSectionInstance(before, {
    id: "in-scene",
    link: "govlib#se-gov",
    after: "s-open",
    source: { ...gov, kind: "section" },
  });
  assert.equal(
    section.preview,
    "Inserts the shared section “Governance” after “Opening”. When it ends, the story continues to “Between the sections”.",
  );
  assert.equal(scene.text, section.text);
  const unknown = insertSectionInstance(before, {
    id: "in-x",
    link: "govlib#se-gov",
    after: "s-open",
    source: { ...gov, kind: "chapter" },
  });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, "invalid-value");
});

test("insert refuses a slides-only story, a taken id, an unknown exit, and an input the source does not declare", async () => {
  const slidesOnly = await read("tests/fixtures/stories/slides-only.md");
  const host = await read(`${EDITS}section-host.md`);
  const base = {
    id: "in-x",
    link: "brief#se-brief",
    after: "s-open",
    source: brief,
  };
  assert.equal(
    insertSectionInstance(slidesOnly, { ...base, after: null }).reason,
    "implicit-route",
  );
  assert.equal(
    insertSectionInstance(host, { ...base, id: "s-mid" }).reason,
    "duplicate-id",
  );
  assert.equal(
    insertSectionInstance(host, { ...base, exits: { deep: "s-live" } }).reason,
    "unknown-exit",
  );
  assert.deepEqual(
    insertSectionInstance(host, { ...base, exits: { done: "s-nowhere" } }),
    {
      ok: false,
      reason: "unknown-scene",
      message: "The story has no scene s-nowhere.",
    },
  );
  assert.equal(
    insertSectionInstance(host, { ...base, inputs: { region: "North" } })
      .reason,
    "unknown-input",
  );
  assert.equal(
    insertSectionInstance(host, { ...base, inputs: { logo: "logo.png" } })
      .reason,
    "invalid-value",
  );
  // An input value is one line, as setSectionInput requires.
  assert.deepEqual(
    insertSectionInstance(host, {
      ...base,
      inputs: { customer: "Acme\nRetail" },
    }),
    {
      ok: false,
      reason: "invalid-value",
      message: "An input value is one line of text.",
    },
  );
});

test("text and asset inputs are set per instance; a required input left empty compiles as instance incomplete", async () => {
  const inputs = await read(`${EDITS}section-brief-inputs.md`);
  const library = await read("tests/fixtures/stories/sections/brief.md");
  const loadStory = (ref) => (ref === "brief" ? library : null);
  assert.deepEqual(compileStorySections(inputs, { loadStory }).diagnostics, []);
  const cleared = setSectionInput(inputs, {
    instance: "in-brief",
    name: "customer",
    value: "",
    source: brief,
  });
  assert.equal(cleared.preview, "Clears “Customer name” of “Customer brief”.");
  assert.deepEqual(lineDiff(inputs, cleared.text), {
    added: [],
    removed: ['        customer: "Acme Retail"'],
  });
  assert.deepEqual(
    compileStorySections(cleared.text, { loadStory }).diagnostics.map((d) => [
      d.code,
      d.message,
    ]),
    [
      [
        "L-502",
        "Section instance in-brief is incomplete: input customer (“Customer name”) is required and empty.",
      ],
    ],
  );
  // Clearing the last input leaves an explicit empty map, never a dangling key.
  const both = setSectionInput(cleared.text, {
    instance: "in-brief",
    name: "logo",
    value: null,
    source: brief,
  });
  assert.match(both.text, /\n {6}inputs: \{\}\n/);
  // A wrong-typed value and an undeclared name are refused before writing.
  assert.equal(
    setSectionInput(inputs, {
      instance: "in-brief",
      name: "logo",
      value: "logo.png",
      source: brief,
    }).reason,
    "invalid-value",
  );
  assert.deepEqual(
    setSectionInput(inputs, {
      instance: "in-brief",
      name: "customer",
      value: "Acme\r\nRetail",
      source: brief,
    }),
    {
      ok: false,
      reason: "invalid-value",
      message: "An input value is one line of text.",
    },
  );
  assert.equal(
    setSectionInput(inputs, {
      instance: "in-brief",
      name: "region",
      value: "North",
      source: brief,
    }).reason,
    "unknown-input",
  );
  assert.equal(
    setSectionInput(inputs, {
      instance: "s-open",
      name: "customer",
      value: "x",
    }).reason,
    "unknown-section",
  );
});

test("mapping an exit rewrites one value; removing the last mapping leaves an empty map", async () => {
  const mapped = await read(`${EDITS}section-exit-mapped.md`);
  const moved = mapSectionExit(mapped, {
    instance: "in-gov",
    exit: "deep",
    to: "s-close",
    source: gov,
  });
  assert.deepEqual(lineDiff(mapped, moved.text), {
    added: ["        deep: s-close"],
    removed: ["        deep: s-live"],
  });
  const inserted = await read(`${EDITS}section-inserted.md`);
  const none = mapSectionExit(inserted, {
    instance: "in-gov",
    exit: "done",
    to: null,
    source: gov,
  });
  assert.match(none.text, /\n {6}exits: \{\}\n/);
  assert.equal(
    none.preview,
    "“Governance” no longer leads anywhere through done.",
  );
  // Without the source at hand, a titleless instance is named by what it is.
  assert.equal(
    mapSectionExit(inserted, { instance: "in-gov", exit: "done", to: null })
      .preview,
    "The shared section no longer leads anywhere through done.",
  );
  assert.equal(
    mapSectionExit(mapped, {
      instance: "in-gov",
      exit: "later",
      to: "s-close",
      source: gov,
    }).reason,
    "unknown-exit",
  );
  assert.equal(
    mapSectionExit(mapped, {
      instance: "in-gov",
      exit: "deep",
      to: "s-nowhere",
    }).reason,
    "unknown-scene",
  );
});

test("route neighbours join a selection as connections do; a part linked by neither is an island", async () => {
  const { story } = storyOf(await read(`${EDITS}section-host.md`));
  // s-mid and s-close share no connection, only adjacent stops of rt-main.
  assert.deepEqual(selectionIslands(story, ["s-mid", "s-close"]), []);
  assert.deepEqual(selectionIslands(story, ["s-open", "s-live"]), [["s-live"]]);
});

test("make a copy: fresh ids, internal links rewritten, provenance recorded, asset references kept live", async () => {
  const fixture = replay.find((f) =>
    f.after.endsWith("section-brief-copied.md"),
  );
  const before = await readTestFixture(fixture.before);
  const { args } = await argsOf(fixture);
  const result = makeSectionCopy(before, args);
  const { added, removed } = lineDiff(before, result.text);
  // The instance's link, exit map and input values go; its id and title stay.
  assert.deepEqual(removed, [
    "      link: brief#se-brief",
    "      exits:",
    "        done: s-close",
    "      inputs:",
    '        customer: "Acme Retail"',
    '        logo: "ws/assets/acme-logo.png"',
  ]);
  for (const line of [
    "        - s-acme-intro",
    "        - s-acme-ask",
    "        - sc-acme-estate",
    "      provenance: brief#se-brief",
    "      id: sc-acme-estate",
    "      ref: ws/diagrams/customer-estate.yaml",
    "    - id: cn-acme-estate",
    "      from: s-acme-ask",
    "      to: sc-acme-estate",
    "--- {#s-acme-intro}",
    "--- {#s-acme-ask}",
    // The instance's done mapping is kept: the copy continues where the instance did.
    "    - id: cn-acme-done",
    "      from: in-brief",
    "      to: s-close",
    "      meaning: continue",
  ])
    assert.ok(added.includes(line), line);
  // No old id of the source is written into the host.
  for (const old of ["s-intro", "s-ask", "sc-estate", "cn-estate"])
    assert.equal(new RegExp(`\\b${old}\\b`).test(result.text), false, old);
  const section = storyOf(result.text).story.sections.find(
    (s) => s.id === "in-brief",
  );
  assert.equal(section.kind, "owned");
  assert.equal(section.provenance, "brief#se-brief");
  // Without an id for that link, the copy is refused rather than losing the mapping.
  const { completionId, ...withoutCompletion } = args;
  assert.equal(completionId, "cn-acme-done");
  assert.deepEqual(makeSectionCopy(before, withoutCompletion), {
    ok: false,
    reason: "invalid-value",
    message:
      "Give the copy a new id for the link its done exit leads on through.",
  });
  // A copied slide keeps its scene entry (its explanation), under the slide's new id.
  const explained = args.source.text.replace(
    "  scenes:\n",
    '  scenes:\n    - type: slide\n      id: s-intro\n      explanation: "Who we are talking to."\n',
  );
  assert.notEqual(explained, args.source.text);
  const copied = makeSectionCopy(before, {
    ...args,
    source: { ...args.source, text: explained },
  });
  assert.equal(copied.ok, true, copied.message);
  const scene = storyOf(copied.text).story.scenes.find(
    (s) => s.id === "s-acme-intro",
  );
  assert.equal(scene.type, "slide");
  assert.equal(scene.explanation, "Who we are talking to.");
  assert.deepEqual(storyOf(copied.text).diagnostics, []);
});

test("make a copy leads an exit link to the instance's mapped target, and refuses an unmapped exit or no confirmation", async () => {
  const copied = await read(`${EDITS}section-copied.md`);
  assert.match(
    copied,
    /- id: cn-gov-live\n {6}from: s-gov-how\n {6}to: s-live\n {6}meaning: explore\n/,
  );
  const inserted = await read(`${EDITS}section-inserted.md`);
  const library = await read(
    "tests/fixtures/stories/reuse-governance-library.md",
  );
  const args = {
    instance: "in-gov",
    confirm: true,
    source: { text: library, title: "Governance library" },
    ids: {
      "s-why": "s-gov-why",
      "s-how": "s-gov-how",
      "cn-live": "cn-gov-live",
    },
  };
  assert.equal(makeSectionCopy(inserted, args).reason, "unmapped-exit");
  const mapped = await read(`${EDITS}section-exit-mapped.md`);
  assert.equal(
    makeSectionCopy(mapped, { ...args, confirm: false }).reason,
    "not-confirmed",
  );
  assert.equal(
    makeSectionCopy(mapped, {
      ...args,
      ids: { ...args.ids, "s-how": "s-open" },
    }).reason,
    "duplicate-id",
  );
  // The completion link's id must be new: not another fresh id, not one the story already uses.
  assert.equal(
    makeSectionCopy(mapped, { ...args, completionId: "s-gov-why" }).reason,
    "duplicate-id",
  );
  assert.equal(
    makeSectionCopy(mapped, { ...args, completionId: "s-open" }).reason,
    "duplicate-id",
  );
  assert.equal(
    makeSectionCopy(mapped, { ...args, ids: { "s-why": "s-gov-why" } }).reason,
    "invalid-value",
  );
  // A source link that leaves the section without an exit has no target in the copy.
  const leaking = library.replace(
    "      exit: deep\n",
    "      to: s-elsewhere\n",
  );
  assert.notEqual(leaking, library);
  assert.deepEqual(
    makeSectionCopy(mapped, { ...args, source: { text: leaking } }),
    {
      ok: false,
      reason: "invalid-value",
      message:
        "The source section links outside itself without an exit (cn-live).",
    },
  );
});

// Recovery for a withdrawn or unavailable source (DG-294 UI state "source withdrawn or
// deleted"): remove the instance, or replace its source; keeping it as unavailable writes nothing.

test("removing a shared section undoes its insert byte for byte: the link into it leads on to its done destination", async () => {
  const host = await read(`${EDITS}section-host.md`);
  const inserted = insertSectionInstance(host, {
    id: "in-gov",
    link: "govlib#se-gov",
    after: "s-open",
    source: gov,
  });
  assert.notEqual(inserted.text, host);
  const removed = removeSection(inserted.text, { instance: "in-gov" });
  assert.equal(removed.text, host);
  assert.equal(
    removed.preview,
    "Removes the shared section; nothing of its source stays in this story. The link that led to it now leads to “Between the sections”.",
  );
  // With its second exit mapped too, and with CRLF line endings, the same.
  const mapped = await read(`${EDITS}section-exit-mapped.md`);
  assert.equal(removeSection(mapped, { instance: "in-gov" }).text, host);
  const crlf = (text) => text.replace(/\n/g, "\r\n");
  assert.equal(
    removeSection(crlf(mapped), { instance: "in-gov" }).text,
    crlf(host),
  );
});

test("remove leads every link on, takes stops, optional marks and the layout entry, and keeps comments outside the instance", async () => {
  const before = await read(`${EDITS}section-recover-host.md`);
  const result = removeSection(before, { instance: "in-gov" });
  assert.equal(
    result.preview,
    "Removes the shared section “Governance”; nothing of its source stays in this story. The 3 links that led to it now lead to “Between the sections”.",
  );
  const { added, removed } = lineDiff(before, result.text);
  // The in-brief exit now reads `done: s-mid`, the line the removed instance had: the line
  // multiset counts it once on each side, so it shows as neither added nor removed.
  assert.deepEqual(
    added.sort(),
    [
      "      stops: [s-open, s-mid, s-close]",
      "      to: s-mid",
      "      to: s-mid",
    ].sort(),
  );
  assert.deepEqual(
    removed.sort(),
    [
      "        deep: s-live",
      "        done: in-gov",
      "        - in-gov",
      '      title: "Governance"',
      "      # Its source, the governance library, was withdrawn.",
      "      exits:",
      "      link: govlib#se-gov",
      "      optional: [in-gov]",
      "      stops: [s-open, in-gov, s-mid, s-close]",
      "      to: in-gov",
      "      to: in-gov",
      "    - id: in-gov",
      "    in-gov: {x: 200, y: 0}",
    ].sort(),
  );
  // No title, link or id of the removed instance or its source stays.
  for (const gone of ["in-gov", "govlib", '"Governance"'])
    assert.equal(result.text.includes(gone), false, gone);
  assert.deepEqual(
    storyOf(result.text).story.sections.find((s) => s.id === "in-brief").exits,
    [{ name: "done", to: "s-mid" }],
  );
  for (const kept of [
    "    # The brief leads into governance on the short route.",
    "    # The opening leads on to governance.",
  ])
    assert.ok(result.text.includes(kept), kept);
});

test("remove without a done destination removes the links into the instance; a link from that destination is removed, not looped", async () => {
  const before = await read(`${EDITS}section-recover-host.md`);
  const unmapped = mapSectionExit(before, {
    instance: "in-gov",
    exit: "done",
    to: null,
  });
  const result = removeSection(unmapped.text, { instance: "in-gov" });
  assert.equal(
    result.preview,
    "Removes the shared section “Governance”; nothing of its source stays in this story. The 3 links that led to it are removed.",
  );
  const story = storyOf(result.text).story;
  assert.deepEqual(
    story.connections.map((c) => c.id),
    ["cn-demo"],
  );
  assert.deepEqual(story.sections.find((s) => s.id === "in-brief").exits, []);
  assert.match(result.text, /\n {6}exits: \{\}\n/);
  // A link from the done destination into the instance would loop on itself: it goes, while a
  // link out of the instance goes with it.
  const looping = before.replace(
    "    - id: cn-demo\n",
    "    - id: cn-back\n      from: s-mid\n      to: in-gov\n      meaning: explore\n    - id: cn-out\n      from: in-gov\n      to: s-close\n      meaning: goto\n    - id: cn-demo\n",
  );
  assert.notEqual(looping, before);
  const cut = removeSection(looping, { instance: "in-gov" });
  assert.equal(
    cut.preview,
    "Removes the shared section “Governance”; nothing of its source stays in this story. 3 links that led to it now lead to “Between the sections”; 1 is removed.",
  );
  assert.deepEqual(
    storyOf(cut.text).story.connections.map((c) => [c.id, c.from, c.to]),
    [
      ["cn-on", "s-open", "s-mid"],
      ["cn-again", "s-live", "s-mid"],
      ["cn-demo", "s-close", "s-live"],
    ],
  );
});

test("a connection without an id into an instance has no id in the removal plan, and remove refuses it", async () => {
  const mapped = await read(
    "tests/fixtures/stories/edits/section-exit-mapped.md",
  );
  const unnamed = mapped.replace(
    "    - id: cn-demo\n",
    "    - from: s-close\n      to: in-gov\n      meaning: explore\n    - id: cn-demo\n",
  );
  assert.notEqual(unnamed, mapped);
  const { story } = storyOf(unnamed);
  assert.ok(story, "the story compiles");
  const plan = ops.sectionRemovalPlan(story, "in-gov");
  assert.deepEqual(
    plan.connections.map((c) => c.id),
    ["cn-on", null],
  );
  const refused = removeSection(unnamed, { instance: "in-gov" });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "in-use");
});

test("remove takes a nested instance out of its owned section, in flow and block lists", async () => {
  const library = await read(
    "tests/fixtures/stories/reuse-platform-section.md",
  );
  const flow = removeSection(library, { instance: "in-pgov" });
  assert.equal(flow.ok, true, flow.message);
  assert.deepEqual(lineDiff(library, flow.text).added, [
    "      scenes: [s-p-intro, s-p-wrap]",
  ]);
  assert.equal(flow.text.includes("in-pgov"), false);
  assert.equal(flow.text.includes("govlib"), false);
  const block = library.replace(
    "      scenes: [s-p-intro, in-pgov, s-p-wrap]\n",
    "      scenes:\n        - s-p-intro\n        - in-pgov # nested\n        - s-p-wrap\n",
  );
  assert.notEqual(block, library);
  const fromBlock = removeSection(block, { instance: "in-pgov" });
  assert.match(
    fromBlock.text,
    /\n {6}scenes:\n {8}- s-p-intro\n {8}- s-p-wrap\n {6}details:/,
  );
  // A section left with no scene would be no section: refused.
  const alone = library.replace(
    "      scenes: [s-p-intro, in-pgov, s-p-wrap]\n",
    "      scenes: [in-pgov]\n",
  );
  assert.equal(removeSection(alone, { instance: "in-pgov" }).reason, "in-use");
});

test("remove refuses what is not a linked instance and the last stop of a route; an id the story does not use is refused", async () => {
  const before = await read(`${EDITS}section-recover-host.md`);
  for (const instance of ["s-open", "rt-main", "cn-on"])
    assert.deepEqual(removeSection(before, { instance }), {
      ok: false,
      reason: "unknown-section",
      message: `The story has no shared section ${instance}.`,
    });
  const library = await read(
    "tests/fixtures/stories/reuse-platform-section.md",
  );
  assert.equal(
    removeSection(library, { instance: "se-plat" }).reason,
    "unknown-section",
  );
  for (const instance of [null, 7, "Not An Id"])
    assert.equal(
      removeSection(before, { instance }).reason,
      "invalid-value",
      String(instance),
    );
  assert.deepEqual(removeSection(before, { instance: "in-never" }), {
    ok: false,
    reason: "unknown-section",
    message: "The story has no shared section in-never.",
  });
  // The only stop of a route cannot go: the whole removal is refused.
  const only = before.replace(
    "        - in-brief\n        - in-gov\n        - s-mid\n      optional: [in-gov]\n",
    "        - in-gov\n",
  );
  assert.notEqual(only, before);
  assert.deepEqual(removeSection(only, { instance: "in-gov" }), {
    ok: false,
    reason: "last-stop",
    message: "in-gov is the last stop of route rt-short.",
  });
  // A one-line instance is refused rather than rewritten.
  const flowItem = (await read(`${EDITS}section-inserted.md`)).replace(
    "    - id: in-gov\n      link: govlib#se-gov\n      exits:\n        done: s-mid\n",
    "    - {id: in-gov, link: govlib#se-gov, exits: {done: s-mid}}\n",
  );
  assert.match(flowItem, /- \{id: in-gov/);
  assert.equal(
    removeSection(flowItem, { instance: "in-gov" }).reason,
    "unsupported-style",
  );
});

test("replace keeps id, place and links, writes no title of its own, and reports the exit the new source lacks", async () => {
  const before = await read(`${EDITS}section-exit-mapped.md`);
  const platform = { title: "Platform essentials", exits: ["done"] };
  const result = replaceSection(before, {
    instance: "in-gov",
    link: "platform#se-plat",
    source: platform,
  });
  assert.deepEqual(result.dropped, {
    exits: [{ name: "deep", to: "s-live" }],
    inputs: [],
  });
  assert.equal(
    result.preview,
    "The shared section is replaced by “Platform essentials” in the same place; the links to it stay. It has no exit deep, so that mapping is removed; map it again if needed.",
  );
  // The instance shows the new source's current title; none is copied into the story.
  assert.deepEqual(lineDiff(before, result.text), {
    added: ["      link: platform#se-plat"],
    removed: ["      link: govlib#se-gov", "        deep: s-live"],
  });
  for (const gone of ["govlib", '"Governance"', '"Platform essentials"'])
    assert.equal(result.text.includes(gone), false, gone);
  // A local title is the author's: it is written when given.
  const titled = replaceSection(before, {
    instance: "in-gov",
    link: "platform#se-plat",
    source: { ...platform, exits: ["done", "deep"] },
    title: "Our platform",
  });
  assert.deepEqual(titled.dropped, { exits: [], inputs: [] });
  assert.deepEqual(lineDiff(before, titled.text), {
    added: ['      title: "Our platform"', "      link: platform#se-plat"],
    removed: ["      link: govlib#se-gov"],
  });
  // A title the old source's instance held is removed with it, so the new source's shows.
  const held = before.replace(
    "    - id: in-gov\n",
    '    - id: in-gov\n      title: "Governance"\n',
  );
  assert.notEqual(held, before);
  const named = replaceSection(held, {
    instance: "in-gov",
    link: "platform#se-plat",
    source: platform,
  });
  assert.equal(
    named.preview,
    "“Governance” is replaced by the shared section “Platform essentials” in the same place; the links to it stay. It has no exit deep, so that mapping is removed; map it again if needed.",
  );
  assert.equal(named.text, result.text);
});

test("replace removes an exit key the new source does not declare even when its mapping is null", async () => {
  const before = (await read(`${EDITS}section-exit-mapped.md`)).replace(
    "deep: s-live",
    "deep: null",
  );
  assert.match(before, /deep: null/);
  const result = replaceSection(before, {
    instance: "in-gov",
    link: "platform#se-plat",
    source: { title: "Platform essentials", exits: ["done"] },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.dropped, { exits: [], inputs: [] });
  assert.equal(result.text.includes("deep"), false);
});

test("remove deletes an incoming link instead of creating a parallel connection to the done destination", async () => {
  const before = (await read(`${EDITS}section-recover-host.md`)).replace(
    "    - id: cn-on\n",
    "    - id: cn-par\n      from: s-open\n      to: s-mid\n      meaning: continue\n    - id: cn-on\n",
  );
  assert.match(before, /cn-par/);
  const result = removeSection(before, { instance: "in-gov" });
  assert.equal(
    result.preview,
    "Removes the shared section “Governance”; nothing of its source stays in this story. 2 links that led to it now lead to “Between the sections”; 1 is removed.",
  );
  assert.deepEqual(
    storyOf(result.text).story.connections.map((c) => [c.id, c.from, c.to]),
    [
      ["cn-par", "s-open", "s-mid"],
      ["cn-again", "s-live", "s-mid"],
      ["cn-demo", "s-close", "s-live"],
    ],
  );
});

test("replace keeps the input values the new source declares and drops the rest, an ill-typed value included", async () => {
  const before = await read(`${EDITS}section-brief-inputs.md`);
  const result = replaceSection(before, {
    instance: "in-brief",
    link: "brief#se-brief-short",
    source: {
      title: "Customer brief, short",
      exits: ["done"],
      inputs: [{ name: "customer", type: "text", required: true }],
    },
  });
  assert.deepEqual(result.dropped, {
    exits: [],
    inputs: [{ name: "logo", value: "ws/assets/acme-logo.png" }],
  });
  assert.equal(result.text.includes('customer: "Acme Retail"'), true);
  assert.equal(result.text.includes("acme-logo"), false);
  const typed = replaceSection(before, {
    instance: "in-brief",
    link: "brief#se-brief-v2",
    source: {
      title: "Customer brief",
      exits: ["done"],
      inputs: [
        { name: "customer", type: "asset", label: "Customer logo sheet" },
        { name: "logo", type: "asset" },
      ],
    },
  });
  assert.deepEqual(typed.dropped, {
    exits: [],
    inputs: [{ name: "customer", value: "Acme Retail" }],
  });
  assert.equal(
    typed.preview,
    "The shared section is replaced by “Customer brief” in the same place; the links to it stay. The value of “Customer logo sheet” does not fit it and is removed.",
  );
  assert.deepEqual(lineDiff(before, typed.text), {
    added: ["      link: brief#se-brief-v2"],
    removed: ["      link: brief#se-brief", '        customer: "Acme Retail"'],
  });
});

test("replace refuses what is not a linked instance, a malformed link or interface, and a one-line instance", async () => {
  const before = await read(`${EDITS}section-exit-mapped.md`);
  const base = {
    instance: "in-gov",
    link: "platform#se-plat",
    source: { title: "Platform essentials", exits: ["done"] },
  };
  assert.equal(
    replaceSection(before, { ...base, instance: "s-open" }).reason,
    "unknown-section",
  );
  for (const link of ["platform", "platform#Se Plat", 7])
    assert.equal(
      replaceSection(before, { ...base, link }).reason,
      "invalid-value",
      String(link),
    );
  for (const source of [
    undefined,
    { exits: ["done"] },
    { title: "Two\nlines", exits: ["done"] },
    { title: "Platform", exits: "done" },
    { title: "Platform", exits: ["done"], inputs: "customer" },
  ])
    assert.equal(
      replaceSection(before, { ...base, source }).reason,
      "invalid-value",
      JSON.stringify(source),
    );
  assert.equal(
    replaceSection(before, { ...base, title: "Two\nlines" }).reason,
    "invalid-value",
  );
  const flowItem = (await read(`${EDITS}section-inserted.md`)).replace(
    "    - id: in-gov\n      link: govlib#se-gov\n      exits:\n        done: s-mid\n",
    "    - {id: in-gov, link: govlib#se-gov, exits: {done: s-mid}}\n",
  );
  assert.match(flowItem, /- \{id: in-gov/);
  assert.equal(replaceSection(flowItem, base).reason, "unsupported-style");
});
