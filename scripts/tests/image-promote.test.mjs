/**
 * DG-145 step 5: promoting an attached image and drawing Image asset references. The rewrite
 * changes only the matching image destinations (one undo restores the text), the side panel
 * model finds the image under the caret, the preview model draws each resolver status, and the
 * promote refusals read as Atlas's own sentences with one idempotency key per submission.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const inspector = await load("src/managed/authoring/image-inspector.ts");
const view = await load("src/managed/authoring/image-inspector-view.tsx");
const promoteMod = await load("src/managed/authoring/image-promote.ts");
const ext = await load("src/managed/document-asset-images-extension.tsx");
const { DocumentationMarkdown } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { createBodyExtensions } = await load(
  "src/managed/use-document-references.ts",
);
const embeds = await load("src/managed/document-embeds.ts");
const { hasImageDestination } = await load(
  "src/managed/authoring/lazy-directive-inspector.tsx",
);
const { refusedFolderIds } = await load(
  "src/managed/authoring/image-promote-dialog.tsx",
);
const { includedReferences } = await load(
  "src/managed/figures/document-include.tsx",
);
const { ManagedApiError } = await load("src/managed/client.ts");

const ASSET = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const OTHER = "1c9f7d2f-4b63-4e8f-8d52-6a3b8eaf2c41";
const NEW = uuid(501);
const IMG = uuid(502);
const REV = uuid(503);
const PUB = uuid(504);
const DOC = uuid(505);

// ── The rewrite ──────────────────────────────────────────────────────────────────────────

const doc = (dest) =>
  [
    "---",
    "title: Notes",
    "---",
    "",
    `Plain ![one](${dest}) and angle ![two](<${dest}> "t") here.`,
    `A link [not an image](asset:${ASSET}) stays, so does \`![code](asset:${ASSET})\`.`,
    "",
    "```",
    `![fenced](asset:${ASSET})`,
    "```",
    "",
    `![other](asset:${OTHER})`,
    `![again](${dest})`,
    `Final ![wrapped\\]](${dest}) and a ws ![ws](ws/${IMG}).`,
    "",
  ].join("\n");

test("the rewrite changes only the matching image destinations, angle form included", () => {
  const text = doc(`asset:${ASSET}`);
  const edits = inspector.promoteEdits(text, ASSET, NEW);
  assert.equal(edits.length, 4);
  const rewritten = inspector.applyTextEdits(text, edits);
  // Exactly the four image destinations differ; the code span, fence, link and the other
  // asset keep their `asset:` text, every other byte is the same.
  assert.equal(rewritten, doc(`ws/${NEW}`));
  assert.ok(rewritten.includes(`![two](<ws/${NEW}> "t")`));
  for (const kept of [
    `\`![code](asset:${ASSET})\``,
    `![fenced](asset:${ASSET})`,
    `[not an image](asset:${ASSET})`,
    `![other](asset:${OTHER})`,
  ])
    assert.ok(rewritten.includes(kept), kept);
});

test("a document without that image has no edits, and front matter is left alone", () => {
  assert.deepEqual(inspector.promoteEdits("No images.", ASSET, NEW), []);
  const text = `---\nnote: "![x](asset:${ASSET})"\n---\n![y](asset:${ASSET})\n`;
  const out = inspector.applyTextEdits(
    text,
    inspector.promoteEdits(text, ASSET, NEW),
  );
  assert.equal(
    out,
    `---\nnote: "![x](asset:${ASSET})"\n---\n![y](ws/${NEW})\n`,
  );
});

/** A model of Monaco's editor: offsets to positions, edits between undo stops as one undo step. */
function fakeEditor(initial) {
  let text = initial;
  const undo = [];
  let stopped = false;
  const calls = { executeEdits: 0, stops: [] };
  const lines = () => text.split("\n");
  const offsetOf = (pos) => {
    let at = 0;
    const all = lines();
    for (let i = 0; i < pos.lineNumber - 1; i += 1) at += all[i].length + 1;
    return at + pos.column - 1;
  };
  return {
    calls,
    text: () => text,
    undoDepth: () => undo.length,
    undo() {
      text = undo.pop();
    },
    getModel: () => ({
      getValue: () => text,
      getPositionAt(offset) {
        const before = text.slice(0, offset).split("\n");
        return {
          lineNumber: before.length,
          column: before[before.length - 1].length + 1,
        };
      },
    }),
    pushUndoStop() {
      calls.stops.push(calls.executeEdits);
      stopped = true;
      return true;
    },
    executeEdits(_source, edits) {
      calls.executeEdits += 1;
      if (stopped) undo.push(text);
      stopped = false;
      const ordered = edits
        .map((e) => ({
          start: offsetOf({
            lineNumber: e.range.startLineNumber,
            column: e.range.startColumn,
          }),
          end: offsetOf({
            lineNumber: e.range.endLineNumber,
            column: e.range.endColumn,
          }),
          text: e.text,
        }))
        .sort((a, b) => b.start - a.start);
      for (const e of ordered)
        text = text.slice(0, e.start) + e.text + text.slice(e.end);
      return true;
    },
  };
}

test("the editor rewrite is one edit and one undo restores the text", () => {
  const original = doc(`asset:${ASSET}`);
  const editor = fakeEditor(original);
  const changed = promoteMod.rewriteAttachedImage(editor, ASSET, NEW);
  assert.equal(changed, 4);
  assert.equal(editor.calls.executeEdits, 1);
  // One undo stop before the single edit call and one after it.
  assert.deepEqual(editor.calls.stops, [0, 1]);
  assert.equal(editor.undoDepth(), 1);
  assert.equal(
    editor.text(),
    inspector.applyTextEdits(
      original,
      inspector.promoteEdits(original, ASSET, NEW),
    ),
  );
  editor.undo();
  assert.equal(editor.text(), original);
  // Nothing to rewrite: no edit, no undo step.
  const none = fakeEditor("No images.");
  assert.equal(promoteMod.rewriteAttachedImage(none, ASSET, NEW), 0);
  assert.equal(none.calls.executeEdits, 0);
  assert.equal(none.undoDepth(), 0);
});

// ── The side panel ───────────────────────────────────────────────────────────────────────

const refs = (images) => ({
  view: "live",
  documentId: DOC,
  revisionId: REV,
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [],
  images,
});
const entry = (status, over = {}) => ({
  reference: `ws/${IMG}`,
  status,
  target: {
    documentId: IMG,
    kind: "image",
    title: "Logo",
    revisionId: REV,
    publicationId: status === "draft" ? null : PUB,
  },
  image: {
    assetId: ASSET,
    contentType: "image/png",
    alt: "Descriptor alt",
    caption: "A caption",
    credit: "Someone",
  },
  ...over,
});

test("the side panel model: an attached image under the caret offers promote, a read-only editor does not", () => {
  const text = `Intro\n\n![The \\[logo\\]](asset:${ASSET})\n\nAfter\n`;
  const inside = text.indexOf("logo");
  const model = inspector.inspectImageAt(text, inside, null, false);
  assert.equal(model.kind, "attached");
  assert.equal(model.assetId, ASSET);
  assert.equal(model.alt, "The [logo]");
  assert.equal(model.canPromote, true);
  assert.equal(
    inspector.inspectImageAt(text, inside, null, true).canPromote,
    false,
  );
  // At the image's boundaries; not on the text around it.
  assert.ok(inspector.inspectImageAt(text, text.indexOf("!["), null, false));
  assert.equal(inspector.inspectImageAt(text, 2, null, false), null);
  assert.equal(
    inspector.inspectImageAt(text, text.indexOf("After"), null, false),
    null,
  );
  // Code spans, fences and links are not images.
  const code = `\`![a](asset:${ASSET})\` [l](asset:${ASSET})\n`;
  assert.equal(inspector.inspectImageAt(code, 5, null, false), null);
  assert.equal(
    inspector.inspectImageAt(code, code.indexOf("[l]"), null, false),
    null,
  );
});

test("the side panel model: a ws image shows the resolved title; restricted shows nothing else", () => {
  const text = `![Logo](ws/${IMG})\n`;
  const some = inspector.inspectImageAt(
    text,
    3,
    refs([entry("published")]),
    false,
  );
  assert.equal(some.kind, "workspace");
  assert.equal(some.title, "Logo");
  assert.equal(some.restricted, false);
  assert.match(some.route, new RegExp(IMG));
  const restricted = inspector.inspectImageAt(
    text,
    3,
    refs([{ reference: `ws/${IMG}`, status: "restricted" }]),
    false,
  );
  assert.deepEqual(
    { ...restricted, range: undefined },
    {
      kind: "workspace",
      documentId: IMG,
      range: undefined,
      restricted: true,
      title: null,
      state: null,
      route: null,
    },
  );
  const unresolved = inspector.inspectImageAt(text, 3, null, false);
  assert.equal(unresolved.state, "unresolved");
  assert.equal(unresolved.route, null);
});

test("the section view: the button only for a writable attached image, text nodes only", () => {
  const html = (section) =>
    renderToStaticMarkup(
      h(view.ImageInspectorView, { section, onPromote() {} }),
    );
  const attached = inspector.inspectImageAt(
    `![<b>x</b>](asset:${ASSET})`,
    3,
    null,
    false,
  );
  const writable = html(attached);
  assert.match(writable, /Promote to Image asset/);
  assert.ok(!writable.includes("<b>x</b>"));
  assert.match(writable, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(html({ ...attached, canPromote: false }), /Promote/);
  const restricted = html(
    inspector.inspectImageAt(
      `![a](ws/${IMG})`,
      3,
      refs([{ reference: `ws/${IMG}`, status: "restricted" }]),
      false,
    ),
  );
  assert.match(restricted, />restricted</);
  assert.doesNotMatch(restricted, /href=|Open|Logo/);
  const open = html(
    inspector.inspectImageAt(
      `![a](ws/${IMG})`,
      3,
      refs([entry("published")]),
      false,
    ),
  );
  assert.match(open, /Logo/);
  assert.match(open, />Open</);
});

test("the promote defaults: title and alt from the alt text, 'Image' when empty", () => {
  assert.deepEqual(inspector.promoteDefaults("A  \\[big\\] cat"), {
    title: "A [big] cat",
    alt: "A [big] cat",
  });
  assert.deepEqual(inspector.promoteDefaults(""), { title: "Image", alt: "" });
});

// ── The preview ──────────────────────────────────────────────────────────────────────────

test("the preview model: the picture address each status calls for", () => {
  const published = ext.workspaceImageDrawing(entry("published"), "");
  assert.equal(
    published.src,
    `/api/v1/publications/${PUB}/assets/${ASSET}/content`,
  );
  assert.equal(published.alt, "Descriptor alt");
  assert.equal(published.caption, "A caption");
  assert.equal(published.credit, "Someone");
  assert.equal(published.draft, false);
  const draft = ext.workspaceImageDrawing(entry("draft"), "Mine");
  assert.equal(draft.src, `/api/v1/assets/${ASSET}/content?revisionId=${REV}`);
  assert.equal(draft.alt, "Mine");
  assert.equal(draft.draft, true);
  const withdrawn = ext.workspaceImageDrawing(entry("withdrawn"), "Mine");
  assert.deepEqual(withdrawn, {
    kind: "withdrawn",
    title: "Logo",
    note: "Withdrawn. Last approved title shown.",
    caption: "A caption",
    credit: "Someone",
  });
  assert.equal("src" in withdrawn, false);
  const restricted = ext.workspaceImageDrawing(
    { reference: `ws/${IMG}`, status: "restricted" },
    "Mine",
  );
  assert.deepEqual(restricted, {
    kind: "restricted",
    note: "This image is not available to you.",
  });
  assert.equal(
    ext.workspaceImageDrawing(
      { reference: `ws/${IMG}`, status: "over-budget" },
      "x",
    ),
    null,
  );
  assert.equal(ext.workspaceImageDrawing(undefined, "x"), null);
});

const markup = (text, images, source = null) =>
  renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      extensions: [ext.assetImagesExtension(source, images)],
    }),
  );
const imgTags = (m) => m.match(/<img\b[^>]*>/g) ?? [];

test("the preview draws a ws image from its entry: picture, caption, credit and notes as text", () => {
  const text = `![Mine](ws/${IMG})`;
  const published = markup(text, [entry("published")]);
  assert.equal(imgTags(published).length, 1);
  assert.match(
    imgTags(published)[0],
    new RegExp(`src="/api/v1/publications/${PUB}/assets/${ASSET}/content"`),
  );
  assert.match(imgTags(published)[0], /alt="Mine"/);
  assert.doesNotMatch(imgTags(published)[0], /srcset|href|title=|onerror/);
  assert.match(published, />A caption</);
  assert.match(published, />Someone</);
  assert.doesNotMatch(published, /Draft/);

  const draft = markup(text, [entry("draft")]);
  assert.match(
    imgTags(draft)[0],
    /\/api\/v1\/assets\/.*\/content\?revisionId=/,
  );
  assert.match(draft, /Draft — readers will not see this/);

  const withdrawn = markup(text, [entry("withdrawn")]);
  assert.equal(imgTags(withdrawn).length, 0);
  assert.match(withdrawn, /Withdrawn\. Last approved title shown\./);
  assert.match(withdrawn, />A caption</);
  // The last approved title is drawn, as the embed placeholder does.
  assert.match(withdrawn, />Logo</);
  assert.equal(
    ext.workspaceImageDrawing(entry("withdrawn"), "Mine").title,
    "Logo",
  );

  // The descriptor's alt fills an empty one; hostile text is escaped, never markup.
  const filled = markup(`![](ws/${IMG})`, [
    entry("published", {
      image: {
        assetId: ASSET,
        contentType: "image/png",
        alt: "<script>1</script>",
        caption: "<b>bold</b>",
      },
    }),
  ]);
  assert.match(imgTags(filled)[0], /alt="&lt;script&gt;1&lt;\/script&gt;"/);
  assert.ok(!filled.includes("<b>bold</b>"));
});

test("a restricted entry says only that the image is not available; no entry or over budget keeps the alt text", () => {
  const text = `![Secret alt](ws/${IMG})`;
  const restricted = markup(text, [
    { reference: `ws/${IMG}`, status: "restricted" },
  ]);
  assert.equal(imgTags(restricted).length, 0);
  assert.match(restricted, /This image is not available to you\./);
  for (const leaked of ["Secret alt", "Logo", ASSET, IMG, "/api/v1"])
    assert.ok(!restricted.includes(leaked), leaked);
  for (const images of [
    [],
    undefined,
    [{ reference: `ws/${IMG}`, status: "over-budget" }],
    [entry("published", { reference: `ws/${NEW}` })],
  ]) {
    const kept = markup(text, images);
    assert.equal(imgTags(kept).length, 0);
    assert.match(kept, /Secret alt/);
  }
  // Attached images and ws images draw side by side.
  const both = markup(
    `![a](asset:${ASSET}) ![b](ws/${IMG})`,
    [entry("published")],
    { kind: "document" },
  );
  assert.equal(imgTags(both).length, 2);
});

test("the page's body extensions draw ws images from the references' images", () => {
  const build = createBodyExtensions();
  const text = `![Mine](ws/${IMG})`;
  const draw = (references) =>
    renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text,
        extensions: build(text, references, "d:x"),
      }),
    );
  assert.equal(imgTags(draw(refs([entry("published")]))).length, 1);
  assert.equal(imgTags(draw(refs([]))).length, 0);
});

// ── Promote ──────────────────────────────────────────────────────────────────────────────

const refused = (status, code, message = "names Logo.png and the picture") =>
  new ManagedApiError(status, code, message);

test("the promote refusal messages are Atlas's sentences, never the server's text", () => {
  const msg = promoteMod.promoteFailureMessage;
  assert.equal(
    msg(refused(404, "not-found")),
    "This image can't be promoted into that folder from here.",
  );
  assert.equal(
    msg(refused(400, "invalid-request")),
    "Image assets can't be kept in that folder. Choose another.",
  );
  assert.match(msg(refused(413, "request-too-large")), /too long/);
  assert.equal(
    msg(refused(409, "conflict")),
    "This changed while you were working. Reload and try again.",
  );
  assert.equal(
    msg(refused(422, "validation-failed")),
    "Atlas could not accept this because it is not valid.",
  );
  assert.equal(
    msg(new TypeError("boom")),
    "Atlas hit an unexpected problem: boom",
  );
  for (const error of [
    refused(404, "not-found"),
    refused(400, "invalid-request"),
    refused(413, "request-too-large"),
    refused(409, "conflict"),
    refused(500, "service-unavailable"),
  ])
    assert.doesNotMatch(msg(error), /Logo\.png|picture/);
});

test("one idempotency key per submission: a retry reuses it, a changed input or a success starts anew", async () => {
  let n = 0;
  const keys = promoteMod.createPromoteKeys(() => uuid(700 + n++));
  const seen = [];
  let fail = true;
  const client = {
    promoteImage: async (documentId, input, key) => {
      seen.push({ documentId, input, key });
      if (fail) throw refused(500, "service-unavailable");
      return { value: { id: NEW }, etag: '"e"' };
    },
  };
  const input = promoteMod.promoteInput(ASSET, {
    folderId: uuid(9),
    title: " Logo ",
    alt: "",
    caption: " Cap ",
    credit: "  ",
  });
  assert.deepEqual(input, {
    assetId: ASSET,
    folderId: uuid(9),
    title: "Logo",
    caption: "Cap",
  });
  await assert.rejects(promoteMod.promote(client, keys, DOC, input));
  await assert.rejects(promoteMod.promote(client, keys, DOC, input));
  assert.equal(seen[0].key, seen[1].key);
  assert.match(seen[0].key, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  // Another input is another submission.
  await assert.rejects(
    promoteMod.promote(client, keys, DOC, { ...input, title: "Other" }),
  );
  assert.notEqual(seen[2].key, seen[0].key);
  // A success settles it: the next submission, even of the same input, gets a new key.
  fail = false;
  const created = await promoteMod.promote(client, keys, DOC, input);
  assert.equal(created.id, NEW);
  const afterSuccess = seen.at(-1).key;
  await promoteMod.promote(client, keys, DOC, input);
  assert.notEqual(seen.at(-1).key, afterSuccess);
});

test("an included part's images come from the include entry's own list", () => {
  const text = `::include{ref=ws/${DOC}}\n`;
  const own = [entry("published")];
  const references = {
    ...refs([]),
    embeds: [
      {
        directive: 0,
        name: "include",
        reference: `ws/${DOC}`,
        status: "published",
        target: {
          documentId: DOC,
          kind: "doc",
          title: "Part",
          revisionId: REV,
          publicationId: PUB,
        },
        embeds: [],
        images: own,
      },
    ],
  };
  const [include] = embeds.documentBodyModel(text, references).embeds;
  assert.equal(include.images, own);
});

test("the rewrite leaves a research-bundle part head (marker line and front matter) unchanged", () => {
  const head = [
    `::part{path="sources/a"}`,
    "---",
    `note: ![x](asset:${ASSET})`,
    "---",
  ];
  const top = [
    "---",
    "kind: research",
    "type: Research Topic",
    "title: Notes",
    "---",
    `![scope](asset:${ASSET})`,
    "",
  ];
  const text = [...top, ...head, `![body](asset:${ASSET})`, ""].join("\n");
  const out = inspector.applyTextEdits(
    text,
    inspector.promoteEdits(text, ASSET, NEW),
  );
  assert.equal(
    out,
    [...top, ...head, `![body](asset:${ASSET})`, ""]
      .join("\n")
      .replaceAll(`![scope](asset:${ASSET})`, `![scope](ws/${NEW})`)
      .replaceAll(`![body](asset:${ASSET})`, `![body](ws/${NEW})`),
  );
});

test("the image check on every change is linear and matches both forms", () => {
  for (const dest of [`asset:${ASSET}`, `ws/${IMG}`, `<asset:${ASSET}>`])
    assert.ok(hasImageDestination(`Text ![a](${dest}) more`), dest);
  assert.ok(hasImageDestination(`![a](\n  ws/${IMG})`));
  for (const text of [
    "",
    "![a](https://x/y.png)",
    "![a] (ws/x)",
    "ws/x asset:y",
  ])
    assert.ok(!hasImageDestination(text), text);
  for (const hostile of ["![".repeat(1_000_000), "](".repeat(1_000_000)]) {
    const started = performance.now();
    assert.equal(hasImageDestination(hostile), false);
    assert.ok(performance.now() - started < 200, "bounded time");
  }
});

test("Public Catalog and everything under it are refused as a home for an image; the former Public Components under Assets and Personal folders of those names are ordinary", () => {
  const folder = (id, parentId, slot = null) => ({
    id,
    parentId,
    name: id,
    slot,
  });
  const folders = [
    folder("p-root", null),
    folder("p-diagrams", "p-root"),
    folder("p-comp", "p-root", "personal-components"),
    folder("p-comp-child", "p-comp"),
    folder("p-comp-grand", "p-comp-child"),
    folder("p-cat", "p-root", "personal-catalog"),
    folder("p-cat-child", "p-cat"),
    folder("p-plain", "p-root"),
    // DG-298: the former Public Components is an ordinary folder under Assets.
    folder("pub-assets", null, "public-assets"),
    folder("pub-comp", "pub-assets"),
    folder("pub-comp-child", "pub-comp"),
    folder("pub-cat", null, "catalog-root"),
    folder("pub-cat-child", "pub-cat"),
    folder("shared", null),
  ];
  const refusedIds = refusedFolderIds(folders);
  assert.deepEqual([...refusedIds].sort(), ["pub-cat", "pub-cat-child"].sort());
  for (const ok of [
    "pub-assets",
    "pub-comp",
    "pub-comp-child",
    "p-root",
    "p-diagrams",
    "p-plain",
    "shared",
    "p-comp",
    "p-comp-child",
    "p-comp-grand",
    "p-cat",
    "p-cat-child",
  ])
    assert.ok(!refusedIds.has(ok), ok);
});

test("an included part draws from its own include entry's images, never the root's", () => {
  const part = {
    documentId: DOC,
    revisionId: REV,
    publicationId: PUB,
  };
  const own = [entry("published")];
  const references = includedReferences(part, { embeds: [] }, own);
  assert.equal(references.images, own);
  assert.equal(references.documentId, DOC);
  assert.equal(
    includedReferences(part, { embeds: [] }, undefined).images,
    undefined,
  );
  // Drawn through the page's builder, the included text shows its own entry's picture.
  const text = `![Mine](ws/${IMG})`;
  const draw = (r) =>
    renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text,
        extensions: createBodyExtensions()(text, r, "d:x"),
      }),
    );
  assert.equal(imgTags(draw(references)).length, 1);
  assert.equal(
    imgTags(draw(includedReferences(part, { embeds: [] }, undefined))).length,
    0,
  );
});

test("a reload of the references keeps the last images for the same scope and drops them for another", () => {
  const build = createBodyExtensions();
  const text = `![Mine](ws/${IMG})`;
  const draw = (references, scope) =>
    imgTags(
      renderToStaticMarkup(
        h(DocumentationMarkdown, {
          text,
          extensions: build(text, references, scope),
        }),
      ),
    ).length;
  assert.equal(draw(refs([entry("published")]), "d:a"), 1);
  // The reload is in flight (null), and a failed one: still drawn.
  assert.equal(draw(null, "d:a"), 1);
  // Another document: nothing until its own answer.
  assert.equal(draw(null, "d:b"), 0);
  assert.equal(draw(null, "d:a"), 0);
  assert.equal(draw(refs([entry("published")]), "d:b"), 1);
  // An answer without images replaces the kept ones.
  assert.equal(draw(refs([]), "d:b"), 0);
  assert.equal(draw(null, "d:b"), 0);
});
