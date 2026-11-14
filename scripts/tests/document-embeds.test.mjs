/**
 * DG-137 D7a: the document preview's status placeholders (a Markdown extension), the two
 * reference calls of the managed client and the approval summary. The model is pure; the
 * rendering goes through `DocumentationMarkdown` as the extension test does.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { scriptedFetch, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { DocumentationMarkdown } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const model = await load("src/managed/document-embeds.ts");
const ext = await load("src/managed/document-embeds-extension.tsx");
const { createManagedClient } = await load("src/managed/client.ts");

const A = uuid(101);
const B = uuid(102);
const C = uuid(103);
const D = uuid(104);
const refA = `ws/${A}`;
const refB = `ws/${B}`;
const text = (...lines) => lines.join("\n");
const TEXT = text(
  "# Doc",
  "",
  `::diagram{ref=${refA}}`,
  "",
  `::include{ref=${refB}}`,
  "",
  "::catalog{ref=catalog/aws/lambda}",
);
const target = (extra = {}) => ({
  documentId: A,
  kind: "diagram",
  title: "Order flow",
  revisionId: C,
  publicationId: D,
  ...extra,
});
const refs = (embeds, extra = {}) => ({
  view: "live",
  documentId: uuid(1),
  revisionId: uuid(2),
  publicationId: null,
  changedSinceApproval: 0,
  embeds,
  ...extra,
});
const embed = (directive, name, reference, status, more = {}) => ({
  directive,
  name,
  reference,
  status,
  ...more,
});
const entries = (t, r) => model.documentEmbeds(t, r);
const byName = (list, name) => list.find((e) => e.directive === name);

test("model: one entry per embed directive, keyed by offset, containers skipped", () => {
  const list = entries(
    text(TEXT, "", ":::internal", "hidden", ":::", "::unknown{ref=x}"),
    null,
  );
  assert.deepEqual(
    list.map((e) => e.directive),
    ["diagram", "include", "catalog"],
  );
  assert.equal(list[0].offset, TEXT.indexOf("::diagram"));
  assert.equal(list[1].offset, TEXT.indexOf("::include"));
});

test("model: without references a ws directive is unresolved, a catalog one is catalog", () => {
  for (const r of [null, undefined]) {
    const list = entries(TEXT, r);
    assert.equal(byName(list, "diagram").state, "unresolved");
    assert.equal(byName(list, "include").state, "unresolved");
    const cat = byName(list, "catalog");
    assert.equal(cat.state, "catalog");
    assert.equal(cat.reference, "catalog/aws/lambda");
  }
});

test("model: published, draft and withdrawn keep title, kind and changed flag", () => {
  for (const status of ["published", "draft", "withdrawn"]) {
    const list = entries(
      TEXT,
      refs([
        embed(0, "diagram", refA, status, {
          target: target({ changedSinceApproval: true }),
        }),
      ]),
    );
    const e = byName(list, "diagram");
    assert.equal(e.state, status);
    assert.deepEqual(e.target, {
      title: "Order flow",
      kind: "diagram",
      changedSinceApproval: true,
    });
  }
  const plain = byName(
    entries(
      TEXT,
      refs([embed(0, "diagram", refA, "published", { target: target() })]),
    ),
    "diagram",
  );
  assert.equal(plain.target.changedSinceApproval, false);
});

test("model: restricted, cycle, too-deep and over-budget keep no target data, even if sent", () => {
  for (const status of ["restricted", "cycle", "too-deep", "over-budget"]) {
    const list = entries(
      TEXT,
      refs([embed(0, "diagram", refA, status, { target: target() })]),
    );
    const e = byName(list, "diagram");
    assert.equal(e.state, status);
    assert.deepEqual(Object.keys(e).sort(), ["directive", "offset", "state"]);
  }
});

test("model: stale references never put one status on another directive", () => {
  // Index matches, reference differs.
  let list = entries(
    TEXT,
    refs([embed(0, "diagram", `ws/${C}`, "published", { target: target() })]),
  );
  assert.equal(byName(list, "diagram").state, "unresolved");
  assert.equal(byName(list, "diagram").target, undefined);
  // Reference matches, index points elsewhere.
  list = entries(
    TEXT,
    refs([embed(1, "diagram", refA, "published", { target: target() })]),
  );
  assert.equal(byName(list, "diagram").state, "unresolved");
  assert.equal(byName(list, "include").state, "unresolved");
});

test("rendering: each state draws a labelled placeholder", () => {
  const draw = (status, more = {}) =>
    renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text: TEXT,
        extensions: [
          ext.documentEmbedsExtension(
            TEXT,
            refs([
              embed(0, "diagram", refA, status, more),
              embed(1, "include", refB, "restricted"),
            ]),
          ),
        ],
      }),
    );
  const L = ext.DOCUMENT_EMBED_LABELS;
  const published = draw("published", { target: target() });
  assert.match(published, /Order flow/);
  assert.match(published, new RegExp(L.published));
  assert.doesNotMatch(published, new RegExp(L.draft));
  const draft = draw("draft", { target: target() });
  assert.match(draft, /Draft — readers will not see this/);
  assert.match(draft, /Order flow/);
  const withdrawn = draw("withdrawn", { target: target() });
  assert.match(withdrawn, /withdrawn/i);
  assert.match(withdrawn, /Order flow/);
  assert.match(
    draw("published", { target: target({ changedSinceApproval: true }) }),
    /Changed since approval/,
  );
  assert.match(draw("cycle"), /itself/i);
  assert.match(draw("too-deep"), /3 levels/);
  assert.match(draw("over-budget"), /60 parts/);
  assert.match(draw("over-budget"), /2,000,000 bytes/);
  assert.match(draw("restricted"), /restricted/i);
  assert.match(draw("published", { target: target() }), /aws\/lambda/);
  const loading = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: TEXT,
      extensions: [ext.documentEmbedsExtension(TEXT, null)],
    }),
  );
  assert.match(loading, /after saving/);
});

test("rendering: a placeholder says the kind once when the kind and the directive read alike", () => {
  const draw = (text, embeds) =>
    renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text,
        extensions: [ext.documentEmbedsExtension(text, refs(embeds))],
      }),
    );
  const diagramText = `::diagram{ref=${refA}}`;
  const diagram = draw(diagramText, [
    embed(0, "diagram", refA, "published", { target: target() }),
  ]);
  // The name badge and the group name say "Diagram"; no second "Diagram" badge follows.
  assert.equal(diagram.split(">Diagram<").length - 1, 1);
  assert.match(diagram, /aria-label="Diagram\. Order flow\. Published"/);
  // A directive whose target kind reads differently keeps both badges.
  const includeText = `::include{ref=${refB}}`;
  const include = draw(includeText, [
    embed(0, "include", refB, "published", {
      target: target({ kind: "doc", documentId: B }),
    }),
  ]);
  assert.match(include, />Included document</);
  assert.match(include, />Document</);
});

test("rendering: a restricted placeholder shows no title, owner, size, reference or ids", () => {
  const leaky = {
    ...target({ title: "Secret plan", owner: "Dana", size: 4242 }),
  };
  const html = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: TEXT,
      extensions: [
        ext.documentEmbedsExtension(
          TEXT,
          refs([embed(0, "diagram", refA, "restricted", { target: leaky })], {
            publicationId: D,
          }),
        ),
      ],
    }),
  );
  for (const secret of [
    "Secret plan",
    "Dana",
    "4242",
    A,
    C,
    D,
    uuid(1),
    uuid(2),
  ])
    assert.equal(html.includes(secret), false, `leaked ${secret}`);
  assert.match(html, /restricted/i);
});

test("rendering: a directive carrying javascript: or data: URLs never yields a live link or source", () => {
  // The renderer seam does not run its link URL check on extension output, so the placeholders
  // must never draw an href or src from the directive or the references (DG-140 D4b review).
  const body = text(
    "# Doc",
    "",
    `::diagram{ref=${refA} caption="javascript:alert(1)"}`,
    "",
    `::diagram[[go](javascript:alert(2))]{ref=${refB}}`,
    "",
    '::story{ref="javascript:alert(4)"}',
    "",
    `::include{ref=${refB} href="javascript:alert(5)" src="data:text/html,<script>alert(6)</script>"}`,
    "",
    '::image{src="data:image/svg+xml,<svg onload=alert(7)>"}',
  );
  const hostile = refs([
    embed(0, "diagram", refA, "published", {
      target: target({ title: "javascript:alert(3)" }),
    }),
    embed(1, "diagram", refB, "published", {
      target: target({ documentId: B, title: "data:text/html,x" }),
    }),
    embed(3, "include", refB, "draft", {
      target: target({ documentId: B, kind: "doc", title: "Inc" }),
    }),
  ]);
  const html = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: body,
      extensions: [ext.documentEmbedsExtension(body, hostile)],
    }),
  );
  assert.match(html, /data-slot="document-embed"/);
  for (const live of [
    /<a[\s>]/i,
    /href=/i,
    /src=/i,
    /<img/i,
    /<iframe/i,
    /<script/i,
  ])
    assert.doesNotMatch(html, live);
});

test("rendering: a document that starts with a byte order mark still gets its placeholders", () => {
  // The Markdown parser skips a leading BOM without counting it in offsets; the Atlas parser
  // counts it. The store keeps a document's BOM, so the preview text can carry one.
  const body = "\uFEFF" + TEXT;
  const html = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: body,
      extensions: [
        ext.documentEmbedsExtension(
          body,
          refs([
            embed(0, "diagram", refA, "published", { target: target() }),
            embed(1, "include", refB, "restricted"),
          ]),
        ),
      ],
    }),
  );
  assert.match(html, /data-state="published"/);
  assert.match(html, /data-state="restricted"/);
  assert.match(html, /data-state="catalog"/);
});

test("rendering: containers and ordinary Markdown are unchanged by the extension", () => {
  const body = text(
    "# Title",
    "",
    "Para with **bold**.",
    "",
    ":::internal",
    "Inside",
    ":::",
    "",
    ":::guidance",
    "Guide",
    ":::",
  );
  const plain = renderToStaticMarkup(h(DocumentationMarkdown, { text: body }));
  const withExt = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: body,
      extensions: [ext.documentEmbedsExtension(body, null)],
    }),
  );
  assert.equal(withExt, plain);
});

test("transform returns a new tree and leaves the input unmutated", async () => {
  const { parseMarkdown } =
    await import("@elabs-ai/components-editor/markdown/parse");
  const tree = parseMarkdown(TEXT);
  const before = JSON.stringify(tree);
  const out = ext.documentEmbedsExtension(TEXT, null).transform(tree);
  assert.equal(JSON.stringify(tree), before);
  assert.notEqual(out, tree);
  const types = JSON.stringify(out);
  assert.match(types, /atlasEmbed/);
  assert.doesNotMatch(types, /leafDirective/);
});

test("client: reference calls build the route and query", async () => {
  const body = refs([]);
  const rev = `/api/v1/documents/${A}/revisions/${B}/references?view=pinned`;
  const pub = `/api/v1/publications/${C}/references?view=approved`;
  const { fetcher, calls } = scriptedFetch({
    [`GET ${rev}`]: () => Response.json({ ...body, view: "pinned" }),
    [`GET ${pub}`]: () => Response.json({ ...body, view: "approved" }),
  });
  const client = createManagedClient(fetcher);
  const a = await client.documentReferences(A, B, "pinned");
  assert.equal(a.view, "pinned");
  const b = await client.publicationReferences(C, "approved");
  assert.equal(b.view, "approved");
  assert.deepEqual(
    calls.map((c) => c.key),
    [`GET ${rev}`, `GET ${pub}`],
  );
  const controller = new AbortController();
  controller.abort();
  const aborting = createManagedClient(async (_url, init) => {
    assert.equal(init.signal, controller.signal);
    throw new DOMException("x", "AbortError");
  });
  await assert.rejects(
    aborting.documentReferences(A, B, "live", controller.signal),
    { name: "AbortError" },
  );
});

test("guard: titles count code points and refuse control characters, as the schema does", () => {
  const body = (title) =>
    refs([
      embed(0, "diagram", refA, "published", { target: target({ title }) }),
    ]);
  // 300 code points, 600 UTF-16 units: valid under maxLength 512.
  const wide = "\u{1F600}".repeat(300);
  assert.equal(
    model.parseDocumentReferences(body(wide)).embeds[0].target.title,
    wide,
  );
  assert.throws(() => model.parseDocumentReferences(body("x".repeat(513))));
  assert.throws(() => model.parseDocumentReferences(body("a\u0000b")));
  assert.throws(() => model.parseDocumentReferences(body("a\uD800b")));
  const longRef = `ws/${"\u{1F600}".repeat(2000)}`;
  assert.equal(
    model.parseDocumentReferences(
      refs([embed(0, "diagram", longRef, "restricted")]),
    ).embeds[0].reference,
    longRef,
  );
});

test("guard: a document include's owner and publication number (DG-142) are accepted only well formed", () => {
  const owner = { id: uuid(105), displayName: "Alice Example" };
  const body = (extra, kind = "doc") =>
    refs([
      embed(0, "include", refB, "published", {
        target: target({ documentId: B, kind, ...extra }),
      }),
    ]);
  const parsed = model.parseDocumentReferences(
    body({ owner, publicationNumber: 3 }),
  ).embeds[0].target;
  assert.deepEqual(parsed.owner, owner);
  assert.equal(parsed.publicationNumber, 3);
  // A draft: owner, no publication, no number.
  const draft = model.parseDocumentReferences(
    body({ owner, publicationId: null }),
  ).embeds[0].target;
  assert.deepEqual(draft.owner, owner);
  assert.equal("publicationNumber" in draft, false);
  // Without the fields the target parses as before, with no keys added.
  assert.deepEqual(
    Object.keys(model.parseDocumentReferences(body({})).embeds[0].target),
    ["documentId", "kind", "title", "revisionId", "publicationId"],
  );
  for (const bad of [
    { owner: { id: uuid(105) } },
    { owner: { ...owner, email: "a@example.com" } },
    { owner: { id: "not-a-uuid", displayName: "A" } },
    { owner: { id: uuid(105), displayName: "" } },
    { owner: { id: uuid(105), displayName: "x".repeat(257) } },
    { owner: null },
    { owner: "Alice" },
    { publicationNumber: 1.5 },
    { publicationNumber: 0 },
    { publicationNumber: "3" },
    { publicationNumber: 2 ** 53 },
    { publicationNumber: 3, publicationId: null },
    { owner, folder: "Team" },
  ])
    assert.throws(
      () => model.parseDocumentReferences(body(bad)),
      undefined,
      JSON.stringify(bad),
    );
  // Never on a diagram's target, even through an include of its documentation.
  assert.throws(() =>
    model.parseDocumentReferences(body({ owner }, "diagram")),
  );
  assert.throws(() =>
    model.parseDocumentReferences(body({ publicationNumber: 3 }, "diagram")),
  );
});

test("client: a malformed references body is refused", async () => {
  const { fetcher } = scriptedFetch({
    [`GET /api/v1/publications/${C}/references?view=live`]: () =>
      Response.json({ view: "live" }),
  });
  await assert.rejects(
    createManagedClient(fetcher).publicationReferences(C, "live"),
  );
});

test("approval summary: counts, singular and plural, toggle", () => {
  const S = ext.ApprovalSummary;
  const L = ext.DOCUMENT_EMBED_LABELS;
  const draw = (props) =>
    renderToStaticMarkup(h(S, { onViewChange() {}, ...props }));
  assert.match(
    draw({ view: "live", changed: 1 }),
    /1 part changed since approval/,
  );
  assert.match(
    draw({ view: "live", changed: 3 }),
    /3 parts changed since approval/,
  );
  assert.doesNotMatch(
    draw({ view: "live", changed: 0 }),
    /changed since approval/,
  );
  assert.doesNotMatch(
    draw({ view: "approved", changed: 2 }),
    /changed since approval/,
  );
  const html = draw({ view: "live", changed: 0 });
  assert.match(html, new RegExp(L.currentParts));
  assert.match(html, new RegExp(L.asApproved));
  assert.match(
    draw({ view: "approved", changed: 0 }),
    /aria-pressed="true"[^>]*>As approved/,
  );
  // The toggle callback.
  const seen = [];
  const el = S({ view: "live", changed: 0, onViewChange: (v) => seen.push(v) });
  const buttons = [];
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.props?.onClick) buttons.push(n);
    walk(n.props?.children);
  };
  walk(el);
  buttons.forEach((b) => b.props.onClick());
  assert.deepEqual(seen, ["live", "approved"]);
});
