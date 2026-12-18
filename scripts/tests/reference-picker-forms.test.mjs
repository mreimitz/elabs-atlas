/**
 * DG-160 close-out. (1) The picker reads only what the app already reads (since the owner
 * report 2026-11-06 the side bar's navigation state, the catalog read, and the search,
 * `GET /api/v1/search`), and filters nothing for permission: whatever a read returns that is an
 * embeddable kind is listed, whoever owns it, whatever its visibility or edit right. (2) Every
 * embed directive the grammar knows has a form, and every form writes a complete directive line
 * that the document parser reads back with the same attributes; leaving out the default lens
 * and an empty caption writes what the grammar reads as the default anyway. The visual editor's
 * Insert writes each line byte for byte, a quote in a caption included (the Source
 * Insert writes `directiveLine` itself).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import {
  EMBED_DIRECTIVES,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}src/managed/reference-picker/model.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const tree = (
  await runnerImport(`${root}src/managed/reference-picker/picker-tree.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const MINE = uuid(41);
const LOCKED = uuid(42);
const DRAFT = uuid(43);
const THEIRS = uuid(44);
const COMPONENT = uuid(45);
const PICTURE = uuid(46);
const RESTRICTED = uuid(51);

const listed = (id, title, kind, extra = {}) => ({
  id,
  folderId: RESTRICTED,
  title,
  kind,
  visibility: "shared",
  ownerId: "someone-else",
  headRevisionId: uuid(60),
  publicationId: null,
  lineage: null,
  deletedAt: null,
  version: "1",
  ...extra,
});

/** A client that records every method called on it and answers each list once. */
function recordingClient() {
  const calls = [];
  const answers = {
    listFolders: () => [
      {
        id: RESTRICTED,
        parentId: null,
        name: "Restricted deal",
        accessMode: "restricted",
        ownerIds: ["someone-else"],
        policyRevision: "3",
      },
    ],
    listDocuments: (o) =>
      o.view === "shared-drafts"
        ? [listed(DRAFT, "Shared draft", "diagram", { canEdit: false })]
        : [
            listed(MINE, "Private diagram", "diagram", {
              visibility: "private",
              ownerId: "me",
            }),
            listed(LOCKED, "Read-only notes", "doc", { canEdit: false }),
            listed(PICTURE, "A picture", "image"),
          ],
    listLibrary: () => [
      {
        id: THEIRS,
        title: "Their published diagram",
        kind: "diagram",
        publicationId: uuid(61),
        owner: { id: "other", displayName: "Other Owner" },
      },
      {
        id: COMPONENT,
        title: "Their component",
        kind: "component",
        publicationId: uuid(62),
        owner: { id: "other", displayName: "Other Owner" },
      },
    ],
    searchDocuments: () => [
      {
        id: THEIRS,
        title: "Their published diagram",
        kind: "diagram",
        folderId: null,
        source: "head",
        titleMatch: true,
      },
      {
        id: PICTURE,
        title: "A picture",
        kind: "image",
        folderId: RESTRICTED,
        source: "head",
        titleMatch: true,
      },
    ],
  };
  const client = new Proxy(
    {},
    {
      get(_target, name) {
        if (typeof name !== "string" || name === "then") return undefined;
        return async (options = {}) => {
          calls.push(
            name === "listDocuments" ? `${name}:${options.view}` : name,
          );
          const answer = answers[name];
          if (!answer) throw new Error(`unexpected read: ${name}`);
          return { items: answer(options), nextCursor: null };
        };
      },
    },
  );
  let catalogReads = 0;
  return {
    calls,
    catalogReads: () => catalogReads,
    reads: {
      client,
      catalog: async () => {
        catalogReads++;
        return [
          {
            ref: "catalog/aws/lambda",
            name: "aws/lambda",
            title: "AWS Lambda",
          },
        ];
      },
    },
  };
}

function picksIn(nodes, out = []) {
  for (const node of nodes) {
    if (node.pick) out.push(node.pick);
    if (node.children) picksIn(node.children, out);
  }
  return out;
}

const idOf = (pick) => (pick.source === "ws" ? pick.documentId : pick.ref);

test("the lists come from the existing reads only and are not filtered for permission", async () => {
  // Owner report 2026-11-06: an unlocked picker reads nothing of its own; it shows the side
  // bar's areas from the side bar's navigation state (`picker-tree.ts`).
  const { calls, catalogReads, reads } = recordingClient();
  const reported = [];
  await model.loadPickerLists(reads, new AbortController().signal, (id) =>
    reported.push(id),
  );
  assert.deepEqual(calls, [], "no read of its own");
  assert.equal(catalogReads(), 0);
  assert.deepEqual(reported, []);

  // Private, read-only, other people's, in a restricted folder: each one the side bar's reads
  // returned is listed. Only the kind decides (a picture is not an embeddable part).
  const restricted = {
    id: RESTRICTED,
    parentId: null,
    name: "Restricted deal",
    accessMode: "restricted",
    ownerIds: ["someone-else"],
    policyRevision: "3",
  };
  const ready = (items) => ({
    status: "ready",
    error: null,
    items,
    cursors: { mine: null, "shared-drafts": null, library: null },
  });
  const nav = {
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: restricted,
        folders: [],
        cursor: null,
        createFolder: async () => restricted,
      },
    },
    shared: {
      status: "ready",
      error: null,
      folders: [],
      cursor: null,
      arrangement: [],
      documents: [],
    },
    public: { status: "ready", error: null, area: null },
    catalog: { status: "ready", error: null, area: null },
    documents: {
      [RESTRICTED]: ready([
        listed(MINE, "Private diagram", "diagram", {
          visibility: "private",
          ownerId: "me",
        }),
        listed(LOCKED, "Read-only notes", "doc", { canEdit: false }),
        listed(DRAFT, "Shared draft", "diagram", { canEdit: false }),
        listed(PICTURE, "A picture", "image"),
        {
          id: THEIRS,
          folderId: RESTRICTED,
          title: "Their published diagram",
          kind: "diagram",
          publicationId: uuid(61),
          owner: { id: "other", displayName: "Other Owner" },
        },
      ]),
    },
  };
  const sections = tree.navSections(nav, {
    kinds: model.PICKABLE,
    known: [restricted],
    catalog: {
      entries: [
        {
          name: "aws/lambda",
          vendor: "aws",
          slug: "lambda",
          label: "AWS Lambda",
        },
      ],
      loaded: true,
    },
  });
  const personal = picksIn(sections[0].nodes).map(idOf).sort();
  assert.deepEqual(personal, [MINE, LOCKED, DRAFT, THEIRS].sort());
  assert.equal(
    picksIn(sections[0].nodes).find((pick) => pick.documentId === THEIRS)
      .publicationId,
    uuid(61),
    "a library entry keeps its publication",
  );
  assert.deepEqual(picksIn(sections[3].nodes).map(idOf), [
    "catalog/aws/lambda",
  ]);
});

test("DG-524: a kind view with nothing typed lists the person's lists, never the full-text search, filtered but for the kind", async () => {
  const { calls, reads } = recordingClient();
  const found = await model.listPicks(
    reads,
    "diagram",
    new AbortController().signal,
  );
  assert.ok(!calls.includes("searchDocuments"), "no full-text search");
  assert.deepEqual(calls.toSorted(), [
    "listDocuments:mine",
    "listDocuments:shared-drafts",
    "listLibrary",
    "listRecent",
  ]);
  // Diagrams and components only: never the read-only notes, nor the picture.
  assert.deepEqual(found.map(idOf), [MINE, DRAFT, THEIRS, COMPONENT]);
});

const DIAGRAM_PICK = {
  source: "ws",
  documentId: uuid(71),
  title: "Diagram",
  kind: "diagram",
};
const DOC_PICK = {
  source: "ws",
  documentId: uuid(72),
  title: "Notes",
  kind: "doc",
};
const PROJECT_PICK = {
  source: "ws",
  documentId: uuid(73),
  title: "Atlas",
  kind: "project",
};
// DG-258: a product file.
const PRODUCT_PICK = {
  source: "ws",
  documentId: uuid(74),
  title: "Data Gateway",
  kind: "product",
};
// DG-554: a saved chart.
const CHART_PICK = {
  source: "ws",
  documentId: uuid(76),
  title: "On-time delivery",
  kind: "chart",
};
// DG-540: a whiteboard.
const BOARD_PICK = {
  source: "ws",
  documentId: uuid(77),
  title: "Platform map",
  kind: "whiteboard",
};
// DG-224 (S23): a story file.
const STORY_PICK = {
  source: "ws",
  documentId: uuid(75),
  title: "Platform story",
  kind: "story",
};
const CATALOG_PICK = {
  source: "catalog",
  ref: "catalog/aws/lambda",
  title: "AWS Lambda",
  name: "aws/lambda",
};

/** Every form of every pick kind, with each option the dialog offers set. */
const FORMS = [
  [DIAGRAM_PICK, { form: "figure", lens: "technical" }],
  [DIAGRAM_PICK, { form: "figure", lens: "visual" }],
  [DIAGRAM_PICK, { form: "figure", lens: "technical", caption: "  " }],
  [DIAGRAM_PICK, { form: "figure", lens: "visual", caption: 'A "quoted" one' }],
  [DIAGRAM_PICK, { form: "story" }],
  [DIAGRAM_PICK, { form: "story", step: "st-2m1" }],
  [DIAGRAM_PICK, { form: "element", node: "api" }],
  [DOC_PICK, { form: "include" }],
  [DOC_PICK, { form: "include", section: "intro" }],
  [CATALOG_PICK, { form: "catalog" }],
  // DG-261: a project file as its card (the default, written without `show`) or its name.
  [PROJECT_PICK, { form: "project", show: "card" }],
  [PROJECT_PICK, { form: "project", show: "name" }],
  // DG-258: a product file as its card (the default, written without `show`), icon or name.
  [PRODUCT_PICK, { form: "product", show: "card" }],
  [PRODUCT_PICK, { form: "product", show: "icon" }],
  [PRODUCT_PICK, { form: "product", show: "name" }],
  // DG-554: a saved chart, placed whole.
  [CHART_PICK, { form: "chart-asset" }],
  // DG-540: a whiteboard, whole or one part of it.
  [BOARD_PICK, { form: "whiteboard" }],
  [BOARD_PICK, { form: "whiteboard", scope: { type: "frame", id: "f1" } }],
  [
    BOARD_PICK,
    { form: "whiteboard", scope: { type: "area", name: 'Say "hi"' } },
  ],
  [
    BOARD_PICK,
    {
      form: "whiteboard",
      scope: { type: "rect", rect: { x: -8, y: 0, w: 320.5, h: 200 } },
    },
  ],
  [
    BOARD_PICK,
    { form: "whiteboard", scope: { type: "steps", ids: ["s2", "s1"] } },
  ],
  // DG-224 (S23): a story as its default route's scenes, one section's, or one scene.
  [STORY_PICK, { form: "section" }],
  [STORY_PICK, { form: "section", section: "sec-platform" }],
  [STORY_PICK, { form: "scene", scene: "s-open" }],
];

test("every embed directive the grammar knows has a picker form", () => {
  const written = new Set(
    FORMS.map(([pick, form]) => model.directiveFor(pick, form).name),
  );
  assert.deepEqual([...written].sort(), [...EMBED_DIRECTIVES].sort());
  // And each pick offers exactly the forms for its kind, first the default.
  assert.deepEqual(model.formsFor(DIAGRAM_PICK), [
    "figure",
    "story",
    "element",
  ]);
  assert.deepEqual(model.formsFor({ ...DIAGRAM_PICK, kind: "component" }), [
    "figure",
    "story",
    "element",
  ]);
  assert.deepEqual(model.formsFor(DOC_PICK), ["include"]);
  assert.deepEqual(model.formsFor(CATALOG_PICK), ["catalog"]);
  assert.deepEqual(model.formsFor(PROJECT_PICK), ["project"]);
  assert.deepEqual(model.defaultForm(PROJECT_PICK), {
    form: "project",
    show: "card",
  });
  assert.deepEqual(model.formsFor(PRODUCT_PICK), ["product"]);
  assert.deepEqual(model.defaultForm(PRODUCT_PICK), {
    form: "product",
    show: "card",
  });
  assert.deepEqual(model.formsFor(CHART_PICK), ["chart-asset"]);
  // DG-554 (stories): a slide places a chart as a document does.
  assert.deepEqual(model.formsFor(CHART_PICK, { slide: true }), [
    "chart-asset",
  ]);
  assert.deepEqual(model.directiveFor(CHART_PICK, { form: "chart-asset" }), {
    name: "chart-asset",
    attributes: { ref: `ws/${CHART_PICK.documentId}` },
  });
  // DG-540: a whiteboard, the whole board by default; a scope is written as one attribute.
  assert.deepEqual(model.formsFor(BOARD_PICK), ["whiteboard"]);
  assert.deepEqual(model.defaultForm(BOARD_PICK), { form: "whiteboard" });
  assert.deepEqual(model.directiveFor(BOARD_PICK, { form: "whiteboard" }), {
    name: "whiteboard",
    attributes: { ref: `ws/${BOARD_PICK.documentId}` },
  });
  assert.equal(
    model.directiveLine(
      model.directiveFor(BOARD_PICK, {
        form: "whiteboard",
        scope: { type: "steps", ids: ["s2", "s1"] },
      }),
    ),
    `::whiteboard{ref="ws/${BOARD_PICK.documentId}" scope="steps:s2,s1"}`,
  );
  // An incomplete scope is not ready: no step ticked, a rectangle of zero size.
  assert.equal(model.formReady({ form: "whiteboard" }), true);
  assert.equal(
    model.formReady({ form: "whiteboard", scope: { type: "steps", ids: [] } }),
    false,
  );
  assert.equal(
    model.formReady({
      form: "whiteboard",
      scope: { type: "rect", rect: { x: 0, y: 0, w: 0, h: 10 } },
    }),
    false,
  );
  for (const pick of [
    DIAGRAM_PICK,
    DOC_PICK,
    CATALOG_PICK,
    PROJECT_PICK,
    PRODUCT_PICK,
    CHART_PICK,
    BOARD_PICK,
  ])
    assert.equal(model.defaultForm(pick).form, model.formsFor(pick)[0]);
});

test("each form writes a complete directive line the parser reads back unchanged", () => {
  for (const [pick, form] of FORMS) {
    const spec = model.directiveFor(pick, form);
    const line = model.directiveLine(spec);
    const body = `Before.\n\n${line}\n\nAfter.\n`;
    const parsed = parseDocumentBody(body);
    const label = `${form.form} ${JSON.stringify(form)}`;
    assert.deepEqual(
      parsed.diagnostics.filter((d) => d.severity === "error"),
      [],
      label,
    );
    assert.equal(parsed.directives.length, 1, label);
    const [directive] = parsed.directives;
    assert.equal(directive.name, spec.name, label);
    assert.equal(directive.container, false, `${label}: a leaf, complete`);
    // The grammar has no escapes: a quote is written as `&#x22;` (the visual editor's spelling)
    // and read back as written.
    const expected = Object.fromEntries(
      Object.entries(spec.attributes).map(([key, value]) => [
        key,
        value.replace(/"/g, "&#x22;"),
      ]),
    );
    assert.deepEqual(directive.attributes, expected, label);
  }
});

test("the defaults are left out: no lens means technical, an empty caption means none", () => {
  const ref = `ws/${DIAGRAM_PICK.documentId}`;
  assert.equal(
    model.directiveLine(
      model.directiveFor(DIAGRAM_PICK, model.defaultForm(DIAGRAM_PICK)),
    ),
    `::diagram{ref="${ref}"}`,
  );
  assert.equal(
    model.directiveLine(
      model.directiveFor(DIAGRAM_PICK, {
        form: "figure",
        lens: "technical",
        caption: "  ",
      }),
    ),
    `::diagram{ref="${ref}"}`,
  );
  assert.equal(
    model.directiveLine(
      model.directiveFor(DIAGRAM_PICK, {
        form: "figure",
        lens: "visual",
        caption: " Seen ",
      }),
    ),
    `::diagram{ref="${ref}" lens="visual" caption="Seen"}`,
  );
  // DG-261: the card is the default `show`, so only the name is written.
  const project = `ws/${PROJECT_PICK.documentId}`;
  assert.equal(
    model.directiveLine(
      model.directiveFor(PROJECT_PICK, model.defaultForm(PROJECT_PICK)),
    ),
    `::project{ref="${project}"}`,
  );
  assert.equal(
    model.directiveLine(
      model.directiveFor(PROJECT_PICK, { form: "project", show: "name" }),
    ),
    `::project{ref="${project}" show="name"}`,
  );
  // DG-258: likewise a product's card; its icon and name are written.
  const product = `ws/${PRODUCT_PICK.documentId}`;
  assert.equal(
    model.directiveLine(
      model.directiveFor(PRODUCT_PICK, model.defaultForm(PRODUCT_PICK)),
    ),
    `::product{ref="${product}"}`,
  );
  for (const show of ["icon", "name"])
    assert.equal(
      model.directiveLine(
        model.directiveFor(PRODUCT_PICK, { form: "product", show }),
      ),
      `::product{ref="${product}" show="${show}"}`,
    );
});

test("the visual editor's Insert writes each form's directive line byte for byte", async () => {
  const window = installEditorDom();
  after(() => window.close());
  const load = async (file) =>
    (
      await runnerImport(`${root}${file}`, {
        server: { fs: { strict: false } },
      })
    ).module;
  const engine = await load("src/document-editor/engine/create-editor.ts");
  const inserts = await load(
    "src/managed/reference-picker/insert-directive.ts",
  );
  for (const [pick, form] of FORMS) {
    const spec = model.directiveFor(pick, form);
    const el = document.getElementById("root");
    el.innerHTML = "";
    const handle = await engine.createAtlasEditor({
      root: el,
      defaultValue: "Before.\n",
    });
    inserts.insertDirective(handle, spec);
    const written = handle.markdown();
    // Byte for byte, a quote in a caption included: both spell it `&#x22;`.
    assert.equal(
      written,
      `Before.\n\n${model.directiveLine(spec)}\n`,
      JSON.stringify(form),
    );
    handle.destroy?.();
  }
});
