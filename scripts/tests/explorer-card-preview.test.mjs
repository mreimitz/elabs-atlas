/**
 * DG-153 task 16 (owner 2026-10-17: "why the hell are these cards so massive large? and why don't
 * you show a preview in the preview section of the card?"):
 *
 * - the first Atlas picture of a Markdown document's body (attached `asset:` or Image asset
 *   `ws/`), in document order; never a web address, a link, code or front matter;
 * - the page miniature's text: the body's first lines as plain text;
 * - the cover loaders: the content route of what the person reads (the head revision, or the
 *   publication for a reader of the published version), an Image asset's references only when
 *   such an image comes first, the miniature when no picture resolves, an Image asset's one
 *   linked picture;
 * - Home's card parts keep their markup by default; `compact` is the explorer's smaller size,
 *   and the explorer's covers start on the placeholder until the card is near the viewport.
 */
import "./helpers/ssr-client-stores.mjs";
import "./helpers/ssr-client-snapshots.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/explorer-card-preview-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const A1 = uuid(16_001);
const A2 = uuid(16_002);
const IMG = uuid(16_003);
const DOC = uuid(16_010);
const REV = uuid(16_011);
const PUB = uuid(16_012);
const IMG_REV = uuid(16_013);

// ── The first picture of a Markdown body ─────────────────────────────────────────────────

test("a body without an Atlas picture has none: plain text, a web image, a link to an asset", () => {
  assert.deepEqual(ui.markdownCardImages("# Notes\n\nJust text."), []);
  assert.deepEqual(
    ui.markdownCardImages("![Logo](https://example.com/logo.png)"),
    [],
    "a web address is not a picture the document view draws",
  );
  assert.deepEqual(
    ui.markdownCardImages(`See [the diagram](asset:${A1}).`),
    [],
    "a link to an asset is not an image",
  );
  assert.deepEqual(
    ui.markdownCardImages(`![x](asset:${A1.toUpperCase()})`),
    [],
    "only the canonical lower-case asset destination counts",
  );
  assert.deepEqual(
    ui.markdownCardImages("```md\n![x](asset:" + A1 + ")\n```"),
    [],
    "an image in a code block is code",
  );
  assert.deepEqual(
    ui.markdownCardImages(
      `---\nkind: doc\nsummary: "![x](asset:${A1})"\n---\nBody text.`,
    ),
    [],
    "front matter is not the body",
  );
  assert.equal(ui.firstCardImage(""), null);
});

test("the first Atlas picture is found after text, in document order, attached or an Image asset", () => {
  const text = [
    "---",
    "kind: doc",
    "---",
    "# Payments",
    "",
    "An introduction with a [link](https://example.com) and ![web](https://example.com/a.png).",
    "",
    `Then the overview: ![Overview](asset:${A1}) and later ![Second](asset:${A2}).`,
  ].join("\n");
  assert.deepEqual(ui.firstCardImage(text), { kind: "asset", assetId: A1 });
  assert.deepEqual(ui.markdownCardImages(text), [
    { kind: "asset", assetId: A1 },
    { kind: "asset", assetId: A2 },
  ]);
  const mixed = `Intro.\n\n> ![Logo](ws/${IMG})\n\n![Shot](asset:${A1})`;
  assert.deepEqual(ui.markdownCardImages(mixed), [
    { kind: "workspace", reference: `ws/${IMG}`, alt: "Logo" },
    { kind: "asset", assetId: A1 },
  ]);
  const many = Array.from(
    { length: 12 },
    (_, i) => `![p${i}](asset:${uuid(16_100 + i)})`,
  ).join("\n\n");
  assert.equal(
    ui.markdownCardImages(many).length,
    ui.MAX_IMAGE_CANDIDATES,
    "at most eight candidates",
  );
});

// ── The page miniature's text ────────────────────────────────────────────────────────────

test("the excerpt is the body's first lines as plain text, without marks, code, HTML or embeds", () => {
  const text = [
    "---",
    "kind: doc",
    "title: Payments",
    "---",
    "# Payments",
    "",
    "Some **bold** and _quiet_ words with a [link](https://example.com) and `code`.",
    "",
    "```js",
    "const hidden = true;",
    "```",
    "",
    "- first item",
    "- second item",
    "",
    "::diagram{ref=ws/abc}",
    "",
    "<b>html</b> text",
    "",
    `![Shot](asset:${A1})`,
    "",
    "## Next",
  ].join("\n");
  assert.equal(
    ui.markdownExcerpt(text, { title: "Payments" }),
    [
      "Some bold and quiet words with a link and code.",
      "first item",
      "second item",
      "html text",
      "Next",
    ].join("\n"),
  );
  // A first heading that is not the title stays.
  assert.equal(
    ui.markdownExcerpt("# Overview\n\nBody.", { title: "Payments" }),
    "Overview\nBody.",
  );
  assert.equal(ui.markdownExcerpt(""), "");
  assert.equal(ui.markdownExcerpt("---\nkind: doc\n---\n"), "");
});

test("the ids a save writes at the headings are not words of the excerpt", () => {
  const saved =
    "# Payments {#s-d7y}\n\nBody {#kept}\n\n## **Next** {#s-p8k}\n\n## {#s-q2m}\n\n## Write `{#id}`";
  assert.equal(
    ui.markdownExcerpt(saved, { title: "Payments" }),
    "Body {#kept}\nNext\nWrite {#id}",
  );
  assert.equal(
    ui.markdownExcerpt(saved),
    "Payments\nBody {#kept}\nNext\nWrite {#id}",
  );
});

test("a long excerpt is cut with an ellipsis", () => {
  const long = "word ".repeat(200);
  const excerpt = ui.markdownExcerpt(long, { max: 40 });
  assert.ok(excerpt.endsWith("…"), excerpt);
  assert.ok(excerpt.length <= 41, excerpt);
});

// ── The cover loaders ────────────────────────────────────────────────────────────────────

const draft = (extra = {}) => ({
  id: DOC,
  folderId: uuid(16_020),
  title: "Payments",
  kind: "doc",
  headRevisionId: REV,
  ...extra,
});
const published = (extra = {}) => ({
  id: DOC,
  folderId: uuid(16_020),
  title: "Payments",
  kind: "doc",
  publicationId: PUB,
  publicationNumber: 1,
  ...extra,
});

/** A client that answers the reads a cover makes, and records them. */
function stubClient(text, { references = [], images = [] } = {}) {
  const calls = [];
  const client = {
    getRevisionSnapshot: async (...args) => {
      calls.push(["getRevisionSnapshot", ...args.slice(0, 2)]);
      return { root: { yaml: text }, components: [], catalog: [] };
    },
    getRevision: async (...args) => {
      calls.push(["getRevision", ...args.slice(0, 2)]);
      return { yaml: text };
    },
    getPublicationSnapshot: async (publicationId) => {
      calls.push(["getPublicationSnapshot", publicationId]);
      return {
        snapshot: { root: { yaml: text }, components: [], catalog: [] },
      };
    },
    documentReferences: async (documentId, revisionId, view) => {
      calls.push(["documentReferences", documentId, revisionId, view]);
      return { images: references };
    },
    publicationReferences: async (publicationId, view) => {
      calls.push(["publicationReferences", publicationId, view]);
      return { images: references };
    },
    revisionImages: async (documentId, revisionId) => {
      calls.push(["revisionImages", documentId, revisionId]);
      return images;
    },
    publicationImages: async (publicationId) => {
      calls.push(["publicationImages", publicationId]);
      return images;
    },
  };
  return { client, calls };
}

const signal = () => new AbortController().signal;

test("a Markdown cover draws its first attached picture from the head revision for a writer", async () => {
  ui.clearManagedCompiledCache();
  const { client, calls } = stubClient(
    `Intro.\n\n![Shot](asset:${A1})\n\n![Later](asset:${A2})`,
  );
  const preview = await ui.loadMarkdownPreview(draft(), signal(), client);
  assert.deepEqual(preview, {
    kind: "image",
    src: `/api/v1/assets/${A1}/content?revisionId=${REV}`,
  });
  assert.deepEqual(
    calls.map((call) => call[0]),
    ["getRevisionSnapshot"],
    "one text read; no references for an attached image",
  );
});

test("a reader of the published version gets the publication's route", async () => {
  ui.clearManagedCompiledCache();
  const { client, calls } = stubClient(`![Shot](asset:${A1})`);
  const preview = await ui.loadMarkdownPreview(published(), signal(), client);
  assert.deepEqual(preview, {
    kind: "image",
    src: `/api/v1/publications/${PUB}/assets/${A1}/content`,
  });
  assert.deepEqual(calls, [["getPublicationSnapshot", PUB]]);
});

test("an Image asset's picture first in the text comes from the text's references", async () => {
  ui.clearManagedCompiledCache();
  const entry = {
    reference: `ws/${IMG}`,
    status: "draft",
    target: {
      documentId: IMG,
      kind: "image",
      title: "Logo",
      revisionId: IMG_REV,
      publicationId: null,
    },
    image: { assetId: A2, contentType: "image/png" },
  };
  const { client, calls } = stubClient(
    `![Logo](ws/${IMG})\n\n![Shot](asset:${A1})`,
    { references: [entry] },
  );
  const preview = await ui.loadMarkdownPreview(draft(), signal(), client);
  assert.deepEqual(preview, {
    kind: "image",
    src: `/api/v1/assets/${A2}/content?revisionId=${IMG_REV}`,
  });
  assert.deepEqual(calls[1], ["documentReferences", DOC, REV, "live"]);

  // Restricted to this person: the next picture is shown instead.
  ui.clearManagedCompiledCache();
  const restricted = stubClient(`![Logo](ws/${IMG})\n\n![Shot](asset:${A1})`, {
    references: [{ reference: `ws/${IMG}`, status: "restricted" }],
  });
  assert.deepEqual(
    await ui.loadMarkdownPreview(draft(), signal(), restricted.client),
    { kind: "image", src: `/api/v1/assets/${A1}/content?revisionId=${REV}` },
  );
});

test("without a picture (or only a web image) the cover is the page miniature", async () => {
  ui.clearManagedCompiledCache();
  const { client } = stubClient(
    "# Payments\n\nHow money moves.\n\n![Web](https://example.com/a.png)",
  );
  assert.deepEqual(await ui.loadMarkdownPreview(draft(), signal(), client), {
    kind: "excerpt",
    text: "How money moves.",
    info: { design: "plain", kindLabel: null },
  });
});

test("an Image asset's cover is the one picture its version links", async () => {
  const image = (id, scope) => ({
    id,
    contentType: "image/png",
    contentUrl: scope,
  });
  const { client, calls } = stubClient("", {
    images: [image(A1, `/api/v1/assets/${A1}/content`)],
  });
  assert.deepEqual(
    await ui.loadImagePreview(draft({ kind: "image" }), signal(), client),
    { kind: "image", src: `/api/v1/assets/${A1}/content?revisionId=${REV}` },
  );
  assert.deepEqual(calls, [["revisionImages", DOC, REV]]);

  const reader = stubClient("", {
    images: [image(A1, `/api/v1/publications/${PUB}/assets/${A1}/content`)],
  });
  assert.deepEqual(
    await ui.loadImagePreview(
      published({ kind: "image" }),
      signal(),
      reader.client,
    ),
    { kind: "image", src: `/api/v1/publications/${PUB}/assets/${A1}/content` },
  );

  const two = stubClient("", {
    images: [image(A1, "x"), image(A2, "y")],
  });
  assert.deepEqual(
    await ui.loadImagePreview(draft({ kind: "image" }), signal(), two.client),
    { kind: "none" },
    "a version linking no single picture shows the glyph",
  );
});

test("a Media picture's cover goes through the listing's revision when that revision links it", () => {
  assert.equal(
    ui.mediaCoverUrl(REV, { assetId: A1, linkedInHead: true }),
    `/api/v1/assets/${A1}/content?revisionId=${REV}`,
  );
  assert.equal(
    ui.mediaCoverUrl(REV, { assetId: A1, linkedInHead: false }),
    `/api/v1/assets/${A1}/content`,
  );
  assert.equal(
    ui.mediaCoverUrl(undefined, { assetId: A1, linkedInHead: true }),
    `/api/v1/assets/${A1}/content`,
  );
  assert.equal(
    ui.mediaCoverUrl(REV, { assetId: "../x", linkedInHead: false }),
    null,
  );
});

// ── Home's parts: unchanged by default, compact for the explorer ─────────────────────────

const card = (compact) =>
  renderToStaticMarkup(
    h(ui.CoverCard, {
      resourceId: "r1",
      compact,
      cover: h(ui.CoverFrame, { compact }, "art"),
      badges: "badge",
      title: "Title",
      locationIcon: "i",
      location: "Owner",
    }),
  );

test("Home's cover card keeps its size; compact is shorter, tighter and smaller", () => {
  const home = card(undefined);
  assert.match(home, /<div class="h-48 shrink-0">/);
  assert.match(
    home,
    /class="relative h-full min-h-48 overflow-hidden border-b border-border bg-surface-muted"/,
  );
  assert.match(
    home,
    /<div data-slot="browser-cover-art" class="relative h-full min-h-48">/,
  );
  assert.match(home, /class="flex min-w-0 flex-1 flex-col gap-3 p-5"/);
  assert.match(
    home,
    /<h3 class="[^"]*text-subtitle[^"]*font-semibold text-balance"/,
  );
  assert.match(home, /class="mt-auto flex min-w-0 items-center gap-3 pt-3"/);
  assert.match(
    home,
    /class="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-surface-muted text-muted-foreground"/,
  );

  const compact = card(true);
  assert.match(compact, /<div class="h-32 shrink-0">/);
  assert.match(compact, /min-h-32 overflow-hidden/);
  assert.doesNotMatch(compact, /min-h-48|h-48|p-5|size-9|text-subtitle/);
  assert.match(compact, /class="flex min-w-0 flex-1 flex-col gap-2 p-3"/);
  assert.match(
    compact,
    /<h3 class="[^"]*text-body font-semibold text-balance"/,
  );
  assert.match(compact, /class="flex size-7 shrink-0/);

  assert.equal(
    ui.COVER_GRID_CLASS,
    "grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5",
  );
  assert.equal(
    ui.COVER_GRID_COMPACT_CLASS,
    "grid grid-cols-[repeat(auto-fill,minmax(min(100%,12.5rem),1fr))] gap-4",
  );
});

test("the placeholder and the drawing's cover shrink only when compact", () => {
  const Icon = (props) => h("svg", props);
  const place = (props) =>
    renderToStaticMarkup(
      h(ui.CoverPlaceholder, { icon: Icon, label: "Folder", ...props }),
    );
  assert.match(
    place({}),
    /class="flex size-full flex-col items-center justify-center px-5 py-6 gap-5"[\s\S]*class="text-muted-foreground size-10"/,
  );
  assert.match(place({ large: true }), /size-24 stroke-\[1\.25\]/);
  assert.match(
    place({ large: true, compact: true }),
    /size-16 stroke-\[1\.25\]/,
  );
  assert.match(place({ compact: true }), /gap-2 px-3 py-3[\s\S]*size-8/);

  const drawing = (compact) =>
    renderToStaticMarkup(
      h(ui.DiagramCardPreview, {
        compiled: null,
        title: "D",
        identity: "d",
        compact,
      }),
    );
  assert.match(
    drawing(false),
    /data-slot="diagram-card-preview" class="h-48 w-full"/,
  );
  assert.match(
    drawing(true),
    /data-slot="diagram-card-preview" class="h-32 w-full"/,
  );
});

test("an explorer cover starts on the kind's placeholder until it nears the viewport", () => {
  ui.clearCardPreviews();
  const doc = renderToStaticMarkup(
    h(ui.DocumentPreviewCover, { listing: draft(), compact: true }),
  );
  assert.match(doc, /data-cover="loading"/);
  assert.match(doc, /min-h-32/);
  assert.match(doc, />Document</);
  assert.doesNotMatch(doc, /<img/);

  const media = renderToStaticMarkup(
    h(ui.MediaItemCover, {
      documentId: DOC,
      item: {
        id: uuid(16_030),
        folderId: null,
        name: "Shot",
        kind: "picture",
        assetId: A1,
        contentType: "image/png",
        byteLength: 10,
        contentHash: "a".repeat(64),
        createdAt: "2026-10-17T09:00:00Z",
        createdBy: { id: uuid(16_031), displayName: "Ada" },
        linkedInHead: false,
        etag: '"e"',
      },
      icon: (props) => h("svg", props),
      label: "Picture",
      compact: true,
    }),
  );
  assert.match(media, /data-cover="loading"/);
  assert.match(media, /size-16 stroke-\[1\.25\]/);
  assert.doesNotMatch(media, /<img/);
});
