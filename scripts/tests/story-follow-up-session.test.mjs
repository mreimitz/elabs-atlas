/**
 * DG-296 (E2): the follow-up from a real session. The player's coverage list (src/story-player/
 * coverage.ts) is filled by the real navigation controller (src/story-player/navigation.ts),
 * turned into composition input by `coveredFrom` with the manifest's own facts, composed, checked
 * with the document resolver's parser and its deep links read back by the controller's parser.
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
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createNavigator } = await load("src/story-player/navigation.ts");
const { createCoverage, describeCovered, routeOf } = await load(
  "src/story-player/coverage.ts",
);
const { composeFollowUp, coveredFrom } = await load(
  "src/managed/story-follow-up.ts",
);
const {
  checkFollowUp,
  followUpSavable,
  saveFollowUp,
  linkOnlyFollowUp,
  FollowUpLinksRequired,
} = await load("src/managed/story-follow-up-save.ts");

const STORY = "00000000-0000-4000-8000-0000000000a1";
const SOURCE = "00000000-0000-4000-8000-0000000000b2";
const pad = (n) => String(n).padStart(2, "0");

const slide = (id, title, documentId = STORY, extra = {}) => ({
  id,
  status: "ok",
  type: "slide",
  title,
  capabilities: ["show"],
  documentId,
  revisionId: "rev",
  notes: `Presenter note for ${title}: never in the follow-up.`,
  ...extra,
});

/**
 * The pilot's shape: a main route of eleven stops (the tenth is a shared section from another
 * story, with one scene) and a three-scene Explore detour from the fourth stop.
 */
function pilotManifest() {
  const top = Array.from({ length: 11 }, (_, i) => `s-${pad(i + 1)}`).filter(
    (k) => k !== "s-10",
  );
  const detour = ["d-1", "d-2", "d-3"];
  return {
    story: STORY,
    title: "Contoso: AI analysis",
    revisionId: "rev",
    resolvedAt: "2026-11-06T09:00:00Z",
    scenes: [
      ...top.map((k) => slide(k, `Scene ${k.slice(2)}`)),
      slide("in-sec/s-sec", "Security baseline", SOURCE),
      ...detour.map((k) => slide(k, `Detour ${k.slice(2)}`)),
    ],
    sections: [
      {
        id: "in-sec",
        status: "ok",
        title: "Security",
        parent: null,
        scenes: ["in-sec/s-sec"],
        details: [],
        complete: null,
        documentId: SOURCE,
        revisionId: "rev-src",
      },
    ],
    routes: [
      {
        id: "rt-main",
        title: "Main story",
        default: true,
        stops: Array.from({ length: 11 }, (_, i) =>
          i === 9 ? "in-sec" : `s-${pad(i + 1)}`,
        ),
      },
    ],
    connections: [
      {
        id: "c-detour",
        from: "s-04",
        to: "d-1",
        meaning: "explore",
        label: "Security deep dive",
        via: null,
      },
      {
        id: "c-d12",
        from: "d-1",
        to: "d-2",
        meaning: "continue",
        label: "",
        via: null,
      },
      {
        id: "c-d23",
        from: "d-2",
        to: "d-3",
        meaning: "continue",
        label: "",
        via: null,
      },
    ],
    diagnostics: [],
  };
}

/** Presents the pilot: s-01..s-04, the detour, Return, then s-05..s-11 (what the player does). */
function presentPilot(manifest) {
  const nav = createNavigator(manifest);
  const coverage = createCoverage();
  let s = nav.start();
  coverage.record(s);
  const go = (next) => {
    s = next;
    coverage.record(s);
  };
  for (let i = 0; i < 3; i++) go(nav.next(s));
  assert.equal(s.node, "s-04");
  go(nav.explore(s, "c-detour"));
  go(nav.next(s));
  go(nav.next(s));
  assert.equal(s.node, "d-3");
  go(nav.return(s));
  assert.equal(s.node, "s-04");
  while (nav.successor(s).kind !== "end") go(nav.next(s));
  assert.equal(s.node, "s-11");
  return { nav, coverage, state: s };
}

const compose = (manifest, visits) =>
  composeFollowUp({
    storyId: manifest.story,
    storyTitle: manifest.title,
    date: "2026-11-06",
    covered: coveredFrom(visits, describeCovered(manifest), routeOf(manifest)),
  });
const parse = (md) => parseDocumentBody(md, documentBodyStart(md));

test("criterion 1 (unit): eleven route scenes and a three-scene detour make fourteen entries in session order", () => {
  const manifest = pilotManifest();
  const { coverage } = presentPilot(manifest);
  const keys = coverage.list().map((e) => e.node);
  assert.deepEqual(keys, [
    "s-01",
    "s-02",
    "s-03",
    "s-04",
    "d-1",
    "d-2",
    "d-3",
    "s-05",
    "s-06",
    "s-07",
    "s-08",
    "s-09",
    "in-sec/s-sec",
    "s-11",
  ]);
  const draft = compose(manifest, coverage.list());
  assert.equal(draft.kind, "draft");
  assert.equal(draft.entries, 14);
  const headings = draft.markdown.split("\n").filter((l) => /^#{3,6} /.test(l));
  // The route's name heads the section; scenes sit one level under it, the detour one deeper.
  assert.equal(headings[0], "### Main story");
  const entries = headings.slice(1);
  assert.equal(entries.length, 14);
  assert.deepEqual(
    entries.filter((h) => h.startsWith("##### Detour: ")),
    ["##### Detour: Scene 5", "##### Detour: Scene 6", "##### Detour: Scene 7"],
  );
  assert.equal(entries.indexOf("##### Detour: Scene 5"), 4);
  // Neutral headings by position: no scene title is typed into the draft (criterion 6).
  assert.deepEqual(
    entries.map((h) => h.replace(/^#+ (Detour: )?/, "")),
    Array.from({ length: 14 }, (_, i) => `Scene ${i + 1}`),
  );
  for (const title of [
    "Scene 01",
    "Detour 1",
    "Detour 2",
    "Detour 3",
    "Security baseline",
  ])
    assert.ok(!draft.markdown.includes(title), `${title} typed into the draft`);
  assert.ok(!draft.markdown.includes("(revisited)"), "Return is no revisit");
});

test("criterion 2 (unit): every entry has a directive the parser accepts and a deep link the player opens at that scene", () => {
  const manifest = pilotManifest();
  const { coverage, nav } = presentPilot(manifest);
  const draft = compose(manifest, coverage.list());
  const parsed = parse(draft.markdown);
  assert.deepEqual(
    parsed.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  const scenes = parsed.directives.filter((d) => d.name === "scene");
  assert.equal(scenes.length, 14);
  // The shared section's scene is referenced through its source story (DG-294 provenance).
  const sec = scenes.find((d) => d.attributes.scene === "s-sec");
  assert.equal(sec.attributes.ref, `ws/${SOURCE}`);
  for (const d of scenes.filter((x) => x !== sec))
    assert.equal(d.attributes.ref, `ws/${STORY}`);
  const links = [...draft.markdown.matchAll(/\]\((#story\/[^)]+)\)/g)].map(
    (m) => m[1],
  );
  assert.equal(links.length, 14);
  assert.deepEqual(
    links.map((l) => nav.parseDeepLink(l)?.node),
    coverage.list().map((e) => e.node),
  );
});

test("criterion 3 end to end: Back to an earlier route scene marks it revisited at its first position", () => {
  const manifest = pilotManifest();
  const nav = createNavigator(manifest);
  const coverage = createCoverage();
  let s = nav.start();
  coverage.record(s);
  for (const step of [
    (x) => nav.next(x),
    (x) => nav.next(x),
    (x) => nav.back(x),
    (x) => nav.back(x),
    (x) => nav.next(x),
  ]) {
    s = step(s);
    coverage.record(s);
  }
  const draft = compose(manifest, coverage.list());
  assert.equal(draft.entries, 3);
  const entries = draft.markdown.split("\n").filter((l) => /^#{4} /.test(l));
  assert.deepEqual(entries, [
    "#### Scene 1 (revisited)",
    "#### Scene 2 (revisited)",
    "#### Scene 3",
  ]);
});

test("criterion 4: the coverage list holds node, route and detour depth only; the draft has no notes", () => {
  const manifest = pilotManifest();
  const { coverage } = presentPilot(manifest);
  for (const entry of coverage.list()) {
    assert.deepEqual(Object.keys(entry).sort(), ["node", "route", "stack"]);
    assert.deepEqual(Object.keys(entry.stack), ["length"]);
  }
  const draft = compose(manifest, coverage.list());
  assert.ok(!/Presenter note/.test(draft.markdown));
  assert.ok(!/\b(rev|rev-src)\b/.test(draft.markdown));
});

test("the coverage list is append-only: a list read earlier never changes, and steps on one scene add nothing", () => {
  const manifest = pilotManifest();
  const nav = createNavigator(manifest);
  const coverage = createCoverage();
  const s = nav.start();
  coverage.record(s);
  const first = coverage.list();
  coverage.record({ ...s, beat: 1 });
  assert.equal(coverage.list().length, 1);
  coverage.record(nav.next(s));
  assert.equal(first.length, 1);
  assert.equal(coverage.list().length, 2);
  assert.ok(Object.isFrozen(first));
  assert.throws(() => first.push({ node: "x" }));
});

test("a placeholder the presenter saw is listed without title, directive or link", () => {
  const manifest = pilotManifest();
  manifest.scenes = manifest.scenes.map((s) =>
    s.id === "s-02" ? { id: "s-02", status: "restricted", fallback: "" } : s,
  );
  const nav = createNavigator(manifest);
  const coverage = createCoverage();
  let s = nav.start();
  coverage.record(s);
  s = nav.next(s);
  coverage.record(s);
  const draft = compose(manifest, coverage.list());
  assert.match(draft.markdown, /\n#### A part you could not show\n$/);
  assert.equal(
    parse(draft.markdown).directives.filter((d) => d.name === "scene").length,
    1,
  );
});

test("E1 carry-over: a key with characters outside [A-Za-z0-9_.-] keeps a deep link the player opens", () => {
  const odd = "s a(1)é";
  const manifest = {
    ...pilotManifest(),
    scenes: [slide(odd, "Odd key")],
    sections: [],
    routes: [{ id: "rt", title: "", default: true, stops: [odd] }],
    connections: [],
  };
  const nav = createNavigator(manifest);
  const coverage = createCoverage();
  coverage.record(nav.start());
  const draft = compose(manifest, coverage.list());
  const link = draft.markdown.match(/\[Open in Explore\]\(([^)\s]+)\)/)?.[1];
  assert.ok(link, `a deep link is written:\n${draft.markdown}`);
  assert.equal(nav.parseDeepLink(link)?.node, odd);
  // The link is one Markdown destination: no space or parenthesis left in it.
  assert.doesNotMatch(link, /[\s()]/);
});

test("E1 carry-over: a scene off the named route ends the route heading; the route's next scene repeats it", () => {
  const draft = composeFollowUp({
    storyId: STORY,
    storyTitle: "Contoso",
    date: "2026-11-06",
    covered: [
      {
        key: "a",
        sceneId: "a",
        title: "A",
        detourDepth: 0,
        route: { id: "r", title: "Main" },
      },
      { key: "b", sceneId: "b", title: "B", detourDepth: 0, route: null },
      {
        key: "c",
        sceneId: "c",
        title: "C",
        detourDepth: 0,
        route: { id: "r", title: "Main" },
      },
    ],
  });
  const headings = draft.markdown.split("\n").filter((l) => /^#{3,4} /.test(l));
  assert.deepEqual(headings, [
    "### Main",
    "#### Scene 1",
    "#### Scene 2",
    "### Main",
    "#### Scene 3",
  ]);
});

test("validation failure: a refused directive is reduced to its deep link and the parser's message returned", () => {
  const good = `::scene{ref=ws/${STORY} scene=s-01}`;
  const md = [
    "# Follow-up",
    "",
    "#### One",
    "",
    good,
    "",
    "[Open in Explore](#story/x/s-01)",
    "",
    "#### Two",
    "",
    `::scene{ref=ws/${STORY} scene=Bad_Id}`,
    "",
    "[Open in Explore](#story/x/Bad_Id)",
    "",
  ].join("\n");
  assert.equal(followUpSavable(md), false);
  const checked = checkFollowUp(md);
  assert.equal(checked.diagnostics.length, 1);
  assert.match(checked.diagnostics[0], /scene id/);
  assert.ok(checked.markdown.includes(good));
  assert.ok(!checked.markdown.includes("Bad_Id}"));
  assert.ok(checked.markdown.includes("[Open in Explore](#story/x/Bad_Id)"));
  assert.equal(followUpSavable(checked.markdown), true);
  // A clean draft passes through untouched.
  assert.deepEqual(checkFollowUp(checked.markdown), {
    markdown: checked.markdown,
    diagnostics: [],
  });
});

test("save: one create, kind doc, in the Personal root, with the draft text and nothing else", async () => {
  const calls = [];
  const saved = await saveFollowUp(
    { title: "Follow-up: Contoso\\: AI — 2026-11-06", markdown: "# T\n" },
    {
      personalRootId: async () => {
        calls.push("root");
        return "root-1";
      },
      createDocument: async (body) => {
        calls.push(body);
        return { id: "doc-1" };
      },
    },
  );
  assert.deepEqual(saved, { folderId: "root-1", id: "doc-1" });
  assert.deepEqual(calls, [
    "root",
    {
      folderId: "root-1",
      // The document's name is the title without the composition's Markdown escapes.
      title: "Follow-up: Contoso: AI — 2026-11-06",
      kind: "doc",
      yaml: "# T\n",
      schemaVersion: "1",
      dependencySelections: [],
    },
  ]);
});

test("save: a refused create rejects with the API error (the UI keeps the draft)", async () => {
  const refused = Object.assign(new Error("forbidden"), { status: 403 });
  await assert.rejects(
    saveFollowUp(
      { title: "t", markdown: "# t\n" },
      {
        personalRootId: async () => "root-1",
        createDocument: async () => {
          throw refused;
        },
      },
    ),
    (e) => e === refused,
  );
});

test("private-story follow-up requests a links-only choice before attempting an invalid create", async () => {
  const draft = compose(pilotManifest(), [
    { node: "s-01", route: "rt-main", stack: { length: 0 } },
  ]);
  const calls = [];
  const deps = {
    privateStory: async (id) => {
      calls.push(["private", id]);
      return true;
    },
    personalRootId: async () => {
      calls.push("root");
      return "personal";
    },
    createDocument: async (body) => {
      calls.push(body);
      return { id: "follow-up" };
    },
  };
  await assert.rejects(
    saveFollowUp({ ...draft, sourceStoryId: STORY }, deps),
    FollowUpLinksRequired,
  );
  assert.deepEqual(calls, [["private", STORY]], "preflight writes nothing");
  const markdown = linkOnlyFollowUp(draft.markdown);
  assert.ok(markdown);
  assert.ok(!markdown.includes("::scene{"));
  assert.ok(
    markdown.includes(`#story/${STORY}/s-01`),
    "link keeps the actual private story identity",
  );
  assert.deepEqual(parse(markdown).diagnostics, []);
  const saved = await saveFollowUp(
    { ...draft, markdown, sourceStoryId: STORY },
    deps,
  );
  assert.equal(saved.id, "follow-up");
  assert.equal(
    calls.length,
    3,
    "links-only choice creates once and needs no private reference",
  );
  assert.equal(calls[2].yaml, markdown);
  assert.equal(
    calls[2].sourceStoryId,
    undefined,
    "preflight context is not document metadata",
  );
});

test("links-only recovery preserves every scene link and only removes scene embeds", () => {
  const manifest = pilotManifest();
  const { coverage } = presentPilot(manifest);
  const draft = compose(manifest, coverage.list());
  const reduced = linkOnlyFollowUp(draft.markdown);
  assert.ok(reduced);
  const links = (text) =>
    [...text.matchAll(/\[Open in Explore\]\(([^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(links(reduced), links(draft.markdown));
  assert.equal(links(reduced).length, 14);
  assert.equal(parse(reduced).directives.length, 0);
  assert.equal(
    linkOnlyFollowUp(reduced),
    null,
    "never repeats an unchanged validation fallback",
  );
  assert.equal(
    linkOnlyFollowUp(draft.markdown, reduced),
    null,
    "a failed links-only attempt is not offered again from its retained original",
  );
});

test("a maximum-length story title creates a valid bounded document name without truncating its draft text", async () => {
  const storyTitle = "Long story " + "🧭".repeat(501);
  const draft = composeFollowUp({
    storyId: STORY,
    storyTitle,
    date: "2026-11-13",
    covered: [
      { key: "s-first", sceneId: "s-first", title: "First", detourDepth: 0 },
    ],
  });
  let sent;
  await saveFollowUp(draft, {
    personalRootId: async () => STORY,
    createDocument: async (body) => {
      sent = body;
      return { id: SOURCE };
    },
  });
  assert.equal([...sent.title].length, 512);
  assert.ok(
    sent.title.endsWith(" — 2026-11-13"),
    "the bounded name retains its useful date",
  );
  assert.equal(sent.title.isWellFormed(), true);
  assert.equal(
    sent.yaml,
    draft.markdown,
    "the body retains the entire generated follow-up",
  );
  assert.ok(
    sent.yaml.includes(storyTitle),
    "the full story title remains in the document body",
  );
});
