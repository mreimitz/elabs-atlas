// DG-294 P2 (save side): the section instance tree at save and approval. An empty required input
// warns at save (the draft is kept) and is an error at approval; a cycle through a story the
// reader may not read is one fixed sentence that names none of it; the server loads each linked
// source once, never the story being checked, and keeps no text of a restricted one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  compilePresentation,
  compileStorySections,
} from "../../server/managed/story-compile.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";

const sections = fileURLToPath(
  new URL("../../tests/fixtures/stories/sections/", import.meta.url),
);
const read = (name) => readFileSync(`${sections}${name}.md`, "utf8");
const fixtures = (ref) => {
  try {
    return read(ref);
  } catch {
    return null;
  }
};

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
// cycle-a links cycle-b's section, which links cycle-a's back.
const storyA = read("cycle-a").replace("cycle-b#se-b", `ws/${B}#se-b`);
const storyB = read("cycle-b").replace("cycle-a#se-a", `ws/${A}#se-a`);

test("an empty required input warns on a save and is an error on an approval (L-502)", () => {
  const text = read("brief-host");
  const resolver = { self: "brief-host", loadStory: fixtures };
  const found = (purpose) =>
    compilePresentation(text, contract, resolver, { purpose })
      .diagnostics.filter((d) => d.code === "L-502")
      .map((d) => [d.severity, d.message]);
  const message =
    "Section instance in-beta is incomplete: input customer (“Customer name”) is required and empty.";
  assert.deepEqual(found("save"), [["warn", message]]);
  assert.deepEqual(found("approve"), [["error", message]]);
  // The other section findings keep their severity on a save.
  assert.deepEqual(
    compilePresentation(text, contract, resolver, { purpose: "save" })
      .diagnostics.filter((d) => d.code === "L-503")
      .map((d) => d.severity),
    ["error", "error"],
  );
});

test("a cycle through a story the reader cannot read is one fixed sentence naming none of it", () => {
  const restricted = {
    restricted: true,
    sections: { "se-b": [{ id: "in-a", link: "cycle-a#se-a" }] },
  };
  const { diagnostics, instances } = compileStorySections(read("cycle-host"), {
    self: "cycle-host",
    loadStory: (ref) => (ref === "cycle-b" ? restricted : fixtures(ref)),
  });
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.severity, d.message]),
    [
      [
        "L-312",
        "error",
        "Section instance in-a/in-b forms a cycle through a part you cannot read.",
      ],
    ],
  );
  // Nothing below the restricted part is an instance of the reader's tree.
  assert.deepEqual(
    instances.map((i) => i.path),
    ["in-a"],
  );
  assert.ok(diagnostics.every((d) => !d.message.includes("cycle-b")));
});

test("loadStorySections reads each linked source once, never the story itself, and keeps no text of a restricted one", async () => {
  const { loadStorySections, storySectionLoader } =
    await import("../../server/managed/story-embeds.mjs");
  const asked = [];
  const answers = { [B]: { restricted: true, text: storyB } };
  const loaded = await loadStorySections({
    text: storyA,
    self: A,
    lookup: async (id) => {
      asked.push(id);
      return answers[id] ?? null;
    },
  });
  assert.deepEqual(asked, [B]);
  assert.deepEqual(loaded, {
    self: A,
    stories: {
      [B]: {
        restricted: true,
        // DG-613: a route may be linked too, so its linked members are listed under its id.
        sections: {
          "se-b": [{ id: "in-a", link: `ws/${A}#se-a` }],
          "rt-lib": [{ id: "in-a", link: `ws/${A}#se-a` }],
        },
      },
    },
  });
  assert.ok(!JSON.stringify(loaded).includes("Cycle b"));
  const { diagnostics } = compileStorySections(storyA, {
    self: `ws/${A}`,
    loadStory: storySectionLoader(loaded),
  });
  assert.deepEqual(
    diagnostics.map((d) => d.message),
    ["Section instance in-b forms a cycle through a part you cannot read."],
  );
});

test("a readable cycle through another story names its full link path", async () => {
  const { loadStorySections, storySectionLoader } =
    await import("../../server/managed/story-embeds.mjs");
  const loaded = await loadStorySections({
    text: storyA,
    self: A,
    lookup: async (id) => (id === B ? { text: storyB } : null),
  });
  assert.deepEqual(Object.keys(loaded.stories), [B]);
  const { diagnostics } = compileStorySections(storyA, {
    self: `ws/${A}`,
    loadStory: storySectionLoader(loaded),
  });
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "L-312",
        `Section instance in-b/in-a links ws/${A}, which is already on its link path: ws/${A} → ws/${B} → ws/${A}.`,
      ],
    ],
  );
});

test("loadStorySections stops at the lookup limit and at the depth budget", async () => {
  const { loadStorySections } =
    await import("../../server/managed/story-embeds.mjs");
  let asked = 0;
  const loaded = await loadStorySections({
    text: storyA,
    self: null,
    limit: 1,
    lookup: async (id) => {
      asked++;
      return { text: id === B ? storyB : storyA };
    },
  });
  assert.equal(asked, 1);
  assert.deepEqual(Object.keys(loaded.stories), [B]);
});

test("an approval refused for its section tree is 422 validation-failed naming each finding, control characters removed", async () => {
  const { writeError } = await import("../../server/managed/routes/domain.mjs");
  const { publicError } =
    await import("../../server/managed/routes/transport.mjs");
  const answer = publicError(
    writeError(
      Object.assign(new Error("story-sections-refused"), {
        name: "StoreError",
        code: "story-sections-refused",
        diagnostics: [
          {
            stage: "story",
            code: "L-502",
            severity: "error",
            path: "",
            message:
              "Section instance in-beta is incomplete: input customer (“Customer name”) is required and empty.\n",
          },
        ],
      }),
    ),
  );
  assert.equal(answer.status, 422);
  assert.equal(answer.code, "validation-failed");
  assert.equal(
    answer.message,
    "This story cannot be published. Section instance in-beta is incomplete: input customer (“Customer name”) is required and empty.",
  );
});

test("the story tools keep the server's section findings, which their own compile never has", async () => {
  const { fromStoreDiagnostic, sectionFindings } =
    await import("../../server/managed/story-validation.mjs");
  const cycle = {
    stage: "references",
    code: "L-312",
    severity: "error",
    path: "",
    message:
      "Section instance in-b forms a cycle through a part you cannot read.",
  };
  const compilers = { ...cycle, code: "L-301" };
  assert.equal(fromStoreDiagnostic(compilers), null);
  assert.deepEqual(sectionFindings([compilers, cycle]), [
    {
      code: "L-312",
      severity: "error",
      stage: "references",
      slide: null,
      region: null,
      element: null,
      range: null,
      message: cycle.message,
    },
  ]);
});

test("a save keeps a section finding's own sentence and still replaces every other compiler message", async () => {
  const { loadStoryEmbeds, loadStorySections } =
    await import("../../server/managed/story-embeds.mjs");
  const { createContentCompatibility } =
    await import("../../server/managed/content-compatibility.mjs");
  const { inspectionDiagnostics } =
    await import("../../server/managed/source-selection.mjs");
  // The template name is the author's own text: L-001 names it, so its message is replaced.
  const text = storyA.replace("template: corporate", "template: author-brand");
  const inspect = async (answer) => {
    const inspection = await createContentCompatibility({
      loadEngine: () => {
        throw new Error("a story needs no content engine");
      },
    }).inspectContent({
      kind: "story",
      yamlText: text,
      presentationTemplate: {
        manifest: null,
        embeds: await loadStoryEmbeds({
          text,
          self: A,
          lookup: async () => null,
        }),
        sections: await loadStorySections({
          text,
          self: A,
          lookup: async (id) => (id === B ? answer : null),
        }),
      },
    });
    assert.equal(inspection.canPublish, false);
    return inspectionDiagnostics(inspection);
  };
  const readable = await inspect({ text: storyB });
  assert.deepEqual(
    readable.scoped.map((d) => [d.code, d.message]),
    [["L-001", "The selected content failed validation."]],
  );
  assert.ok(readable.scoped.every((d) => !d.message.includes("author-brand")));
  assert.deepEqual(
    readable.own.map((d) => [d.stage, d.code, d.severity, d.message]),
    [
      [
        "references",
        "L-312",
        "error",
        `Section instance in-b/in-a links ws/${A}, which is already on its link path: ws/${A} → ws/${B} → ws/${A}.`,
      ],
    ],
  );
  // Through a part the saver cannot read: the fixed sentence, naming only the instance path
  // the saver's own story holds; nothing of the restricted story (its instance in-a, its
  // section se-b, its scene s-b) is in any diagnostic.
  const restricted = await inspect({ restricted: true, text: storyB });
  assert.deepEqual(
    restricted.own.map((d) => [d.code, d.message]),
    [
      [
        "L-312",
        "Section instance in-b forms a cycle through a part you cannot read.",
      ],
    ],
  );
  const shown = JSON.stringify([...restricted.scoped, ...restricted.own]);
  for (const hidden of ["in-a", "se-b", "s-b", B])
    assert.ok(!shown.includes(hidden), hidden);
});
