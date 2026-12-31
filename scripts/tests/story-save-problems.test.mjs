// A refused story save says what is wrong and on which slide, in plain words, on the same 422
// `validation-failed` as before. A reference finding keeps a fixed sentence (it must not tell a
// part that does not exist from one the saver may not read). The client shows those words and
// never tells a story author to fix a front matter that is not the problem.
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import {
  isUnfinishedFinding,
  storyRefusalMessage,
  plainFinding,
  storySaveProblems,
  unfinishedRefusal,
  unfinishedScenes,
  unfinishedSentence,
  unfinishedSlides,
} from "../../server/managed/story-save-problems.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const editing = await load("src/managed/editing/managed-editing.ts");
const status = await load("src/managed/editing/save-status.tsx");
const labels = await load("src/managed/document-labels.ts");
const { ManagedApiError } = await load("src/managed/client.ts");

const FRONT =
  "---\nkind: customer-pitch\ntemplate: corporate\ntitle: A pitch\ncustomer: Acme\n---\n";
const OK = "--- {#s-one layout=title-content}\n# First slide\n\nBody\n";
const EMPTY = "--- {#s-new layout=title-content}\n# New slide\n";

/** What `inspect` keeps of a compile, as content-compatibility.mjs builds it. */
function inspectionOf(text) {
  const { diagnostics } = compilePresentation(text, contract, null, {
    purpose: "save",
  });
  const lines = text.split("\n");
  const offset = (line) =>
    lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0);
  return {
    yamlText: text,
    issues: diagnostics.map((d) => ({
      stage: d.stage,
      code: d.code,
      severity: d.severity,
      path: "",
      message: d.message,
      ...(d.range
        ? { range: [offset(d.range.line), offset(d.range.line) + 1] }
        : {}),
    })),
    sectionIssues: [],
  };
}

test("an empty required region does not refuse a save: it is a warning, an error only at approval", () => {
  const text = FRONT + OK + EMPTY;
  const save = compilePresentation(text, contract, null, { purpose: "save" });
  const approve = compilePresentation(text, contract, null, {
    purpose: "approve",
  });
  const required = (list) =>
    list.filter((d) => d.code === "L-003").map((d) => [d.severity, d.slide]);
  assert.deepEqual(required(save.diagnostics), [["warn", "s-new"]]);
  assert.deepEqual(required(approve.diagnostics), [["error", "s-new"]]);
  assert.deepEqual(storySaveProblems(inspectionOf(text)), []);
  // Every other L-003 still refuses a save.
  const orphan =
    FRONT +
    OK +
    "--- {#s-odd layout=title-content}\n# Odd\n\nBody\n\n::slot{name=nowhere}\ntext\n::\n";
  assert.ok(
    compilePresentation(orphan, contract, null, {
      purpose: "save",
    }).diagnostics.some((d) => d.code === "L-003" && d.severity === "error"),
  );
});

test("the unfinished slide is named by its place and title, and the stored finding refuses an approval", () => {
  const text = FRONT + OK + EMPTY;
  const start = text.indexOf("--- {#s-new");
  const sentence = unfinishedSentence(text, {
    message: "Region call-to-action of layout title-content is required.",
    range: [start, start + 1],
  });
  assert.equal(
    sentence,
    "Stop 2, “New slide”: the call to action area is empty.",
  );
  assert.equal(
    unfinishedSentence(text, { message: "Something else." }),
    "A stop: a required area is empty.",
  );
  const finding = {
    code: "L-003",
    severity: "warning",
    stage: "structure",
    message: sentence,
    range: [start, start + 1],
  };
  assert.deepEqual(unfinishedSlides({ diagnostics: [finding, finding] }), [
    sentence,
  ]);
  assert.deepEqual(
    [...unfinishedScenes({ text, diagnostics: [finding] })],
    [["s-new", [sentence]]],
  );
  // The other L-003 findings, and errors, are not a slide that saved unfinished.
  for (const other of [
    { ...finding, severity: "error" },
    { ...finding, code: "L-004" },
  ])
    assert.equal(unfinishedRefusal({ diagnostics: [other] }), null);
  const refusal = unfinishedRefusal({ diagnostics: [finding] });
  const answer = writeError(refusal);
  assert.equal(answer.status, 422);
  assert.equal(answer.code, "validation-failed");
  assert.equal(answer.message, `This story cannot be published. ${sentence}`);
});

test("a template that makes a region required still reports the slide to its author", () => {
  assert.equal(isUnfinishedFinding({ code: "L-003", severity: "warn" }), true);
  assert.equal(
    isUnfinishedFinding({ code: "L-003", severity: "warning" }),
    true,
  );
  assert.equal(
    isUnfinishedFinding({ code: "L-003", severity: "error" }),
    false,
  );
  assert.equal(isUnfinishedFinding(null), false);
});

test("a problem in the front matter names no slide", () => {
  const text = FRONT.replace("customer-pitch", "pitch-deck") + OK;
  const problems = storySaveProblems(inspectionOf(text)).map((p) => p.message);
  assert.ok(
    problems.includes("Kind pitch-deck does not exist."),
    problems.join(),
  );
  assert.ok(problems.every((p) => !p.startsWith("Stop")));
});

test("a reference finding keeps a fixed sentence and names no reference", () => {
  const [problem] = storySaveProblems({
    yamlText: FRONT + OK,
    issues: [
      {
        stage: "references",
        code: "L-301",
        severity: "error",
        message: "ws/secret has no publication, only a draft.",
        range: [FRONT.length + 2, FRONT.length + 3],
      },
    ],
  });
  assert.deepEqual(problem, {
    message:
      "Stop 1, “First slide”: it shows something that does not exist or cannot be read.",
    sceneId: "s-one",
    line: problem.line,
  });
  assert.ok(problem.line >= 1);
});

test("warnings do not count, an unlisted section finding keeps its message, control characters go", () => {
  assert.deepEqual(
    storySaveProblems({
      yamlText: FRONT + OK,
      issues: [{ stage: "brand", severity: "warning", message: "Crowded." }],
    }),
    [],
  );
  assert.deepEqual(
    storySaveProblems({
      yamlText: FRONT + OK,
      issues: [],
      sectionIssues: [
        {
          code: "L-501",
          severity: "error",
          message: "Section se-a\nis split.",
        },
      ],
    }),
    [{ message: "Section se-a is split.", sceneId: "se-a", line: null }],
  );
});

test("the 422 stays validation-failed and grows the sentences; other kinds read as before", () => {
  const refusal = (storyProblems) => {
    const error = new Error("invalid-content");
    error.name = "StoreError";
    error.code = "invalid-content";
    if (storyProblems) error.storyProblems = storyProblems;
    return writeError(error);
  };
  const plain = refusal();
  assert.equal(plain.status, 422);
  assert.equal(plain.code, "validation-failed");
  assert.equal(plain.message, "Content failed validation.");
  const named = refusal([
    {
      message: "Stop 2, “New”: the content area is empty.",
      sceneId: "s-new",
      line: 3,
    },
  ]);
  assert.equal(named.status, 422);
  assert.equal(named.code, "validation-failed");
  assert.equal(
    named.message,
    "Content failed validation: Stop 2, “New”: the content area is empty.",
  );
  assert.deepEqual(named.problems, [
    {
      message: "Stop 2, “New”: the content area is empty.",
      sceneId: "s-new",
      line: 3,
    },
  ]);
  assert.deepEqual(plain.problems, []);
  const said = (message) => ({ message, sceneId: null, line: null });
  assert.equal(
    storyRefusalMessage(["A.", "B.", "C.", "D."].map(said)),
    "Content failed validation: A. B. C. And 1 more problem; the first ones may hide them.",
  );
  // DG-557: one problem at several lines is said once, and each line answered.
  const at = (message, line) => ({ message, sceneId: null, line });
  const twice = writeError(
    Object.assign(new Error(), {
      name: "StoreError",
      code: "invalid-content",
      storyProblems: [at("A.", 3), at("A.", 7)],
    }),
  );
  assert.equal(twice.message, "Content failed validation: A.");
  assert.deepEqual(twice.problems, [at("A.", 3), at("A.", 7)]);
  // The rest is counted by its sentences too.
  assert.equal(
    storyRefusalMessage(["A.", "A.", "B.", "C.", "D.", "D.", "E."].map(said)),
    "Content failed validation: A. B. C. And 2 more problems; the first ones may hide them.",
  );
});

test("the client shows the server's reason, and never the front matter sentence for a story", () => {
  const reason = editing.refusedStoryReason(
    "Content failed validation: Stop 2, “New slide”: the content area is empty.",
  );
  assert.match(reason, /^Stop 2, “New slide”/);
  assert.equal(editing.refusedStoryReason("Content failed validation."), null);
  assert.doesNotMatch(editing.editingLabels("story").refused, /front matter/);
  assert.doesNotMatch(status.saveLabels("story").invalidNote, /front matter/);
  assert.doesNotMatch(
    labels.documentLabels("story").leaveDescription,
    /front matter/,
  );
  assert.match(
    labels.documentLabels("story").blockedDetail("x"),
    /open this story/,
  );
  // A document's words stay.
  assert.match(editing.editingLabels("doc").refused, /front matter/);
  assert.ok(ManagedApiError);
});

// F4, F5: the map's number, led by the title; without a title the slide's own text, then its
// layout's name, never its id or a position number.
test("a slide is named as the map names it, and an untitled one by its text, then its layout", () => {
  const start = (text, id) => text.indexOf(`--- {#${id}`);
  const say = (text, id) =>
    unfinishedSentence(text, {
      message: "Region content of layout x is required.",
      range: [start(text, id), start(text, id) + 1],
    });
  const pitch =
    FRONT +
    OK +
    "--- {#s-text layout=title-content}\n\nOur **numbers** go up\n" +
    "--- {#s-bare layout=title-content}\n";
  assert.equal(
    say(pitch, "s-one"),
    "Stop 1, “First slide”: the content area is empty.",
  );
  assert.equal(
    say(pitch, "s-text"),
    "Stop 2, “Our numbers go up”: the content area is empty.",
  );
  assert.equal(
    say(pitch, "s-bare"),
    "Stop 3, “Title content”: the content area is empty.",
  );
  // A slide off the default route has no stop on the map: its name alone.
  const routed =
    FRONT +
    OK +
    "--- {#s-off layout=title-content}\n# Aside\n" +
    "---\nstory:\n";
  assert.doesNotMatch(say(routed, "s-off"), /s-off/);
});

// F8, F9: one plain-word function for what the compiler said, and the compiler keeps its words.
test("every compiler sentence about a slide or section reads in plain words", () => {
  const text = FRONT + OK;
  const cases = [
    [
      "Region content has 900 characters; the budget is 400.",
      "The content text is 900 characters long; this layout allows 400.",
    ],
    [
      "Region title has 90 characters, over 90 % of its budget of 95.",
      "The title is 90 characters long; this layout allows 95.",
    ],
    [
      "A line of content has 90 characters; the budget is 60.",
      "A line of the content area is 90 characters long; this layout allows 60.",
    ],
    [
      "Region cards has 9 items; at most 4.",
      "The cards area has 9 items; this layout allows 4.",
    ],
    [
      "Region cards has 1 items; at least 2.",
      "The cards area has 1 items; this layout needs at least 2.",
    ],
    [
      "Region media is not positionable; a :::box cannot sit in it.",
      "The media area cannot hold a placed box.",
    ],
    [
      "The slide has 9 stats; at most 4.",
      "It has 9 stats; this layout allows 4.",
    ],
    [
      "::story step=9 names story step 9; the story has 1 step.",
      "It shows step 9 of a story that has 1 step.",
    ],
  ];
  for (const [message, plainly] of cases)
    assert.equal(plainFinding({ code: "L-402", message }, text), plainly);
  // A sentence not listed is said as the compiler says it.
  assert.equal(
    plainFinding({ code: "L-001", message: "Kind x does not exist." }, text),
    "Kind x does not exist.",
  );
});

test("a shared section's empty required input counts as unfinished, under the section's id (F9)", () => {
  const text = [
    "---",
    "kind: customer-pitch",
    "title: T",
    "story:",
    "  sections:",
    '    - title: "Acme brief"',
    "      id: se-a",
    "      scenes: [s-a]",
    "      exits: [done]",
    "  routes:",
    "    - id: main",
    "      default: true",
    "      stops: [se-a]",
    "---",
    "--- {#s-a}",
    "# One",
  ].join("\n");
  const found = unfinishedScenes({
    text,
    diagnostics: [
      {
        code: "L-502",
        severity: "warning",
        message:
          "Section instance se-a is incomplete: input logo is required and empty.",
      },
    ],
  });
  assert.deepEqual([...found.keys()], ["se-a"]);
  assert.deepEqual(found.get("se-a"), ["“Acme brief” needs a value for Logo."]);
});

test("a section finding says the section by its title, never its id or path", () => {
  const text =
    "---\nkind: customer-pitch\ntemplate: corporate\ntitle: A pitch\ncustomer: Acme\n" +
    "story:\n  sections:\n    - id: se-a\n      title: Pricing part\n      link: ws/x#s\n---\n" +
    OK;
  const cases = [
    [
      "Section instance se-a is incomplete: input logo is required and empty.",
      /needs a value for Logo\.$/,
    ],
    [
      "Section instance se-a: input logo must be text.",
      /needs text for Logo\.$/,
    ],
    [
      "Section instance se-a links ws/x#s, which is already on its link path: a → b.",
      /links back to itself through another shared section\.$/,
    ],
    [
      "Section instance se-a forms a cycle through a part you cannot read.",
      /links back to itself through a part you cannot read\.$/,
    ],
    [
      "Section instance se-a is nested 5 levels deep; shared sections nest at most 3 levels.",
      /is nested too deep; shared sections nest at most 3 levels\.$/,
    ],
  ];
  for (const [message, reads] of cases) {
    const said = plainFinding({ code: "L-502", message }, text);
    assert.match(said, reads);
    assert.doesNotMatch(said, /se-a|ws\/x/);
  }
});
