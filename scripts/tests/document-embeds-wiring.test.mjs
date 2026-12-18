/**
 * DG-137 D7b: the document page draws each embed directive as its status placeholder from the
 * saved head revision's references (head view) and shows the approval summary to a reader of a
 * publication. Static rendering (effects do not run) plus the loader the page's hook drives,
 * with a fake client. No browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore` (as the chrome test).
const SHIM = "/@document-embeds-wiring-react-shim";
const plugins = [
  {
    name: "document-embeds-wiring-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/document-embeds-wiring-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
ui.setManagedRoutes(true);

const DOC = uuid(901);
const REV = uuid(902);
const PUB = uuid(903);
const PART = uuid(904);
const TEXT = [
  "---",
  "kind: solution-design",
  "title: Payments",
  'customer: "{{customer}}"',
  "audience: customer",
  "---",
  "# Executive summary",
  "",
  ":::guidance",
  "State the goal.",
  ":::",
  "",
  "# Design",
  "",
  `::diagram{ref=ws/${PART}}`,
  "",
].join("\n");
const refs = (extra = {}, status = "published") => ({
  view: "live",
  documentId: DOC,
  revisionId: REV,
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [
    {
      directive: 1,
      name: "diagram",
      reference: `ws/${PART}`,
      status,
      target: {
        documentId: PART,
        kind: "diagram",
        title: "Order flow",
        revisionId: uuid(905),
        publicationId: uuid(906),
      },
    },
  ],
  ...extra,
});

function fakeClient({ fail = false, result = refs() } = {}) {
  const calls = [];
  const answer = async (...args) => {
    calls.push(args);
    if (fail) throw new Error("boom");
    return result;
  };
  return {
    calls,
    documentReferences: (...args) =>
      answer("documentReferences", ...args.slice(0, 3)),
    publicationReferences: (...args) =>
      answer("publicationReferences", ...args.slice(0, 2)),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const themed = (element) =>
  renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
      element,
    ),
  );
function page(references) {
  const path = ui.managedPath(DOC);
  ui.markdownTextActions.load(TEXT, path);
  window.location.hash = ui.toHash({ kind: "doc", path });
  ui.modeActions.setMode("view", { confirmed: true });
  return themed(
    h(ui.MarkdownDocumentWorkspace, {
      path,
      editable: false,
      diagnostics: [],
      savedText: TEXT,
      references,
    }),
  );
}
function preview(references) {
  const path = ui.managedPath(DOC);
  ui.markdownTextActions.load(TEXT, path);
  return themed(
    h(
      ui.PreviewReferencesContext.Provider,
      { value: { references, header: null } },
      h(ui.LivePreview),
    ),
  );
}

test("the head view fetches the saved revision's live references and draws a published part's title", async () => {
  const client = fakeClient();
  let got;
  const stop = ui.loadReferences(
    { client, documentId: DOC, revisionId: REV },
    "live",
    (value) => (got = value),
  );
  await settle();
  assert.deepEqual(client.calls, [["documentReferences", DOC, REV, "live"]]);
  assert.equal(got.embeds[0].target.title, "Order flow");
  stop();
  const markup = preview(got);
  assert.match(markup, /data-slot="document-embed"/);
  assert.match(markup, /data-state="published"/);
  assert.match(markup, /Order flow/);
});

test("a failed fetch gives null: unresolved placeholders, and the page still renders", async () => {
  const client = fakeClient({ fail: true });
  let got = "unset";
  ui.loadReferences(
    { client, documentId: DOC, revisionId: REV },
    "live",
    (value) => (got = value),
  );
  await settle();
  assert.equal(got, null);
  const markup = preview(got);
  assert.match(markup, /data-state="unresolved"/);
  assert.match(markup, /State the goal\./);
  assert.match(
    page({ client, documentId: DOC, revisionId: REV }),
    /data-slot="markdown-document-workspace"/,
  );
});

test("an aborted fetch reports nothing", async () => {
  const client = fakeClient();
  let got = "unset";
  const stop = ui.loadReferences(
    { client, documentId: DOC, revisionId: REV },
    "live",
    (value) => (got = value),
  );
  stop();
  await settle();
  assert.equal(got, "unset");
  assert.equal(client.calls.length, 1);
});

test("the publication view fetches live references, shows the changed count and re-fetches As approved", async () => {
  const client = fakeClient({ result: refs({ changedSinceApproval: 2 }) });
  const source = { client, publicationId: PUB };
  let got;
  ui.loadReferences(source, "live", (value) => (got = value));
  await settle();
  ui.loadReferences(source, "approved", () => {});
  await settle();
  assert.deepEqual(client.calls, [
    ["publicationReferences", PUB, "live"],
    ["publicationReferences", PUB, "approved"],
  ]);
  assert.equal(got.changedSinceApproval, 2);
  const markup = page(source);
  assert.match(markup, /aria-label="Parts shown"/);
  assert.match(markup, /Current parts/);
  assert.match(markup, /As approved/);
  // The summary sits inside the preview pane, above the rendered text.
  assert.ok(
    markup.indexOf('aria-label="Parts shown"') >
      markup.indexOf('data-slot="markdown-preview"'),
  );
  // DG-248: the Web view's section menu names the chapters above both; the text is the prose.
  const prose = markup.indexOf('data-slot="documentation-prose"');
  assert.ok(markup.indexOf('aria-label="Parts shown"') < prose);
  assert.ok(markup.indexOf("Executive summary", prose) > prose);
});

test("the head view shows no approval summary", () => {
  const client = fakeClient();
  assert.ok(
    !page({ client, documentId: DOC, revisionId: REV }).includes("Parts shown"),
  );
  assert.ok(!page(undefined).includes("Parts shown"));
});

test("guidance still renders in the same preview as the placeholders", () => {
  const markup = preview(refs());
  assert.match(markup, /data-slot="document-guidance"/);
  assert.match(markup, /State the goal\./);
  assert.match(markup, /data-slot="document-embed"/);
});

test("the extensions keep their identity for the same text and references", () => {
  const body = ui.createBodyExtensions();
  const r = refs();
  const first = body(TEXT, r);
  assert.equal(body(TEXT, r), first);
  assert.notEqual(body(TEXT, refs()), first);
  assert.notEqual(body(TEXT + "x", r), first);
  assert.equal(first.length, 7); // formula values, guidance, heading ids, highlight, embeds, attached images, footnotes
});
