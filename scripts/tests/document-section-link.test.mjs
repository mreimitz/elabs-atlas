/**
 * DG-147 step 2: the hosted card's section link. The reader runs over the real managed client
 * and a scripted fetch (no network, no server), which records every request, so "nothing is
 * read" is checked, not assumed. The dialog's body is rendered statically from the state the
 * reader returns; the action is rendered closed. Opening, Esc and focus return are checked in a
 * real browser by `document-section-link-browser.mjs`.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  documentBody,
  errorBody,
  respond,
  revision,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window ??= {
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

// A server, not `runnerImport`: the reader loads the body extension only when it draws a section.
const server = await ssrTestServer(root);
after(() => server.close());
const M = await server.ssrLoadModule(
  `${root}/scripts/tests/helpers/document-section-link-entry.ts`,
);
const L = M.DOCUMENT_SECTION_LABELS;
M.setManagedRoutes(true);

const lines = (...parts) => parts.join("\n");
/** The words a rendered body shows. */
const textOf = (html) => html.replace(/<[^>]+>/g, "");
const V1 = "GET /api/v1/documents";

/**
 * A Markdown document: a section holding an internal block (a heading inside a container ends no
 * section outside it), a later one. `marker` tells versions apart.
 */
const docText = (marker) =>
  lines(
    "---",
    "kind: note",
    "---",
    "# Guide {#guide}",
    "",
    "Guide intro words.",
    "",
    "## Setup {#setup}",
    "",
    `Setup ${marker} words.`,
    "",
    ":::internal",
    "## Secrets {#secrets}",
    "",
    "Internal words.",
    ":::",
    "",
    "## Later {#later}",
    "",
    "Later words.",
    "",
  );

/** A research document: a topic and two parts, each with its own section. */
const RESEARCH = lines(
  "---",
  "kind: research",
  "title: Bundle",
  "---",
  "# Topic {#topic}",
  "",
  "Topic words.",
  "",
  '::part{path="notes/a"}',
  "---",
  "title: A",
  "---",
  "## Method {#method}",
  "",
  "Method words.",
  "",
  '::part{path="notes/b"}',
  "---",
  "title: B",
  "---",
  "## Other {#other}",
  "",
  "Other words.",
  "",
);

/** The routes of a document its reader may author: the head and its text. */
function authorRoutes(id, yaml, title = "Platform guide") {
  const rev = uuid();
  return {
    [`${V1}/${id}`]: () =>
      respond(
        200,
        documentBody({ id, kind: "doc", title, headRevisionId: rev }),
        { ETag: '"4"' },
      ),
    [`${V1}/${id}/revisions/${rev}`]: () =>
      respond(200, revision({ id: rev, documentId: id, yaml })),
  };
}

/** The routes of a document its reader may only read as published. */
function readerRoutes(id, yaml, title = "Platform guide") {
  return {
    [`${V1}/${id}`]: () => respond(404, errorBody("not-found")),
    [`${V1}/${id}/published`]: () =>
      respond(200, publishedBody({ id, kind: "doc", title, yaml })),
  };
}

function clientFor(routes) {
  const scripted = scriptedFetch(routes);
  return { client: M.createManagedClient(scripted.fetcher), ...scripted };
}

const link = (value) => {
  const parsed = M.docsSectionLink(value);
  assert.ok(parsed, value);
  return parsed;
};

async function open(routes, value) {
  const { client, calls } = clientFor(routes);
  const state = await M.loadDocumentSection(client, link(value));
  return {
    state,
    calls: calls.map((call) => call.key),
    html: renderToStaticMarkup(h(M.DocumentSectionBody, { state })),
  };
}

test("a published section: a reader sees the publication's section, its heading first, and the address of that section", async () => {
  const id = uuid(1701);
  const { state, calls, html } = await open(
    readerRoutes(id, docText("PUBLISHED")),
    `ws/${id}#section:setup`,
  );
  assert.equal(state.status, "ready");
  assert.equal(state.title, "Platform guide");
  assert.deepEqual(calls, [`${V1}/${id}`, `${V1}/${id}/published`]);
  assert.match(
    html,
    /^<div data-slot="documentation-prose"[^>]*><h3[^>]*>Setup<\/h3>/,
    "the section's own heading first, one level below the dialog's title, its id not drawn",
  );
  assert.match(html, /Setup PUBLISHED words\./);
  assert.match(
    html,
    /data-slot="document-internal"/,
    "its internal block, marked",
  );
  for (const outside of ["Guide intro", "Later words", "{#"])
    assert.ok(!html.includes(outside), outside);
  assert.equal(state.href, `#m/doc/${id}&section=setup`);
  assert.deepEqual(
    (({ kind, path, section }) => ({ kind, path, section }))(
      M.parseRoute(state.href),
    ),
    { kind: "doc", path: `atlas:managed:${id}`, section: "setup" },
    "Open document lands on the section in the hosted document route",
  );
});

test("an author's draft: the head is read, the publication never", async () => {
  const id = uuid(1702);
  const { state, calls, html } = await open(
    authorRoutes(id, docText("DRAFT")),
    `ws/${id}#section:setup`,
  );
  assert.equal(state.status, "ready");
  assert.match(html, /Setup DRAFT words\./);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => !call.endsWith("/published")));
});

test("a reader who may not read the draft sees the publication, never the draft", async () => {
  const id = uuid(1703);
  // The same document: its author's head holds the draft, its publication the older words.
  const author = await open(
    authorRoutes(id, docText("DRAFT")),
    `ws/${id}#section:setup`,
  );
  assert.match(author.html, /Setup DRAFT words\./);
  const reader = await open(
    readerRoutes(id, docText("PUBLISHED")),
    `ws/${id}#section:setup`,
  );
  assert.match(reader.html, /Setup PUBLISHED words\./);
  assert.ok(!reader.html.includes("DRAFT"));
  assert.ok(reader.calls.every((call) => !call.includes("/revisions/")));
});

test("an internal section keeps its Internal mark, drawn as the document page draws it", async () => {
  const id = uuid(1704);
  const { state, html } = await open(
    readerRoutes(id, docText("PUBLISHED")),
    `ws/${id}#section:secrets`,
  );
  assert.equal(state.status, "ready");
  assert.match(state.markdown, /^:::internal\n/);
  assert.match(html, /data-slot="document-internal"/);
  assert.match(
    html,
    new RegExp(
      `data-slot="document-internal-mark"[^>]*>${M.INTERNAL_LABELS.mark}<`,
    ),
  );
  assert.match(html, /Internal words\./);
  assert.ok(
    !html.includes(":::"),
    "the container's lines are not drawn as text",
  );
});

test("the combined form: a section inside the named part of a research document", async () => {
  const id = uuid(1705);
  const { state, html } = await open(
    readerRoutes(id, RESEARCH, "Bundle"),
    `ws/${id}#part:notes/a/section:method`,
  );
  assert.equal(state.status, "ready");
  assert.match(html, /Method words\./);
  assert.ok(!html.includes("Other words") && !html.includes("title: A"));
  assert.equal(state.href, `#m/doc/${id}&part=notes/a/section:method`);
  const route = M.parseRoute(state.href);
  assert.equal(route.part, "notes/a");
  assert.equal(route.section, "method");
});

test("a missing section, and a part that does not hold the section, show one fixed line that echoes nothing", async () => {
  const id = uuid(1706);
  const research = uuid(1707);
  const cases = [
    [readerRoutes(id, docText("PUBLISHED")), `ws/${id}#section:gone`],
    [
      readerRoutes(research, RESEARCH, "Bundle"),
      `ws/${research}#part:notes/b/section:method`,
    ],
    [
      readerRoutes(research, RESEARCH, "Bundle"),
      `ws/${research}#part:notes/z/section:method`,
    ],
    [
      readerRoutes(research, RESEARCH, "Bundle"),
      `ws/${research}#part:notes/a/section:topic`,
    ],
    // Parts exist only in research documents.
    [
      readerRoutes(id, docText("PUBLISHED")),
      `ws/${id}#part:notes/a/section:setup`,
    ],
  ];
  const shown = new Set();
  for (const [routes, value] of cases) {
    const { state, html } = await open(routes, value);
    assert.deepEqual(state, { status: "missing" }, value);
    shown.add(html);
    for (const leak of [
      "Platform guide",
      "Bundle",
      "words",
      "Setup",
      "Method",
      id,
      research,
    ])
      assert.ok(!html.includes(leak), `${value}: ${leak}`);
  }
  assert.equal(shown.size, 1);
  assert.equal(textOf([...shown][0]), L.missing, "the one line, nothing more");
  assert.match([...shown][0], new RegExp(L.missing));
});

test("a document that is no Markdown document holds no section", async () => {
  const id = uuid(1708);
  const { state } = await open(
    {
      [`${V1}/${id}`]: () => respond(404, errorBody("not-found")),
      [`${V1}/${id}/published`]: () =>
        respond(
          200,
          publishedBody({ id, kind: "diagram", yaml: "# Setup {#setup}\n" }),
        ),
    },
    `ws/${id}#section:setup`,
  );
  assert.deepEqual(state, { status: "missing" });
});

test("unknown and unreadable (404 and 403) give byte-identical output that names nothing", async () => {
  const unknown = uuid(1709);
  const unreadable = uuid(1710);
  const outputs = [];
  for (const [id, status] of [
    [unknown, 404],
    [unreadable, 403],
  ]) {
    const { state, html, calls } = await open(
      {
        [`${V1}/${id}`]: () =>
          respond(
            status,
            errorBody(status === 404 ? "not-found" : "forbidden"),
          ),
        [`${V1}/${id}/published`]: () =>
          respond(
            status,
            errorBody(status === 404 ? "not-found" : "forbidden"),
          ),
      },
      `ws/${id}#section:setup`,
    );
    assert.deepEqual(state, { status: "failed" });
    assert.ok(calls.every((call) => !call.includes("/revisions/")));
    assert.ok(!html.includes(id) && !html.includes("setup"));
    outputs.push(html);
  }
  // An outage is a failed read too, with the same line.
  const outage = uuid(1711);
  outputs.push(
    (
      await open(
        { [`${V1}/${outage}`]: () => respond(500, errorBody("internal")) },
        `ws/${outage}#section:setup`,
      )
    ).html,
  );
  assert.equal(outputs[0], outputs[1], "404 and 403 byte for byte");
  assert.equal(outputs[0], outputs[2]);
  assert.match(outputs[0], new RegExp(L.unavailable));
  // The fixed line and the error panel's own "Error" eyebrow; no default description.
  assert.equal(textOf(outputs[0]), `Error${L.unavailable}`);
  assert.doesNotMatch(outputs[0], /unexpected|try again/i);
  assert.notEqual(L.unavailable, L.missing);
});

// Static rendering runs no effect or handler: this checks that rendering the action reads
// nothing. No read before opening, Esc and focus return are checked in a real browser by
// document-section-link-browser.mjs and in the hosted walk (step 21q).
test("the action is one generic label, rendering it reads nothing, and it is drawn where Open docs is", () => {
  const id = uuid(1712);
  const node = (docs) => ({
    id: "api",
    type: "arch/service",
    position: { x: 0, y: 0 },
    data: { title: "Payments API", docs },
  });
  const entry = {
    name: "aws/glue",
    vendor: "aws",
    slug: "glue",
    label: "AWS Glue",
    icon: "aws/glue",
    docs: "https://example.org/catalog",
    tags: [],
    aliases: [],
    curated: false,
  };
  const actions = new Set();
  for (const value of [
    `ws/${id}#section:setup`,
    `ws/${uuid(1713)}#part:notes/a/section:x`,
  ]) {
    let reads = 0;
    const details = M.resolveNodeDetails(node(value), entry);
    const html = renderToStaticMarkup(
      h(M.DetailsCardBody, {
        details,
        titleId: "t",
        docsSection: h(M.DocumentSectionLink, {
          link: details.docsSection,
          client: () => {
            reads += 1;
            throw new Error("read before the dialog opened");
          },
        }),
      }),
    );
    assert.equal(reads, 0, "rendering reads nothing");
    assert.ok(!html.includes("Open docs"), "no catalog Open docs");
    assert.ok(!html.includes(id) && !html.includes("setup"));
    actions.add(
      html.slice(html.indexOf('data-slot="document-section-action"')),
    );
  }
  assert.equal(actions.size, 1, "the same action whatever it links to");
  assert.match([...actions][0], new RegExp(`${L.action}</button>`));
  // A web link keeps today's card, and the slot only draws what it is given.
  const web = renderToStaticMarkup(
    h(M.DetailsCardBody, {
      details: M.resolveNodeDetails(node("https://example.org/own"), entry),
      titleId: "t",
    }),
  );
  assert.match(web, /Open docs/);
  assert.ok(!web.includes("document-section-action"));
});
