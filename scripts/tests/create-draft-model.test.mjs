/**
 * DG-580: the one draft of the Create window (src/home/create/draft-model.ts): the text it makes,
 * the first thing it still needs, and what survives choosing something else.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  houseChartText,
  newChartText,
  readPasted,
} from "../../src/chart/chart-create-model.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { readStarterContent } from "../../server/managed/starter-seed.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

// A second story design: it has an outline, and only the plainest layout.
const NARROW = `template: narrow
kinds:
  deck:
    description: One plain slide
    defaultLayout: title-content
    outline: [title-content]
layouts:
  title-content:
    regions:
      title: { type: text, required: true }
      body: { type: text }
    main: body
`;

const listed = (name, label, isDefault = false) => ({ name, label, isDefault });
const designs = (storyDesigns, documentDesigns = storyDesigns) => ({
  data: { storyDesigns, documentDesigns, themes: [] },
  entries: new Map(),
  absent: false,
});

/** A target whose stories, documents, boards and charts are refused in "library". */
const kept = (home) => ({
  allowed: (folder) => folder !== "library",
  initialFolder: (initial) => initial?.folder ?? home,
  folders: () => [],
  create: async () => ({ open() {} }),
});
const target = {
  initialFolder: (initial) => initial?.folder ?? "diagrams-home",
  load: async () => ({ sources: [], files: [], folders: () => [] }),
  roleOf: (folder, requested) =>
    requested === "component"
      ? "component"
      : folder === "library"
        ? "template"
        : "diagram",
  trail: (folder) => [folder],
  ancestors: () => [],
  documents: { ...kept("documents-home"), source: (name) => `# ${name}` },
  stories: kept("stories-home"),
  whiteboards: kept("boards-home"),
  charts: kept("charts-home"),
  designs: async () => designs([]),
};

let model, gallery, starters, documents, kinds, stories, boards, storySet;
let ready, sources;

before(async () => {
  globalThis.window = {
    location: { hash: "#home", pathname: "/", replace() {} },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
  };
  model = await load("src/home/create/draft-model.ts");
  gallery = await load("src/home/create/gallery-model.ts");
  starters = await load("src/home/starters.ts");
  documents = await load("src/home/document-create-start.tsx");
  kinds = await load("src/managed/document-kinds.ts");
  stories = await load("src/managed/story-starters.ts");
  boards = await load("src/whiteboard/create-start.tsx");
  const files = await readStarterContent(layeredWorkspace());
  const asTemplate = (file) => ({
    id: file.path,
    title: file.title,
    text: file.yaml,
  });
  const ofKind = (kind) =>
    files.filter((file) => file.kind === kind).map(asTemplate);
  storySet = stories.storyStartSet(ofKind("story"), [
    ...ofKind("story-template"),
    { id: "narrow", title: "Narrow", text: NARROW },
  ]);
  sources = globSync("starters/*/*.yaml", { cwd: `${root}workspace` }).map(
    (path) => ({
      path,
      text: readFileSync(`${root}workspace/${path}`, "utf8"),
    }),
  );
  ready = {
    target,
    initial: undefined,
    sources: { sources, files: [], folders: () => [] },
    documentTemplates: [
      {
        id: "t-doc",
        title: "Our design",
        text: "---\ntitle: '{{title}}'\nkind: solution-design\n---\n\n# Ours\n",
      },
    ],
    files: "available",
    stories: storySet,
    designs: designs([
      listed("corporate", "Corporate", true),
      listed("narrow", "Narrow"),
    ]),
    whiteboardTemplates: [],
    chartTemplates: [],
    tableTemplates: [],
  };
});

const fresh = (type = "diagram", more = {}) => ({
  ...model.initialDraft(target, undefined),
  type,
  ...more,
});
const chart = (more, data) => {
  const draft = fresh("chart", { name: "Sales" });
  return {
    ...draft,
    chart: {
      ...draft.chart,
      ...more,
      data: { ...draft.chart.data, ...data },
    },
  };
};
const pasted = (text) => {
  const { table, profile, error } = readPasted(text);
  return { from: "paste", table, profile, error, source: "pasted data" };
};
const twelveRows = () =>
  pasted(
    [
      "Region,Sales",
      ...Array.from({ length: 12 }, (_, i) => `Region ${i + 1},${i + 10}`),
    ].join("\n"),
  );
const tileOf = (type, key, loaded = ready, draft = fresh(type)) => {
  const found = gallery
    .galleryGroups(type, model.galleryData(draft, loaded))
    .flatMap((group) => group.tiles)
    .find((tile) => tile.key === key);
  assert.ok(found, `no tile ${key}`);
  return found;
};

// ── The text ────────────────────────────────────────────────────────────────────────────

test("a diagram's text is the one its starter writes, for every kind and start", () => {
  let compared = 0;
  for (const tile of gallery.galleryGroups(
    "diagram",
    model.galleryData(fresh(), ready),
  )[0].tiles)
    for (const starter of starters.listStarters(tile.id, sources)) {
      const draft = fresh("diagram", {
        description: " Why it exists ",
        diagram: { kind: tile.id, startId: starter.id },
      });
      assert.deepEqual(model.draftText(draft, ready, "Orders"), {
        text: starters.textFor({
          kind: tile.id,
          role: "diagram",
          name: "Orders",
          description: "Why it exists",
          folder: "diagrams-home",
          starter,
          link: null,
        }),
        error: "",
      });
      compared += 1;
    }
  assert.ok(compared >= 22, `${compared} starts compared`);
});

test("a document's text is its outline or template, on the design in force", () => {
  for (const choice of kinds.DOCUMENT_KIND_CHOICES) {
    const draft = fresh("document");
    draft.document = { ...draft.document, choice: choice.id };
    const made = model.draftText(draft, ready, "Orders");
    assert.equal(made.error, "");
    const plain = model.draftText(
      draft,
      { ...ready, designs: designs([]) },
      "Orders",
    );
    assert.equal(
      plain.text,
      documents.documentPreview(choice.id, "outline", [], "Orders").text,
    );
    assert.match(made.text, /design: corporate/);
  }
  const draft = fresh("document");
  draft.document = {
    ...draft.document,
    choice: "solution-design",
    startId: "t-doc",
    design: "narrow",
  };
  const { text } = model.draftText(draft, ready, "Orders");
  assert.match(text, /# Ours/);
  assert.match(text, /Orders/);
  assert.match(text, /design: narrow/);
});

test("a story's text is its starter on the design in force", () => {
  for (const { id } of stories.STORY_STARTERS) {
    const draft = fresh("story");
    draft.story = { ...draft.story, starter: id };
    const today = stories.storyStartText(
      storySet,
      id,
      null,
      "Orders",
      "corporate",
    );
    assert.ok(today.text);
    assert.deepEqual(model.draftText(draft, ready, "Orders"), {
      text: today.text,
      error: "",
    });
  }
});

test("a whiteboard's text is its start's", () => {
  for (const { id } of boards.whiteboardStarts([])) {
    const draft = fresh("whiteboard", { whiteboard: { startId: id } });
    assert.deepEqual(model.draftText(draft, ready, "Orders"), {
      text: boards.whiteboardStartText([], id, "Orders"),
      error: "",
    });
  }
});

test("a chart's text has the chosen form, arrangement and data", () => {
  for (const id of Object.keys(CHART_STARTERS))
    assert.deepEqual(
      model.draftText(chart({ form: "bars", arrangement: id }), ready, "Sales"),
      newChartText({ form: "bars", start: id, name: "Sales", headline: true }),
    );
  const data = twelveRows();
  const own = chart({ form: "bars" }, { ...data, source: "sales.csv" });
  const made = model.draftText(own, ready, "Sales");
  assert.equal(made.error, "");
  assert.match(made.text, /Region 12/);
  assert.match(made.text, /sales\.csv/);
  // Going back to the sample keeps the data for later, and does not use it.
  const sample = chart({ form: "bars" }, { ...data, from: "sample" });
  assert.doesNotMatch(
    model.draftText(sample, ready, "Sales").text,
    /Region 12/,
  );
});

test("a sample chart is headed by its name; a card and a house chart keep their words", () => {
  const headed = (draft, name, loaded = ready) => {
    const made = model.draftText(draft, loaded, name);
    assert.equal(made.error, "", name);
    const read = loadChart(made.text).chart;
    assert.equal(read.title, name);
    return read.text.headline.text;
  };
  for (const form of ["line", "bars", "waterfall"])
    for (const arrangement of Object.keys(CHART_STARTERS))
      for (const name of ["Your title", 'Plan {Draft}: "A" # 1'])
        assert.equal(headed(chart({ form, arrangement }), name), name);
  // A name that reads as an unknown placeholder cannot head a chart, and still names one.
  for (const form of ["line", "bars"])
    assert.match(headed(chart({ form }), "{x.y} Q1"), /regions ended the year/);
  assert.equal(headed(chart({ form: "pace" }), "Sales"), "");
  const template = {
    id: "house",
    title: "House",
    text: newChartText({ form: "line", name: "House" }).text,
  };
  const loaded = { ...ready, chartTemplates: [template] };
  const { draft } = model.chooseTile(
    fresh("chart"),
    tileOf("chart", "chart:template:house", loaded),
    loaded,
  );
  assert.equal(
    headed(draft, "Sales", loaded),
    loadChart(template.text).chart.text.headline.text,
  );
});

test("a start that cannot be read gives Atlas's own sentence and no text", () => {
  const broken = {
    ...ready,
    sources: {
      ...ready.sources,
      sources: [{ path: "templates/broken.yaml", text: null, title: "Broken" }],
    },
  };
  const entry = starters
    .listStarters("architecture", broken.sources.sources)
    .find((starter) => starter.unreadable);
  assert.ok(entry);
  const draft = fresh("diagram", {
    name: "Orders",
    diagram: { kind: "architecture", startId: entry.id },
  });
  const made = model.draftText(draft, broken, "Orders");
  assert.equal(made.text, "");
  assert.match(made.error, /could not read/);
  assert.deepEqual(model.missingThing({ ...draft, name: "" }, broken), {
    what: "text",
    reason: made.error,
  });
});

// ── What is missing ─────────────────────────────────────────────────────────────────────

test("the first missing thing counts", () => {
  const what = (draft, loaded) => model.missingThing(draft, loaded)?.what;
  assert.equal(what(fresh(), { ...ready, sources: "loading" }), "loading");
  assert.equal(
    what(fresh("story"), { ...ready, stories: "loading" }),
    "loading",
  );
  assert.equal(
    what(fresh("story"), { ...ready, designs: "loading" }),
    "loading",
  );
  assert.equal(
    what(fresh("document"), { ...ready, designs: "loading" }),
    "loading",
  );
  // A diagram, a board and a chart have no design to wait for.
  assert.equal(what(fresh("chart"), { ...ready, designs: "loading" }), "name");

  const file = fresh("document");
  file.document = { ...file.document, choice: "blank", startId: "file" };
  assert.deepEqual(model.missingThing(file, ready), {
    what: "file",
    reason: "Choose a file first",
  });
  assert.deepEqual(model.missingThing(chart({}, { from: "paste" }), ready), {
    what: "data",
    reason: "Add your data first",
  });
  const several = {
    ...ready,
    designs: designs([
      listed("corporate", "Corporate"),
      listed("narrow", "Narrow"),
    ]),
  };
  assert.deepEqual(model.missingThing(fresh("story"), several), {
    what: "design",
    reason: "Choose a design first",
  });
  assert.equal(what(fresh("document"), several), "design");
  for (const type of ["diagram", "document", "story", "whiteboard", "chart"]) {
    assert.deepEqual(model.missingThing(fresh(type), ready), {
      what: "name",
      reason: "Type a name first",
    });
    assert.equal(what(fresh(type, { name: "   " }), ready), "name");
    assert.equal(model.missingThing(fresh(type, { name: "A" }), ready), null);
  }
});

test("a chosen file is enough: its name is the document's", () => {
  const draft = fresh("document");
  draft.document = {
    ...draft.document,
    choice: "blank",
    startId: "file",
    file: new File(["a: 1"], "a.yaml"),
  };
  assert.equal(model.missingThing(draft, ready), null);
  assert.equal(
    model.missingThing(draft, { ...ready, designs: "loading" }),
    null,
  );
});

test("without designs a document can be created and a story cannot", () => {
  const failed = { ...ready, designs: "failed" };
  const none = { ...ready, designs: designs([]) };
  for (const loaded of [failed, none]) {
    assert.equal(
      model.missingThing(fresh("document", { name: "A" }), loaded),
      null,
    );
    const missing = model.missingThing(fresh("story", { name: "A" }), loaded);
    assert.equal(missing.what, "design");
    assert.notEqual(missing.reason, "Choose a design first");
  }
});

test("data that cannot be read is missing, with the reader's sentence", () => {
  const missing = model.missingThing(
    chart({}, { from: "file", error: "“a.csv”: no table found." }),
    ready,
  );
  assert.deepEqual(missing, {
    what: "data",
    reason: "“a.csv”: no table found.",
  });
  // Until Sample numbers is chosen.
  assert.equal(
    model.missingThing(
      chart({}, { from: "sample", error: "“a.csv”: no table found." }),
      ready,
    ),
    null,
  );
});

test("designs read default first, then by label, whatever order they were listed in", () => {
  const names = (type, loaded) =>
    model.designOptions(type, loaded).map((option) => option.name);
  const listing = [
    listed("summit", "Summit"),
    listed("zebra", "Zebra", true),
    listed("anchor", "Anchor"),
  ];
  const loaded = { ...ready, designs: designs(listing) };
  assert.deepEqual(names("story", loaded), ["zebra", "anchor", "summit"]);
  assert.deepEqual(names("document", loaded), ["zebra", "anchor", "summit"]);
});

test("a house's own document design is offered beside the built-in ones", () => {
  const loaded = {
    ...ready,
    designs: designs(
      [listed("corporate", "Corporate")],
      [
        listed("plain", "Plain", true),
        listed("whitepaper", "Whitepaper"),
        listed("northwind", "Northwind report"),
      ],
    ),
  };
  assert.deepEqual(
    model.designOptions("document", loaded).map((option) => option.label),
    ["Plain", "Northwind report", "Whitepaper"],
  );
});

test("templates that did not load leave the built-in starts", () => {
  const failed = {
    ...ready,
    sources: "failed",
    documentTemplates: "failed",
    whiteboardTemplates: "failed",
    chartTemplates: "failed",
  };
  for (const type of ["diagram", "document", "whiteboard", "chart"])
    assert.equal(model.missingThing(fresh(type, { name: "A" }), failed), null);
});

// ── Choosing ────────────────────────────────────────────────────────────────────────────

test("name, description and added data survive every choice", () => {
  let draft = fresh("diagram", {
    name: "Sales",
    description: "Why",
    chart: chart({}, twelveRows()).chart,
  });
  const { table } = draft.chart.data;
  for (const type of ["chart", "story", "whiteboard", "document", "diagram"])
    for (const group of gallery.galleryGroups(
      type,
      model.galleryData(draft, ready),
    ))
      for (const tile of group.tiles) {
        const chosen = model.chooseTile(draft, tile, ready);
        draft = chosen.draft;
        assert.equal(draft.type, type);
        assert.equal(draft.name, "Sales");
        assert.equal(draft.description, "Why");
        assert.equal(draft.chart.data.table, table);
        assert.ok(chosen.say.includes(tile.label), chosen.say);
      }
});

test("another kind starts from its blank again, the same kind keeps its start", () => {
  const draft = fresh("diagram", {
    diagram: { kind: "architecture", startId: "web-application" },
  });
  assert.deepEqual(
    model.chooseTile(draft, tileOf("diagram", "diagram:process"), ready).draft
      .diagram,
    { kind: "process", startId: "blank" },
  );
  assert.equal(
    model.chooseTile(draft, tileOf("diagram", "diagram:architecture"), ready)
      .draft.diagram.startId,
    "web-application",
  );
  const own = fresh("document");
  own.document = {
    ...own.document,
    choice: "solution-design",
    startId: "t-doc",
  };
  assert.equal(
    model.chooseTile(own, tileOf("document", "document:research"), ready).draft
      .document.startId,
    "outline",
  );
});

test("a search hit on a start chooses the kind and the start", () => {
  const hit = {
    ...tileOf("diagram", "diagram:architecture"),
    startId: "web-application",
  };
  assert.deepEqual(model.chooseTile(fresh("chart"), hit, ready).draft.diagram, {
    kind: "architecture",
    startId: "web-application",
  });
});

test("a refused starter changes nothing and says why", () => {
  const draft = fresh("story");
  draft.story = { ...draft.story, design: "narrow" };
  const tile = tileOf("story", "story:walkthrough-with-detours", ready, draft);
  assert.ok(tile.refusal);
  const chosen = model.chooseTile(draft, tile, ready);
  assert.equal(chosen.draft, draft);
  assert.equal(chosen.say, tile.refusal);
});

test("a design that cannot draw the chosen starter moves it and says so", () => {
  const draft = fresh("story", { name: "A" });
  draft.story = { ...draft.story, starter: "walkthrough-with-detours" };
  assert.equal(model.storyStarter(draft, ready), "walkthrough-with-detours");
  const moved = model.chooseDesign(draft, "narrow", ready);
  assert.equal(model.storyStarter(moved.draft, ready), "linear-deck");
  assert.match(moved.say, /cannot draw Walkthrough/);
  assert.equal(model.missingThing(moved.draft, ready), null);
  // The choice is remembered: a design that draws it brings it back.
  const back = model.chooseDesign(moved.draft, "corporate", ready);
  assert.equal(
    model.storyStarter(back.draft, ready),
    "walkthrough-with-detours",
  );
});

test("a house template chooses its own form, a form leaves the template", () => {
  const template = {
    id: "house",
    title: "Our bridge",
    text: newChartText({ form: "waterfall", name: "House" }).text,
  };
  const loaded = { ...ready, chartTemplates: [template] };
  const { draft } = model.chooseTile(
    fresh("chart"),
    tileOf("chart", "chart:template:house", loaded),
    loaded,
  );
  assert.equal(draft.chart.form, "waterfall");
  assert.equal(draft.chart.templateId, "house");
  assert.deepEqual(
    model.draftText(draft, loaded, "Sales"),
    houseChartText({ template: template.text, name: "Sales" }),
  );
  assert.equal(
    model.chooseTile(draft, tileOf("chart", "chart:pie"), loaded).draft.chart
      .templateId,
    null,
  );
});

// ── Folder, note and title ──────────────────────────────────────────────────────────────

test("each type starts in its own folder until one is picked", () => {
  assert.equal(model.folderFor(fresh("diagram"), ready), "diagrams-home");
  assert.equal(model.folderFor(fresh("story"), ready), "stories-home");
  assert.equal(model.folderFor(fresh("chart"), ready), "charts-home");
  const opened = { ...ready, initial: { folder: "team" } };
  assert.equal(model.folderFor(fresh("story"), opened), "team");
});

test("a picked folder stays where it is allowed, else the type's own is used", () => {
  const library = { pickedFolder: "library" };
  assert.equal(model.folderFor(fresh("diagram", library), ready), "library");
  assert.equal(model.folderFor(fresh("story", library), ready), "stories-home");
  assert.equal(
    model.folderFor(fresh("story", { pickedFolder: "team" }), ready),
    "team",
  );
});

test("one line at the picture's foot, only when something may surprise", () => {
  assert.equal(model.previewNote(chart({ form: "bars" })), null);
  assert.equal(model.previewNote(chart({ form: "bars" }, twelveRows())), null);
  assert.equal(
    model.previewNote(chart({ form: "target-bullet" }, twelveRows())),
    "Uses example figures. Put yours in after creating.",
  );
  assert.equal(model.previewNote(chart({ form: "target-bullet" })), null);
  assert.match(
    model.previewNote(chart({ form: "pie" }, twelveRows())),
    /may not fit: it needs/,
  );
  assert.equal(
    model.previewNote({
      ...chart({ form: "pie" }, twelveRows()),
      type: "story",
    }),
    null,
  );
});

test("a card form needs no data", () => {
  assert.equal(
    model.missingThing(
      chart({ form: "target-bullet" }, { from: "paste" }),
      ready,
    ),
    null,
  );
});

test("the title says what a diagram will be saved as", () => {
  assert.equal(model.windowTitle(fresh(), null, "diagram"), "New asset");
  assert.equal(model.windowTitle(fresh(), null, "template"), "New template");
  assert.equal(
    model.windowTitle(fresh(), "component", "diagram"),
    "New component",
  );
  assert.equal(
    model.windowTitle(fresh("story"), "component", "diagram"),
    "New asset",
  );
});

test("an entry point's type, name and description are filled in", () => {
  const draft = model.initialDraft(target, {
    kind: "doc",
    name: "Agent",
    description: "Does it",
  });
  assert.deepEqual(
    [draft.type, draft.name, draft.description],
    ["document", "Agent", "Does it"],
  );
  // A type the target does not offer opens on Diagram, as before.
  assert.equal(
    model.initialDraft({ ...target, stories: undefined }, { kind: "story" })
      .type,
    "diagram",
  );
});

test("a catalog entry's link is written for a component in any folder", () => {
  const loaded = {
    ...ready,
    initial: {
      role: "component",
      link: { catalog: "catalog/generic/ai/agent", label: "Agent" },
    },
  };
  for (const pickedFolder of ["library", "team"])
    assert.match(
      model.draftText(fresh("diagram", { pickedFolder }), loaded, "A").text,
      /catalog\/generic\/ai\/agent/,
    );
  assert.doesNotMatch(
    model.draftText(fresh("chart"), loaded, "A").text,
    /catalog\/generic/,
  );
});

test("the chosen tile is the one in force", () => {
  for (const type of ["diagram", "document", "story", "whiteboard", "chart"]) {
    const draft = fresh(type);
    assert.equal(
      tileOf(type, model.chosenKey(draft, ready)).type,
      type,
      "a fresh draft has its tile in the gallery",
    );
  }
  const narrow = fresh("story");
  narrow.story = {
    ...narrow.story,
    starter: "walkthrough-with-detours",
    design: "narrow",
  };
  assert.equal(model.chosenKey(narrow, ready), "story:linear-deck");
});

test("the choice is said in a few words: type, form, start and design", () => {
  assert.equal(
    model.describeDraft(fresh("diagram"), ready),
    "Diagram: Architecture, Blank",
  );
  assert.match(
    model.describeDraft(fresh("story"), ready),
    /^Story: Linear deck, .*Corporate$/,
  );
  assert.equal(
    model.describeDraft(chart({ form: "pie" }), ready).startsWith("Chart: Pie"),
    true,
  );
});

// ── From a template (DG-557) ────────────────────────────────────────────────

const published = (template) => ({
  ...template,
  publicationId: `published-${template.id}`,
});

test("a document from a template is made by the template's ID and publication", () => {
  const [template] = ready.documentTemplates;
  const loaded = { ...ready, documentTemplates: [published(template)] };
  const draft = fresh("document");
  draft.document = {
    ...draft.document,
    choice: "solution-design",
    startId: template.id,
    design: "narrow",
  };
  const from = { id: template.id, publicationId: "published-t-doc" };
  assert.deepEqual(model.draftTemplate(draft, loaded), {
    ...from,
    design: "narrow",
  });
  // The template's own design is not named a second time.
  const own = {
    ...published(template),
    text: template.text.replace("---\n", "---\ndesign: narrow\n"),
  };
  assert.deepEqual(
    model.draftTemplate(draft, { ...ready, documentTemplates: [own] }),
    from,
  );
  // An outline is written by the browser, as a template whose publication is not known.
  assert.equal(model.draftTemplate(fresh("document"), loaded), undefined);
  assert.equal(model.draftTemplate(draft, ready), undefined);
});

test("a story from a starter names its design; one built from the outline is no copy", () => {
  const templates = Object.fromEntries(
    Object.entries(storySet.templates).map(([id, t]) => [id, published(t)]),
  );
  const loaded = { ...ready, stories: { ...storySet, templates } };
  const draft = fresh("story");
  const from = (starter, design, set = loaded) =>
    model.draftTemplate(
      { ...draft, story: { ...draft.story, starter, design } },
      set,
    );
  const demo = templates["demo-story"];
  assert.deepEqual(from("demo-story", "corporate"), {
    id: demo.id,
    publicationId: demo.publicationId,
    design: "corporate",
  });
  assert.equal(from("linear-deck", "narrow"), undefined);
  // Where the design has no outline the deck is its own template.
  const deck = templates["linear-deck"];
  assert.deepEqual(
    from("linear-deck", "corporate", {
      ...loaded,
      stories: { templates, brands: {} },
    }),
    { id: deck.id, publicationId: deck.publicationId, design: "corporate" },
  );
});

test("a whiteboard from a template is made by its ID; a blank one is not", () => {
  const template = published({
    id: "t-board",
    title: "Our board",
    text: "title: x\nwhiteboard: 1\nobjects: []\n",
  });
  const loaded = { ...ready, whiteboardTemplates: [template] };
  const draft = fresh("whiteboard");
  assert.equal(model.draftTemplate(draft, loaded), undefined);
  draft.whiteboard = {
    ...draft.whiteboard,
    startId: boards.templateStartId(template.id),
  };
  assert.deepEqual(model.draftTemplate(draft, loaded), {
    id: "t-board",
    publicationId: "published-t-board",
  });
});
