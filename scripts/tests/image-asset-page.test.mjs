/**
 * DG-145 step 4: the image kind in the hosted interface and the Image asset's page. The page
 * model (picture addresses, the one linked image, the descriptor's text), the descriptor's save
 * codec through the real managed client, every kind switch the step changed, and the page's
 * workspace over a scripted fetch. Static markup only: no server, no browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { ASSET_KINDS } from "../../server/managed/asset-kinds.mjs";
import {
  CSRF,
  documentBody,
  folder,
  managedValidator,
  respond,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const page = await load("src/managed/image-asset-page.ts");
const editingModule = await load("src/managed/editing/managed-editing.ts");
const { workspaceFor } = await load(
  "src/managed/markdown-document-workspace.tsx",
);
const { ImagePlanView } = await load("src/managed/image-asset-preview.tsx");
const { assetKind } = await load("src/managed/asset-kinds.ts");
const { barControls } = await load("src/shell/bar-controls.ts");
const { documentLabels } = await load("src/managed/document-labels.ts");
const { proposalLabels } = await load("src/managed/proposals.tsx");
const { statusWords } = await load("src/managed/editing/save-status.tsx");
const { hostedCollectionKind, searchManaged } = await load(
  "src/managed/library-collections.ts",
);
const { loadDocumentTemplates } = await load(
  "src/managed/document-create-templates.ts",
);

const HASH = `sha256:${"b".repeat(64)}`;
const DESCRIPTOR = `asset: ${HASH}\ntitle: Gateway\nalt: The gateway sketch\ncaption: How requests arrive\ncredit: Dana\n`;
const ASSET_ID = uuid();
const DOCUMENT_ID = uuid();
const REVISION_ID = uuid();
const PUBLICATION_ID = uuid();
const image = (over = {}) => ({
  id: ASSET_ID,
  contentType: "image/png",
  byteLength: 10,
  contentHash: HASH,
  contentUrl: `/api/v1/assets/${ASSET_ID}/content`,
  ...over,
});

test("a revision's picture is addressed with the revision id, never from the hash", () => {
  const source = {
    kind: "revision",
    documentId: DOCUMENT_ID,
    revisionId: REVISION_ID,
  };
  const src = page.pictureAddress(source, image());
  assert.equal(
    src,
    `/api/v1/assets/${ASSET_ID}/content?revisionId=${REVISION_ID}`,
  );
  assert.equal(src.includes("sha256"), false);
});

test("a publication's picture is the snapshot's own address, and no other", () => {
  const source = { kind: "publication", publicationId: PUBLICATION_ID };
  const own = `/api/v1/publications/${PUBLICATION_ID}/assets/${ASSET_ID}/content`;
  assert.equal(page.pictureAddress(source, image({ contentUrl: own })), own);
  const other = `/api/v1/publications/${uuid()}/assets/${ASSET_ID}/content`;
  assert.equal(page.pictureAddress(source, image({ contentUrl: other })), null);
});

test("DG-145 review: a proposal's picture is its submitted snapshot's own proposal route, and no other", () => {
  const proposalId = uuid();
  const own = `/api/v1/proposals/${proposalId}/assets/${ASSET_ID}/content`;
  const held = [image({ contentUrl: own })];
  const source = { kind: "proposal", proposalId, assets: held };
  assert.equal(page.pictureAddress(source, held[0]), own);
  for (const contentUrl of [
    `/api/v1/proposals/${uuid()}/assets/${ASSET_ID}/content`,
    `/api/v1/publications/${proposalId}/assets/${ASSET_ID}/content`,
    `/api/v1/assets/${ASSET_ID}/content`,
    `/api/v1/proposals/${proposalId}/assets/${uuid()}/content`,
  ])
    assert.equal(page.pictureAddress(source, image({ contentUrl })), null);
  // The held snapshot answers at once; a revision or an unheld publication loads its own.
  assert.equal(page.heldImages(source), held);
  const base = { kind: "publication", publicationId: PUBLICATION_ID };
  assert.equal(page.heldImages(base), null);
  assert.equal(page.heldImages({ ...base, assets: held }), held);
  assert.equal(
    page.heldImages({
      kind: "revision",
      documentId: DOCUMENT_ID,
      revisionId: REVISION_ID,
    }),
    null,
  );
  const plan = page.imagePicturePlan(DESCRIPTOR, source, {
    kind: "ready",
    image: page.linkedImage(held),
  });
  assert.equal(plan.kind, "picture");
  assert.equal(plan.src, own);
});

test("DG-145: an Image asset's page never asks the references route; every other kind still does", () => {
  assert.equal(page.asksReferences("image"), false);
  for (const kind of ["diagram", "component", "catalog-entry", "doc"])
    assert.equal(page.asksReferences(kind), true, kind);
  // The page's references source follows it (the hook itself needs a browser).
  const view = readFileSync(`${root}/src/managed/document-view.tsx`, "utf8");
  assert.match(
    view,
    /useMemo<ReferencesSource \| undefined>\(\(\) => \{[^}]*?!asksReferences\(documentKind\)\)\s*return undefined;/s,
  );
});

test("only a snapshot linking exactly one image has a picture", () => {
  assert.equal(page.linkedImage([]), null);
  assert.equal(page.linkedImage([image(), image({ id: uuid() })]), null);
  assert.equal(page.linkedImage([image()]).id, ASSET_ID);
  assert.deepEqual(
    page
      .parseRevisionImages({ assets: [image(), { id: "x" }, "nope"] })
      .map((a) => a.id),
    [ASSET_ID],
    "malformed entries are left out",
  );
  assert.deepEqual(
    page.parsePublicationImages({ snapshot: { assets: [image()] } }).length,
    1,
  );
  assert.deepEqual(page.parsePublicationImages({}), []);
});

test("the client reads a revision's and a publication's linked images from their snapshots", async () => {
  const calls = [];
  const own = `/api/v1/publications/${PUBLICATION_ID}/assets/${ASSET_ID}/content`;
  const client = createManagedClient(async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith(`/revisions/${REVISION_ID}/snapshot`))
      return respond(200, { root: {}, assets: [image()] });
    if (url.endsWith(`/publications/${PUBLICATION_ID}/snapshot`))
      return respond(200, {
        snapshot: { assets: [image({ contentUrl: own })] },
      });
    throw new Error(`unexpected ${url}`);
  });
  const revisionImages = await client.revisionImages(DOCUMENT_ID, REVISION_ID);
  assert.equal(revisionImages[0].id, ASSET_ID);
  const publicationImages = await client.publicationImages(PUBLICATION_ID);
  assert.equal(publicationImages[0].contentUrl, own);
  assert.deepEqual(calls, [
    `/api/v1/documents/${DOCUMENT_ID}/revisions/${REVISION_ID}/snapshot`,
    `/api/v1/publications/${PUBLICATION_ID}/snapshot`,
  ]);
});

test("the descriptor's title, alt, caption and credit are plain text; a bad descriptor still shows the picture", () => {
  const source = {
    kind: "revision",
    documentId: DOCUMENT_ID,
    revisionId: REVISION_ID,
  };
  const ready = { kind: "ready", image: image() };
  const plan = page.imagePicturePlan(DESCRIPTOR, source, ready);
  assert.equal(plan.kind, "picture");
  assert.equal(plan.title, "Gateway");
  assert.equal(plan.alt, "The gateway sketch");
  assert.equal(plan.caption, "How requests arrive");
  assert.equal(plan.credit, "Dana");
  for (const broken of [
    "title: [unclosed\n",
    "- just\n- a list\n",
    "",
    "asset: 7",
  ]) {
    const shown = page.imagePicturePlan(broken, source, ready);
    assert.equal(shown.kind, "picture", JSON.stringify(broken));
    assert.match(shown.src, /\?revisionId=/);
  }
  assert.equal(page.describeImage("title: [unclosed\n").parsed, false);
  assert.equal(
    page.imagePicturePlan(DESCRIPTOR, source, { kind: "loading" }).kind,
    "loading",
  );
  assert.equal(
    page.imagePicturePlan(DESCRIPTOR, source, { kind: "ready", image: null })
      .kind,
    "missing",
  );
});

test("the picture is drawn as an image with the descriptor's words as text, not markup", () => {
  const markup = renderToStaticMarkup(
    h(ImagePlanView, {
      plan: {
        kind: "picture",
        src: `/api/v1/assets/${ASSET_ID}/content?revisionId=${REVISION_ID}`,
        alt: "The gateway sketch",
        title: "<b>Gateway</b>",
        caption: "How requests arrive",
        credit: "Dana",
      },
    }),
  );
  assert.match(markup, /<img [^>]*src="\/api\/v1\/assets\/[^"]+\?revisionId=/);
  assert.match(markup, /alt="The gateway sketch"/);
  assert.match(markup, /&lt;b&gt;Gateway&lt;\/b&gt;/);
  assert.match(markup, /Credit: Dana/);
  assert.equal(markup.includes("<b>"), false);
});

// ── the save codec ───────────────────────────────────────────────────────────────────────

function fakeText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const log = [];
  const emit = () => listeners.forEach((l) => l());
  return {
    log,
    get: () => state,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    load(text, path) {
      state = { text, path };
      log.push(["load", path]);
      emit();
    },
    markPersisted() {},
    replace(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    rewrite(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    flush: () => true,
    type(text) {
      state = { ...state, text };
      emit();
    },
  };
}

function setup() {
  const head = revision({ yaml: DESCRIPTOR });
  const document = documentBody({
    kind: "image",
    headRevisionId: head.id,
  });
  head.documentId = document.id;
  const saves = [];
  const pins = [];
  const client = createManagedClient(async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      saves.push(body);
      const saved = revision({
        documentId: document.id,
        parentRevisionId: head.id,
        yaml: body.yaml,
      });
      return respond(201, saved, { ETag: '"doc-2"' });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  const text = fakeText();
  const markdown = fakeText();
  let fire = () => {};
  const editing = editingModule.createManagedEditing({
    client: () => client,
    text,
    markdown,
    delayMs: 800,
    timers: {
      set: (cb) => {
        fire = cb;
        return 1;
      },
      clear: () => {},
    },
    addedPins: async (typed) => {
      pins.push(typed);
      return [];
    },
  });
  editing.open({ document, etag: '"doc-1"', head });
  return { editing, text, markdown, saves, pins, fire: () => fire() };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
async function flush(editing) {
  for (let i = 0; i < 10; i++) await settle();
  await editing.saveNow().catch(() => {});
}

test("an image's descriptor is held in the plain-text store and saved exactly as typed, with no assetIds", async () => {
  const { editing, text, markdown, saves, pins, fire } = setup();
  assert.equal(editing.heldText(), markdown);
  assert.deepEqual(text.log, [], "the diagram text store is untouched");
  // CRLF, a story-like block, a zone direction, trailing spaces and no ids: all kept.
  const typed = `${DESCRIPTOR.replace(/\n/g, "\r\n")}story:\r\n  steps:\r\n    - title: x  \r\ndirection: LR\r\n`;
  markdown.type(typed);
  fire();
  await flush(editing);
  assert.equal(saves.length, 1);
  const [body] = saves;
  assert.equal(managedValidator("SaveRevision")(body), true);
  assert.equal(body.yaml, typed);
  assert.equal(body.schemaVersion, "1");
  assert.equal(Object.hasOwn(body, "assetIds"), false);
  assert.equal(Object.hasOwn(body, "addedDependencySelections"), false);
  assert.deepEqual(pins, [], "no reference pins are looked for");
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
});

test("a descriptor over 8,000 bytes is not sent and says so as an image", async () => {
  const { editing, markdown, saves, fire } = setup();
  assert.equal(editingModule.maxSourceBytes("image"), 8000);
  markdown.type(`${DESCRIPTOR}${"#".repeat(8001)}`);
  fire();
  await flush(editing);
  assert.deepEqual(saves, []);
  const status = editing.store.get().status;
  assert.equal(status.kind, "failed");
  assert.equal(status.message, editingModule.IMAGE_EDITING_LABELS.tooLarge);
  assert.match(status.message, /image/);
});

test("the image codec stores text unchanged and the registry agrees on its format", () => {
  const codec = editingModule.saveCodec("image");
  for (const sample of [DESCRIPTOR, "direction: LR\n", "a  \r\n", ""]) {
    assert.equal(codec.stored(sample), sample);
    assert.equal(codec.prepare(sample, DESCRIPTOR), sample);
  }
  assert.equal(codec.schemaVersion("anything", { schemaVersion: "9" }), "1");
  assert.equal(codec.sharedRefusal("title: [unclosed"), null);
  assert.equal(codec.pins, false);
  assert.equal(editingModule.sourceFormat("image"), "descriptor");
  const server = ASSET_KINDS.find((kind) => kind.id === "image");
  assert.equal(editingModule.maxSourceBytes("image"), server.maxBytes);
  assert.equal(
    editingModule.editingLabels("image"),
    editingModule.IMAGE_EDITING_LABELS,
  );
});

// ── kind switches ────────────────────────────────────────────────────────────────────────

test("an image shows the registry's label and icon, the document page, the image wording", () => {
  assert.equal(assetKind("image").label, "Image");
  assert.equal(workspaceFor("image"), "markdown");
  assert.equal(workspaceFor("diagram"), "diagram");
  assert.equal(barControls("image").diagram, false);
  assert.equal(barControls("diagram").diagram, true);
  assert.match(documentLabels("image").loading, /image/);
  assert.match(proposalLabels("image").submitDescription, /image/);
  assert.match(
    statusWords({ kind: "failed", message: "x" }, "image"),
    /^Not saved\./,
  );
  assert.match(
    statusWords({ kind: "conflict", theirs: {} }, "image"),
    /Not saved/,
  );
});

test("an image lists with the diagrams, never as a component, and search shows its own icon kind", () => {
  // DG-298: no folder makes a component; Public › Assets takes any kind.
  const folders = [{ id: "f1", slot: "public-assets", parentId: null }];
  const inComponents = { kind: "image", folderId: "f1" };
  assert.equal(hostedCollectionKind(inComponents, folders), "diagram");
  assert.equal(
    hostedCollectionKind({ kind: "component", folderId: "f1" }, folders),
    "component",
  );
  const hits = searchManaged("gateway", {
    folders: [],
    catalog: [],
    documents: [
      { id: "d1", title: "Gateway sketch", kind: "image", folderId: "x" },
    ],
  });
  assert.equal(hits[0].documentKind, "image");
});

// A guard, not a step-4 change: step 4 changed nothing in the New menu (its template loader and
// kind choices predate the image kind); this keeps an Image asset out of it.
test("the New menu stays without an image: only documents are read as templates, and no create kind is an image", async () => {
  const read = [];
  const templates = folder({ name: "Templates", slot: "public-templates" });
  const items = [
    { id: "i1", kind: "image", title: "Pic" },
    { id: "d1", kind: "doc", title: "Doc" },
  ];
  await loadDocumentTemplates(
    {
      getPublicArea: async () => ({
        value: { children: { items: [templates], nextCursor: null } },
      }),
      listLibrary: async () => ({ items, nextCursor: null }),
      getPublishedDocument: async (id) => {
        read.push(id);
        throw new Error("skip");
      },
    },
    [templates],
  );
  assert.deepEqual(read, ["d1"]);
  const { DOCUMENT_KIND_CHOICES } = await load("src/managed/document-kinds.ts");
  assert.equal(
    DOCUMENT_KIND_CHOICES.some((kind) => String(kind.id).includes("image")),
    false,
  );
});

// ── the page's content area ──────────────────────────────────────────────────────────────

test("an image's page swaps only the preview side for the picture", async () => {
  const { ImagePictureContext, DocumentPreview } = await load(
    "src/managed/markdown-document-workspace.tsx",
  );
  const source = {
    kind: "revision",
    documentId: DOCUMENT_ID,
    revisionId: REVISION_ID,
  };
  const markup = renderToStaticMarkup(
    h(ImagePictureContext.Provider, { value: source }, h(DocumentPreview, {})),
  );
  assert.match(markup, /Loading the picture/);
  assert.equal(markup.includes('data-slot="markdown-preview"'), false);
});
