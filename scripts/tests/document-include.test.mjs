/**
 * DG-142 steps 4, 5 and 6: an include of a Markdown document in the document preview, its
 * provenance on hover or focus, and its attached images. The preview's own extension list
 * (`bodyExtensionsOf`) renders statically with a fake part reader (and a fake figure renderer)
 * installed in the same module graph (`helpers/document-include-entry.ts`); a part's content is
 * built from real Markdown through the module the browser uses (`partContentOf`). The fake
 * reader counts every `peek` and `read`, so "nothing is read" is checked, not assumed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-include-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const L = M.DOCUMENT_EMBED_LABELS;
const N = M.INCLUDE_NOTES;
const P = M.INCLUDE_PROVENANCE_LABELS;

const HOST = uuid(901);
const HOST_REV = uuid(902);
const X = uuid(911);
const X_REV = uuid(912);
const X_PUB = uuid(913);
const G = uuid(931);
const G_REV = uuid(932);
const R = uuid(941);
const ASSET = uuid(951);
const HOST_ASSET = uuid(952);
const OWNER = uuid(961);

const lines = (...parts) => parts.join("\n");

/** The included document: front matter, three sections, a figure, an image, a restricted part. */
const X_TEXT = lines(
  "---",
  "kind: note",
  "---",
  "# Overview {#overview}",
  "",
  "Intro text.",
  "",
  "## Setup {#setup}",
  "",
  "Setup text.",
  "",
  `::diagram{ref=ws/${G}}`,
  "",
  `![Shot](asset:${ASSET})`,
  "",
  "### Detail {#detail}",
  "",
  "Detail text.",
  "",
  "## Later {#later}",
  "",
  "Later text.",
  "",
  `::include{ref=ws/${R}}`,
  "",
);

const diagramTarget = {
  documentId: G,
  kind: "diagram",
  title: "Shop Diagram",
  revisionId: G_REV,
  publicationId: null,
};
const docTarget = (extra = {}) => ({
  documentId: X,
  kind: "doc",
  title: "Included Guide",
  revisionId: X_REV,
  publicationId: X_PUB,
  owner: { id: OWNER, displayName: "Ada Lovelace" },
  publicationNumber: 4,
  ...extra,
});

/**
 * Resolved embeds for every `ws/` directive of `text`, as the resolver lists them: `answer`
 * gives each directive's resolved fields from its reference (null leaves it out).
 */
function resolved(text, answer) {
  const parsed = M.parseDocumentBody(text, M.documentBodyStart(text));
  const out = [];
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "ws") return;
    const fields = answer(directive.attributes.ref, directive);
    if (!fields) return;
    out.push({
      directive: index,
      name: directive.name,
      reference: directive.attributes.ref,
      ...fields,
    });
  });
  return out;
}

/** X's nested embeds: the figure published, the restricted part with a title it must not show. */
const X_EMBEDS = resolved(X_TEXT, (ref) =>
  ref === `ws/${G}`
    ? { status: "published", target: diagramTarget }
    : ref === `ws/${R}`
      ? {
          status: "restricted",
          // A malformed answer: a restricted part keeps only its status in the model.
          target: { ...diagramTarget, documentId: R, title: "Secret Plans" },
        }
      : null,
);

function references(text, answer, documentId = HOST) {
  return {
    view: "live",
    documentId,
    revisionId: HOST_REV,
    publicationId: null,
    changedSinceApproval: 0,
    embeds: resolved(text, answer),
  };
}

const key = (p) =>
  p.publicationId ? `p:${p.publicationId}` : `r:${p.revisionId}`;
const content = (text) =>
  M.partContentOf({ yaml: text, files: new Map(), catalog: new Map() });

/** A reader with `parts` in memory that logs every call; a read never settles. */
function countingReader(parts) {
  const calls = [];
  return {
    calls,
    peek: (p) => {
      calls.push(`peek ${key(p)}`);
      return parts.get(key(p));
    },
    read: (p) => {
      calls.push(`read ${key(p)}`);
      return new Promise(() => undefined);
    },
  };
}

/** A figure renderer with every figure in memory. */
const renderer = {
  render: () => new Promise(() => undefined),
  peek: (req) => ({
    url: `blob:figure-${req.part.documentId}`,
    width: 320,
    height: 180,
  }),
  story: () => new Promise(() => undefined),
  peekStory: () => null,
  themeOf: () => "light",
  clear: () => undefined,
  size: () => 0,
};

/** The page's body as the preview draws it, with `reader` and the fake renderer installed. */
function page(text, refs, reader) {
  M.replacePartReader(reader);
  M.replaceFigureRenderer(renderer);
  try {
    return renderToStaticMarkup(
      h(M.DocumentationMarkdown, {
        text,
        extensions: M.bodyExtensionsOf(text, refs, {
          images: { kind: "document" },
        }),
      }),
    );
  } finally {
    M.replacePartReader(null);
    M.replaceFigureRenderer(null);
  }
}

const X_PARTS = new Map([[`p:${X_PUB}`, content(X_TEXT)]]);
const includeOfX = (ref) =>
  ref === `ws/${X}`
    ? { status: "published", target: docTarget(), embeds: X_EMBEDS }
    : null;
const count = (html, needle) => html.split(needle).length - 1;
const heading = (level, title) =>
  new RegExp(`<h${level}[^>]*>${title}</h${level}>`);
/** The page draws Markdown heading level n as `<h{n + 2}>`, down to `<h6>`. */
const H = (level) => Math.min(level + 2, 6);
const entryOf = (host) =>
  M.documentEmbeds(host, references(host, includeOfX)).find(
    (entry) => entry.directive === "include",
  );

// ── Step 4: the include in the preview ──────────────────────────────────────

test("a whole document: its body in place, front matter dropped, headings one level under", () => {
  const host = lines("# Host", "", "## Part A", "", `::include{ref=ws/${X}}`);
  const reader = countingReader(X_PARTS);
  const html = page(host, references(host, includeOfX), reader);
  for (const words of [
    "Intro text.",
    "Setup text.",
    "Detail text.",
    "Later text.",
  ])
    assert.equal(count(html, words), 1, words);
  assert.doesNotMatch(html, /kind: note/);
  // Under `##`: `#` becomes `###`, `##` becomes `####`, `###` becomes `#####`.
  const cut = M.cutIncluded(X_TEXT, entryOf(host), 2);
  assert.match(cut.markdown, /^### Overview\b/m);
  assert.match(cut.markdown, /^#### Setup\b/m);
  assert.match(cut.markdown, /^##### Detail\b/m);
  assert.match(cut.markdown, /^#### Later\b/m);
  assert.doesNotMatch(cut.markdown, /^#{1,2} /m);
  // DG-185: with its title, the title opens at under + 1 and the body one level further.
  const titled = M.cutIncluded(
    X_TEXT,
    { ...entryOf(host), title: "Included Guide" },
    2,
  );
  assert.match(titled.markdown, /^### Included Guide\n\n#### Overview\b/);
  assert.match(titled.markdown, /^##### Setup\b/m);
  // Drawn on the page's scale, the host's own `#` first, then the included document's title.
  assert.match(html, heading(H(1), "Host"));
  assert.match(html, heading(H(2), "Part A"));
  assert.match(html, heading(H(3), "Included Guide"));
  assert.match(html, heading(H(4), "Overview"));
  assert.match(html, heading(H(5), "Setup"));
  assert.equal(count(html, ">Included Guide</h"), 1);
  // A whole document opens a new page on paper (`markPageStarts`); a section does not.
  assert.equal(count(html, "data-include-new-page"), 1);
  // Heading ids stay as saved and draw no anchor.
  assert.doesNotMatch(html, /\{#overview\}/);
  // Read once, with exactly the resolver's ids.
  assert.deepEqual(reader.calls, [`peek p:${X_PUB}`]);
});

test("DG-284: the drawn passage is the include's group, named by its directive and offset, its text inside", () => {
  const host = lines("# Host", "", "## Part A", "", `::include{ref=ws/${X}}`);
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  const offset = host.indexOf("::include");
  const open = html.match(/<div[^>]*data-slot="document-include"[^>]*>/)?.[0];
  assert.ok(open, "the include is drawn as its passage");
  assert.match(open, /data-embed-directive="include"/);
  assert.match(open, new RegExp(`data-embed-offset="${offset}"`));
  assert.match(open, new RegExp(`data-embed-document="${X}"`));
  // The included text is inside that group, as Contents and the Web menu look for it.
  const passage = html.slice(html.indexOf(open));
  assert.match(passage, /Setup text\./);
});

test("DG-247: in the Web presentation an included text is laid out on the page's tracks, as no page of its own", () => {
  const host = lines("# Host", "", "## Part A", "", `::include{ref=ws/${X}}`);
  M.replacePartReader(countingReader(X_PARTS));
  M.replaceFigureRenderer(renderer);
  let html;
  try {
    html = renderToStaticMarkup(
      h(
        M.IncludeLayoutContext.Provider,
        { value: M.includedWebLayoutExtension },
        h(M.DocumentationMarkdown, {
          text: host,
          variant: "document",
          extensions: [
            ...M.bodyExtensionsOf(host, references(host, includeOfX), {
              images: { kind: "document" },
            }),
            M.webLayoutExtension(host),
          ],
        }),
      ),
    );
  } finally {
    M.replacePartReader(null);
    M.replaceFigureRenderer(null);
  }
  assert.match(
    html,
    /<div data-web-block="include#0"[^>]*data-track="inherit"/,
  );
  const passage = html.slice(html.indexOf('data-slot="document-include"'));
  // Each included block has its own wrapper and track, like the host's.
  assert.match(
    passage,
    /<div data-web-block="[^"]+"[^>]*data-track="body"[^>]*><p[^>]*>Intro text\.<\/p>/,
  );
  // DG-568 contract change: an included diagram stands on the text track (it was wide), as the
  // host's diagrams do.
  assert.match(
    passage,
    /<div data-web-block="diagram#0"[^>]*data-track="body"/,
  );
  // Only the host opens with a hero; the included document's front matter draws none.
  assert.equal(count(html, 'data-web-block="hero#main"'), 1);
  assert.equal(count(passage, 'data-web-block="hero#main"'), 0);
});

test("owner request 2026-10-21: newpage on the include marks the passage that opens a page", () => {
  const marked = (attributes) => {
    const host = lines(
      "# Host",
      "",
      "## Part A",
      "",
      `::include{ref=ws/${X}${attributes}}`,
    );
    const html = page(
      host,
      references(host, includeOfX),
      countingReader(X_PARTS),
    );
    assert.match(html, /Setup text\./, attributes);
    return count(html, "data-include-new-page");
  };
  assert.equal(marked(""), 1);
  assert.equal(marked(" newpage=false"), 0);
  assert.equal(marked(" newpage=true"), 1);
  assert.equal(marked(" section=setup"), 0);
  assert.equal(marked(" section=setup newpage=true"), 1);
});

test("a section: its heading at under + 1, the headings below at the same distance, nothing else", () => {
  const host = lines(
    "# Host",
    "",
    "## Part B",
    "",
    `::include{ref=ws/${X} section=setup}`,
  );
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  const cut = M.cutIncluded(X_TEXT, entryOf(host), 2);
  assert.match(cut.markdown, /^### Setup\b/m);
  assert.match(cut.markdown, /^#### Detail\b/m);
  assert.doesNotMatch(cut.markdown, /Overview|Later/);
  assert.match(html, heading(H(3), "Setup"));
  assert.doesNotMatch(html, /data-include-new-page/);
  assert.match(html, /Setup text\./);
  assert.match(html, /Detail text\./);
  for (const outside of ["Intro text.", "Later text.", "Overview"])
    assert.doesNotMatch(html, new RegExp(outside));
  // Before any heading, the section opens at level 1.
  const top = `::include{ref=ws/${X} section=setup}`;
  const first = page(top, references(top, includeOfX), countingReader(X_PARTS));
  const topCut = M.cutIncluded(X_TEXT, entryOf(top), 0);
  assert.match(topCut.markdown, /^# Setup\b/m);
  assert.match(topCut.markdown, /^## Detail\b/m);
  assert.match(first, heading(H(1), "Setup"));
  assert.match(first, heading(H(2), "Detail"));
});

test("nested parts: the figure from its nested resolved embed; a restricted part only its line", () => {
  const host = lines("## Part A", "", `::include{ref=ws/${X}}`);
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  assert.match(html, /data-slot="document-figure"/);
  assert.match(html, new RegExp(`blob:figure-${G}`));
  assert.match(html, /Shop Diagram/);
  assert.equal(count(html, `data-state="restricted"`), 1);
  assert.match(html, new RegExp(L.restricted));
  assert.doesNotMatch(html, /Secret Plans/);
  assert.doesNotMatch(html, new RegExp(R));
  // A section that leaves the figure out draws no figure.
  const later = lines("## Part A", "", `::include{ref=ws/${X} section=later}`);
  const out = page(
    later,
    references(later, includeOfX),
    countingReader(X_PARTS),
  );
  assert.doesNotMatch(out, /document-figure/);
  assert.equal(count(out, `data-state="restricted"`), 1);
});

test("an included text's own include draws in turn, one level under its own heading or the include's", () => {
  const Y = uuid(971);
  const Y_REV = uuid(972);
  // X2 has no heading before its include: the nested text still sits under the outer include.
  const X2 = lines("Lead text.", "", `::include{ref=ws/${Y}}`);
  const yText = lines("# Deep", "", "Deep text.");
  const x2Embeds = resolved(X2, (ref) =>
    ref === `ws/${Y}`
      ? {
          status: "draft",
          target: {
            documentId: Y,
            kind: "doc",
            title: "Deep Doc",
            revisionId: Y_REV,
            publicationId: null,
          },
        }
      : null,
  );
  const host = lines("## Part A", "", `::include{ref=ws/${X}}`);
  const reader = countingReader(
    new Map([
      [`p:${X_PUB}`, content(X2)],
      [`r:${Y_REV}`, content(yText)],
    ]),
  );
  const html = page(
    host,
    references(host, (ref) =>
      ref === `ws/${X}`
        ? { status: "published", target: docTarget(), embeds: x2Embeds }
        : null,
    ),
    reader,
  );
  assert.match(html, /Lead text\./);
  assert.match(html, /Deep text\./);
  // Each whole document brings its title (DG-185): "Included Guide" at 3, "Deep Doc" at 4, the
  // nested document's own `#` one under that (5, drawn at the page's last level).
  assert.match(html, heading(H(3), "Included Guide"));
  assert.match(html, heading(H(4), "Deep Doc"));
  assert.match(html, heading(H(5), "Deep"));
  assert.deepEqual(reader.calls, [`peek p:${X_PUB}`, `peek r:${Y_REV}`]);
});

test("statuses the resolver withholds: the placeholder, and the part is never read", () => {
  for (const [status, wording] of [
    ["restricted", L.restricted],
    ["cycle", L.cycle],
    ["too-deep", L.tooDeep],
    ["over-budget", L.overBudget],
  ]) {
    const host = lines(
      "## Part A",
      "",
      `::include{ref=ws/${X}}`,
      "",
      `::include{ref=ws/${X} section=setup}`,
    );
    const reader = countingReader(X_PARTS);
    const html = page(
      host,
      references(host, (ref) =>
        ref === `ws/${X}`
          ? // A malformed answer carrying part data: none of it may show.
            { status, target: docTarget(), embeds: X_EMBEDS }
          : null,
      ),
      reader,
    );
    assert.equal(count(html, `data-state="${status}"`), 2, status);
    assert.match(html, new RegExp(wording), status);
    assert.deepEqual(reader.calls, [], status);
    for (const hidden of [
      "Included Guide",
      "Ada Lovelace",
      "Intro text.",
      "Setup text.",
      "/assets/",
    ])
      assert.doesNotMatch(html, new RegExp(hidden), `${status}: ${hidden}`);
  }
  // The include module's notes are the placeholder's wording.
  assert.equal(N.restricted, L.restricted);
  assert.equal(N.cycle, L.cycle);
  assert.equal(N["too-deep"], L.tooDeep);
  assert.equal(N["over-budget"], L.overBudget);
});

test("a missing section: the placeholder with its note", () => {
  const host = lines("## Part A", "", `::include{ref=ws/${X} section=gone}`);
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  assert.match(html, new RegExp(N["missing-section"]));
  assert.match(html, /data-slot="document-embed"/);
  assert.doesNotMatch(html, /Intro text\./);
});

test("an invalid section: the missing-section note, nothing read, never the whole document", () => {
  for (const section of ["Intro", "s_1", '""', `s${"a".repeat(64)}`, "1st"]) {
    const host = lines(
      "## Part A",
      "",
      `::include{ref=ws/${X} section=${section}}`,
    );
    const refs = references(host, includeOfX);
    // What the reader sees first: the note, and no read at all.
    const reader = countingReader(X_PARTS);
    const html = page(host, refs, reader);
    assert.deepEqual(reader.calls, [], section);
    assert.match(html, new RegExp(N["missing-section"]), section);
    assert.match(html, /data-slot="document-embed"/, section);
    assert.doesNotMatch(html, /data-slot="document-include"/, section);
    assert.doesNotMatch(html, /Intro text\.|Setup text\./, section);
    const entry = M.documentEmbeds(host, refs)[0];
    // The parser keeps no valid section, but the entry knows one was written.
    assert.equal(entry.attributes.section, undefined, section);
    assert.deepEqual(entry.written, { section: true }, section);
    const scope = { path: [HOST], depth: 0, extensions: M.bodyExtensionsOf };
    assert.equal(M.includeBlock(entry, scope), "missing-section", section);
    assert.deepEqual(
      M.includeOutcome(
        entry,
        scope,
        { status: "ready", content: X_PARTS.get(`p:${X_PUB}`) },
        0,
      ),
      { kind: "noted", note: N["missing-section"] },
      section,
    );
    assert.equal(M.cutIncluded(X_TEXT, entry, 0), null, section);
  }
  // A valid section and no section at all record what was written, and still draw.
  const valid = `::include{ref=ws/${X} section=setup}`;
  assert.deepEqual(
    M.documentEmbeds(valid, references(valid, includeOfX))[0].written,
    { section: true },
  );
  const whole = `::include{ref=ws/${X}}`;
  assert.equal(
    M.documentEmbeds(whole, references(whole, includeOfX))[0].written,
    undefined,
  );
});

test("a part the parser rejects: never drawn as a document include, nothing read", () => {
  for (const part of ['""', "a/../b", "a//b", "1/2/3/4/5/6/7/8/9"]) {
    const host = lines("## Part A", "", `::include{ref=ws/${X} part=${part}}`);
    const refs = references(host, includeOfX);
    const reader = countingReader(X_PARTS);
    const html = page(host, refs, reader);
    assert.deepEqual(reader.calls, [], part);
    assert.match(html, /data-slot="document-embed"/, part);
    assert.doesNotMatch(html, /data-slot="document-include"/, part);
    assert.doesNotMatch(html, /Intro text\.|Setup text\./, part);
    const entry = M.documentEmbeds(host, refs)[0];
    assert.deepEqual(entry.written, { part: true }, part);
    assert.equal(M.isDocumentInclude(entry), false, part);
  }
});

test("any kept part= on a doc names a bundle part: one the document lacks is the missing-part note", () => {
  // As the server: `part=documentation` and `Notes/a` of a document are missing parts.
  for (const part of ["documentation", "Notes/a", "chapters/one", "Notes"]) {
    const host = lines("## Part A", "", `::include{ref=ws/${X} part=${part}}`);
    const refs = references(host, includeOfX);
    const reader = countingReader(X_PARTS);
    const html = page(host, refs, reader);
    assert.match(html, new RegExp(N["missing-part"]), part);
    assert.match(html, /data-slot="document-embed"/, part);
    assert.doesNotMatch(html, /data-slot="document-include"/, part);
    assert.doesNotMatch(html, /Intro text\.|Setup text\./, part);
    assert.equal(M.isDocumentInclude(M.documentEmbeds(host, refs)[0]), true);
  }
});

test("typing around an include keeps its inputs, so it is neither cut nor drawn again", () => {
  const include = `::include{ref=ws/${X} section=setup}`;
  const before = lines("## Part A", "", "Some text.", "", include);
  const after = lines("## Part A", "", "Some text, edited.", "", include);
  // The resolver's answer stays the same between keystrokes.
  const refs = references(before, includeOfX);
  const [a] = M.documentEmbeds(before, refs);
  const [b] = M.documentEmbeds(after, refs);
  assert.notEqual(a, b);
  assert.notEqual(a.offset, b.offset);
  const inputs = M.includeInputs(a);
  const again = M.includeInputs(b);
  assert.equal(inputs.length, again.length);
  inputs.forEach((value, i) =>
    assert.ok(Object.is(value, again[i]), `input ${i} changed`),
  );
  // The nested embeds are the resolver's own array, not a copy.
  assert.ok(inputs.includes(X_EMBEDS));
  // The same inputs give the same cut.
  const scope = { path: [HOST], depth: 0, extensions: M.bodyExtensionsOf };
  const ready = { status: "ready", content: X_PARTS.get(`p:${X_PUB}`) };
  assert.deepEqual(
    M.includeOutcome(a, scope, ready, 2),
    M.includeOutcome(b, scope, ready, 2),
  );
  // Each thing the read or the cut depends on changes the inputs.
  for (const changed of [
    `::include{ref=ws/${X} section=later}`,
    `::include{ref=ws/${X} section=Later}`,
    `::include{ref=ws/${X}}`,
  ]) {
    const [entry] = M.documentEmbeds(changed, references(changed, includeOfX));
    assert.notDeepEqual(M.includeInputs(entry), inputs, changed);
  }
  const draft = references(include, (ref) =>
    ref === `ws/${X}`
      ? {
          status: "draft",
          target: docTarget({ publicationId: null }),
          embeds: X_EMBEDS,
        }
      : null,
  );
  assert.notDeepEqual(
    M.includeInputs(M.documentEmbeds(include, draft)[0]),
    inputs,
  );
});

test("a read failure falls back to the placeholder with the could-not-load note", () => {
  const entry = M.documentEmbeds(
    `::include{ref=ws/${X}}`,
    references(`::include{ref=ws/${X}}`, includeOfX),
  )[0];
  const scope = { path: [HOST], depth: 0, extensions: M.bodyExtensionsOf };
  assert.deepEqual(M.includeOutcome(entry, scope, { status: "failed" }, 0), {
    kind: "noted",
    note: N.unreadable,
  });
  assert.deepEqual(M.includeOutcome(entry, scope, { status: "loading" }, 0), {
    kind: "waiting",
  });
  // A snapshot without text reads as a failure, drawn.
  const host = `::include{ref=ws/${X}}`;
  const empty = new Map([[`p:${X_PUB}`, { text: null }]]);
  const html = page(host, references(host, includeOfX), countingReader(empty));
  assert.match(html, new RegExp(N.unreadable));
  assert.match(html, /data-slot="document-embed"/);
  // Until it is read: exactly the placeholder.
  const waiting = page(
    host,
    references(host, includeOfX),
    countingReader(new Map()),
  );
  assert.match(waiting, /data-slot="document-embed"/);
  assert.doesNotMatch(waiting, /document-include/);
});

test("client defence: a cycle and a fourth level show their placeholder and read nothing", () => {
  // The resolver (wrongly) says the included document includes the page itself.
  const back = lines("Back text.", "", `::include{ref=ws/${HOST}}`);
  const backEmbeds = resolved(back, () => ({
    status: "published",
    target: {
      documentId: HOST,
      kind: "doc",
      title: "Host Doc",
      revisionId: HOST_REV,
      publicationId: null,
    },
  }));
  const host = `::include{ref=ws/${X}}`;
  const reader = countingReader(
    new Map([
      [`p:${X_PUB}`, content(back)],
      [`r:${HOST_REV}`, content("Host body.")],
    ]),
  );
  const html = page(
    host,
    references(host, () => ({
      status: "published",
      target: docTarget(),
      embeds: backEmbeds,
    })),
    reader,
  );
  assert.match(html, /Back text\./);
  assert.equal(count(html, `data-state="cycle"`), 1);
  assert.match(html, new RegExp(L.cycle));
  assert.doesNotMatch(html, /Host body\.|Host Doc/);
  assert.deepEqual(reader.calls, [`peek p:${X_PUB}`]);

  // A chain D1 → D2 → D3 → D4 the resolver (wrongly) calls published all the way down.
  const ids = [1, 2, 3, 4].map((n) => ({
    id: uuid(980 + n),
    rev: uuid(990 + n),
    title: `Level ${n}`,
  }));
  const texts = ids.map((d, i) =>
    i + 1 < ids.length
      ? lines(`${d.title} text.`, "", `::include{ref=ws/${ids[i + 1].id}}`)
      : `${d.title} text.`,
  );
  const target = (d) => ({
    documentId: d.id,
    kind: "doc",
    title: d.title,
    revisionId: d.rev,
    publicationId: null,
  });
  let embeds = [];
  for (let i = ids.length - 1; i >= 1; i--) {
    const inner = embeds;
    embeds = resolved(texts[i - 1], () => ({
      status: "published",
      target: target(ids[i]),
      embeds: inner,
    }));
  }
  const chainHost = `::include{ref=ws/${ids[0].id}}`;
  const chainReader = countingReader(
    new Map(ids.map((d, i) => [`r:${d.rev}`, content(texts[i])])),
  );
  const chain = page(
    chainHost,
    references(chainHost, () => ({
      status: "published",
      target: target(ids[0]),
      embeds,
    })),
    chainReader,
  );
  for (const n of [1, 2, 3])
    assert.match(chain, new RegExp(`Level ${n} text\\.`));
  assert.doesNotMatch(chain, /Level 4/);
  assert.equal(count(chain, `data-state="too-deep"`), 1);
  assert.match(chain, new RegExp(L.tooDeep));
  assert.deepEqual(
    chainReader.calls,
    ids.slice(0, 3).map((d) => `peek r:${d.rev}`),
  );

  // The rule itself, without a resolver.
  const entry = M.documentEmbeds(host, references(host, includeOfX))[0];
  const scope = (path, depth) => ({
    path,
    depth,
    extensions: M.bodyExtensionsOf,
  });
  assert.equal(M.includeBlock(entry, scope([HOST], 0)), null);
  assert.equal(M.includeBlock(entry, scope([HOST], 3)), "too-deep");
  assert.equal(M.includeBlock(entry, scope([HOST, X], 1)), "cycle");
  // Outside a document preview (no builder) nothing is read either.
  assert.equal(
    M.includeBlock(entry, { path: [], depth: 0, extensions: null }),
    "unavailable",
  );
  const bare = countingReader(X_PARTS);
  M.replacePartReader(bare);
  try {
    const alone = renderToStaticMarkup(h(M.DocumentEmbed, { entry }));
    assert.match(alone, /data-slot="document-embed"/);
  } finally {
    M.replacePartReader(null);
  }
  assert.deepEqual(bare.calls, []);
});

test("an included section inside an internal block keeps its Internal mark", () => {
  const inner = lines(
    "# Public {#public}",
    "",
    ":::internal",
    "## Secret ops {#ops}",
    "",
    "Ops text.",
    ":::",
  );
  const host = lines("## Part A", "", `::include{ref=ws/${X} section=ops}`);
  const html = page(
    host,
    references(host, () => ({
      status: "published",
      target: docTarget(),
      embeds: [],
    })),
    countingReader(new Map([[`p:${X_PUB}`, content(inner)]])),
  );
  assert.match(html, /Ops text\./);
  assert.match(html, heading(H(3), "Secret ops"));
  assert.match(html, /data-slot="document-internal"/);
  // "Publication 4" in the card is no part of the text.
  assert.doesNotMatch(html, />Public</);
});

test("the dispatcher draws only a document include this way", () => {
  const host = `::include{ref=ws/${X}}`;
  const entry = M.documentEmbeds(host, references(host, includeOfX))[0];
  assert.equal(M.isDocumentInclude(entry), true);
  assert.equal(entry.target.owner, "Ada Lovelace");
  assert.equal(entry.target.publicationNumber, 4);
  assert.equal(entry.embeds, X_EMBEDS);
  assert.equal(
    M.isDocumentInclude({ ...entry, attributes: { part: "documentation" } }),
    false,
  );
  assert.equal(
    M.isDocumentInclude({ ...entry, attributes: { part: "chapters/one" } }),
    false,
  );
  assert.equal(
    M.isDocumentInclude({
      ...entry,
      target: { ...entry.target, kind: "diagram" },
    }),
    false,
  );
  assert.equal(M.isDocumentInclude({ ...entry, state: "restricted" }), false);
  // A `part=<path>` the document lacks shows the missing-part note.
  const pathed = `::include{ref=ws/${X} part=chapters/one}`;
  const reader = countingReader(X_PARTS);
  const html = page(pathed, references(pathed, includeOfX), reader);
  assert.match(html, new RegExp(N["missing-part"]));
  assert.doesNotMatch(html, /Intro text\./);
});

// ── Step 5: provenance on hover or focus ────────────────────────────────────

const passageOf = (html) => {
  const at = html.indexOf('data-slot="document-include"');
  assert.ok(at > 0, "no included passage");
  return html.slice(html.lastIndexOf("<div", at), html.indexOf(">", at) + 1);
};
const classOf = (tag) =>
  (/ class="([^"]*)"/.exec(tag)?.[1] ?? "")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
/** The first passage's elements its own hover and focus reveal: the line, then the card's box. */
const revealed = (html) =>
  [...html.matchAll(/<(?:span|div)[^>]*data-include-reveal=""[^>]*>/g)]
    .map((match) => match[0])
    .slice(0, 2);
const elementWith = (html, marker) => {
  const at = html.indexOf(marker);
  assert.ok(at > 0, `no ${marker}`);
  return html.slice(html.lastIndexOf("<", at), html.indexOf(">", at) + 1);
};

test("provenance: title, owner, publication number and Open to the source", () => {
  const host = lines("## Part A", "", `::include{ref=ws/${X}}`);
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  const card = html.slice(html.indexOf('data-slot="include-provenance"'));
  assert.match(card, /Included Guide/);
  assert.match(card, new RegExp(P.owner("Ada Lovelace")));
  assert.match(card, /Publication 4/);
  assert.doesNotMatch(card.slice(0, card.indexOf("</a>")), /Draft/);
  const entry = M.documentEmbeds(host, references(host, includeOfX))[0];
  const href = M.figureHref(entry);
  assert.ok(href && href.includes(X), href);
  assert.match(
    card,
    new RegExp(
      `<a[^>]*href="${href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>Open<span class="sr-only"> Included Guide</span></a>`,
    ),
  );
  // A draft says "Draft" and has no number; a withdrawn part says so.
  const draft = {
    ...entry,
    state: "draft",
    target: { ...entry.target, publicationNumber: undefined },
  };
  delete draft.target.publicationNumber;
  assert.deepEqual(M.provenanceStatus(draft), ["Draft"]);
  assert.deepEqual(M.provenanceStatus({ ...entry, state: "withdrawn" }), [
    "Publication 4",
    L.withdrawn,
  ]);
  const drawn = renderToStaticMarkup(h(M.IncludeProvenance, { entry: draft }));
  assert.match(drawn, />Draft</);
  assert.doesNotMatch(drawn, /Publication/);
  // Without an owner, no owner line.
  const ownerless = { ...entry, target: { ...entry.target, owner: undefined } };
  assert.doesNotMatch(
    renderToStaticMarkup(h(M.IncludeProvenance, { entry: ownerless })),
    /Owner/,
  );
});

test("provenance: line and card hidden unless the passage is hovered or focused; never printed; no frame", () => {
  const host = lines("## Part A", "", `::include{ref=ws/${X}}`);
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  const passage = passageOf(html);
  const passageClass = classOf(passage);
  // The passage itself is seamless: no border, frame or card around it.
  assert.doesNotMatch(
    passageClass,
    /\bborder|\bshadow|\brounded|\bbg-|\bp[sxy]?-\d/,
  );
  // Its own hover, its own keyboard focus or keyboard focus inside it reveal its direct children
  // marked for it. A mouse click's focus does not keep them shown: `:focus-within` counts only in
  // the hand-off as Tab moves into it, while nothing is focused.
  const reveal = passageClass
    .split(" ")
    .filter((name) => name.endsWith(">[data-include-reveal]]:visible"));
  assert.equal(reveal.length, 1, passageClass);
  const when =
    /^\[&:is\((.*)\):not\(:has\((.*)\)\)>\[data-include-reveal\]\]:visible$/.exec(
      reveal[0],
    );
  assert.ok(when, reveal[0]);
  assert.equal(
    when[1],
    ":hover,:focus-visible,:has(:focus-visible),:focus-within:not(:focus,:has(:focus))",
  );
  // Only the innermost: not while a passage nested in it is hovered or holds keyboard focus.
  assert.equal(
    when[2],
    "[data-slot=document-include]:is(:hover,:focus-visible),[data-slot=document-include]_:focus-visible",
  );
  // Forced colours: the focused passage keeps the system outline (`outline-hidden`).
  assert.match(passageClass, /(^| )outline-hidden( |$)/);
  assert.doesNotMatch(passageClass, /outline-none/);
  const [line, cardBox] = revealed(html);
  // ...and the line, a background, is drawn in the system Highlight colour.
  assert.match(classOf(line), /(^| )forced-colors:bg-\[Highlight\]( |$)/);
  assert.match(line, /data-slot="include-line"/);
  assert.ok(
    html.indexOf(cardBox) < html.indexOf('data-slot="include-provenance"'),
  );
  for (const [name, tag] of [
    ["line", line],
    ["card", cardBox],
  ]) {
    const own = classOf(tag);
    assert.match(own, /(^| )invisible( |$)/, name);
    assert.match(own, /(^| )print:hidden( |$)/, name);
    assert.match(tag, /data-include-reveal=""/, name);
  }
  assert.match(line, /aria-hidden="true"/);
  // Shown only through the passage's own state: no visible class of its own.
  assert.doesNotMatch(classOf(cardBox), /(^| )visible( |$)/);
});

test("provenance: keyboard trigger, accessible name and description, Open first in Tab order", () => {
  const host = lines("## Part A", "", `::include{ref=ws/${X}}`);
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  const passage = passageOf(html);
  assert.match(passage, /tabindex="0"/i);
  assert.match(passage, /role="group"/);
  assert.match(
    passage,
    new RegExp(`aria-label="${P.passage("Included Guide")}"`),
  );
  // The description is the card's owner and status lines only: the title is already the
  // passage's name, and the Open link's.
  const described = /aria-describedby="([^"]+)"/.exec(passage)?.[1];
  assert.ok(described);
  const card = html.indexOf('data-slot="include-provenance"');
  const at = html.indexOf(` id="${described}"`);
  assert.ok(at > card, "the description is inside the card");
  assert.doesNotMatch(
    elementWith(html, 'data-slot="include-provenance"'),
    / id="/,
  );
  const text = html
    .slice(at, html.indexOf("</div>", at))
    .replace(/<[^>]*>/g, "|")
    .split("|")
    .filter((part) => part && !part.startsWith(" id="));
  assert.deepEqual(text, [P.owner("Ada Lovelace"), "Publication 4"]);
  // No owner and no status: no description at all.
  const entry = M.documentEmbeds(host, references(host, includeOfX))[0];
  const silent = {
    ...entry,
    target: {
      title: "Included Guide",
      kind: "doc",
      changedSinceApproval: false,
    },
  };
  assert.doesNotMatch(
    renderToStaticMarkup(h(M.IncludedPassage, { entry: silent })),
    /aria-describedby| id="/,
  );
  // Tab from the focused passage reaches Open before anything in the included text.
  const open = html.indexOf(">Open<");
  assert.ok(open > html.indexOf('data-slot="document-include"'));
  assert.ok(open < html.indexOf("Intro text."));
  assert.ok(open < html.indexOf('data-slot="document-figure"'));
});

test("provenance: Escape closes only the innermost passage's card, never one handled inside", () => {
  const PASSAGE = '[data-slot="document-include"]';
  /** A passage as the browser reports it: hovered or not, a nested passage hovered or not. */
  const passage = (hovered, nestedHovered) => ({
    matches: (selector) => selector === ":hover" && hovered,
    querySelector: (selector) => {
      assert.equal(selector, `${PASSAGE}:hover`);
      return nestedHovered ? {} : null;
    },
  });
  /** The focused element, inside `owner` (its innermost passage) or none. */
  const focusIn = (owner) => ({
    closest: (selector) => {
      assert.equal(selector, PASSAGE);
      return owner;
    },
  });
  const escape = { key: "Escape", defaultPrevented: false };
  // Focus in an inner passage: the inner card closes, the outer one around it does not.
  let outer = passage(false, false);
  let inner = passage(false, false);
  assert.equal(M.escapeCloses(escape, inner, focusIn(inner)), true);
  assert.equal(M.escapeCloses(escape, outer, focusIn(inner)), false);
  // The pointer on an inner passage (focus elsewhere): again only the inner card.
  outer = passage(true, true);
  inner = passage(true, false);
  assert.equal(M.escapeCloses(escape, inner, focusIn(null)), true);
  assert.equal(M.escapeCloses(escape, outer, focusIn(null)), false);
  assert.equal(M.escapeCloses(escape, outer, null), false);
  // The pointer on the outer passage's own text: the outer card.
  assert.equal(M.escapeCloses(escape, passage(true, false), null), true);
  // An Escape something inside already handled, or another key: nothing closes.
  const handled = { key: "Escape", defaultPrevented: true };
  assert.equal(M.escapeCloses(handled, inner, focusIn(inner)), false);
  assert.equal(
    M.escapeCloses(
      { key: "Enter", defaultPrevented: false },
      inner,
      focusIn(inner),
    ),
    false,
  );
});

// ── Step 6: included images ─────────────────────────────────────────────────

test("an included image loads from the included part, never from the host", () => {
  const host = lines(
    `![Mine](asset:${HOST_ASSET})`,
    "",
    "## Part A",
    "",
    `::include{ref=ws/${X} section=setup}`,
  );
  // Published: the publication's route.
  const html = page(
    host,
    references(host, includeOfX),
    countingReader(X_PARTS),
  );
  assert.match(
    html,
    new RegExp(`src="/api/v1/publications/${X_PUB}/assets/${ASSET}/content"`),
  );
  assert.doesNotMatch(html, new RegExp(`/api/v1/assets/${ASSET}/content`));
  // The host's own image keeps the host's route.
  assert.match(html, new RegExp(`src="/api/v1/assets/${HOST_ASSET}/content"`));
  // A draft: exactly the included revision.
  const draftParts = new Map([[`r:${X_REV}`, content(X_TEXT)]]);
  const draft = page(
    host,
    references(host, (ref) =>
      ref === `ws/${X}`
        ? {
            status: "draft",
            target: docTarget({
              publicationId: null,
              publicationNumber: undefined,
            }),
            embeds: X_EMBEDS,
          }
        : null,
    ),
    countingReader(draftParts),
  );
  assert.match(
    draft,
    new RegExp(`src="/api/v1/assets/${ASSET}/content\\?revisionId=${X_REV}"`),
  );
  assert.equal(count(draft, `/assets/${ASSET}/`), 1);
  // The source and its key name the part.
  assert.deepEqual(
    M.includedAssetSource({ revisionId: X_REV, publicationId: null }),
    {
      kind: "document",
      revisionId: X_REV,
    },
  );
  assert.deepEqual(
    M.includedAssetSource({ revisionId: X_REV, publicationId: X_PUB }),
    {
      kind: "publication",
      publicationId: X_PUB,
    },
  );
  assert.equal(
    M.assetSourceKey({ kind: "document", revisionId: X_REV }),
    `d:${X_REV}`,
  );
  assert.equal(M.assetSourceKey({ kind: "document" }), "d");
});

test("an included part's ws/ image draws from its include entry's images, never the host's (DG-145)", () => {
  const IMG = uuid(991);
  const IMG_REV = uuid(992);
  const OWN_PUB = uuid(993);
  const HOST_PUB = uuid(994);
  const IMG_ASSET = uuid(995);
  const PART = uuid(996);
  const PART_PUB = uuid(997);
  const image = (publicationId) => ({
    reference: `ws/${IMG}`,
    status: "published",
    target: {
      documentId: IMG,
      kind: "image",
      title: "Logo",
      revisionId: IMG_REV,
      publicationId,
    },
    image: { assetId: IMG_ASSET, contentType: "image/png" },
  });
  const src = (publicationId) =>
    `src="/api/v1/publications/${publicationId}/assets/${IMG_ASSET}/content"`;
  const host = lines(`![Host](ws/${IMG})`, "", `::include{ref=ws/${PART}}`);
  const parts = new Map([
    [`p:${PART_PUB}`, content(lines("Part text.", "", `![Pic](ws/${IMG})`))],
  ]);
  // The host's own entry for the same image names another publication than the include's.
  const draw = (images) =>
    page(
      host,
      {
        ...references(host, (ref) =>
          ref === `ws/${PART}`
            ? {
                status: "published",
                target: docTarget({
                  documentId: PART,
                  publicationId: PART_PUB,
                }),
                embeds: [],
                ...(images ? { images } : {}),
              }
            : null,
        ),
        images: [image(HOST_PUB)],
      },
      countingReader(parts),
    );
  const own = draw([image(OWN_PUB)]);
  assert.equal(count(own, "Part text."), 1);
  assert.equal(count(own, src(HOST_PUB)), 1);
  assert.equal(count(own, src(OWN_PUB)), 1);
  // An include entry without images draws the part's image as alt text, never from the host's.
  const none = draw(undefined);
  assert.equal(count(none, "Part text."), 1);
  assert.equal(count(none, src(HOST_PUB)), 1);
  assert.equal(count(none, "<img"), 1);
});

test("a part the reader may not read never loads an image", () => {
  const host = lines("## Part A", "", `::include{ref=ws/${X}}`);
  const reader = countingReader(X_PARTS);
  const html = page(
    host,
    references(host, () => ({ status: "restricted" })),
    reader,
  );
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, new RegExp(ASSET));
  assert.deepEqual(reader.calls, []);
});

// ── Refine round 1: one whole-text parse per included part ──────────────────

const SHARED = uuid(981);
const SHARED_REV = uuid(982);
const SHARED_PUB = uuid(983);
const SHARED_IDS = Array.from({ length: 8 }, (_, i) => `part-${i}`);
/** A source of eight sections, each a heading and one line. */
const SHARED_TEXT = lines(
  ...SHARED_IDS.flatMap((s, i) => [
    `## Part ${i} {#${s}}`,
    "",
    `Text of part ${i}.`,
    "",
  ]),
);
const sharedPart = (revisionId = SHARED_REV) => ({
  documentId: SHARED,
  revisionId,
  publicationId: SHARED_PUB,
});
/** Installs a parser that records the length of every whole included text it parses. */
function countingParser() {
  const parses = [];
  const old = M.replaceIncludeParser((text) => {
    parses.push(text.length);
    return M.parseDocumentBody(text, M.documentBodyStart(text));
  });
  return { parses, restore: () => M.replaceIncludeParser(old) };
}

test("eight includes of sections of one source parse its whole text once", () => {
  const host = lines(
    "# Host",
    "",
    ...SHARED_IDS.flatMap((s) => [
      `::include{ref=ws/${SHARED} section=${s}}`,
      "",
    ]),
  );
  const answer = (ref) =>
    ref === `ws/${SHARED}`
      ? {
          status: "published",
          target: docTarget({ ...sharedPart(), title: "Shared Source" }),
          embeds: [],
        }
      : null;
  const reader = countingReader(
    new Map([[`p:${SHARED_PUB}`, content(SHARED_TEXT)]]),
  );
  const { parses, restore } = countingParser();
  let html;
  try {
    html = page(host, references(host, answer), reader);
  } finally {
    restore();
  }
  for (let i = 0; i < 8; i++)
    assert.match(html, new RegExp(`Text of part ${i}\\.`), `part ${i} drawn`);
  // Every parse counted is of the whole source, and there is one for all eight includes.
  assert.ok(parses.every((length) => length === SHARED_TEXT.length));
  assert.equal(parses.length, 1);
});

test("the whole-text parse is kept per part and text, and only for the most recent parts", () => {
  const target = (part, section = "part-0") => ({
    state: "published",
    part,
    attributes: { section },
    embeds: [],
  });
  const { parses, restore } = countingParser();
  try {
    M.cutIncluded(SHARED_TEXT, target(sharedPart()), 0);
    M.cutIncluded(SHARED_TEXT, target(sharedPart(), "part-5"), 0);
    assert.equal(parses.length, 1, "another section of the same part");
    // Never a parse for another text, even under the same ids.
    const changed = SHARED_TEXT.replace("Text of part 0.", "Changed part 0.");
    const cut = M.cutIncluded(changed, target(sharedPart()), 0);
    assert.match(cut.markdown, /Changed part 0\./);
    assert.equal(parses.length, 2, "a different text is parsed anew");
    // Another revision of the same document is another part.
    M.cutIncluded(changed, target(sharedPart(uuid(984))), 0);
    assert.equal(parses.length, 3);
    // Bounded: after sixteen other parts the first is parsed again.
    for (let n = 0; n < 16; n++)
      M.cutIncluded(SHARED_TEXT, target(sharedPart(uuid(990 + n))), 0);
    assert.equal(parses.length, 19);
    M.cutIncluded(changed, target(sharedPart()), 0);
    assert.equal(parses.length, 20, "the oldest part was let go");
  } finally {
    restore();
  }
});

// ── DG-146 step 5: the included part of a research bundle ───────────────────

const B = uuid(971);
const B_REV = uuid(972);
const B_PUB = uuid(973);
const G2 = uuid(974);

/** A bundle written out of reading order; notes/a has a section and a figure, notes/b another. */
const B_TEXT = lines(
  "---",
  "kind: research",
  "title: Bundle",
  "---",
  "# Topic {#topic}",
  "",
  "Topic words.",
  "",
  '::part{path="outputs/x"}',
  "---",
  "title: FrontX",
  "---",
  "# X {#x}",
  "",
  "X words.",
  "",
  '::part{path="notes/a"}',
  "---",
  "title: FrontA",
  "---",
  "# A {#a}",
  "",
  "A words.",
  "",
  `::diagram{ref=ws/${G}}`,
  "",
  "## A sub {#a-sub}",
  "",
  "Sub words.",
  "",
  '::part{path="notes/a/deep"}',
  "---",
  "title: FrontD",
  "---",
  "## Deep {#deep}",
  "",
  "Deep words.",
  "",
  '::part{path="notes/b"}',
  "---",
  "title: FrontB",
  "---",
  "# B {#b}",
  "",
  "B words.",
  "",
  `::diagram{ref=ws/${G2}}`,
  "",
);
const bundleTarget = (extra = {}) =>
  docTarget({
    documentId: B,
    revisionId: B_REV,
    publicationId: B_PUB,
    ...extra,
  });
const B_EMBEDS = resolved(B_TEXT, (ref) =>
  ref === `ws/${G}` || ref === `ws/${G2}`
    ? {
        status: "published",
        target: { ...diagramTarget, documentId: ref.slice(3) },
      }
    : null,
);
const includeOfB = (ref) =>
  ref === `ws/${B}`
    ? { status: "published", target: bundleTarget(), embeds: B_EMBEDS }
    : null;
const B_PARTS = new Map([[`p:${B_PUB}`, content(B_TEXT)]]);
const bundlePage = (suffix, answer = includeOfB, parts = B_PARTS) => {
  const host = lines(
    "# Host",
    "",
    "## Part A",
    "",
    `::include{ref=ws/${B}${suffix}}`,
  );
  const reader = countingReader(parts);
  const refs = references(host, answer);
  return { host, refs, reader, html: page(host, refs, reader) };
};
const NO_MARKS = /::part|FrontA|FrontB|FrontX|FrontD|path=/;

test("a part include draws that part's body only, re-levelled, without marker or front matter", () => {
  const { html, reader } = bundlePage(" part=notes/a");
  assert.match(html, /data-slot="document-include"/);
  assert.equal(count(html, "A words."), 1);
  assert.equal(count(html, "Sub words."), 1);
  assert.doesNotMatch(html, NO_MARKS);
  assert.doesNotMatch(html, /Topic words\.|X words\.|B words\.|Deep words\./);
  // Under `##`: `#` becomes `###`, `##` becomes `####`.
  assert.match(html, heading(H(3), "A"));
  assert.match(html, heading(H(4), "A sub"));
  // Its own figure is drawn; the figure of another part is not.
  assert.ok(count(html, `blob:figure-${G}`) >= 1);
  assert.equal(count(html, `blob:figure-${G2}`), 0);
  assert.deepEqual(reader.calls, [`peek p:${B_PUB}`]);
});

test("a nested part path draws its body only", () => {
  const { html } = bundlePage(" part=notes/a/deep");
  assert.equal(count(html, "Deep words."), 1);
  assert.doesNotMatch(html, /A words\.|Sub words\./);
  assert.doesNotMatch(html, NO_MARKS);
  assert.match(html, heading(H(4), "Deep"));
});

test("a whole include of a bundle: topic, then every part in reading order, no markers", () => {
  // Written out of reading order: notes/a/deep, outputs/x, notes/b, notes/a. Reading order is
  // the topic, notes/a, notes/a/deep, notes/b, outputs/x.
  const O = uuid(981);
  const O_PUB = uuid(982);
  const O_TEXT = lines(
    "---",
    "kind: research",
    "---",
    "# Topic",
    "",
    "Topic words.",
    "",
    '::part{path="notes/a/deep"}',
    "---",
    "title: FrontD",
    "---",
    "## Deep",
    "",
    "Deep words.",
    "",
    '::part{path="outputs/x"}',
    "---",
    "title: FrontX",
    "---",
    "# X",
    "",
    "X words.",
    "",
    '::part{path="notes/b"}',
    "---",
    "title: FrontB",
    "---",
    "# B",
    "",
    "B words.",
    "",
    '::part{path="notes/a"}',
    "---",
    "title: FrontA",
    "---",
    "# A",
    "",
    "A words.",
    "",
  );
  const answer = (ref) =>
    ref === `ws/${O}`
      ? {
          status: "published",
          target: docTarget({ documentId: O, publicationId: O_PUB }),
          embeds: [],
        }
      : null;
  const host = lines("# Host", "", "## Part A", "", `::include{ref=ws/${O}}`);
  const refs = references(host, answer);
  const html = page(
    host,
    refs,
    countingReader(new Map([[`p:${O_PUB}`, content(O_TEXT)]])),
  );
  assert.doesNotMatch(html, NO_MARKS);
  const words = [
    "Topic words.",
    "A words.",
    "Deep words.",
    "B words.",
    "X words.",
  ];
  const strictly = (at, where) =>
    at.forEach((n, i) => {
      assert.ok(n >= 0, `${where}: ${words[i]} missing`);
      if (i > 0) assert.ok(at[i - 1] < n, `${where}: ${at}`);
    });
  strictly(
    words.map((w) => html.indexOf(w)),
    "html",
  );
  const entry = M.documentEmbeds(host, refs)[0];
  const cut = M.cutIncluded(O_TEXT, entry, 2);
  assert.doesNotMatch(cut.markdown, NO_MARKS);
  assert.match(cut.markdown, /^### Topic\b/m);
  strictly(
    words.map((w) => cut.markdown.indexOf(w)),
    "markdown",
  );
});
function entryOfB(suffix) {
  const host = `::include{ref=ws/${B}${suffix}}`;
  return M.documentEmbeds(host, references(host, includeOfB))[0];
}

test("a missing part, and a document that is no bundle: the missing-part note", () => {
  const gone = bundlePage(" part=notes/gone");
  assert.match(gone.html, new RegExp(N["missing-part"]));
  assert.match(gone.html, /data-slot="document-embed"/);
  assert.doesNotMatch(gone.html, /data-slot="document-include"/);
  assert.doesNotMatch(gone.html, /words\./);
  const plain = lines("## Part A", "", `::include{ref=ws/${X} part=notes/a}`);
  const html = page(
    plain,
    references(plain, includeOfX),
    countingReader(X_PARTS),
  );
  assert.match(html, new RegExp(N["missing-part"]));
  assert.doesNotMatch(html, /Intro text\./);
});

test("an unclosable cut shows the unbalanced note, not a missing one", () => {
  // Alone each body is closed; joined, the second's indented fence opens in the first's list item
  // and its unindented closer opens a new fence (the server's own case).
  const unbalanced = lines(
    "---",
    "kind: research",
    "---",
    "# Topic",
    "",
    '::part{path="notes/a"}',
    "---",
    "title: A",
    "---",
    "- item",
    "",
    '::part{path="notes/b"}',
    "---",
    "title: B",
    "---",
    "  ```",
    "code",
    "```",
    "",
  );
  const entry = {
    state: "published",
    part: { documentId: B, revisionId: B_REV, publicationId: B_PUB },
  };
  assert.equal(M.cutIncluded(unbalanced, entry, 0), null);
  assert.equal(M.cutFailure(unbalanced, entry), "unbalanced");
  const scope = { path: [HOST], depth: 0, extensions: M.bodyExtensionsOf };
  assert.deepEqual(
    M.includeOutcome(
      entry,
      scope,
      { status: "ready", content: content(unbalanced) },
      0,
    ),
    { kind: "noted", note: N.unbalanced },
  );
  // Drawn: the unbalanced note, not a missing one and not the text.
  const host = lines("## Part A", "", `::include{ref=ws/${B}}`);
  const html = page(
    host,
    references(host, includeOfB),
    countingReader(new Map([[`p:${B_PUB}`, content(unbalanced)]])),
  );
  assert.match(html, new RegExp(N.unbalanced));
  assert.match(html, /data-slot="document-embed"/);
  assert.doesNotMatch(html, /data-slot="document-include"/);
  assert.doesNotMatch(
    html,
    new RegExp(`${N["missing-part"]}|${N["missing-section"]}`),
  );
  // A named part of the same text is cut fine: only the joined whole cannot be closed.
  assert.notEqual(
    M.cutIncluded(
      unbalanced,
      { ...entry, attributes: { part: "notes/b" }, written: { part: true } },
      0,
    ),
    null,
  );
  // A part that is not there is still a missing part.
  const gone = {
    ...entry,
    attributes: { part: "notes/gone" },
    written: { part: true },
  };
  assert.equal(M.cutFailure(unbalanced, gone), "missing-part");
});

test("a restricted bundle shows only the restricted line, nothing read", () => {
  const { html, reader } = bundlePage(" part=notes/a", () => ({
    status: "restricted",
    target: bundleTarget({ title: "Secret Bundle" }),
  }));
  assert.doesNotMatch(html, /Secret Bundle|words\./);
  assert.match(html, /data-slot="document-embed"/);
  assert.match(html, /data-state="restricted"/);
  assert.ok(html.includes(L.restricted), "the restricted line");
  assert.deepEqual(reader.calls, []);
});

test("other part values keep today's behaviour", () => {
  // part=documentation of a diagram: DG-138's component, not the document include.
  const diagramEntry = {
    ...entryOfB(""),
    target: { ...entryOfB("").target, kind: "diagram" },
    attributes: { part: "documentation" },
    written: { part: true },
  };
  assert.equal(M.isDocumentInclude(diagramEntry), false);
  // part=documentation and a path the document lacks, on a doc: the missing-part note.
  for (const suffix of [
    " part=documentation",
    " part=chapters/one",
    " part=Notes/a",
  ]) {
    const { html, reader } = bundlePage(suffix);
    assert.match(html, new RegExp(N["missing-part"]), suffix);
    assert.doesNotMatch(html, /words\./, suffix);
    assert.deepEqual(reader.calls, [`peek p:${B_PUB}`], suffix);
  }
  // section and part together: refused, as before.
  const both = bundlePage(" section=a part=notes/a");
  assert.equal(M.isDocumentInclude(entryOfB(" section=a part=notes/a")), false);
  assert.doesNotMatch(both.html, /data-slot="document-include"/);
  assert.deepEqual(both.reader.calls, []);
  // A valid bundle part include is a document include, and its inputs follow the part=.
  assert.equal(M.isDocumentInclude(entryOfB(" part=notes/a")), true);
  const inputsA = M.includeInputs(entryOfB(" part=notes/a"));
  const inputsB = M.includeInputs(entryOfB(" part=notes/b"));
  assert.notDeepEqual(inputsA, inputsB);
  assert.notDeepEqual(inputsA, M.includeInputs(entryOfB("")));
  assert.deepEqual(inputsA, M.includeInputs(entryOfB(" part=notes/a")));
});
