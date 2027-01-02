/**
 * DG-SLOW: a story must not overflow the compiler or bury it in findings.
 *
 * - Containers nested too deep are an ordinary finding with their line.
 * - At most 1,000 findings are listed, in text order, and one says there are more.
 * - The limit is on what is listed: what refuses a save or an approval still does.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-compile-limits.test.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import { storyText } from "./helpers/story-colour-cases.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import {
  MORE_FINDINGS,
  compilePresentation,
  presentationReferences,
} from "../../server/managed/story-compile.mjs";
import { sceneLinksOf } from "../../server/managed/story-links.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import {
  createSourceSelection,
  inspectionDiagnostics,
  storedFindings,
} from "../../server/managed/source-selection.mjs";
import { storySaveProblems } from "../../server/managed/story-save-problems.mjs";

const compile = (text, options, resolver = null) =>
  compilePresentation(text, contract, resolver, options);

/** `depth` containers, each in the one before (a name again closes it, so two in turn). */
const nested = (depth) =>
  storyText(
    [
      ...Array.from({ length: depth }, (_, i) =>
        i % 2 ? ":::card" : ":::box",
      ),
      "words",
      ...Array.from({ length: depth }, () => ":::"),
    ].join("\n"),
  );
const deepFindings = (text) =>
  compile(text).diagnostics.filter((d) => /nest at most/.test(d.message));

test("what a block past the deepest level hides stays hidden", () => {
  const outer = Array.from({ length: 64 }, (_, i) =>
    i % 2 ? ":::card" : ":::box",
  );
  for (const name of ["internal", "guidance"]) {
    const text = storyText(
      [...outer, `:::${name}`, "secret", ...Array(65).fill(":::")].join("\n"),
    );
    const holders = [];
    const walk = (nodes, names) => {
      for (const node of nodes ?? []) {
        if (node.lines?.some((line) => line.text === "secret"))
          holders.push(names);
        walk(node.children, [...names, node.name]);
      }
    };
    for (const region of parsePresentation(text).slides[0].regions)
      walk(region.nodes, []);
    assert.deepEqual(
      holders.map((names) => names.includes(name)),
      [true],
    );
    assert.equal(deepFindings(text).length, 1);
  }
});

test("in any nesting past the deepest level each line stays as hidden as it is written", () => {
  let seed = 20270110;
  const below = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 16) % n;
  };
  const NAMES = ["box", "card", "internal", "guidance", "incremental"];
  const hiddenBy = (names) =>
    ["internal", "guidance"].filter((name) => names.includes(name)).join();
  for (let round = 0; round < 400; round++) {
    const lines = [];
    const written = {};
    // The rule as the format states it: `:::` closes the innermost, and so does its own name.
    const open = [];
    const start = (name) => {
      if (open.at(-1) === name) open.pop();
      open.push(name);
      lines.push(`:::${name}`);
    };
    const word = () => {
      const text = `word-${lines.length}`;
      written[text] = hiddenBy(open);
      lines.push("", text, "");
    };
    const ground = below(3) ? ["box", "card"] : NAMES;
    while (open.length < 62) start(ground[below(ground.length)]);
    for (let step = 0; step < 60; step++) {
      const kind = below(5);
      if (kind < 2) start(NAMES[below(NAMES.length)]);
      else if (kind === 2) word();
      else if (open.length) {
        open.pop();
        lines.push(":::");
      }
    }
    while (open.length) {
      word();
      open.pop();
      lines.push(":::");
    }
    word();
    const read = {};
    const walk = (nodes, names) => {
      for (const node of nodes ?? []) {
        for (const { text } of node.lines ?? [])
          if (text.startsWith("word-")) read[text] = hiddenBy(names);
        walk(node.children, [...names, node.name]);
      }
    };
    const [slide] = parsePresentation(storyText(lines.join("\n"))).slides;
    for (const region of slide.regions) walk(region.nodes, []);
    for (const [text, hidden] of Object.entries(written))
      assert.equal(read[text], hidden, `round ${round}, ${text}`);
  }
});

test("containers nested too deep are a finding at their line, not an overflow", () => {
  const text = nested(20000);
  const found = deepFindings(text);
  assert.deepEqual(
    found.map((d) => [d.code, d.severity, d.slide]),
    [["L-006", "error", "s-a"]],
  );
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.startsWith(":::")) + 1;
  assert.equal(found[0].range.line, first + 64);
  // What else reads the tree.
  presentationReferences(text);
  sceneLinksOf(parsePresentation(text).slides);
  JSON.stringify(compile(text).tree);
});

test("64 levels are as deep as a story may nest", () => {
  assert.equal(deepFindings(nested(64)).length, 0);
  assert.equal(deepFindings(nested(65)).length, 1);
});

test("a slide of very many paragraphs compiles without an overflow", () => {
  const { tree } = compile(storyText("x\n\n".repeat(200000)));
  assert.equal(tree.type, "presentation");
});

/** `count` lines with a colour written directly, one error each. */
const colours = (count) =>
  Array.from({ length: count }, () => '<font color="#f00">a</font>').join("\n");
const isMore = (d) => MORE_FINDINGS.test(d.message);

test("1,000 findings are listed in text order, and one says there are more", () => {
  const { diagnostics } = compile(storyText(colours(1200)));
  assert.equal(diagnostics.length, 1001);
  assert.deepEqual(diagnostics.filter(isMore), [diagnostics.at(-1)]);
  assert.deepEqual(
    [diagnostics.at(-1).code, diagnostics.at(-1).severity],
    ["", "warn"],
  );
  assert.match(diagnostics.at(-1).message, /^There are 200 more findings/);
  const lines = diagnostics.slice(0, -1).map((d) => d.range.line);
  assert.deepEqual(
    lines,
    [...lines].sort((a, b) => a - b),
  );
  assert.equal(compile(storyText(colours(1000))).diagnostics.length, 1000);
});

const DOCUMENT = "00000000-0000-4000-8000-00000000000a";
const MISSING = "ws/00000000-0000-4000-8000-00000000000b";
/** `count` embeds of a diagram that does not exist: each a warning on a save. */
const missing = (count) =>
  Array.from({ length: count }, () => `::diagram{ref=${MISSING}}`).join("\n");

test("an error after 1,000 warnings still refuses a save", async () => {
  const text = storyText(`${missing(1200)}\n\n<script>x</script>`);
  const inspection = await createContentCompatibility({
    loadEngine: async () => ({ ICON_NAMES: new Set() }),
  }).inspectContent({
    kind: "story",
    yamlText: text,
    presentationTemplate: {
      manifest: parseTemplate(readFileSync(sampleDesignFile(), "utf8"))
        .manifest,
      embeds: { self: DOCUMENT, targets: {} },
    },
  });
  assert.equal(inspection.ok, false);
  assert.ok(
    inspection.issues.some((d) => d.code === "L-101" && d.severity === "error"),
  );
  assert.ok(
    storySaveProblems(inspection).some((p) => /HTML|script/i.test(p.message)),
  );
  // The stored revision says in words that there are more; the finding has no code.
  const more = inspectionDiagnostics(inspection).scoped.find(isMore);
  assert.equal(more.severity, "warning");
  assert.equal("code" in more, false);
});

// The step every save goes through, with the real compiler; only what it read before is given.
const savedStory = async (yamlText, referenceDiagnostics = []) => {
  const selector = createSourceSelection({
    context: { settings: { tenantId: randomUUID() } },
    contentCompatibility: createContentCompatibility({
      loadEngine: async () => ({ ICON_NAMES: new Set() }),
    }),
    catalogCompatibility: {},
  });
  const captured = {
    dependencies: [],
    manifest: { version: 2 },
    inputs: [],
    sources: [],
    requestedReferences: [],
    namespace: { slots: [] },
    selectedSources: [],
    documentIds: [],
    candidate: null,
    referenceDiagnostics,
    presentationTemplate: {
      query: {},
      defaulted: false,
      folderId: null,
      publicationId: null,
      package: null,
      manifest: parseTemplate(readFileSync(sampleDesignFile(), "utf8"))
        .manifest,
      embeds: { self: DOCUMENT, targets: {} },
    },
  };
  return selector.get(
    await selector.inspect(captured, {
      kind: "story",
      yamlText,
      schemaVersion: "1",
    }),
  );
};

test("a story with more than 1,000 findings is saved with a list a revision can hold", async () => {
  const own = (n) => ({
    severity: n === 99 ? "error" : "warning",
    stage: "references",
    message: `Reference ${n}.`,
  });
  const at = await savedStory(storyText(missing(1000)));
  assert.equal(at.diagnostics.length, 1000);
  assert.equal(at.diagnostics.some(isMore), false);

  const past = await savedStory(storyText(missing(1200)));
  assert.equal(past.valid, true);
  assert.equal(past.diagnostics.length, 1000);
  assert.deepEqual(past.diagnostics.filter(isMore), [past.diagnostics.at(-1)]);
  assert.match(past.diagnostics.at(-1).message, /^There are 201 more findings/);

  // The save's own findings come after the compiler's: an error among them stays listed.
  const refused = await savedStory(
    storyText(missing(1200)),
    Array.from({ length: 100 }, (_, n) => own(n)),
  );
  assert.equal(refused.valid, false);
  assert.equal(refused.diagnostics.length, 1000);
  assert.ok(refused.diagnostics.some((d) => d.message === "Reference 99."));
  assert.match(
    refused.diagnostics.at(-1).message,
    /^There are 301 more findings/,
  );
});

test("each section with an empty input stays in the stored list", () => {
  const warning = (code) => ({
    code,
    severity: "warning",
    stage: "references",
    message: "Fixed words.",
  });
  const sections = Array.from({ length: 5 }, () => warning("L-502"));
  const found = [
    ...Array.from({ length: 1200 }, () => warning("L-301")),
    ...sections,
  ];
  const list = storedFindings(found);
  assert.equal(list.length, 1000);
  assert.deepEqual(
    list.filter((d) => d.code === "L-502"),
    sections,
  );
});

test("a waiting screen's findings are counted once, and one left out is said as one", () => {
  const screen = (count) =>
    storyText("Body").replace(
      "---\n\n",
      `waitingScreen:\n  source: |\n${colours(count).replace(/^/gm, "    ")}\n---\n\n`,
    );
  // The story itself has a finding of its own here.
  const all = compile(screen(1200), { everyFinding: true }).diagnostics;
  assert.equal(all.length, 1201);
  const many = compile(screen(1200)).diagnostics;
  assert.deepEqual(many.filter(isMore), [many.at(-1)]);
  assert.match(many.at(-1).message, /^There are 201 more findings than are /);
  assert.equal(
    compile(screen(1000)).diagnostics.at(-1).message,
    "There is 1 more finding than is listed here. Correct these and check again.",
  );
});

test("an approval is refused for what stands after 1,000 findings", () => {
  const resolver = { self: `ws/${DOCUMENT}`, resolve: () => null };
  const { diagnostics } = compile(
    storyText(`${colours(1200)}\n\n::diagram{ref=${MISSING}}`),
    { purpose: "approve" },
    resolver,
  );
  assert.ok(
    diagnostics.some((d) => d.code === "L-301" && d.severity === "error"),
  );
  assert.equal(diagnostics.length, 1001);
});

test("each unfinished slide stays listed, so it cannot be published", () => {
  const empty = ["s-b", "s-c"].map((id) => `---{#${id}}\n`).join("\n");
  const { diagnostics } = compile(`${storyText(colours(1200))}\n${empty}`, {
    purpose: "save",
  });
  const unfinished = diagnostics.filter(
    (d) => d.code === "L-003" && d.severity === "warn",
  );
  assert.deepEqual(
    [...new Set(unfinished.map((d) => d.slide))],
    ["s-b", "s-c"],
  );
});

test("each unfinished area of a slide stays listed after 1,000 findings", () => {
  const empty = (more = "Body") =>
    compile(`${storyText(more)}\n\n--- {#s-b layout=quote}\n`, {
      purpose: "save",
    }).diagnostics.filter((d) => d.code === "L-003" && d.severity === "warn");
  const areas = empty().map((d) => d.region);
  assert.ok(areas.length > 1, areas.join());
  assert.deepEqual(
    empty(colours(1200)).map((d) => d.region),
    areas,
  );
});

test("every finding is listed for a caller that asks for all of them", () => {
  const { diagnostics } = compile(storyText(colours(1200)), {
    everyFinding: true,
  });
  assert.equal(diagnostics.length, 1200);
});
