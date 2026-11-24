/**
 * DG-111 step 3: the YAML part of hosted "Import file…" (owner requirement 2026-11-24). Local Import creates a NEW file from the picked
 * `.yaml`; hosted creates a new document in Personal. The File menu offers it exactly when the
 * document is editable, and the text reaches the server byte for byte.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { folder, managedSession } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
// Focus hand-off after opening the tab polls the DOM; there is none here.
globalThis.document = new Proxy(
  {
    activeElement: null,
    documentElement: {
      getAttribute: () => null,
      setAttribute() {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      style: {},
    },
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
  },
  {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === "createElement"
          ? () => ({ style: {}, setAttribute() {}, appendChild() {} })
          : () => (/All$|ByTagName$/.test(String(key)) ? [] : null),
  },
);
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/managed-import-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const ids = (session, document) =>
  ui
    .managedFileMenuEntries({
      document,
      // A head always carries its text (DG-199 reads it for Properties…).
      head: { valid: true, yaml: "" },
      settled: true,
      permissions: ui.documentPermissions(session, document),
    })
    .map((entry) => entry.id);

test("the File menu offers Replace content… after Export for an editable diagram, never Import file", () => {
  const diagram = { kind: "diagram", publicationId: null };
  const writer = managedSession({
    "document.write": { allowed: true, reason: "allowed" },
  });
  const reader = managedSession({
    "document.write": { allowed: false, reason: "forbidden" },
  });
  const list = ids(writer, diagram);
  assert.ok(list.includes("replace-content"));
  assert.equal(list.indexOf("replace-content"), list.indexOf("export") + 1);
  assert.ok(!list.includes("import"));
  assert.ok(!list.includes("import-file"));
  // Someone who cannot edit the diagram cannot replace its content.
  assert.ok(!ids(reader, diagram).includes("replace-content"));
  assert.ok(
    !ids(reader, { kind: "catalog-entry", publicationId: "p" }).includes(
      "replace-content",
    ),
  );
  // A document has no Replace-from-YAML at all; it has Replace from Markdown… (DG-201) instead,
  // only for someone who may edit it.
  const doc = { kind: "doc", publicationId: null };
  assert.ok(!ids(writer, doc).includes("replace-content"));
  assert.ok(ids(writer, doc).includes("replace-markdown"));
  assert.ok(!ids(reader, doc).includes("replace-markdown"));
  assert.ok(!ids(writer, diagram).includes("replace-markdown"));
});

test("the target is the editable document's folder, otherwise Personal", () => {
  const diagram = { kind: "diagram", publicationId: null, folderId: "f-1" };
  const writer = managedSession({
    "document.write": { allowed: true, reason: "allowed" },
  });
  const reader = managedSession({
    "document.write": { allowed: false, reason: "forbidden" },
  });
  const target = (session) =>
    ui.importTargetFolder({
      document: diagram,
      permissions: ui.documentPermissions(session, diagram),
    });
  assert.equal(target(writer), "f-1");
  assert.equal(target(reader), null);
});

test("a chosen folder receives the document, with its kind from the folder", async () => {
  const personal = folder({ name: "Personal" });
  const other = folder({ name: "Team", parentId: null });
  const sent = [];
  ui.configureManaged({
    client: {
      createDocument: async (input) => {
        sent.push(input);
        return { id: "11111111-1111-4111-8111-111111111111" };
      },
    },
  });
  ui.managedNavStore.set({
    ...ui.managedNavStore.get(),
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personal,
        folders: [],
        cursor: null,
        createFolder: async () => personal,
      },
    },
  });
  await ui
    .importYamlFileIntoFolder(
      new File(
        ['diagram: "1"\ntitle: Imported\nnodes:\n  - id: a\n'],
        "x.yaml",
      ),
      other.id,
    )
    .catch(() => {});
  assert.equal(sent[0].folderId, other.id);
});

test("the imported text is sent to the server byte for byte, into Personal", async () => {
  const personal = folder({ name: "Personal" });
  const sent = [];
  ui.configureManaged({
    client: {
      createDocument: async (input) => {
        sent.push(input);
        return { id: "11111111-1111-4111-8111-111111111111" };
      },
    },
  });
  ui.managedNavStore.set({
    ...ui.managedNavStore.get(),
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personal,
        folders: [],
        cursor: null,
        createFolder: async () => personal,
      },
    },
  });
  const text =
    '# keep me\r\ndiagram: "1"\r\ntitle:  "Odd é✓"  \n\n\n# trailing comment   \nnodes:\n  - id: a\n';
  const file = new File([text], "My Landscape.yml", { type: "text/yaml" });
  await ui.importYamlFileIntoFolder(file, null).catch((error) => {
    // Opening the tab needs the browser shell; the create call is what is under test.
    if (sent.length === 0) throw error;
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].yaml, text);
  assert.equal(sent[0].folderId, personal.id);
  assert.equal(sent[0].title, "My Landscape");
  assert.equal(sent[0].kind, "diagram");
  assert.equal(ui.importTitle("a.yaml"), "a");
});

test("local Import is unchanged: it still creates a workspace file", () => {
  assert.equal(typeof ui.importYamlFile, "function");
  const controls = readFileSync(`${root}/src/io/document-controls.tsx`, "utf8");
  assert.match(controls, /importYamlFile\(file, currentFolder\(\)\)/);
  // Its entry takes the hosted name (owner requirement 2026-11-24); local mode has no
  // convert service, so it stays YAML only.
  assert.match(controls, /open: "Import file…"/);
  assert.match(controls, /accept=\{YAML_ACCEPT\}/);
});

// DG-131: the reference check, the review and links between files imported together.

const PERSONAL = folder({ name: "Personal" });
const TEAM = folder({ name: "Team" });
const PUBLISHED_ID = "33333333-3333-4333-8333-333333333333";
const yamlFile = (name, text) => new File([text], name, { type: "text/yaml" });
const NOTES = `# Notes stay as they are.\ndiagram: "1"\ntitle: Notes\n\nnodes:\n  - id: a   # first\n`;
const usesXY = (title) =>
  `diagram: "1"\ntitle: ${title}\n# parts\nnodes:\n  - id: p\n    ref: catalog/x/y # unknown\n\n  - id: q\n`;
const SHOP = `# The shop links to its cart twice.\ndiagram: "1"\ntitle: Shop\nnodes:\n  - id: web\n    ref: ws/components/cart\n  - id: backup\n    ref: ws/components/cart\nflows:\n  - web -> backup\n`;
const CART = `diagram: "1"\ntitle: Cart\nnodes:\n  - id: basket\n`;

/** A server that creates what it is sent (IDs in order) or refuses the titles in `refuse`. */
function serverStub({ refuse = [], ...reads } = {}) {
  const sent = [];
  ui.configureManaged({
    client: {
      ...reads,
      createDocument: async (input) => {
        sent.push(input);
        if (refuse.includes(input.title))
          throw new Error("Content failed validation.");
        const n = String(sent.length).padStart(12, "0");
        return {
          id: `00000000-0000-4000-8000-${n}`,
          headRevisionId: `rev-${sent.length}`,
        };
      },
    },
  });
  ui.managedNavStore.set({
    ...ui.managedNavStore.get(),
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: PERSONAL,
        folders: [],
        cursor: null,
        createFolder: async () => PERSONAL,
      },
    },
  });
  return sent;
}

/** Answers every review with `answer(scan)` once it shows; `shown` lists the scans shown. */
function answerReviews(answer) {
  const shown = [];
  const stop = ui.importReviewStore.subscribe(() => {
    const pending = ui.importReviewStore.get().pending;
    if (!pending || shown.includes(pending.scan)) return;
    shown.push(pending.scan);
    queueMicrotask(() => pending.settle(answer(pending.scan)));
  });
  return { shown, stop };
}

test("references that all resolve need no review; a published ws/<id> is sent with its pin", async () => {
  const text = `diagram: "1"\ntitle: Uses a part\nnodes:\n  - id: x\n    ref: ws/${PUBLISHED_ID}\n`;
  const sent = serverStub({
    getDocument: async (id) => ({
      value: { id, kind: "component", publicationId: "pub-9" },
      etag: '"1"',
    }),
  });
  const { shown, stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("p.yaml", text)],
      TEAM.id,
    );
    assert.equal(shown.length, 0);
    assert.equal(result.imported.length, 1);
    assert.equal(sent[0].yaml, text);
    assert.deepEqual(sent[0].dependencySelections, [
      {
        kind: "diagram",
        reference: `ws/${PUBLISHED_ID}`,
        source: { type: "publication", publicationId: "pub-9" },
      },
    ]);
  } finally {
    stop();
  }
});

test("one value used by two of three files is reviewed once and one pick changes both", async () => {
  const sent = serverStub();
  const { shown, stop } = answerReviews(
    () =>
      new Map([
        ["catalog/x/y", { type: "catalog", name: "aws/analytics/glue" }],
      ]),
  );
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [
        yamlFile("x.yaml", usesXY("X")),
        yamlFile("notes.yaml", NOTES),
        yamlFile("y.yaml", usesXY("Y")),
      ],
      TEAM.id,
    );
    assert.equal(shown.length, 1);
    assert.deepEqual(
      shown[0].rows.map((row) => [row.value, row.files]),
      [["catalog/x/y", [0, 2]]],
    );
    assert.equal(result.imported.length, 3);
    assert.deepEqual(
      sent.map((input) => input.yaml),
      [
        usesXY("X").replace("catalog/x/y", "catalog/aws/analytics/glue"),
        NOTES,
        usesXY("Y").replace("catalog/x/y", "catalog/aws/analytics/glue"),
      ],
    );
  } finally {
    stop();
  }
});

test("Cancel in the review creates nothing, from a folder menu and from the File menu", async () => {
  const sent = serverStub();
  const { stop } = answerReviews(() => null);
  try {
    assert.equal(
      await ui.importYamlFilesIntoFolder(
        [yamlFile("x.yaml", usesXY("X")), yamlFile("notes.yaml", NOTES)],
        TEAM.id,
      ),
      null,
    );
    assert.equal(
      await ui.importYamlFileIntoFolder(yamlFile("x.yaml", usesXY("X")), null),
      null,
    );
    assert.equal(sent.length, 0);
  } finally {
    stop();
  }
});

test("a single YAML file imported into a folder goes through the same review", async () => {
  const sent = serverStub();
  const { shown, stop } = answerReviews((scan) => ui.initialPicks(scan.rows));
  try {
    await ui
      .importYamlFileIntoFolder(yamlFile("x.yaml", usesXY("X")), TEAM.id)
      .catch((error) => {
        // Opening the tab needs the browser shell; the create call is what is under test.
        if (sent.length === 0) throw error;
      });
    assert.equal(shown.length, 1);
    assert.equal(
      sent[0].yaml,
      `diagram: "1"\ntitle: X\n# parts\nnodes:\n  - id: p\n\n  - id: q\n`,
    );
  } finally {
    stop();
  }
});

test("files imported together link with no review: the linked-to file first, pinned once by revision", async () => {
  const sent = serverStub();
  const { shown, stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("shop.yaml", SHOP), yamlFile("cart.yaml", CART)],
      TEAM.id,
    );
    assert.equal(shown.length, 0);
    assert.deepEqual(
      sent.map((input) => input.title),
      ["cart", "shop"],
    );
    const cartId = "00000000-0000-4000-8000-000000000001";
    // Results keep the files' order.
    assert.deepEqual(result.imported, [
      "00000000-0000-4000-8000-000000000002",
      cartId,
    ]);
    assert.equal(sent[0].yaml, CART);
    assert.equal(
      sent[1].yaml,
      SHOP.replaceAll("ws/components/cart", `ws/${cartId}`),
    );
    // Two nodes link to the cart; the server refuses a repeated reference.
    assert.deepEqual(sent[1].dependencySelections, [
      {
        kind: "diagram",
        reference: `ws/${cartId}`,
        source: { type: "revision", documentId: cartId, revisionId: "rev-1" },
      },
    ]);
  } finally {
    stop();
  }
});

test("files linking to each other: after the review both are created, the closing link removed", async () => {
  const a = `diagram: "1"\ntitle: A\nnodes:\n  - id: x\n    ref: ws/b\n`;
  const b = `diagram: "1"\ntitle: B\nnodes:\n  - id: y\n    ref: ws/a\n`;
  const sent = serverStub();
  const { shown, stop } = answerReviews((scan) => ui.initialPicks(scan.rows));
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("a.yaml", a), yamlFile("b.yaml", b)],
      TEAM.id,
    );
    assert.deepEqual(
      shown[0].rows.map((row) => [row.value, row.cycle]),
      [["ws/a", { a: "b.yaml", b: "a.yaml" }]],
    );
    assert.equal(result.imported.length, 2);
    assert.deepEqual(
      sent.map((input) => [input.title, input.yaml]),
      [
        ["b", `diagram: "1"\ntitle: B\nnodes:\n  - id: y\n`],
        [
          "a",
          `diagram: "1"\ntitle: A\nnodes:\n  - id: x\n    ref: ws/00000000-0000-4000-8000-000000000001\n`,
        ],
      ],
    );
  } finally {
    stop();
  }
});

test("a file linking to a refused file is not created, and the toast names both", async () => {
  const sent = serverStub({ refuse: ["cart"] });
  const { stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("shop.yaml", SHOP), yamlFile("cart.yaml", CART)],
      TEAM.id,
    );
    assert.deepEqual(
      sent.map((input) => input.title),
      ["cart"],
    );
    assert.deepEqual(result, {
      imported: [],
      failed: [
        {
          name: "shop.yaml",
          message: "Links to “cart.yaml”, which could not be imported.",
        },
        { name: "cart.yaml", message: "Content failed validation." },
      ],
    });
    assert.deepEqual(ui.folderImportReport(result, "Team").failure, {
      title: "2 files could not be imported",
      description:
        "shop.yaml: Links to “cart.yaml”, which could not be imported.; cart.yaml: Content failed validation.",
    });
  } finally {
    stop();
  }
});

test("a file linking to a file that cannot be read is not created and is not reviewed", async () => {
  const sent = serverStub();
  const { shown, stop } = answerReviews((scan) => ui.initialPicks(scan.rows));
  try {
    // Not UTF-8: the read fails before any check.
    const cart = new File(
      [new Uint8Array([0xff, 0xfe, 0x64, 0x00])],
      "cart.yaml",
    );
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("shop.yaml", SHOP), cart],
      TEAM.id,
    );
    assert.equal(shown.length, 0);
    assert.deepEqual(sent, []);
    assert.deepEqual(
      result.failed.map((file) => file.name),
      ["shop.yaml", "cart.yaml"],
    );
    assert.equal(
      result.failed[0].message,
      "Links to “cart.yaml”, which could not be imported.",
    );
    assert.match(result.failed[1].message, /utf-8/i);
  } finally {
    stop();
  }
});

test("a file with another error is refused before the server, with the checker's line", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\nflows:\n  - a -> nowhere\n`;
  const sent = serverStub();
  const { stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("c.yaml", text), yamlFile("notes.yaml", NOTES)],
      TEAM.id,
    );
    assert.equal(sent.length, 1);
    assert.equal(result.failed[0].name, "c.yaml");
    assert.match(result.failed[0].message, /"nowhere".*\(line 6\)$/);
  } finally {
    stop();
  }
});

test("a server that does not answer while a published reference resolves: nothing is created", async () => {
  const text = `diagram: "1"\ntitle: Uses a part\nnodes:\n  - id: x\n    ref: ws/${PUBLISHED_ID}\n`;
  const sent = serverStub({
    getDocument: async () => {
      throw new Error("The server did not answer.");
    },
  });
  const { shown, stop } = answerReviews(() => null);
  try {
    const result = await ui.importYamlFilesIntoFolder(
      [yamlFile("p.yaml", text), yamlFile("notes.yaml", NOTES)],
      TEAM.id,
    );
    assert.equal(shown.length, 0);
    assert.equal(sent.length, 0);
    assert.deepEqual(result, {
      imported: [],
      failed: [
        { name: "p.yaml", message: "The server did not answer." },
        { name: "notes.yaml", message: "The server did not answer." },
      ],
    });
  } finally {
    stop();
  }
});

test("a second review cancels the first, which then creates nothing", async () => {
  const firstScan = { files: [], rows: [] };
  const secondScan = { files: [], rows: [] };
  const first = ui.requestImportReview(firstScan);
  const second = ui.requestImportReview(secondScan);
  assert.equal(await first, null);
  const pending = ui.importReviewStore.get().pending;
  assert.equal(pending.scan, secondScan);
  const picks = new Map();
  pending.settle(picks);
  assert.equal(await second, picks);
  assert.equal(ui.importReviewStore.get().pending, null);
});
