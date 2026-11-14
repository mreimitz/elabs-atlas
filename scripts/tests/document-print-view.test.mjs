/**
 * DG-141 steps 5 and 6: the print view of a document export. The cover fields and the page frame
 * rules are pure; the view renders statically (react-dom/server) with a fake part reader and a
 * fake figure renderer installed in the same module graph (`helpers/document-print-entry.ts`),
 * a part's content built from real YAML and Markdown through the module the browser uses
 * (`partContentOf`). A customer export must hold no sentinel from an `:::internal` block, an
 * `internal=true` embed, an included document's internal block or an internal element. The
 * paged layout itself runs in a browser: `document-print-probe.mjs` (run by hand).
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
  await runnerImport(`${root}/scripts/tests/helpers/document-print-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const lines = (...parts) => parts.join("\n");
const count = (html, needle) => html.split(needle).length - 1;
const DATE = new Date("2026-10-17T09:30:00Z");
// The cover's logo component, through the same module graph.
const COVER = (
  await runnerImport(
    `${root}/src/managed/document-export/designs/cover-logo.tsx`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const cover = (frontMatter, extra = {}) =>
  M.coverFields({
    frontMatter,
    name: "Saved Name",
    exportDate: DATE,
    timeZone: "UTC",
    ...extra,
  });

// ── The cover ───────────────────────────────────────────────────────────────

test("cover: title, customer, author and version from the front matter; date is the export date", () => {
  const fields = cover(
    {
      title: "  Orders Platform  ",
      customer: "Acme Corp",
      author: "Grace Hopper",
      version: "2.1",
    },
    { ownerName: "Owner Person", publicationNumber: 7 },
  );
  assert.deepEqual(fields, {
    title: "Orders Platform",
    customer: "Acme Corp",
    author: "Grace Hopper",
    version: "2.1",
    date: "17 October 2026",
  });
  // A number version is kept as written.
  assert.equal(cover({ version: 3 }).version, "3");
});

test("cover: missing fields fall back (name, owner, publication number, Draft) or are left out", () => {
  const owned = cover(null, {
    ownerName: "Ada Lovelace",
    publicationNumber: 4,
  });
  assert.equal(owned.title, "Saved Name");
  assert.equal(owned.author, "Ada Lovelace");
  assert.equal(owned.version, "4");
  assert.equal(owned.customer, undefined);
  assert.equal(owned.logo, undefined);
  const bare = cover({ title: " ", author: "", customer: "  " });
  assert.equal(bare.title, "Saved Name");
  assert.equal(bare.author, undefined);
  assert.equal(bare.customer, undefined);
  assert.equal(bare.version, M.COVER_LABELS.draft);
  for (const number of [0, -1, 1.5, Number.NaN])
    assert.equal(
      cover(null, { publicationNumber: number }).version,
      "Draft",
      String(number),
    );
});

test("cover: the customer logo only when the caller passes one, its alt text from the customer", () => {
  assert.deepEqual(
    cover({ customer: "Acme" }, { customerLogo: LOGO, origin: ORIGIN }).logo,
    { url: LOGO, alt: "Acme logo" },
  );
  assert.deepEqual(cover(null, { customerLogo: LOGO, origin: ORIGIN }).logo, {
    url: LOGO,
    alt: "Customer logo",
  });
  assert.equal(cover({ customer: "Acme" }).logo, undefined);
  // A URL the print may not load draws no logo.
  assert.equal(
    cover(
      { customer: "Acme" },
      { customerLogo: "https://evil.test/a.png", origin: ORIGIN },
    ).logo,
    undefined,
  );
});

const ORIGIN = "https://atlas.test";
const LOGO = `blob:${ORIGIN}/0b6c1f2e-logo`;

test("cover: a logo URL only from the page's origin or a raster data URL", () => {
  const ok = [
    LOGO,
    `${ORIGIN}/assets/logo.png`,
    "data:image/png;base64,iVBORw0KGgo=",
    "data:image/jpeg;base64,/9j/4AAQ",
    "data:image/webp;base64,UklGRg==",
  ];
  for (const url of ok) assert.equal(M.safeLogoUrl(url, ORIGIN), url, url);
  assert.equal(M.safeLogoUrl("/logo.png", ORIGIN), `${ORIGIN}/logo.png`);
  const refused = [
    "blob:https://evil.test/0b6c1f2e",
    "https://evil.test/logo.png",
    "//evil.test/logo.png",
    "http://atlas.test/logo.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:text/html,<script>1</script>",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "",
  ];
  for (const url of refused)
    assert.equal(M.safeLogoUrl(url, ORIGIN), undefined, url);
  // Without an origin, only a raster data URL.
  assert.equal(M.safeLogoUrl(LOGO), undefined);
  assert.equal(M.safeLogoUrl(ok[2]), ok[2]);
});

test("cover markup: the organization's mark, the title, and only the fields the document has", () => {
  const full = renderToStaticMarkup(
    h(M.PrintCover, {
      fields: cover(
        { customer: "Acme", author: "Grace" },
        { customerLogo: LOGO, origin: ORIGIN },
      ),
    }),
  );
  assert.match(full, /data-slot="document-print-title"[^>]*>Saved Name</);
  // The mark is what CoverLogo draws for the active pack (this pack's own literal slot is a pack
  // check: pack/<id>/checks/document-print-view.test.mjs).
  const mark = renderToStaticMarkup(h(COVER.CoverLogo));
  assert.match(mark, /data-slot="[a-z-]+"/);
  assert.ok(full.includes(mark), full);
  for (const label of ["Customer", "Author", "Version", "Date"])
    assert.ok(full.includes(`>${label}</dt>`), label);
  assert.ok(full.includes(`src="${LOGO}"`));
  assert.match(full, /<img[^>]*alt="Acme logo"/);
  const bare = renderToStaticMarkup(h(M.PrintCover, { fields: cover(null) }));
  assert.ok(!bare.includes(">Customer</dt>"));
  assert.ok(!bare.includes(">Author</dt>"));
  assert.ok(bare.includes(">Version</dt>"));
  assert.ok(bare.includes(">Draft</dd>"));
  assert.ok(bare.includes(">17 October 2026</dd>"));
  assert.doesNotMatch(bare, /<img/);
  // Brand tokens only: no colour literal in the cover.
  assert.doesNotMatch(full, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
});

// ── The page frame ──────────────────────────────────────────────────────────

test("footer: Internal for the two internal styles only", () => {
  assert.equal(M.footerMarkOf("internal-reference"), "Internal");
  assert.equal(M.footerMarkOf("internal-report"), "Internal");
  assert.equal(M.footerMarkOf("customer-cover"), null);
  assert.equal(M.footerMarkOf("customer-brochure"), null);
  assert.equal(M.footerMarkOf(null), null);
  // From the front matter's kind.
  const mark = (kind) => M.footerMarkOf(M.exportStyleOf({ kind }));
  assert.equal(mark("reference-architecture"), "Internal");
  assert.equal(mark("research"), "Internal");
  assert.equal(mark("solution-design"), null);
  assert.equal(mark("product-description"), null);
  assert.equal(mark(undefined), null);
  assert.equal(mark("no-such-kind"), null);
  assert.equal(M.footerMarkOf(M.exportStyleOf(null)), null);
});

test("audience: customer only when the front matter says exactly customer", () => {
  assert.equal(M.exportAudienceOf({ audience: "customer" }), "customer");
  for (const value of ["internal", "Customer", undefined, 1])
    assert.equal(M.exportAudienceOf({ audience: value }), "internal");
  assert.equal(M.exportAudienceOf(null), "internal");
});

test("page labels: the cover has none, numbering starts after it", () => {
  assert.equal(M.pageLabel(1), "");
  assert.equal(M.pageLabel(2), "1");
  assert.equal(M.pageLabel(9), "8");
  for (const value of [0, -2, 1.5, Number.NaN])
    assert.equal(M.pageLabel(value), "");
});

test("page frame: the title and mark are CSS strings nothing can break out of", () => {
  assert.equal(M.cssString('a"b\\c'), '"a\\"b\\\\c"');
  assert.equal(M.cssString("x\ny"), '"x\\a y"');
  assert.equal(M.cssString("}</style>"), '"}</style>"');
  assert.deepEqual(M.pageFrameVariables({ title: "Orders", mark: null }), {
    "--atlas-print-title": '"Orders"',
    "--atlas-print-mark": '""',
  });
  assert.equal(
    M.pageFrameVariables({ title: "T", mark: "Internal" })[
      "--atlas-print-mark"
    ],
    '"Internal"',
  );
  const css = M.PAGE_FRAME_CSS;
  assert.match(css, /@top-center\s*{[^}]*var\(--atlas-print-title\)/);
  assert.match(css, /@bottom-center\s*{[^}]*var\(--atlas-page-label\)/);
  assert.match(css, /@bottom-left\s*{[^}]*var\(--atlas-print-mark\)/);
  const first = css.slice(css.indexOf("@page :first"));
  for (const box of ["@top-center", "@bottom-left", "@bottom-center"])
    assert.match(first, new RegExp(`${box}\\s*{\\s*content: none`), box);
});

test("page frame: no selector holds a comma inside parentheses (Paged.js splits on every comma)", () => {
  const rules = M.PAGE_FRAME_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...rules.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim());
  assert.ok(selectors.some((selector) => selector.includes("h6")));
  for (const selector of selectors)
    assert.doesNotMatch(selector, /\([^)]*,/, selector);
});

// ── The contents ────────────────────────────────────────────────────────────

test("contents: every heading in order with a number slot; none without headings", () => {
  const entries = [
    { id: "intro", level: 3, text: "Intro" },
    { id: "print-h-2", level: 4, text: "Included Setup" },
    { id: "print-h-3", level: 3, text: "Later" },
  ];
  const html = renderToStaticMarkup(h(M.PrintContents, { entries }));
  assert.ok(html.includes(`>${M.PRINT_LABELS.contents}</h2>`));
  const order = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["intro", "print-h-2", "print-h-3"]);
  const slots = [...html.matchAll(/data-print-page-of="([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(slots, order);
  assert.match(html, /data-level="4" style="padding-inline-start:1.25rem"/);
  assert.equal(renderToStaticMarkup(h(M.PrintContents, { entries: [] })), "");
});

// ── Customer omission in the print view ─────────────────────────────────────

const A = uuid(1301);
const A_REV = uuid(1302);
const X = uuid(1311);
const X_REV = uuid(1312);
const X_PUB = uuid(1313);
const HOST = uuid(1321);

const DIAGRAM = `diagram: "1"
title: Shop
nodes:
  - id: api
    title: Orders API
    type: service
    description: "Takes orders from the shop. ${"Line of the long description. ".repeat(12)}Description end sentinel."
    docs: ws/${uuid(1331)}#section:intro
  - id: vault
    title: Embed Sentinel Node
    type: service
  - id: secret
    title: Internal Node Sentinel
    type: service
    audience: internal
flows:
  - api -> secret: reads
`;

const INCLUDED = lines(
  "---",
  "kind: note",
  "---",
  "# Included Overview",
  "",
  "Included public text.",
  "",
  ":::internal",
  "Included internal sentinel.",
  ":::",
  "",
  `::element{ref=ws/${A} node=vault internal=true}`,
  "",
);

const diagramTarget = {
  documentId: A,
  kind: "diagram",
  title: "Shop",
  revisionId: A_REV,
  publicationId: null,
};

function resolved(text, answer) {
  const parsed = M.parseDocumentBody(text, M.documentBodyStart(text));
  const out = [];
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "ws") return;
    const fields = answer(directive.attributes.ref, directive);
    if (fields)
      out.push({
        directive: index,
        name: directive.name,
        reference: directive.attributes.ref,
        ...fields,
      });
  });
  return out;
}

const answer = (ref) =>
  ref === `ws/${A}`
    ? { status: "published", target: diagramTarget }
    : ref === `ws/${X}`
      ? {
          status: "published",
          target: {
            documentId: X,
            kind: "doc",
            title: "Included Guide",
            revisionId: X_REV,
            publicationId: X_PUB,
          },
          embeds: resolved(INCLUDED, answer),
        }
      : null;

const host = (audience) =>
  lines(
    "---",
    "kind: solution-design",
    `audience: ${audience}`,
    "title: Orders Platform",
    "---",
    "# Overview",
    "",
    "Public sentence.",
    "",
    ":::internal",
    "Block internal sentinel.",
    ":::",
    "",
    `::element{ref=ws/${A} node=vault internal=true}`,
    "",
    `::element{ref=ws/${A} node=secret}`,
    "",
    `::element{ref=ws/${A} node=api}`,
    "",
    `::diagram{ref=ws/${A}}`,
    "",
    "## Included",
    "",
    `::include{ref=ws/${X}}`,
    "",
  );

const key = (p) =>
  p.publicationId ? `p:${p.publicationId}` : `r:${p.revisionId}`;
const content = (text) =>
  M.partContentOf({ yaml: text, files: new Map(), catalog: new Map() });
const PARTS = new Map([
  [`r:${A_REV}`, content(DIAGRAM)],
  [`p:${X_PUB}`, content(INCLUDED)],
]);

function printView(text, { refuse, answerWith = answer } = {}) {
  const requests = [];
  M.replacePartReader({
    peek: (p) => PARTS.get(key(p)),
    read: () => new Promise(() => undefined),
  });
  M.replaceFigureRenderer({
    render: () => new Promise(() => undefined),
    peek: (request) => {
      requests.push(request);
      return {
        url: `blob:figure-${request.audience}`,
        width: 320,
        height: 180,
      };
    },
    story: () => new Promise(() => undefined),
    peekStory: () => null,
    themeOf: () => "light",
    clear: () => undefined,
    size: () => 0,
  });
  const fm = M.readFrontMatter(text).value;
  const audience = M.exportAudienceOf(fm);
  try {
    // What the print draws: for a customer, the filtered text (print-document.tsx does the same).
    const shown = M.printSource(
      text,
      {
        view: "live",
        documentId: HOST,
        revisionId: uuid(1322),
        publicationId: null,
        changedSinceApproval: 0,
        embeds: resolved(text, answerWith),
      },
      audience,
    );
    const html = renderToStaticMarkup(
      h(M.PrintView, {
        text: shown.text,
        references: shown.references,
        images: { kind: "document" },
        cover: M.coverFields({ frontMatter: fm, name: "n", exportDate: DATE }),
        audience,
        contents: [],
        refuse,
      }),
    );
    return { html, requests };
  } finally {
    M.replacePartReader(null);
    M.replaceFigureRenderer(null);
  }
}

const SENTINELS = [
  "Block internal sentinel.",
  "Embed Sentinel Node",
  "Included internal sentinel.",
  "Internal Node Sentinel",
];

test("fixture: the internal export draws every internal part, marked", () => {
  const { html, requests } = printView(host("internal"));
  assert.match(html, /data-audience="internal"/);
  for (const words of SENTINELS) assert.ok(html.includes(words), words);
  assert.ok(html.includes("Public sentence."));
  assert.ok(html.includes("Included public text."));
  assert.ok(count(html, 'data-slot="document-internal-mark"') >= 3);
  assert.ok(requests.length > 0);
  for (const request of requests) {
    assert.notEqual(request.audience, "customer");
    assert.equal(request.theme, "light");
  }
});

test("customer export: no internal block, internal embed, included internal block or internal element", () => {
  const { html, requests } = printView(host("customer"));
  assert.match(html, /data-audience="customer"/);
  for (const words of SENTINELS) assert.ok(!html.includes(words), words);
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 0);
  assert.ok(!html.includes(`>${M.INTERNAL_LABELS.mark}<`));
  // Everything else is drawn.
  assert.ok(html.includes("Public sentence."));
  assert.ok(html.includes("Included public text."));
  assert.ok(html.includes("Orders API"));
  assert.match(html, /data-slot="document-figure"/);
  assert.ok(html.includes("blob:figure-customer"));
  // Every figure is asked for the customer's figure, light.
  assert.ok(requests.length > 0);
  for (const request of requests) {
    assert.equal(request.audience, "customer");
    assert.equal(request.theme, "light");
  }
});

test("DG-194: the highlight `:mark[text]` prints as the editor draws it, internal and customer", () => {
  for (const audience of ["internal", "customer"]) {
    const text = lines(
      "---",
      `audience: ${audience}`,
      "---",
      "# Notes",
      "",
      "A :mark[highlighted phrase] at 10:30.",
      "",
    );
    const { html } = printView(text);
    assert.match(
      html,
      /<mark data-slot="document-highlight" class="atlas-highlight rounded-sm bg-highlight px-0\.5 text-highlight-foreground">highlighted phrase<\/mark>/,
      audience,
    );
  }
});

test("customer export: a part with errors shows no element card and the rest still draws", () => {
  const broken = DIAGRAM.replace("type: service", "type: no-such-type");
  const saved = PARTS.get(`r:${A_REV}`);
  PARTS.set(`r:${A_REV}`, content(broken));
  try {
    const { html } = printView(host("customer"));
    assert.ok(html.includes("Public sentence."));
    assert.ok(html.includes("Included public text."));
    for (const words of SENTINELS) assert.ok(!html.includes(words), words);
    assert.equal(count(html, 'data-card="element"'), 0);
  } finally {
    PARTS.set(`r:${A_REV}`, saved);
  }
});

// Internal blocks the reading renderer does not read as blocks. Each is either refused or
// removed by the export filter; the first three drew their text before the filter (a block in a
// list item, indented under one, or in an HTML block).
const MALFORMED = {
  "inside a list item": {
    block: lines(
      "- A public item",
      "",
      "  :::internal",
      "  List internal sentinel.",
      "  :::",
    ),
    sentinel: "List internal sentinel.",
    refused: true,
  },
  "indented under a list item": {
    block: lines(
      "- A public item",
      "  :::internal",
      "  Lazy internal sentinel.",
      "  :::",
    ),
    sentinel: "Lazy internal sentinel.",
    refused: true,
  },
  "inside an HTML block": {
    block: lines(
      "<div>",
      ":::internal",
      "Html internal sentinel.",
      ":::",
      "</div>",
    ),
    sentinel: "Html internal sentinel.",
    refused: false,
  },
  // The closing line sits inside a code sample that is never closed.
  "with an open code fence": {
    block: lines(":::internal", "```text", "Fence internal sentinel.", ":::"),
    sentinel: "Fence internal sentinel.",
    refused: false,
  },
};

for (const [shape, { block, sentinel, refused }] of Object.entries(MALFORMED)) {
  test(`customer print: an internal block ${shape} is ${refused ? "refused" : "removed"}, never drawn`, () => {
    const text = host("customer").replace(
      "Public sentence.\n",
      `Public sentence.\n\n${block}\n\nPublic after the block.\n`,
    );
    let html = null;
    let error = null;
    try {
      html = printView(text).html;
    } catch (caught) {
      error = caught;
    }
    assert.ok(!html?.includes(sentinel), "internal text reached the print");
    if (refused) assert.equal(error?.name, "CustomerExportError");
    else {
      assert.equal(error, null);
      assert.ok(html.includes("Public after the block."));
    }
  });

  test(`customer print: an included text with an internal block ${shape} is ${refused ? "refused" : "filtered"}`, () => {
    const saved = PARTS.get(`p:${X_PUB}`);
    PARTS.set(`p:${X_PUB}`, content(`${INCLUDED}\n${block}\n`));
    const refusals = [];
    try {
      const { html } = printView(host("customer"), {
        refuse: (error) => refusals.push(error),
      });
      assert.ok(!html.includes(sentinel), "internal text reached the print");
      if (refused) assert.equal(refusals[0]?.name, "CustomerExportError");
      else assert.equal(refusals.length, 0);
    } finally {
      PARTS.set(`p:${X_PUB}`, saved);
    }
  });
}

test("customer print: the filter re-numbers the embeds left, so each still draws its own part", () => {
  const embeds = resolved(host("customer"), answer);
  const shown = M.customerPassage(host("customer"), embeds);
  const kept = resolved(shown.markdown, answer);
  assert.deepEqual(
    shown.embeds.map(({ directive, reference }) => [directive, reference]),
    kept.map(({ directive, reference }) => [directive, reference]),
  );
  assert.ok(!M.looksInternal(shown.markdown));
  assert.ok(shown.embeds.length < embeds.length);
});

for (const audience of ["internal", "customer"]) {
  test(`paper (${audience}): element cards have no buttons or screen links, and the whole description`, () => {
    const { html } = printView(host(audience));
    assert.ok(html.includes("Orders API"));
    assert.ok(
      html.includes("Description end sentinel."),
      "the description is whole",
    );
    assert.ok(!html.includes("line-clamp-3"), "the description is not clamped");
    assert.equal(count(html, "<button"), 0, "no button");
    for (const words of [
      "More",
      "Open linked section",
      "Open docs",
      "View in catalog",
    ])
      assert.ok(!html.includes(`>${words}<`), words);
    for (const words of ["ws/", "#section:", "section:intro"])
      assert.ok(!html.includes(words), words);
  });
}

// ── DG-296: a follow-up's story parts on paper ──────────────────────────────

// Criterion 8: the print shows each story part as the Markdown export writes it (a readable
// scene's title and words, a native scene's kind and words) and a scene the reader may not read
// as the placeholder, with no title and no words, though the story text holds them.
const TOUR = uuid(1341);
const TOUR_REV = uuid(1342);
const TOUR_TEXT = lines(
  "---",
  "kind: customer-pitch",
  "template: corporate",
  "title: Platform tour",
  "story:",
  "  scenes:",
  "    - type: slide",
  "      id: s-open",
  "    - type: diagram",
  "      id: sc-arch",
  '      title: "The architecture"',
  `      ref: ws/${A}`,
  '      explanation: "How the platform parts fit."',
  '      fallback: "The architecture as a picture"',
  "    - type: slide",
  "      id: s-keys",
  "  routes:",
  "    - { title: Main, id: rt-main, default: true, stops: [s-open, sc-arch, s-keys] }",
  "---",
  "",
  "--- {#s-open}",
  "# Opening",
  "## Why we are here",
  "",
  "The opening words.",
  "",
  "::notes",
  "Secret presenter note.",
  "::",
  "",
  "--- {#s-keys}",
  "# Key custody",
  "",
  "Secret slide words.",
  "",
);
PARTS.set(`r:${TOUR_REV}`, content(TOUR_TEXT));
const tourTarget = {
  documentId: TOUR,
  kind: "story",
  title: "Platform tour",
  revisionId: TOUR_REV,
  publicationId: null,
};
const okScene = (id, type, title, extra = {}) => ({
  id,
  status: "ok",
  type,
  title,
  documentId: TOUR,
  revisionId: TOUR_REV,
  revisionKind: "draft",
  ...extra,
});
const KEYS_FALLBACK = "Ask the security team for this part.";
const tourAnswer = (ref, directive) => {
  if (ref !== `ws/${TOUR}`) return null;
  const scene = directive.attributes.scene;
  const scenes =
    scene === "s-open"
      ? [okScene("s-open", "slide", "Opening")]
      : scene === "sc-arch"
        ? // An asset scene is listed with its asset's revision.
          [
            okScene("sc-arch", "diagram", "The architecture", {
              documentId: A,
              revisionId: A_REV,
            }),
          ]
        : // The reader may read the story but not this scene: the DG-288 placeholder,
          // with the consuming author's fallback (never the scene's title).
          [{ id: "s-keys", status: "restricted", fallback: KEYS_FALLBACK }];
  return { status: "draft", target: tourTarget, scenes };
};
const followUp = (audience) =>
  lines(
    "---",
    `audience: ${audience}`,
    "---",
    "# Follow-up: Platform tour — 2026-11-06",
    "",
    "## Topics we covered — content stays current",
    "",
    "### Scene 1",
    "",
    `::scene{ref=ws/${TOUR} scene=s-open}`,
    "",
    "### Scene 2",
    "",
    `::scene{ref=ws/${TOUR} scene=sc-arch}`,
    "",
    "### Scene 3",
    "",
    `::scene{ref=ws/${TOUR} scene=s-keys}`,
    "",
  );

/** DG-296: a follow-up prints each readable scene's title and words, a restricted one as the placeholder. */
function followUpOnPaper(audience) {
  const { html } = printView(followUp(audience), { answerWith: tourAnswer });
  // A readable slide scene: its title, kind and words.
  for (const words of ["Opening", "Why we are here", "The opening words."])
    assert.ok(html.includes(words), `${words} in:\n${html}`);
  // A native (asset) scene of the story: its kind, title and words.
  for (const words of [
    ">Diagram<",
    "The architecture",
    "How the platform parts fit.",
    "The architecture as a picture",
  ])
    assert.ok(html.includes(words), `${words} in:\n${html}`);
  // The restricted scene: the placeholder card, no title, no words, though the text holds them.
  assert.equal(count(html, 'data-scene-status="restricted"'), 1);
  // The placeholder card shows the author's fallback, and the neutral heading.
  for (const words of [KEYS_FALLBACK, "Content unavailable"])
    assert.ok(html.includes(words), `${words} in:\n${html}`);
  for (const leak of ["Key custody", "Secret slide words", "s-keys"])
    assert.ok(!html.includes(leak), `${leak} printed`);
  // Never presenter notes.
  assert.ok(!html.includes("Secret presenter note"));
  assert.equal(count(html, 'data-paper="true"'), 3);
  assert.ok(!html.includes("line-clamp-3"), "no clamped title on paper");
}

test("DG-296 paper (internal): a follow-up prints each readable scene's title and words, a restricted one as the placeholder", () =>
  followUpOnPaper("internal"));

test("DG-296 paper (customer): a follow-up prints each readable scene's title and words, a restricted one as the placeholder", () =>
  followUpOnPaper("customer"));

// ── Links on paper ──────────────────────────────────────────────────────────

/** A link as `paperLinks` sees it: what it reads, and what it did with it. */
function paperLink(href, text) {
  const words = { text };
  const link = {
    textContent: text,
    childNodes: [words],
    done: "kept",
    getAttribute: (name) => (name === "href" ? href : null),
    remove: () => (link.done = "removed"),
    replaceWith: (...nodes) => {
      assert.deepEqual(nodes, [words], "the link keeps its words");
      link.done = "unwrapped";
    },
  };
  return link;
}

test("paper links: a malformed anchor is an unresolved one, never a failed print", () => {
  const ids = ["intro", "café", "%zz"].map((id) => ({ id }));
  const links = {
    resolved: paperLink("#intro", "Introduction"),
    escaped: paperLink("#caf%C3%A9", "Café"),
    missing: paperLink("#nowhere", "Nowhere"),
    malformed: paperLink("#%zz", "Broken"),
    truncated: paperLink("#%E0%A4%A", "Cut short"),
    open: paperLink("#%", M.FIGURE_LABELS.openInAtlas),
    outside: paperLink("https://example.com/%zz", "Out"),
  };
  const root = {
    querySelectorAll: (selector) =>
      selector === "[id]"
        ? ids
        : selector === "a[href]"
          ? Object.values(links)
          : [],
  };
  assert.doesNotThrow(() => M.paperLinks(root));
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(links).map(([name, link]) => [name, link.done]),
    ),
    {
      resolved: "kept",
      escaped: "kept",
      missing: "unwrapped",
      // `#%zz` names no place: its escape is malformed, so it is not the id "%zz" either.
      malformed: "unwrapped",
      truncated: "unwrapped",
      open: "removed",
      outside: "kept",
    },
  );
});

// ── Settling ────────────────────────────────────────────────────────────────

// An image whose request never ends: neither `load` nor `error` ever fires.
const hangingImages = () => {
  const image = { loading: "lazy", complete: false, addEventListener() {} };
  return { image, root: { querySelectorAll: () => [image] } };
};

test("settle: a wait that never ends gives way to a cancel at once", async () => {
  const { image, root } = hangingImages();
  const stop = new AbortController();
  const waiting = M.within(M.imagesSettled(root), 60_000, stop.signal);
  assert.equal(image.loading, "eager", "a lazy image is loaded now");
  const at = Date.now();
  setTimeout(() => stop.abort(), 20);
  await assert.rejects(waiting, { name: "AbortError" });
  assert.ok(Date.now() - at < 500, "the cancel ends the wait promptly");
  // Already cancelled: refused before it waits.
  await assert.rejects(
    M.within(new Promise(() => undefined), 60_000, stop.signal),
    { name: "AbortError" },
  );
  const reason = new Error("closed the tab");
  const gone = new AbortController();
  gone.abort(reason);
  assert.equal(M.abortReason(gone.signal), reason);
});

test("settle: a wait that never ends gives way when its time is up", async () => {
  const { root } = hangingImages();
  const at = Date.now();
  assert.equal(await M.within(M.imagesSettled(root), 30), null);
  assert.ok(Date.now() - at < 500);
  // Never-ready fonts likewise.
  assert.equal(await M.within(new Promise(() => undefined), 0), null);
  // Work that ends in time gives its value; one that fails passes its error on.
  assert.deepEqual(await M.within(Promise.resolve(7), 1_000), { value: 7 });
  await assert.rejects(M.within(Promise.reject(new Error("x")), 1_000), {
    message: "x",
  });
});

test("settle: waits for work in flight and work it starts; a timeout says so", async () => {
  const tracker = M.createSettleTracker();
  let release;
  const first = new Promise((resolve) => (release = resolve));
  tracker.track(first);
  const done = tracker.settled({ interval: 5, quiet: 2, timeout: 2000 });
  let settled = false;
  done.then(() => (settled = true));
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(settled, false, "work is still in flight");
  // The finished read starts another (an include's figure); a failure counts as settled.
  release();
  tracker.track(Promise.reject(new Error("failed into its note")));
  assert.equal(await done, true);
  const stuck = M.createSettleTracker();
  stuck.track(new Promise(() => undefined));
  assert.equal(await stuck.settled({ interval: 5, timeout: 50 }), false);
  const stop = new AbortController();
  stop.abort();
  assert.equal(
    await M.createSettleTracker().settled({ signal: stop.signal }),
    false,
  );
});

// ── The print root's theme ──────────────────────────────────────────────────

test("the print view's root has a theme: a vendor's brand mark draws instead of throwing", () => {
  // Owner report 2026-10-19: the Pages view stayed blank; a brand mark reads the theme.
  const mark = h(M.VendorMark, {
    src: "/icons/vendor.svg",
    dark: { src: "/icons/vendor-dark.svg" },
    size: 24,
    variant: "brand",
  });
  const html = renderToStaticMarkup(M.paperTree(mark, null));
  assert.match(html, /vendor\.svg/);
});
