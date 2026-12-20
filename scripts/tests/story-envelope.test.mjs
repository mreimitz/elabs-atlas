import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  STORY_COMPLETION_EXIT,
  STORY_SCENE_TYPES,
  compileStory,
  storySlides,
} from "../../server/managed/story-envelope.mjs";
import { STORY_CODES } from "../../server/managed/story-diagnostics.mjs";
import {
  serialize,
  stories,
  storyFixtures,
  storyOf,
} from "./helpers/story-fixtures.mjs";

// DG-287: the story envelope (scope 2), identities (scope 3), the story diagnostic stage
// (scope 4) and the slides-only projection (scope 5).
const read = (path) => readFile(path, "utf8");
const fixtures = await storyFixtures();

test("every story fixture compiles to its expected JSON, byte for byte", async () => {
  assert.ok(fixtures.length >= 20, `${fixtures.length} fixtures`);
  for (const fixture of fixtures) {
    const result = storyOf(await read(fixture.path));
    const actual = serialize(
      fixture.folder === "lint/" ? result.diagnostics : result,
    );
    assert.equal(actual, await read(fixture.expectedPath), fixture.name);
  }
});

test("the fixtures outside lint/ report nothing, warnings included", async () => {
  for (const fixture of fixtures.filter((f) => f.folder !== "lint/")) {
    const { story, diagnostics } = storyOf(await read(fixture.path));
    assert.deepEqual(diagnostics, [], fixture.name);
    assert.ok(story, fixture.name);
  }
});

test("each story code has one lint fixture that reports that code alone, with its line", async () => {
  const lint = fixtures.filter((f) => f.folder === "lint/");
  const codes = Object.keys(STORY_CODES);
  assert.deepEqual(codes, [
    "L-401",
    "L-402",
    "L-403",
    "L-404",
    "L-405",
    "L-406",
    "L-407",
    "L-408",
    "L-409",
    "L-410",
    "L-411",
    "L-412",
    "L-413",
    "L-414",
    "L-415",
  ]);
  assert.deepEqual(
    lint.map((f) => f.name.slice("lint/".length, "lint/".length + 5)),
    codes,
  );
  for (const fixture of lint) {
    const code = fixture.name.slice(5, 10);
    const { diagnostics } = storyOf(await read(fixture.path));
    assert.ok(diagnostics.length > 0, fixture.name);
    for (const d of diagnostics) {
      assert.equal(d.code, code, `${fixture.name}: ${d.message}`);
      assert.equal(d.stage, "story");
      assert.equal(d.severity, STORY_CODES[code].severity);
      assert.ok(Number.isInteger(d.line) && d.line > 1, fixture.name);
      assert.ok(d.repair, fixture.name);
    }
    // Every code names the element it is about (L-401's malformed id has none to name).
    assert.ok(
      diagnostics.some(
        (d) => d.sceneId || d.connectionId || d.routeId || d.sectionId,
      ),
      fixture.name,
    );
  }
});

test("the minimal mixed story has two slides, a diagram, a demo with a fallback, one optional detail and two routes", async () => {
  const { story } = storyOf(await read(`${stories}minimal-mixed.md`));
  const types = story.scenes.map((s) => s.type);
  assert.deepEqual(types, ["slide", "slide", "diagram", "demo", "image"]);
  assert.ok(story.scenes.find((s) => s.type === "demo").fallback);
  const detail = story.connections.filter((c) => c.meaning === "explore");
  assert.deepEqual(
    detail.map((c) => c.to),
    ["sc-detail"],
  );
  assert.equal(
    story.routes.some((r) => r.stops.includes("sc-detail")),
    false,
    "the detail is optional: no route stops there",
  );
  assert.deepEqual(
    story.routes.map((r) => [r.id, r.default]),
    [
      ["rt-tech", true],
      ["rt-exec", false],
    ],
  );
  assert.equal(story.defaultRoute, "rt-tech");
  // The slide scene's envelope entry adds the reader explanation to the slide.
  assert.match(story.scenes[0].explanation, /two ways through/);
});

// Acceptance 6: a reorder of scenes, a rename of a route and a retitle of a section.
const idsOf = (story) => ({
  scenes: Object.fromEntries(story.scenes.map((s) => [s.title, s.id])),
  beats: story.scenes.flatMap((s) => s.beats.map((b) => [s.id, b.id, b.step])),
  sections: story.sections.map((s) => s.id).sort(),
  connections: Object.fromEntries(
    story.connections.map((c) => [`${c.from}>${c.to}`, c.id]),
  ),
  routes: Object.fromEntries(story.routes.map((r) => [r.stops.join(), r.id])),
});
for (const [edit, check] of [
  [
    "reorder",
    (before, after) => {
      assert.notDeepEqual(
        after.scenes.map((s) => s.id),
        before.scenes.map((s) => s.id),
        "the scenes really moved",
      );
      assert.notDeepEqual(
        after.routes.map((r) => r.id),
        before.routes.map((r) => r.id),
        "the routes really moved",
      );
    },
  ],
  [
    "rename-route",
    (before, after) =>
      assert.deepEqual(
        [before.routes[1].title, after.routes[1].title],
        ["Executive", "Leadership"],
      ),
  ],
  [
    "retitle-section",
    (before, after) =>
      assert.deepEqual(
        [before.sections[0].title, after.sections[0].title],
        ["The core", "How it works"],
      ),
  ],
])
  test(`edit ${edit}: no id of the compiled structure changes`, async () => {
    const before = storyOf(await read(`${stories}edits/base.md`)).story;
    const after = storyOf(await read(`${stories}edits/${edit}.md`)).story;
    check(before, after);
    const a = idsOf(before);
    const b = idsOf(after);
    assert.deepEqual(b.beats.sort(), a.beats.sort());
    assert.deepEqual(b.sections, a.sections);
    assert.deepEqual(b.connections, a.connections);
    assert.deepEqual(b.routes, a.routes);
    if (edit === "reorder") assert.deepEqual(b.scenes, a.scenes);
    assert.equal(after.defaultRoute, before.defaultRoute);
    assert.deepEqual(
      after.sections.map((s) => s.scenes),
      before.sections.map((s) => s.scenes),
    );
  });

test("a hidden slide of a slides-only story is a scene off the route and raises no L-405", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "---",
    "",
    "--- {#s-a}",
    "# A",
    "",
    "--- {#s-b hidden=true}",
    "# B",
    "",
    "--- {#s-c}",
    "# C",
    "",
  ].join("\n");
  const { story, diagnostics } = compileStory(
    text,
    parsePresentation(text).slides,
  );
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    story.scenes.map((s) => [s.id, s.hidden]),
    [
      ["s-a", false],
      ["s-b", true],
      ["s-c", false],
    ],
  );
  assert.deepEqual(story.routes[0].stops, ["s-a", "s-c"]);
  // In an authored envelope with routes `hidden` is retired (RS-32 motion contract section 7):
  // the hidden slide raises L-413, which replaces the L-405 it raised before.
  const authored = text.replace(
    "template: t\n",
    "template: t\nstory:\n  routes:\n    - { id: rt-a, title: A, default: true, stops: [s-a, s-c] }\n",
  );
  assert.deepEqual(
    compileStory(authored, parsePresentation(authored).slides).diagnostics.map(
      (d) => [d.code, d.severity, d.sceneId],
    ),
    [["L-413", "warn", "s-b"]],
  );
});

test("an envelope written over a slides-only story keeps its hidden slides off every route: L-413, no L-405 for them", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  scenes:",
    "    - id: sc-orphan",
    "      type: image",
    "      ref: ws/fixture-image",
    "  routes:",
    "    - id: rt-default",
    '      title: "Main"',
    "      default: true",
    "      stops:",
    "        - s-a",
    "        - s-c",
    "---",
    "",
    "--- {#s-a}",
    "# A",
    "",
    "--- {#s-b hidden=true}",
    "# B",
    "",
    "--- {#s-c}",
    "# C",
    "",
  ].join("\n");
  const codes = (source) =>
    compileStory(source, parsePresentation(source).slides).diagnostics.map(
      (d) => [d.code, d.sceneId],
    );
  // The hidden slide s-b stays off every route; with routes in the envelope, rt-default among
  // them, its flag is retired (lead decision, RS-32 review round 1): L-413, not L-405. A
  // non-slide scene off every route still raises L-405.
  assert.deepEqual(codes(text), [
    ["L-405", "sc-orphan"],
    ["L-413", "s-b"],
  ]);
  // Unhidden, s-b is an ordinary scene off the route again.
  assert.deepEqual(codes(text.replace(" hidden=true", "")), [
    ["L-405", "sc-orphan"],
    ["L-405", "s-b"],
  ]);
});

test("a source without an envelope writes nothing and needs no ids to project", () => {
  const text = "---\nkind: k\ntemplate: t\n---\n\n---\n# One\n\n---\n# Two\n";
  const { story, diagnostics } = compileStory(
    text,
    parsePresentation(text).slides,
  );
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(story.routes[0].stops, [null, null]);
  assert.deepEqual(
    compileStory("# no front matter\n", parsePresentation("# x\n").slides).story
      .routes[0].stops,
    [null],
  );
});

test("an envelope that cannot be read gives no story structure and one L-001", () => {
  const notMap = "---\nkind: k\ntemplate: t\nstory: [a]\n---\n\n--- {#s-a}\n";
  const result = compileStory(notMap, parsePresentation(notMap).slides);
  assert.equal(result.story, null);
  assert.deepEqual(
    result.diagnostics.map((d) => [d.code, d.stage, d.line]),
    [["L-001", "structure", 4]],
  );
  const aliased =
    "---\nkind: k\ntemplate: t\nx: &r { id: rt-a, title: A, default: true, stops: [s-a] }\nstory:\n  routes:\n    - *r\n---\n\n--- {#s-a}\n";
  const second = compileStory(aliased, parsePresentation(aliased).slides);
  assert.equal(second.story, null);
  assert.deepEqual(
    second.diagnostics.map((d) => [d.code, d.line]),
    [["L-001", 7]],
  );
  // Front matter YAML errors are the slide compiler's L-001: nothing is added here.
  const broken = "---\nkind: [\n---\n";
  assert.deepEqual(compileStory(broken, []), { story: null, diagnostics: [] });
});

test("shape problems of the envelope are positioned L-001 errors", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  pages: []",
    "  scenes:",
    "    - type: diagram",
    "      id: sc-a",
    "      lens: sideways",
    "      colour: red",
    "  connections:",
    "    - id: cn-a",
    "      from: s-a",
    "      to: sc-a",
    "      meaning: jump",
    "      estimate: -2",
    "  routes:",
    "    - id: rt-a",
    "      default: yes",
    "      stops: [s-a, sc-a]",
    "---",
    "",
    "--- {#s-a}",
    "",
  ].join("\n");
  const { diagnostics } = compileStory(text, parsePresentation(text).slides);
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.line, d.message]),
    [
      ["L-001", 5, "Story: unknown key pages."],
      ["L-001", 7, "Scene sc-a needs ref."],
      ["L-001", 9, "Scene sc-a: lens must be technical or visual."],
      ["L-001", 10, "Scene sc-a: unknown key colour."],
      [
        "L-001",
        15,
        "Connection cn-a: meaning must be continue, explore or goto.",
      ],
      [
        "L-001",
        16,
        "Connection cn-a: estimate must be a number of minutes above 0.",
      ],
      ["L-001", 18, "Route rt-a needs a title."],
      ["L-001", 19, "Route rt-a: default must be true or false."],
      ["L-408", 17, "No route is the default route."],
    ].sort((a, b) => a[1] - b[1]),
  );
  for (const d of diagnostics.filter((d) => d.code === "L-001"))
    assert.equal(d.stage, "structure");
});

test("every scene type of the registry compiles; video is provisional", () => {
  const scene = {
    diagram: "ref: ws/d",
    illustration: "ref: ws/i",
    chart: "ref: ws/c",
    whiteboard: "ref: ws/w",
    "document-excerpt": "ref: ws/doc#section:h-a",
    image: "ref: ws/img",
    demo: "ref: https://example.invalid\n      fallback: A picture",
    video:
      "src: https://example.invalid/v.mp4\n      poster: ws/p\n      start: 3\n      end: 9.5\n      caption: ws/captions",
  };
  const types = STORY_SCENE_TYPES.filter((t) => t !== "slide");
  assert.deepEqual(types, Object.keys(scene));
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  scenes:",
    ...types.map(
      (type, i) =>
        `    - type: ${type}\n      id: sc-${i}\n      ${scene[type]}`,
    ),
    "  routes:",
    `    - id: rt-a\n      title: A\n      default: true\n      stops: [s-a, ${types.map((_, i) => `sc-${i}`).join(", ")}]`,
    "---",
    "",
    "--- {#s-a}",
    "",
  ].join("\n");
  const { story, diagnostics } = compileStory(
    text,
    parsePresentation(text).slides,
  );
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    story.scenes.map((s) => [s.type, s.provisional]),
    [["slide", false], ...types.map((t) => [t, t === "video"])],
  );
  assert.deepEqual(story.scenes.at(-1).entry, {
    src: "https://example.invalid/v.mp4",
    poster: "ws/p",
    start: 3,
    end: 9.5,
    caption: "ws/captions",
  });
});

test("DG-558: a chart scene takes a reference and no beats of its own", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  scenes:",
    "    - type: chart",
    "      id: sc-c",
    "      beats:",
    "        - { id: bt-a, label: One }",
    "  routes:",
    "    - { id: rt-a, title: A, default: true, stops: [sc-c] }",
    "---",
    "",
  ].join("\n");
  const { diagnostics } = compileStory(text, parsePresentation(text).slides);
  const messages = diagnostics.map((d) => d.message);
  assert.ok(
    messages.some((m) => /sc-c needs ref/.test(m)),
    messages.join("; "),
  );
  assert.ok(
    messages.some((m) => /beats/.test(m)),
    messages.join("; "),
  );
});

test("L-402 also covers section members, exit targets and a slide entry without its slide", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  scenes:",
    "    - type: slide",
    "      id: s-gone",
    "      explanation: x",
    "  sections:",
    "    - id: se-a",
    "      scenes: [s-a, sc-none]",
    "    - id: in-a",
    "      link: lib#se-gov",
    "      exits: { done: s-none }",
    "  routes:",
    "    - id: rt-a",
    "      title: A",
    "      default: true",
    "      stops: [se-a, in-a]",
    "---",
    "",
    "--- {#s-a}",
    "",
  ].join("\n");
  const { diagnostics } = storyOf(text);
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.line, d.sectionId ?? null]),
    [
      ["L-402", 7, null],
      ["L-402", 11, "se-a"],
      ["L-402", 14, "in-a"],
    ],
  );
});

test("L-407 needs the source section: an unresolved link is DG-288's and reports nothing here", async () => {
  const text = await read(`${stories}lint/L-407-undeclared-exit.md`);
  const slides = parsePresentation(text).slides;
  assert.deepEqual(compileStory(text, slides).diagnostics, []);
  assert.deepEqual(
    compileStory(text, slides, { resolveSection: () => null }).diagnostics,
    [],
  );
  assert.deepEqual(
    compileStory(text, slides, {
      resolveSection: () => ({ exits: ["done", "later"] }),
    }).diagnostics,
    [],
  );
});

// RS-26 study 2's grammar: a section's details, a connection that ends in an exit, `done` as
// the one completion exit, and no `/` in an id (a deep link splits on it).
test("study 2's reuse fixtures compile clean: details, exit ends and nested instances", async () => {
  const platform = storyOf(await read(`${stories}reuse-platform-section.md`));
  assert.deepEqual(platform.diagnostics, []);
  const [plat, pgov] = platform.story.sections;
  assert.deepEqual(
    [plat.id, plat.scenes, plat.details, plat.exits.map((e) => e.name)],
    [
      "se-plat",
      ["s-p-intro", "in-pgov", "s-p-wrap"],
      ["s-p-live"],
      ["done", "deep"],
    ],
  );
  assert.deepEqual([pgov.kind, pgov.details], ["linked", []]);
  assert.deepEqual(
    platform.story.connections.map((c) => [c.id, c.from, c.to, c.exit]),
    [["cn-plive", "s-p-live", null, "deep"]],
  );
  const host = storyOf(await read(`${stories}reuse-host.md`));
  assert.deepEqual(host.diagnostics, []);
  assert.deepEqual(
    host.story.sections.map((s) => [s.id, s.link]),
    [
      ["in-first", "govlib#se-gov"],
      ["in-plat", "platform#se-plat"],
      ["in-recap", "govlib#se-gov"],
    ],
  );
  assert.equal(STORY_COMPLETION_EXIT, "done");
  for (const library of [
    "reuse-governance-library.md",
    "reuse-platform-section.md",
  ])
    assert.ok(
      storyOf(await read(`${stories}${library}`))
        .story.sections.filter((s) => s.kind === "owned")
        .every((s) => s.exits.some((e) => e.name === STORY_COMPLETION_EXIT)),
      library,
    );
});

test("an exit end must be declared by the from scene's section; to and exit exclude each other", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  sections:",
    "    - id: se-a",
    "      scenes: [s-a]",
    "      details: [s-d, sc-none]",
    "      exits: [done]",
    "  connections:",
    "    - { id: cn-1, from: s-a, exit: complete, meaning: continue }",
    "    - { id: cn-2, from: s-a, exit: done, meaning: continue }",
    "    - { id: cn-3, from: s-b, exit: done, meaning: goto }",
    "    - { id: cn-4, from: s-d, to: s-a, exit: done, meaning: goto }",
    "    - { id: cn-5, from: s-d, exit: done, meaning: explore }",
    "  routes:",
    "    - id: rt-a",
    "      title: A",
    "      default: true",
    "      stops: [se-a, s-b]",
    "---",
    "",
    "--- {#s-a}",
    "--- {#s-b}",
    "--- {#s-d}",
    "",
  ].join("\n");
  const { story, diagnostics } = storyOf(text);
  assert.deepEqual(
    diagnostics.map((d) => [
      d.code,
      d.line,
      d.connectionId ?? null,
      d.sectionId ?? null,
    ]),
    [
      ["L-402", 8, null, "se-a"],
      ["L-407", 11, "cn-1", "se-a"],
      // The second continue from s-a counts though it leaves through an exit.
      ["L-403", 12, "cn-2", null],
      ["L-407", 13, "cn-3", null],
      ["L-001", 14, "cn-4", null],
    ],
  );
  assert.match(
    diagnostics[1].message,
    /exit complete, which se-a does not declare/,
  );
  assert.match(diagnostics[3].message, /s-b is in no section/);
  assert.match(diagnostics[4].message, /takes to or exit, not both/);
  // s-d is reached as a detail of a section on the route: no L-405.
  assert.deepEqual(story.sections[0].details, ["s-d", "sc-none"]);
});

test("an id with a slash is L-401 and says why", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  routes:",
    "    - id: rt-a/b",
    "      title: A",
    "      default: true",
    "      stops: [s-a]",
    "---",
    "",
    "--- {#s-a}",
    "",
  ].join("\n");
  const { diagnostics } = storyOf(text);
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.stage, d.line]),
    [["L-401", "story", 6]],
  );
  assert.match(diagnostics[0].message, /may not contain \//);
});

test("no default route at all is L-408 on the routes line; a longer continue cycle is reported once", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  connections:",
    "    - { id: cn-1, from: s-a, to: s-b, meaning: continue }",
    "    - { id: cn-2, from: s-b, to: s-c, meaning: continue }",
    "    - { id: cn-3, from: s-c, to: s-a, meaning: continue }",
    "  routes:",
    "    - id: rt-a",
    "      title: A",
    "      stops: [s-a]",
    "---",
    "",
    "--- {#s-a}",
    "--- {#s-b}",
    "--- {#s-c}",
    "",
  ].join("\n");
  const { diagnostics } = storyOf(text);
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.line, d.connectionId ?? null]),
    [
      ["L-404", 8, "cn-3"],
      ["L-408", 9, null],
    ],
  );
  assert.match(diagnostics[0].message, /s-a → s-b → s-c → s-a/);
});

test("ids share one namespace with the slides; a duplicate beat id names its scene", () => {
  const text = [
    "---",
    "kind: k",
    "template: t",
    "story:",
    "  scenes:",
    "    - type: diagram",
    "      id: s-a",
    "      ref: ws/d",
    "    - type: diagram",
    "      id: sc-d",
    "      ref: ws/d",
    "      beats:",
    "        - { id: bt-a, label: One }",
    "        - { id: bt-a, label: Two }",
    "  routes:",
    "    - { id: rt-a, title: A, default: true, stops: [s-a, sc-d] }",
    "---",
    "",
    "--- {#s-a}",
    "",
  ].join("\n");
  const { diagnostics, story } = storyOf(text);
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.line, d.sceneId]),
    [
      // The scene whose id is taken has no id, so no route can reach it.
      ["L-405", 6, undefined],
      ["L-401", 7, "s-a"],
      ["L-401", 14, "sc-d"],
    ],
  );
  assert.deepEqual(
    story.scenes.find((s) => s.id === "sc-d").beats.map((b) => b.id),
    ["bt-a", null],
  );
});

test("storySlides reads the parser's slides and the compiler's slide index alike", () => {
  const text = "---\nkind: k\n---\n\n--- {#s-a hidden=true}\n# A\n";
  const [fromParser] = storySlides(parsePresentation(text).slides);
  assert.deepEqual(fromParser, {
    id: "s-a",
    line: 5,
    title: "A",
    hidden: true,
    beats: 1,
  });
  assert.deepEqual(
    storySlides([
      {
        id: "s-a",
        index: 0,
        line: 5,
        title: "A",
        hidden: true,
        beats: 3,
      },
    ]),
    [{ id: "s-a", line: 5, title: "A", hidden: true, beats: 3 }],
  );
  // The compiler's old `steps` (step 1 the opening) is gone (RS-18 contract section 7.6): an
  // entry without beats has the opening only, whatever else it carries.
  assert.deepEqual(
    storySlides([
      { id: "s-a", index: 0, line: 5, title: "A", hidden: true, steps: 3 },
    ]),
    [{ id: "s-a", line: 5, title: "A", hidden: true, beats: 1 }],
  );
});

test("the story modules run in a browser bundle: no Node APIs, only yaml and siblings", async () => {
  for (const name of [
    "story-envelope.mjs",
    "story-diagnostics.mjs",
    "story-ids.mjs",
    // DG-475: the beat figure rule the envelope reads.
    "story-figure.mjs",
  ]) {
    const source = await readFile(
      fileURLToPath(new URL(`../../server/managed/${name}`, import.meta.url)),
      "utf8",
    );
    const imports = [
      ...source.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm),
    ].map((m) => m[1]);
    for (const specifier of imports)
      assert.ok(
        specifier === "yaml" ||
          /^\.\/story-[a-z]+\.mjs$/.test(specifier) ||
          // DG-441: the YAML write bounds the front matter is held to before it is parsed.
          specifier === "./safe-yaml.mjs" ||
          // DG-475: the beat figure rule names the figure model's id (an import-free module).
          (name === "story-figure.mjs" &&
            specifier === "../../src/illustration/figure/model.mjs"),
        `${name} imports ${specifier}`,
      );
    assert.doesNotMatch(
      source,
      /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/,
      name,
    );
  }
});
