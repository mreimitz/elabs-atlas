/**
 * DG-224 (amendment 2026-10-31, S23): the reference picker embeds a story as a section of it or
 * as one of its scenes. (1) A story is a pickable part and offers `section` (the default, which
 * needs no choice: the story's default route) then `scene`; on a slide only `scene`. "As a
 * scene" is never a form. (2) Each form writes a complete directive line the document parser
 * reads back with the same attributes; a scene form is not ready until a scene is chosen.
 * (3) The scene and section ids come from the story's own source, compiled as the server
 * compiles it, and the preview shows the scenes the part will list. (4) With these forms every
 * embed directive the grammar knows is written by some picker form.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  EMBED_DIRECTIVES,
  STORY_PART_DIRECTIVES,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      server: { fs: { strict: false } },
    })
  ).module;
const model = await load("src/managed/reference-picker/model.ts");
const forms = await load("src/managed/reference-picker/story-forms.ts");

const STORY_ID = "00000000-0000-4000-8000-000000000071";
const STORY_PICK = {
  source: "ws",
  documentId: STORY_ID,
  title: "A minimal mixed story",
  kind: "story",
};
const MIXED = readFileSync(
  `${root}tests/fixtures/stories/minimal-mixed.md`,
  "utf8",
);
const PLATFORM = readFileSync(
  `${root}tests/fixtures/stories/reuse-platform-section.md`,
  "utf8",
);

test("a story is listed and offers a section (the default) or a scene; a slide takes a scene", () => {
  const nodes = model.mineTree(
    [],
    [
      {
        id: STORY_ID,
        folderId: "nowhere",
        title: STORY_PICK.title,
        kind: "story",
        visibility: "private",
        ownerId: "me",
        headRevisionId: "r1",
        publicationId: null,
        lineage: null,
        deletedAt: null,
        version: "1",
      },
    ],
  );
  const picks = JSON.stringify(nodes);
  assert.match(picks, new RegExp(STORY_ID), "a story document is pickable");
  assert.deepEqual(model.formsFor(STORY_PICK), ["section", "scene"]);
  assert.deepEqual(model.defaultForm(STORY_PICK), { form: "section" });
  assert.deepEqual(model.formsFor(STORY_PICK, { slide: true }), ["scene"]);
  assert.deepEqual(model.defaultForm(STORY_PICK, { slide: true }), {
    form: "scene",
    scene: "",
  });
  // A diagram is still placed by how it appears, never "as a scene".
  const diagram = { ...STORY_PICK, kind: "diagram" };
  assert.ok(!model.formsFor(diagram).includes("scene"));
  assert.ok(!model.formsFor(diagram, { slide: true }).includes("scene"));
});

test("each story form writes a complete line the parser reads back unchanged", () => {
  const ref = `ws/${STORY_ID}`;
  const cases = [
    [{ form: "section" }, "section", { ref }],
    [
      { form: "section", section: "se-plat" },
      "section",
      { ref, section: "se-plat" },
    ],
    [{ form: "scene", scene: "sc-arch" }, "scene", { ref, scene: "sc-arch" }],
  ];
  for (const [form, name, attributes] of cases) {
    const spec = model.directiveFor(STORY_PICK, form);
    assert.deepEqual(spec, { name, attributes }, JSON.stringify(form));
    const line = model.directiveLine(spec);
    const parsed = parseDocumentBody(`Before.\n\n${line}\n\nAfter.\n`);
    assert.deepEqual(
      parsed.diagnostics.filter((d) => d.severity === "error"),
      [],
      line,
    );
    assert.equal(parsed.directives.length, 1, line);
    assert.equal(parsed.directives[0].name, name, line);
    assert.equal(parsed.directives[0].container, false, line);
    assert.deepEqual(parsed.directives[0].attributes, attributes, line);
  }
  // The `@` menu inserts the default form: the whole story's default route.
  assert.equal(
    model.directiveLine(
      model.directiveFor(STORY_PICK, model.defaultForm(STORY_PICK)),
    ),
    `::section{ref="${ref}"}`,
  );
});

test("a scene form is ready only once a scene is chosen", () => {
  const { formReady } = model;
  assert.equal(formReady({ form: "scene", scene: "" }), false);
  assert.equal(formReady({ form: "scene", scene: "sc-arch" }), true);
  assert.equal(formReady({ form: "section" }), true);
  assert.equal(formReady({ form: "element", node: "" }), false);
});

test("the scenes and sections offered are the story's own, and the preview lists the part's scenes", () => {
  const mixed = forms.storyOutline(MIXED);
  assert.deepEqual(
    mixed.scenes.map((s) => [s.id, s.type]),
    [
      ["s-open", "slide"],
      ["s-end", "slide"],
      ["sc-arch", "diagram"],
      ["sc-demo", "demo"],
      ["sc-detail", "image"],
    ],
  );
  assert.equal(mixed.scenes[2].title, "The architecture");
  assert.deepEqual(mixed.sections, []);
  assert.deepEqual(mixed.route, ["s-open", "sc-arch", "sc-demo", "s-end"]);

  const part = { documentId: STORY_ID, revisionId: "r1" };
  const one = forms.previewScenes(
    mixed,
    { form: "scene", scene: "sc-arch" },
    part,
  );
  assert.deepEqual(
    one.map((s) => [s.id, s.status, s.type, s.title]),
    [["sc-arch", "ok", "diagram", "The architecture"]],
  );
  assert.deepEqual(
    forms.previewScenes(mixed, { form: "scene", scene: "" }, part),
    [],
  );
  assert.deepEqual(
    forms.previewScenes(mixed, { form: "section" }, part).map((s) => s.id),
    ["s-open", "sc-arch", "sc-demo", "s-end"],
  );

  const platform = forms.storyOutline(PLATFORM);
  const plat = platform.sections.find((s) => s.id === "se-plat");
  assert.equal(plat.title, "Platform essentials");
  // The shared section's instance stays a member; its scenes live in another story.
  assert.deepEqual(plat.scenes, ["s-p-intro", "in-pgov", "s-p-wrap"]);
  assert.deepEqual(
    forms
      .previewScenes(platform, { form: "section", section: "se-plat" }, part)
      .map((s) => s.id),
    ["s-p-intro", "s-p-wrap"],
  );
  // Text that is no story offers nothing and throws nothing.
  assert.deepEqual(forms.storyOutline("not: [a story"), {
    scenes: [],
    sections: [],
    route: [],
  });
  assert.deepEqual(forms.storyOutline(undefined).scenes, []);
});

test("with the story forms, every embed directive the grammar knows has a picker form", () => {
  for (const name of STORY_PART_DIRECTIVES)
    assert.ok(EMBED_DIRECTIVES.includes(name), name);
  const written = new Set(
    [{ form: "section" }, { form: "scene", scene: "s-open" }].map(
      (form) => model.directiveFor(STORY_PICK, form).name,
    ),
  );
  assert.deepEqual([...written].sort(), [...STORY_PART_DIRECTIVES].sort());
});

test("the @ menu inserts a story whole, under its own group", async () => {
  const mention = await load("src/managed/reference-picker/mention.ts");
  assert.equal(mention.MENTION_GROUPS.story, "Stories");
  assert.deepEqual(mention.mentionDirective(STORY_PICK), {
    name: "section",
    attributes: { ref: `ws/${STORY_ID}` },
  });
  const item = mention.mentionSuggestion(
    STORY_PICK,
    mention.MENTION_GROUPS.story,
  );
  assert.equal(item.subtext, "Story");
});
