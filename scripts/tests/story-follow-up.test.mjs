/**
 * DG-296 (E1): the follow-up draft composition. Pure; the directives it writes are parsed by the
 * document resolver's own parser (`server/managed/document-references.mjs`).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  composeFollowUp,
  coveredFrom,
  EMPTY_FOLLOW_UP_MESSAGE,
  RESTRICTED_ENTRY_LABEL,
} = (
  await runnerImport(`${root}src/managed/story-follow-up.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const STORY = "00000000-0000-4000-8000-000000000001";
const SOURCE = "00000000-0000-4000-8000-000000000009";
const scene = (n, extra = {}) => ({
  key: `s-${n}`,
  sceneId: `s-${n}`,
  title: `Title ${n}`,
  detourDepth: 0,
  ...extra,
});
const compose = (covered, extra = {}) =>
  composeFollowUp({
    storyId: STORY,
    storyTitle: "Contoso",
    date: "2026-11-06",
    covered,
    ...extra,
  });
const parse = (markdown) =>
  parseDocumentBody(markdown, documentBodyStart(markdown));
const headings = (md) => md.split("\n").filter((line) => /^#{1,6} /.test(line));

test("linear: eleven scenes, one directive and one deep link each, in order", () => {
  const covered = Array.from({ length: 11 }, (_, i) => scene(i + 1));
  const draft = compose(covered);
  assert.equal(draft.kind, "draft");
  assert.equal(draft.entries, 11);
  assert.equal(draft.title, "Follow-up: Contoso — 2026-11-06");
  assert.match(draft.markdown, /^# Follow-up: Contoso — 2026-11-06\n/);
  assert.ok(
    draft.markdown.includes("## Topics we covered — content stays current"),
  );
  const parsed = parse(draft.markdown);
  assert.deepEqual(
    parsed.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  const scenes = parsed.directives.filter((d) => d.name === "scene");
  assert.equal(scenes.length, 11);
  assert.deepEqual(
    scenes.map((d) => d.attributes.scene),
    covered.map((s) => s.sceneId),
  );
  for (const d of scenes) assert.equal(d.attributes.ref, `ws/${STORY}`);
  // Neutral headings by position; no scene title is typed into the draft.
  assert.deepEqual(
    headings(draft.markdown).slice(2),
    covered.map((_, i) => `### Scene ${i + 1}`),
  );
  for (const s of covered) assert.ok(!draft.markdown.includes(s.title));
  const links = [...draft.markdown.matchAll(/\]\((#story\/[^)]+)\)/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(
    links,
    covered.map((s) => `#story/${STORY}/${s.key}`),
  );
});

test("every emitted directive is accepted by the document parser without a diagnostic", () => {
  const draft = compose([
    scene(1),
    scene(2, { detourDepth: 1 }),
    scene(3, { sourceStoryId: SOURCE, key: "inst/s-3", sceneId: "s-3" }),
  ]);
  const parsed = parse(draft.markdown);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.directives.length, 3);
  assert.equal(parsed.directives[2].attributes.ref, `ws/${SOURCE}`);
  assert.ok(draft.markdown.includes(`#story/${STORY}/inst/s-3`));
});

test("detour: 11 scenes plus a three-scene detour make 14 entries, nested and labelled", () => {
  const covered = [];
  for (let i = 1; i <= 5; i++) covered.push(scene(i));
  for (let i = 12; i <= 14; i++)
    covered.push(scene(i, { detourDepth: 1, title: `Security ${i}` }));
  for (let i = 6; i <= 11; i++) covered.push(scene(i));
  const draft = compose(covered);
  assert.equal(draft.entries, 14);
  assert.equal(parse(draft.markdown).directives.length, 14);
  const hs = headings(draft.markdown).slice(2);
  assert.equal(hs.length, 14);
  assert.deepEqual(
    hs.slice(5, 8),
    [6, 7, 8].map((n) => `#### Detour: Scene ${n}`),
  );
  assert.deepEqual(
    hs.slice(0, 5),
    [1, 2, 3, 4, 5].map((n) => `### Scene ${n}`),
  );
  assert.deepEqual(
    hs.slice(8),
    [9, 10, 11, 12, 13, 14].map((n) => `### Scene ${n}`),
  );
  assert.ok(!draft.markdown.includes("Security"), "no detour scene title");
  assert.deepEqual(
    [...draft.markdown.matchAll(/scene=(s-\d+)/g)].map((m) => m[1]),
    covered.map((s) => s.sceneId),
  );
});

test("revisit: a scene shown twice appears once, at its first position, marked revisited", () => {
  const draft = compose([
    scene(1),
    scene(2),
    scene(3),
    scene(2),
    scene(4),
    scene(1),
  ]);
  assert.equal(draft.entries, 4);
  assert.deepEqual(headings(draft.markdown).slice(2), [
    "### Scene 1 (revisited)",
    "### Scene 2 (revisited)",
    "### Scene 3",
    "### Scene 4",
  ]);
  assert.ok(!draft.markdown.includes("Title "));
  assert.equal([...draft.markdown.matchAll(/scene=s-2\b/g)].length, 1);
});

test("restricted: a scene the presenter could not show has no title, directive or link", () => {
  const draft = compose([
    scene(1),
    { key: "secret", sceneId: "secret-scene", title: null, detourDepth: 0 },
    scene(3),
  ]);
  assert.equal(draft.entries, 3);
  assert.deepEqual(headings(draft.markdown).slice(2), [
    "### Scene 1",
    `### ${RESTRICTED_ENTRY_LABEL}`,
    "### Scene 3",
  ]);
  assert.ok(!draft.markdown.includes("secret"));
  assert.equal(parse(draft.markdown).directives.length, 2);
});

test("named routes become headings; detours stay under them", () => {
  const a = { id: "main", title: "Platform tour" };
  const b = { id: "deep", title: "Security deep dive" };
  const draft = compose([
    scene(1, { route: a }),
    scene(2, { route: a }),
    scene(3, { route: a, detourDepth: 1 }),
    scene(4, { route: b }),
  ]);
  assert.deepEqual(headings(draft.markdown).slice(2), [
    "### Platform tour",
    "#### Scene 1",
    "#### Scene 2",
    "##### Detour: Scene 3",
    "### Security deep dive",
    "#### Scene 4",
  ]);
  assert.ok(!draft.markdown.includes("Title "));
  assert.deepEqual(parse(draft.markdown).diagnostics, []);
});

test("empty: no scenes returns the value the UI shows as 'No scenes covered yet'", () => {
  assert.deepEqual(compose([]), {
    kind: "empty",
    message: "No scenes covered yet",
  });
  assert.equal(EMPTY_FOLLOW_UP_MESSAGE, "No scenes covered yet");
});

test("no notes, timings, durations, attendees or raw path reach the draft", () => {
  const fixture = scene(1, {
    notes: "PRESENTER-NOTE-XYZ",
    timings: { dwellMs: 4242 },
    durationMs: 987654,
    dwell: 31337,
    attendees: ["ATTENDEE-ALICE"],
    audience: { count: 77 },
    path: ["RAW/PATH/ONE", "RAW/PATH/TWO"],
    capture: { scrollTop: 12345 },
    stack: [{ via: "EDGE-VIA-SECRET" }],
  });
  const draft = compose([fixture, scene(2, { notes: "PRESENTER-NOTE-XYZ" })], {
    notes: "STORY-LEVEL-NOTE",
    attendees: ["ATTENDEE-BOB"],
    durationMs: 555555,
  });
  const text = JSON.stringify(draft);
  for (const secret of [
    "PRESENTER-NOTE",
    "STORY-LEVEL-NOTE",
    "4242",
    "987654",
    "31337",
    "555555",
    "ATTENDEE",
    "RAW/PATH",
    "12345",
    "EDGE-VIA",
    "dwell",
    "duration",
    "attendee",
    "audience",
    "notes",
    "timing",
  ])
    assert.ok(!text.includes(secret), `leaked ${secret}`);
  assert.deepEqual(Object.keys(draft).sort(), [
    "entries",
    "kind",
    "markdown",
    "title",
  ]);
});

test("criterion 6: no scene title reaches the draft, whatever it says", () => {
  const titles = ["Key custody", "Vault plan: rotation", "Board-only numbers"];
  const draft = compose([
    scene(1, { title: titles[0] }),
    scene(2, { title: titles[1], detourDepth: 1 }),
    scene(3, { title: titles[2], sourceStoryId: SOURCE, key: "in/s-3" }),
    scene(2, { title: titles[1], detourDepth: 1 }),
  ]);
  for (const title of titles)
    assert.ok(!draft.markdown.includes(title), `${title} typed into the draft`);
  for (const word of ["custody", "Vault", "rotation", "Board"])
    assert.ok(!draft.markdown.includes(word), `${word} typed into the draft`);
  assert.deepEqual(headings(draft.markdown).slice(2), [
    "### Scene 1",
    "#### Detour: Scene 2 (revisited)",
    "### Scene 3",
  ]);
  assert.equal(parse(draft.markdown).directives.length, 3);
});

test("the story and route titles cannot inject directives, headings or links", () => {
  // Scene titles never reach the draft (criterion 6); the story's and a route's title do, as
  // one plain line each.
  const evil = "Real\n::scene{ref=ws/evil scene=x}\n# Fake [x](y) `c`";
  const draft = compose([scene(1, { route: { id: "rt-main", title: evil } })], {
    storyTitle: evil,
  });
  const parsed = parse(draft.markdown);
  assert.equal(parsed.directives.length, 1);
  assert.deepEqual(parsed.directives[0].attributes, {
    ref: `ws/${STORY}`,
    scene: "s-1",
  });
  // The title, the section, the route and the scene: no heading of the titles' own.
  const lines = headings(draft.markdown);
  assert.equal(lines.length, 4);
  assert.ok(lines[0].startsWith("# Follow-up: Real "), lines[0]);
  assert.ok(lines[2].startsWith("### Real "), lines[2]);
  for (const line of [lines[0], lines[2]]) {
    assert.ok(!line.includes("[x](y)"), `a link in ${line}`);
    assert.ok(!line.includes("`c`"), `code in ${line}`);
  }
  assert.ok(
    !draft.markdown.includes("ws/evil scene=x}"),
    "a directive's braces",
  );
  assert.deepEqual(parsed.diagnostics, []);
});

test("an id the grammar rejects reduces the entry to a deep link", () => {
  const draft = compose([scene(1, { sceneId: "Bad Id" })]);
  assert.equal(parse(draft.markdown).directives.length, 0);
  assert.ok(draft.markdown.includes(`(#story/${STORY}/s-1)`));
});

test("coveredFrom reads only node, route and detour depth from the player's visits", () => {
  const visits = [
    { node: "a", route: "main", stack: [], capture: { t: 1 }, notes: "N" },
    { node: "b", route: "main", stack: [{ via: "e" }], timings: 5 },
  ];
  const out = coveredFrom(
    visits,
    (key) => ({ sceneId: `sc-${key}`, title: key.toUpperCase() }),
    (id) => ({ id, title: "Main" }),
  );
  assert.deepEqual(out, [
    {
      key: "a",
      sceneId: "sc-a",
      sourceStoryId: undefined,
      title: "A",
      detourDepth: 0,
      route: { id: "main", title: "Main" },
    },
    {
      key: "b",
      sceneId: "sc-b",
      sourceStoryId: undefined,
      title: "B",
      detourDepth: 1,
      route: { id: "main", title: "Main" },
    },
  ]);
});

// Rescore 1 (design critic, 2026-11-07): a permission refusal offered Retry as the primary
// action, which can never pass. It is not savable; a busy service or the network still is.
test("a refused save: a permission refusal is not savable, a busy service or the network is", async () => {
  // One module graph for both, so the error class is the one the save checks against.
  const both = {
    name: "save-and-client",
    resolveId: (id) =>
      id === "virtual:save-and-client" ? "\0save-and-client" : null,
    load: (id) =>
      id === "\0save-and-client"
        ? `export { saveFailure } from "${root}src/managed/story-follow-up-save.ts";
export { ManagedApiError } from "${root}src/managed/client.ts";`
        : null,
  };
  const { saveFailure, ManagedApiError } = (
    await runnerImport("virtual:save-and-client", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [both],
    })
  ).module;
  assert.deepEqual(saveFailure(new ManagedApiError(403, "forbidden", "No.")), {
    message:
      "Your account can't create documents. Copy the follow-up and share it yourself.",
    savable: false,
  });
  assert.equal(
    saveFailure(new ManagedApiError(503, "service-unavailable", "Busy."))
      .savable,
    true,
  );
  assert.equal(
    saveFailure(new ManagedApiError(0, "network", "Offline.")).savable,
    true,
  );
  assert.equal(saveFailure(new Error("boom")).savable, true);
  for (const status of [400, 401, 404, 409, 412, 422])
    assert.equal(
      saveFailure(new ManagedApiError(status, "invalid-content", "Refused."))
        .savable,
      false,
      `${status}: retrying unchanged content cannot repair a refusal`,
    );
  assert.match(
    saveFailure(
      new ManagedApiError(422, "invalid-content", "Content failed validation"),
    ).message,
    /Copy the draft into a new document to correct it/,
  );
  assert.equal(
    saveFailure(new ManagedApiError(429, "capacity-exceeded", "Busy.")).savable,
    true,
  );
});
