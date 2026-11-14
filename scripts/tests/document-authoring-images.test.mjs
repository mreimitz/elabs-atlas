/**
 * DG-139 step 6: attached images. A pasted or chosen image uploads once and inserts
 * `![alt](asset:<id>)` once; a text paste is left alone; a failed upload changes nothing and
 * shows the server's message; the preview draws `asset:<uuid>` (and nothing else) as one `<img>`
 * from the content route of what is shown; the multipart request and the `StagedAsset` guard.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  revision,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const assets = await load("src/managed/document-assets.ts");
const images = await load("src/managed/authoring/images.ts");
const commands = await load("src/managed/authoring/commands.ts");
const acceptance = await load("src/managed/authoring/acceptance.ts");
const { createManagedClient, ManagedApiError } = await load(
  "src/managed/client.ts",
);
const { createManagedEditing } = await load(
  "src/managed/editing/managed-editing.ts",
);
const { DocumentationMarkdown } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { assetImagesExtension } = await load(
  "src/managed/document-asset-images-extension.tsx",
);
const { createBodyExtensions, referencesScope } = await load(
  "src/managed/use-document-references.ts",
);

const DOC = uuid(101);
const REV = uuid(102);
const ASSET = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const PUB = uuid(104);
const PROP = uuid(105);
const ETAG = '"doc-etag-1"';

const staged = (over = {}) => ({
  id: ASSET,
  documentId: DOC,
  expectedRevisionId: REV,
  contentType: "image/png",
  byteLength: 12,
  contentHash: `sha256:${"a".repeat(64)}`,
  createdAt: "2026-10-15T10:00:00.000Z",
  expiresAt: "2026-10-16T10:00:00.000Z",
  status: "validated",
  ...over,
});
const png = (name = "Shot (1).png") =>
  new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });

/** An editing session with no save in flight; counts the holds it hands out. */
function idleEditing() {
  const state = { held: 0 };
  return {
    state,
    holdSaves() {
      state.held += 1;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        state.held -= 1;
      };
    },
    idle: async () => {},
  };
}

/** A document as a string with tracked marks: an edit before a mark moves it. */
function fakeEditor(text) {
  const state = { text, marks: new Set(), edits: 0 };
  const host = {
    mark: () => {
      const mark = { at: state.text.length };
      state.marks.add(mark);
      return mark;
    },
    place: (mark, insert) => {
      state.marks.delete(mark);
      state.text =
        state.text.slice(0, mark.at) + insert + state.text.slice(mark.at);
      state.edits += 1;
      return true;
    },
    release: (mark) => state.marks.delete(mark),
  };
  return { state, host };
}

test("the slash list ends with Image and its read-only gate still holds", () => {
  const image = commands.AUTHORING_COMMANDS.at(-1);
  assert.equal(image.label, "Image");
  assert.equal(image.id, "atlas.image");
  assert.equal(image.upload, true);
  assert.equal(
    commands.AUTHORING_COMMANDS.filter((c) => c.upload).length,
    1,
    "only Image uploads",
  );
  assert.equal(acceptance.aidsEnabled(true), false);
  assert.equal(acceptance.aidsEnabled(false), true);
});

test("a paste with exactly one image file is Atlas's; text, other files and several images are decided", () => {
  const one = png();
  assert.deepEqual(images.decidePaste([one]), { kind: "one", file: one });
  assert.deepEqual(images.decidePaste([]), { kind: "ignore" });
  assert.deepEqual(images.decidePaste(null), { kind: "ignore" });
  const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });
  assert.deepEqual(images.decidePaste([pdf]), { kind: "ignore" });
  assert.deepEqual(images.decidePaste([one, pdf]), { kind: "ignore" });
  const gif = new File(["x"], "a.gif", { type: "image/gif" });
  assert.deepEqual(images.decidePaste([gif]), { kind: "ignore" });
  for (const type of assets.ASSET_CONTENT_TYPES)
    assert.equal(
      images.decidePaste([new File(["x"], "f", { type })]).kind,
      "one",
    );
  // Several images are refused (decision: a message, no upload, no insert).
  assert.deepEqual(images.decidePaste([one, png("b.png")]), {
    kind: "several",
  });
});

test("a pasted image uploads once and inserts the Markdown once, at the marked spot", async () => {
  const { state, host } = fakeEditor("Intro\n");
  let uploads = 0;
  const pending = images.attachImage({
    editing: idleEditing(),
    file: png(),
    host,
    upload: async () => {
      uploads += 1;
      // The person types elsewhere while the upload runs: before the mark.
      state.text = "Title\n" + state.text;
      for (const mark of state.marks) mark.at += "Title\n".length;
      return staged();
    },
    stillCurrent: () => true,
    fail: () => assert.fail("no failure expected"),
  });
  assert.equal(state.marks.size, 1, "the spot is marked before the upload");
  assert.equal(await pending, "inserted");
  assert.equal(uploads, 1);
  assert.equal(state.edits, 1);
  assert.equal(state.text, `Title\nIntro\n![Shot 1](asset:${ASSET})`);
  assert.equal(state.marks.size, 0);
});

test("a failed upload leaves the text unchanged and reports the server's message", async () => {
  const { state, host } = fakeEditor("Intro\n");
  const failures = [];
  const error = new ManagedApiError(
    422,
    "validation-failed",
    "That image is not allowed.",
  );
  const outcome = await images.attachImage({
    editing: idleEditing(),
    file: png(),
    host,
    upload: async () => {
      throw error;
    },
    stillCurrent: () => true,
    fail: (e) => failures.push(images.imageFailureMessage(e)),
  });
  assert.equal(outcome, "failed");
  assert.equal(state.text, "Intro\n");
  assert.equal(state.edits, 0);
  assert.equal(state.marks.size, 0);
  assert.deepEqual(failures, ["That image is not allowed."]);
  // A network failure reads as the generic managed sentence; no file content is echoed.
  const network = new ManagedApiError(0, "network", "x");
  assert.equal(
    images.imageFailureMessage(network),
    "Atlas could not reach the server. Check your connection and try again.",
  );
  assert.equal(
    images.imageFailureMessage(
      new ManagedApiError(413, "request-too-large", ""),
    ),
    "This is too large to send.",
  );
});

test("nothing is inserted when the document or editor changed during the upload", async () => {
  const { state, host } = fakeEditor("Intro\n");
  const outcome = await images.attachImage({
    editing: idleEditing(),
    file: png(),
    host,
    upload: async () => staged(),
    stillCurrent: () => false,
    fail: () => assert.fail("not a failure"),
  });
  assert.equal(outcome, "dropped");
  assert.equal(state.text, "Intro\n");
  assert.equal(state.marks.size, 0);
  // No editor to mark: no upload at all.
  let uploads = 0;
  const none = await images.attachImage({
    editing: idleEditing(),
    file: png(),
    host: { mark: () => null, place: () => true, release: () => {} },
    upload: async () => {
      uploads += 1;
      return staged();
    },
    stillCurrent: () => true,
    fail: () => {},
  });
  assert.equal(none, "dropped");
  assert.equal(uploads, 0);
});

test("alt text is the file name without extension, cleaned, capped at 80", () => {
  assert.equal(
    assets.altTextOf("Architecture overview.png"),
    "Architecture overview",
  );
  assert.equal(assets.altTextOf("a[b](c)\\d.png"), "abcd");
  assert.equal(assets.altTextOf("tab\there\u0000.jpg"), "tabhere");
  assert.equal(assets.altTextOf("archive.tar.gz"), "archive.tar");
  assert.equal(assets.altTextOf(".png"), ".png");
  assert.equal(assets.altTextOf("().png"), "image");
  assert.equal(assets.altTextOf(""), "image");
  assert.equal(assets.altTextOf(`${"x".repeat(200)}.png`), "x".repeat(80));
  assert.equal(assets.imageMarkdown(ASSET, "Shot"), `![Shot](asset:${ASSET})`);
});

test("content routes check and encode their ids; asset destinations are anchored", () => {
  assert.equal(
    assets.documentAssetUrl(ASSET),
    `/api/v1/assets/${ASSET}/content`,
  );
  assert.equal(
    assets.publicationAssetUrl(PUB, ASSET),
    `/api/v1/publications/${PUB}/assets/${ASSET}/content`,
  );
  assert.equal(
    assets.proposalAssetUrl(PROP, ASSET),
    `/api/v1/proposals/${PROP}/assets/${ASSET}/content`,
  );
  assert.equal(
    assets.documentAssetUrl(ASSET, REV),
    `/api/v1/assets/${ASSET}/content?revisionId=${REV}`,
  );
  for (const bad of ["../x", "", ASSET.toUpperCase(), `${REV}&x=1`])
    assert.throws(
      () => assets.documentAssetUrl(ASSET, bad),
      /Invalid identifier/,
    );
  for (const bad of ["../x", `${ASSET}/..`, ASSET.toUpperCase(), "", "1"])
    assert.throws(() => assets.documentAssetUrl(bad), /Invalid identifier/);
  assert.equal(assets.assetIdOfUrl(`asset:${ASSET}`), ASSET);
  for (const bad of [
    `asset:${ASSET.toUpperCase()}`,
    `asset:${ASSET}/x`,
    ` asset:${ASSET}`,
    `Asset:${ASSET}`,
    "asset:abc",
    "asset:",
    `asset:${ASSET}\n`,
    undefined,
  ])
    assert.equal(assets.assetIdOfUrl(bad), null, String(bad));
});

test("the StagedAsset guard refuses malformed answers", () => {
  assert.deepEqual(assets.parseStagedAsset(staged()), staged());
  for (const bad of [
    { ...staged(), extra: 1 },
    { ...staged(), id: "nope" },
    { ...staged(), contentType: "image/gif" },
    { ...staged(), byteLength: 0 },
    { ...staged(), byteLength: 1.5 },
    { ...staged(), contentHash: "sha256:abc" },
    { ...staged(), status: "pending" },
    { ...staged(), expiresAt: "tomorrow" },
    null,
    [],
  ])
    assert.throws(
      () => assets.parseStagedAsset(bad),
      { name: "ManagedResponseError" },
      JSON.stringify(bad),
    );
  const { id: _omit, ...missing } = staged();
  assert.throws(() => assets.parseStagedAsset(missing), {
    name: "ManagedResponseError",
  });
});

test("uploadAsset sends multipart with CSRF and If-Match, retries a stale token once, and parses the answer", async () => {
  const tokens = ["t".repeat(43), CSRF];
  let writes = 0;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: tokens.shift() }),
    [`POST /api/v1/documents/${DOC}/assets`]: () =>
      ++writes === 1
        ? respond(403, errorBody("csrf-invalid"))
        : respond(201, staged(), { ETag: '"doc-etag-2"' }),
  });
  const result = await createManagedClient(fetcher).uploadAsset(
    DOC,
    { file: png(), contentType: "image/png", expectedRevisionId: REV },
    ETAG,
  );
  assert.deepEqual(result, staged());
  const posts = calls.filter((c) => c.key.startsWith("POST"));
  assert.equal(posts.length, 2);
  assert.equal(posts[0].headers.get("X-CSRF-Token"), "t".repeat(43));
  assert.equal(posts[1].headers.get("X-CSRF-Token"), CSRF);
  for (const post of posts) {
    assert.equal(post.headers.get("If-Match"), ETAG);
    assert.equal(
      post.headers.get("Content-Type"),
      null,
      "the browser sets the boundary",
    );
    assert.ok(post.body instanceof FormData);
    assert.deepEqual(
      [...post.body.keys()],
      ["expectedRevisionId", "contentType", "file"],
    );
    assert.equal(post.body.get("expectedRevisionId"), REV);
    assert.equal(post.body.get("contentType"), "image/png");
    assert.equal(post.body.get("file").name, "Shot (1).png");
  }
  assert.equal(calls.filter((c) => c.key === "GET /api/auth/csrf").length, 2);
});

test("uploadAsset refuses a malformed answer, a bad id before any request, and a server refusal", async () => {
  const route = `POST /api/v1/documents/${DOC}/assets`;
  const csrf = { "GET /api/auth/csrf": () => respond(200, { token: CSRF }) };
  const upload = (client, over = {}) =>
    client.uploadAsset(
      over.id ?? DOC,
      { file: png(), contentType: "image/png", expectedRevisionId: REV },
      over.etag ?? ETAG,
    );
  const bad = scriptedFetch({
    ...csrf,
    [route]: () => respond(201, { ...staged(), extra: true }),
  });
  await assert.rejects(upload(createManagedClient(bad.fetcher)), {
    code: "invalid-response",
  });
  const none = scriptedFetch({});
  await assert.rejects(
    upload(createManagedClient(none.fetcher), { id: "../x" }),
    {
      code: "invalid-request",
    },
  );
  assert.equal(none.calls.length, 0);
  const refused = scriptedFetch({
    ...csrf,
    [route]: () => respond(422, errorBody("validation-failed", "Unsafe SVG.")),
  });
  await assert.rejects(upload(createManagedClient(refused.fetcher)), (e) => {
    assert.equal(e.status, 422);
    assert.equal(images.imageFailureMessage(e), "Unsafe SVG.");
    return true;
  });
  const noTag = scriptedFetch(csrf);
  await assert.rejects(
    upload(createManagedClient(noTag.fetcher), { etag: "bad" }),
    {
      code: "precondition-required",
    },
  );
});

const html = (text, source) =>
  renderToStaticMarkup(
    createElement(DocumentationMarkdown, {
      text,
      extensions: [assetImagesExtension(source)],
    }),
  );
const imgTags = (markup) => markup.match(/<img\b[^>]*>/g) ?? [];

test("the preview draws only asset:<uuid> as one img with the allowed attributes and the route of what is shown", () => {
  const text = `Before ![Shot](asset:${ASSET}) after`;
  const expected = {
    document: `/api/v1/assets/${ASSET}/content`,
    publication: `/api/v1/publications/${PUB}/assets/${ASSET}/content`,
    proposal: `/api/v1/proposals/${PROP}/assets/${ASSET}/content`,
  };
  const sources = {
    document: { kind: "document" },
    publication: { kind: "publication", publicationId: PUB },
    proposal: { kind: "proposal", proposalId: PROP },
  };
  for (const [name, source] of Object.entries(sources)) {
    const tags = imgTags(html(text, source));
    assert.equal(tags.length, 1, name);
    const attributes = [...tags[0].matchAll(/\s([a-z-]+)=/g)]
      .map((m) => m[1])
      .sort();
    // DG-170: until its type is known the picture is hidden and marked pending; a contract
    // SVG then draws inline in its place (`illustration-asset-image.test.mjs`).
    assert.deepEqual(
      attributes,
      [
        "alt",
        "class",
        "data-illustration-pending",
        "decoding",
        "loading",
        "src",
        "style",
      ],
      name,
    );
    assert.match(tags[0], /data-illustration-pending=""/);
    assert.match(tags[0], /style="visibility:hidden"/);
    assert.match(tags[0], new RegExp(`src="${expected[name]}"`));
    assert.match(tags[0], /alt="Shot"/);
    assert.match(tags[0], /loading="lazy"/);
    assert.match(tags[0], /decoding="async"/);
    assert.doesNotMatch(html(text, source), /<a\b|srcset|title=/);
  }
});

test("javascript:, http:, https:, data: and malformed asset: images keep the alt-text drawing", () => {
  const destinations = [
    "javascript:alert(1)",
    "http://example.com/a.png",
    "https://example.com/a.png",
    "data:image/png;base64,AAAA",
    "relative/a.png",
    "/api/v1/assets/x/content",
    `asset:${ASSET.toUpperCase()}`,
    "asset:not-a-uuid",
    `asset:${ASSET}/extra`,
    "ASSET:" + ASSET,
  ];
  for (const url of destinations) {
    const markup = html(`![Alt words](${url})`, { kind: "document" });
    assert.deepEqual(imgTags(markup), [], url);
    assert.match(markup, /Alt words/, url);
  }
  // Unknown source (references not loaded): nothing changes either.
  assert.deepEqual(imgTags(html(`![Shot](asset:${ASSET})`, null)), []);
});

test("the body extensions keep the route across a null answer and follow a publication answer", () => {
  const build = createBodyExtensions();
  const text = `![Shot](asset:${ASSET})`;
  const draw = (references) => {
    const extensions = build(text, references);
    return {
      extensions,
      markup: renderToStaticMarkup(
        createElement(DocumentationMarkdown, { text, extensions }),
      ),
    };
  };
  const base = {
    view: "live",
    documentId: DOC,
    revisionId: REV,
    changedSinceApproval: 0,
    embeds: [],
  };
  // Before any answer: alt text only.
  assert.deepEqual(imgTags(draw(null).markup), []);
  const first = draw({ ...base, publicationId: null });
  assert.match(
    imgTags(first.markup)[0],
    new RegExp(`src="/api/v1/assets/${ASSET}/content"`),
  );
  assert.doesNotMatch(first.markup, /revisionId/);
  // An autosave reloads the references (null), or the fetch fails: the image stays.
  const during = draw(null);
  assert.equal(imgTags(during.markup).length, 1);
  assert.match(during.markup, new RegExp(`/api/v1/assets/${ASSET}/content`));
  // The next answer, for a newer revision: same route, so the same extensions are not rebuilt
  // for the images (the key is equal).
  const next = draw({ ...base, revisionId: uuid(7), publicationId: null });
  assert.match(next.markup, new RegExp(`/api/v1/assets/${ASSET}/content"`));
  // A publication answer picks the publication route.
  const pub = draw({ ...base, publicationId: PUB });
  assert.match(
    imgTags(pub.markup)[0],
    new RegExp(`src="/api/v1/publications/${PUB}/assets/${ASSET}/content"`),
  );
  // Each builder keeps its own source: a second one is not retargeted by the first.
  const other = createBodyExtensions();
  const otherMarkup = renderToStaticMarkup(
    createElement(DocumentationMarkdown, {
      text,
      extensions: other(text, { ...base, publicationId: null }),
    }),
  );
  assert.doesNotMatch(otherMarkup, /publications/);
  assert.match(draw(null).markup, /publications/);
});

// DG-139 review: the route kept across a null answer belongs to what it was answered for.
test("after the page moves to another document or publication, images keep no earlier route", () => {
  const build = createBodyExtensions();
  const text = `![Shot](asset:${ASSET})`;
  const draw = (references, scope) =>
    imgTags(
      renderToStaticMarkup(
        createElement(DocumentationMarkdown, {
          text,
          extensions: build(text, references, scope),
        }),
      ),
    );
  const answer = (publicationId) => ({
    view: "live",
    documentId: DOC,
    revisionId: REV,
    changedSinceApproval: 0,
    embeds: [],
    publicationId,
  });
  const [onPub, onOtherPub, onDoc] = [`p:${PUB}`, `p:${PROP}`, `d:${DOC}`];
  const pubRoute = `src="/api/v1/publications/${PUB}/assets/${ASSET}/content"`;
  assert.match(draw(answer(PUB), onPub)[0], new RegExp(pubRoute));
  // Its own reload (null): the publication's route stays.
  assert.match(draw(null, onPub)[0], new RegExp(pubRoute));
  // Another publication or a document, still loading: no image from the previous route.
  assert.deepEqual(draw(null, onOtherPub), []);
  assert.deepEqual(draw(null, onDoc), []);
  // The document's own answer, then its autosave reload: the document's route.
  const docRoute = `src="/api/v1/assets/${ASSET}/content"`;
  assert.match(draw(answer(null), onDoc)[0], new RegExp(docRoute));
  assert.match(draw(null, onDoc)[0], new RegExp(docRoute));
  // Back on the publication, loading: nothing from the document's route either.
  assert.deepEqual(draw(null, onPub), []);
});

test("the references scope is the publication or the document, never the revision", () => {
  assert.equal(referencesScope(undefined), null);
  assert.equal(
    referencesScope({ client: null, publicationId: PUB }),
    `p:${PUB}`,
  );
  const scope = (revisionId) =>
    referencesScope({ client: null, documentId: DOC, revisionId });
  assert.equal(scope(REV), `d:${DOC}`);
  assert.equal(scope(uuid(7)), scope(REV), "an autosave keeps the scope");
});

test("a paste listens on the window in the capture phase and acts only inside the editor", () => {
  const added = [];
  const removed = [];
  const target = {
    addEventListener: (...args) => added.push(args),
    removeEventListener: (...args) => removed.push(args),
  };
  const inside = {};
  const outside = {};
  const attached = [];
  let refused = 0;
  let writable = true;
  const off = images.listenForImagePaste({
    target,
    inside: (node) => node === inside,
    writable: () => writable,
    attach: (file) => attached.push(file),
    refuse: () => (refused += 1),
  });
  assert.equal(added.length, 1);
  assert.equal(added[0][0], "paste");
  assert.equal(added[0][2], true, "capture phase");
  const handler = added[0][1];
  const event = (eventTarget, files, text = "") => {
    const log = { prevented: 0, stopped: 0 };
    return {
      log,
      target: eventTarget,
      clipboardData: { files, getData: () => text },
      preventDefault: () => log.prevented++,
      stopPropagation: () => log.stopped++,
    };
  };
  const file = png();
  const elsewhere = event(outside, [file]);
  handler(elsewhere);
  assert.deepEqual(elsewhere.log, { prevented: 0, stopped: 0 });
  const text = event(inside, [file], "cells");
  handler(text);
  assert.deepEqual(text.log, { prevented: 0, stopped: 0 });
  const mine = event(inside, [file]);
  handler(mine);
  assert.deepEqual(mine.log, { prevented: 1, stopped: 1 });
  assert.deepEqual(attached, [file]);
  const many = event(inside, [file, png("b.png")]);
  handler(many);
  assert.equal(refused, 1);
  assert.equal(many.log.prevented, 1);
  writable = false;
  const readOnly = event(inside, [file]);
  handler(readOnly);
  assert.equal(readOnly.log.prevented, 0);
  assert.equal(attached.length, 1);
  off();
  assert.equal(removed.length, 1);
  assert.equal(removed[0][1], handler);
  assert.equal(removed[0][2], true);
});

test("an upload takes the ETag and the head revision from one fresh read", async () => {
  const calls = [];
  const client = {
    getDocument: async () => ({ value: { headRevisionId: REV }, etag: ETAG }),
    uploadAsset: async (documentId, input, etag) => {
      calls.push({ documentId, input, etag });
      return staged();
    },
  };
  const file = png();
  const result = await images.uploadForDocument(client, DOC, file);
  assert.deepEqual(result, staged());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input.expectedRevisionId, REV);
  assert.equal(calls[0].input.contentType, "image/png");
  assert.equal(calls[0].etag, ETAG);
});

// DG-139 review: an autosave that commits during an upload moved the document on, and the
// server refused the upload (412 by the ETag, 409 by the head revision). Driven through the
// real editing session over a stand-in server that applies both checks.
function uploadWhileEditing() {
  const DELAY = 800;
  const head = revision({ documentId: DOC, yaml: "Intro\n" });
  const server = {
    document: documentBody({
      id: DOC,
      kind: "doc",
      visibility: "private",
      headRevisionId: head.id,
    }),
    head,
    etag: '"doc-1"',
    saves: [],
    uploads: 0,
    /** Runs inside `uploadAsset` after the read, before the server's checks. */
    during: async () => {},
    /** Holds a save's answer until opened. */
    gate: null,
  };
  const client = {
    getDocument: async () => ({ value: server.document, etag: server.etag }),
    getRevision: async () => server.head,
    async saveRevision(id, body, etag) {
      server.saves.push(body.yaml);
      if (server.gate) await server.gate;
      if (etag !== server.etag)
        throw new ManagedApiError(412, "precondition-failed", "");
      const saved = revision({
        documentId: DOC,
        parentRevisionId: server.head.id,
        yaml: body.yaml,
      });
      server.head = saved;
      server.document = { ...server.document, headRevisionId: saved.id };
      server.etag = `"doc-${server.saves.length + 1}"`;
      return { value: saved, etag: server.etag };
    },
    async uploadAsset(documentId, input, etag) {
      server.uploads += 1;
      await server.during();
      if (etag !== server.etag)
        throw new ManagedApiError(412, "precondition-failed", "");
      if (input.expectedRevisionId !== server.head.id)
        throw new ManagedApiError(409, "conflict", "");
      return staged({ expectedRevisionId: input.expectedRevisionId });
    },
  };
  let state = { text: "", path: null };
  const listeners = new Set();
  const emit = () => listeners.forEach((listener) => listener());
  const text = {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(value, path) {
      state = { text: value, path };
      emit();
    },
    markPersisted() {},
    replace(value) {
      state = { ...state, text: value };
      emit();
    },
    rewrite(value) {
      state = { ...state, text: value };
      emit();
    },
    flush: () => true,
    type(value) {
      state = { ...state, text: value };
      emit();
    },
  };
  const pending = new Map();
  let next = 0;
  const timers = {
    set(callback, ms) {
      pending.set(++next, { callback, ms });
      return next;
    },
    clear: (handle) => pending.delete(handle),
    size: () => pending.size,
    /** The debounce elapses. */
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const t of due) t.callback();
    },
  };
  const editing = createManagedEditing({
    client: () => client,
    text,
    delayMs: DELAY,
    timers,
  });
  editing.open({ document: server.document, etag: server.etag, head });
  /** The editor's spot is the end of the text. */
  const host = {
    mark: () => ({ at: state.text.length }),
    place(mark, insert) {
      text.type(
        state.text.slice(0, mark.at) + insert + state.text.slice(mark.at),
      );
      return true;
    },
    release() {},
  };
  const attach = (failures) =>
    images.attachImage({
      file: png(),
      host,
      editing,
      upload: (file) => images.uploadForDocument(client, DOC, file),
      stillCurrent: () => true,
      fail: (error) => failures.push(images.imageFailureMessage(error)),
    });
  return { server, editing, text, timers, attach };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));
async function drain() {
  for (let i = 0; i < 10; i++) await settled();
}

test("an autosave due during an image upload waits for it; the image is attached and saved once", async () => {
  const { server, editing, text, timers, attach } = uploadWhileEditing();
  // A caption typed just before the paste: its autosave is due 800 ms later, during the upload.
  text.type("Intro\nCaption\n");
  assert.equal(timers.size(), 1);
  server.during = async () => {
    timers.fire();
    await drain();
  };
  const failures = [];
  assert.equal(await attach(failures), "inserted");
  assert.deepEqual(failures, []);
  assert.equal(server.uploads, 1);
  assert.deepEqual(server.saves, [], "nothing was saved during the upload");
  // The release saves the caption and the image together, once.
  timers.fire();
  await drain();
  assert.deepEqual(server.saves, [`Intro\nCaption\n![Shot 1](asset:${ASSET})`]);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  timers.fire();
  await drain();
  assert.equal(server.saves.length, 1);
});

test("a save in flight when an image is pasted settles before the upload reads the document", async () => {
  const { server, editing, text, timers, attach } = uploadWhileEditing();
  text.type("Intro\nCaption\n");
  let open;
  server.gate = new Promise((resolve) => (open = resolve));
  const saving = editing.saveNow();
  assert.deepEqual(server.saves, ["Intro\nCaption\n"]);
  // The save answers while the upload is under way, or before it starts.
  const answered = (async () => {
    await drain();
    open();
    await saving;
  })();
  server.during = () => answered;
  const failures = [];
  const outcome = await attach(failures);
  assert.deepEqual(failures, []);
  assert.equal(outcome, "inserted");
  server.gate = null;
  timers.fire();
  await drain();
  assert.deepEqual(server.saves, [
    "Intro\nCaption\n",
    `Intro\nCaption\n![Shot 1](asset:${ASSET})`,
  ]);
});

test("a refused upload because the document moved on reads the same for 412 and 409", () => {
  const conflict = "This changed while you were working. Reload and try again.";
  assert.equal(
    images.imageFailureMessage(
      new ManagedApiError(412, "precondition-failed", "Precondition failed."),
    ),
    conflict,
  );
  assert.equal(
    images.imageFailureMessage(
      new ManagedApiError(
        409,
        "conflict",
        "Request conflicts with current state.",
      ),
    ),
    conflict,
  );
});

test("uploadAsset refuses an answer for another document", async () => {
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/documents/${DOC}/assets`]: () =>
      respond(201, staged({ documentId: uuid(999) }), { ETag: ETAG }),
  });
  await assert.rejects(
    createManagedClient(fetcher).uploadAsset(
      DOC,
      { file: png(), contentType: "image/png", expectedRevisionId: REV },
      ETAG,
    ),
    { code: "invalid-response" },
  );
});

test("the shared files stay additive and the workspace is untouched", () => {
  const read = (path) => readFileSync(`${root}${path}`, "utf8");
  const refs = read("src/managed/use-document-references.ts");
  assert.equal(refs.split("assetImagesExtension(").length, 2);
  assert.doesNotMatch(
    read("src/managed/markdown-document-workspace.tsx"),
    /document-assets|asset-images|assetImages|assetIds|uploadAsset/i,
  );
  const aids = read("src/managed/authoring/authoring-aids.tsx");
  assert.doesNotMatch(aids, /\bfetch\(/);
  assert.match(aids, /type="file"/);
  assert.match(aids, /accept=\{ASSET_ACCEPT\}/);
  assert.match(aids, /target: window/);
});

test("non-empty text on the clipboard keeps the default paste, whatever else it holds", () => {
  const one = png();
  assert.deepEqual(images.decidePaste([one], "A1\tB1"), { kind: "ignore" });
  assert.deepEqual(images.decidePaste([one, png("b.png")], "cells"), {
    kind: "ignore",
  });
  // Whitespace-only or empty text does not count as text.
  assert.deepEqual(images.decidePaste([one], " \n\t "), {
    kind: "one",
    file: one,
  });
  assert.deepEqual(images.decidePaste([one], ""), { kind: "one", file: one });
  assert.deepEqual(images.decidePaste([one, png("b.png")], "  "), {
    kind: "several",
  });
  const aids = readFileSync(
    `${root}src/managed/authoring/authoring-aids.tsx`,
    "utf8",
  );
  assert.match(aids, /listenForImagePaste/);
  assert.doesNotMatch(aids, /getDomNode\(\)/);
});

test("history and review views draw attached images from the route of what they show", async () => {
  const { RevisionBody } = await load("src/managed/revision-body.tsx");
  const { RevisionPreview } = await load("src/managed/revision-preview.tsx");
  const revision = {
    id: REV,
    yaml: `---\nkind: note\n---\n![Shot](asset:${ASSET})\n`,
    diagnostics: [],
  };
  const body = (images) =>
    renderToStaticMarkup(
      createElement(RevisionBody, {
        title: "T",
        revision,
        kind: "doc",
        images,
      }),
    );
  assert.match(
    imgTags(body({ kind: "proposal", proposalId: PROP }))[0],
    new RegExp(`src="/api/v1/proposals/${PROP}/assets/${ASSET}/content"`),
  );
  assert.match(
    imgTags(body({ kind: "publication", publicationId: PUB }))[0],
    new RegExp(`src="/api/v1/publications/${PUB}/assets/${ASSET}/content"`),
  );
  assert.deepEqual(imgTags(body(null)), []);
  assert.deepEqual(imgTags(body(undefined)), []);
  assert.match(body(null), /Shot/);
  const reviews = readFileSync(`${root}src/managed/reviews-view.tsx`, "utf8");
  assert.match(reviews, /images=\{submittedImages\}/);
  assert.match(reviews, /images=\{baseImages\}/);
  assert.match(reviews, /kind: "proposal", proposalId/);
  assert.match(
    reviews,
    /kind: "publication", publicationId: basePublicationId/,
  );
  const preview = renderToStaticMarkup(
    createElement(RevisionPreview, {
      documentId: DOC,
      revision: {
        ...revision,
        createdAt: "2026-10-15T10:00:00.000Z",
        diagnostics: [],
      },
      name: "After",
      kind: "doc",
    }),
  );
  assert.match(
    imgTags(preview)[0],
    new RegExp(`src="/api/v1/assets/${ASSET}/content\\?revisionId=${REV}"`),
  );
});
