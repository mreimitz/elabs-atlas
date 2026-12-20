// DG-327 step 1b: a design draft's page reads its text with the Design area's readers
// (src/design/design-draft.ts), only a design or theme package in Personal is a draft page
// (src/managed/profile/design-draft-place.ts), and that page's bar has no diagram control
// (src/shell/bar-controls.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (await runnerImport(`${root}${path}`, { server: { fs: { strict: false } } }))
    .module;
const draft = await load("src/design/design-draft.ts");
const { barControls } = await load("src/shell/bar-controls.ts");
const { isDesignDraftPage, designDraftKind } = await load(
  "src/managed/profile/design-draft-place.ts",
);

const base = {
  name: "base",
  label: "Atlas",
  version: "1.0.0",
  extends: null,
  values: {},
};
const corporate = {
  name: "corporate",
  label: "Corporate",
  version: "1.0.0",
  extends: "base",
  values: { "brand.accent": { light: "#009845", dark: "#009845" } },
};

test("a theme draft's layer takes the published layer's place, with the text's values", () => {
  const text =
    'theme: corporate\nversion: 1.1.0\nextends: base\nbrand:\n  accent: "#7A3EF0"\n';
  const read = draft.themesWithDraft([base, corporate], text, "My draft");
  assert.ok(read);
  assert.equal(read.themes.length, 2);
  assert.equal(read.layer.name, "corporate");
  // No label in the text: the published one, never the page title.
  assert.equal(read.layer.label, "Corporate");
  assert.deepEqual(read.themes[1].values["brand.accent"], {
    light: "#7A3EF0",
    dark: "#7A3EF0",
  });
  assert.equal(read.themes[0], base);
});

test("a theme never published is added; a text that is no theme reads as nothing", () => {
  const read = draft.themesWithDraft(
    [base],
    "theme: fresh\nlabel: Fresh\n",
    "Untitled",
  );
  assert.equal(read.themes.length, 2);
  assert.equal(read.layer.label, "Fresh");
  assert.equal(draft.themesWithDraft([base], "theme: [", "x"), null);
  assert.equal(draft.themesWithDraft([base], "label: no name\n", "x"), null);
});

test("DG-629: a copied theme compares with its source under the copy's name", () => {
  const source =
    'theme: corporate\nlabel: Corporate\nextends: base\nbrand:\n  accent: "#009845"\n';
  const compared = draft.copiedBaseline([base, corporate], source, "winter");
  assert.ok(compared);
  assert.deepEqual(
    compared.map((layer) => layer.name),
    ["base", "corporate", "winter"],
  );
  assert.deepEqual(compared[2].values["brand.accent"], {
    light: "#009845",
    dark: "#009845",
  });
  // A published layer of the copy's name gives way to the source's.
  const replaced = draft.copiedBaseline(
    [base, { ...corporate, name: "winter" }],
    'theme: other\nbrand:\n  accent: "#123456"\n',
    "winter",
  );
  assert.equal(replaced.length, 2);
  assert.equal(replaced[1].values["brand.accent"].light, "#123456");
  // A source that is no theme marks nothing.
  assert.equal(draft.copiedBaseline([base], "theme: [", "winter"), null);
});

test("DG-629: a copied theme draft's page passes the source text it may read, else nothing", async () => {
  const { readFile } = await import("node:fs/promises");
  const page = await readFile(
    `${root}src/managed/profile/design-draft-page.tsx`,
    "utf8",
  );
  assert.match(page, /copiedFromPublicationId/);
  assert.match(page, /getPublicationSnapshot\(publicationId/);
  // A refused read is silent: no error state, no message.
  assert.match(page, /\(\) => undefined/);
  const editor = await readFile(`${root}src/design/theme-editor.tsx`, "utf8");
  assert.match(
    editor,
    /colourChanges\(ROLES, themes, compared \?\? published, name\)/,
  );
});

test("a story design draft reads its model from its text and keeps the published versions", () => {
  const text = [
    "template: corporate",
    "version: 1.2.0",
    "layouts:",
    "  cover:",
    "    regions:",
    "      title: { type: inline, at: { x: 171, y: 285, w: 889, h: 364 } }",
    "",
  ].join("\n");
  const versions = [{ version: "1.1", status: "published", note: "" }];
  const published = {
    name: "corporate",
    label: "Corporate",
    version: "1.1.0",
    theme: "corporate",
    isDefault: true,
    versions,
    model: { master: [], layouts: [] },
  };
  const read = draft.storyDesignOfDraft([published], text, "Draft title");
  assert.equal(read.name, "corporate");
  assert.equal(read.label, "Corporate");
  assert.equal(read.version, "1.2.0");
  assert.equal(read.theme, "corporate");
  assert.equal(read.isDefault, false);
  assert.equal(read.versions, versions);
  const cover = read.model.layouts.find((layout) => layout.name === "cover");
  assert.deepEqual(cover.regions[0].rect, { x: 171, y: 285, w: 889, h: 364 });
  // Not published yet: no versions, the page title as its label.
  const fresh = draft.storyDesignOfDraft([], text, "Draft title");
  assert.deepEqual(fresh.versions, []);
  assert.equal(fresh.label, "Draft title");
  assert.equal(draft.storyDesignOfDraft([], "layouts: {}\n", "x"), null);
  assert.equal(draft.storyDesignOfDraft([], "template: [", "x"), null);
});

test("a stored slide key draws the editor's slide role; fonts and logos are read", () => {
  const text = [
    "theme: corporate",
    "extends: base",
    "slide:",
    '  surface: "#FAFAFA"',
    '  ink: { light: "#333333" }',
    "fonts:",
    "  display: Inter",
    "logos:",
    "  primary: logo",
    "",
  ].join("\n");
  const { layer } = draft.themesWithDraft([base, corporate], text, "x");
  assert.deepEqual(layer.values["slide.background"], {
    light: "#FAFAFA",
    dark: "#FAFAFA",
  });
  assert.deepEqual(layer.values["slide.body"], {
    light: "#333333",
    dark: undefined,
  });
  assert.equal(layer.values["slide.surface"], undefined);
  assert.deepEqual(layer.fonts, { display: "Inter" });
  assert.deepEqual(layer.logos, { primary: "logo" });
});

test("each editor writes its own splices: no draft splice plug-in point is left", () => {
  // DG-327 steps 2 and 3: theme-edit.mjs and story-design-text.mjs.
  assert.equal("DRAFT_SPLICE" in draft, false);
});

test("only a design or theme package in Personal, shown as itself, is a draft page", () => {
  // DG-328: a document design draft opens on its own page with the document design editor.
  // DG-547: a theme package's draft on the page that lists its designs.
  for (const kind of [
    "theme",
    "story-template",
    "document-design",
    "design-package",
  ]) {
    assert.equal(designDraftKind(kind), true);
    assert.equal(
      isDesignDraftPage({ kind, inPersonal: true, publication: false }),
      true,
    );
    assert.equal(
      isDesignDraftPage({ kind, inPersonal: false, publication: false }),
      false,
      `${kind} in the Design area keeps its page`,
    );
    assert.equal(
      isDesignDraftPage({ kind, inPersonal: true, publication: true }),
      false,
    );
  }
  for (const kind of ["doc", "story", null, undefined])
    assert.equal(
      isDesignDraftPage({ kind, inPersonal: true, publication: false }),
      false,
      String(kind),
    );
});

test("a design draft's bar has no diagram control and no diagram Undo/Redo; other pages keep theirs", () => {
  const none = {
    diagram: false,
    export: false,
    history: false,
    canvasView: false,
    sidePanels: false,
  };
  assert.deepEqual({ ...barControls("theme", true) }, none);
  assert.deepEqual({ ...barControls("story-template", true) }, none);
  const all = {
    diagram: true,
    export: true,
    history: true,
    canvasView: true,
    sidePanels: true,
  };
  assert.deepEqual({ ...barControls("theme") }, all);
  assert.deepEqual({ ...barControls("story-template") }, all);
  assert.deepEqual({ ...barControls("document-design") }, all);
});
