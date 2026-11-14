/**
 * DG-249: main and sub heroes and picture backgrounds (RS-20 contract §1, §2 P1-P3, §7). The
 * contract fixtures 01 and 02 also hold other items' roles, so their DG-249 entries are checked
 * here; fixture 03 and 05's hero keys run in web-document-contract.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active pack's app theme names (a dark surface draws in its dark scheme).
const APP_THEMES = loadOrganizationPack({ root }).manifest.theme.schemes;
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const fixture = (name) =>
  readFileSync(
    `${root}scripts/tests/fixtures/web-document-contract/${name}.md`,
    "utf8",
  );

const grammar = await load("server/managed/document-references.mjs");
const kinds = await load("server/managed/document-kinds.mjs");
const parse = (text) =>
  grammar.parseDocumentBody(text, grammar.documentBodyStart(text));
const tokens = (text) =>
  parse(text).diagnostics.map((d) => ({
    code: d.code,
    severity: d.severity,
    token: text.slice(...d.range),
  }));

const PICTURE = "asset:7c1d2e3f-0000-4000-8000-00000000000c";

test("fixture 02: a hero variant outside the enum, a light quote's image and a stray background", () => {
  const found = tokens(fixture("02-roles-diagnostics"));
  for (const expected of [
    { code: "not-in-enum", severity: "error", token: "band" },
    { code: "unknown-prop", severity: "error", token: "image" },
    { code: "unknown-prop", severity: "error", token: "background" },
  ])
    assert.ok(
      found.some((d) => JSON.stringify(d) === JSON.stringify(expected)),
      `${JSON.stringify(expected)} in ${JSON.stringify(found)}`,
    );
});

test("fixture 01: the main hero, a sub hero past a ::menu line and a band's background picture", () => {
  const text = fixture("01-roles-parse");
  const { directives, headings, diagnostics, heroSynthesised } = parse(text);
  assert.equal(directives[0].heroOf, "document");
  assert.deepEqual(
    [
      directives[0].attributes.variant,
      directives[0].attributes.align,
      directives[0].attributes.tone,
    ],
    ["split", "right", "light"],
  );
  assert.equal(directives[3].heroOf, 0);
  assert.equal(headings[0].hero, 3);
  assert.equal(directives[7].name, "image");
  assert.equal(directives[7].attributes.background, "true");
  assert.equal(directives[directives[7].parent].name, "band");
  assert.equal(heroSynthesised, false);
  // The hero, band, quote and image keys are known: nothing on those lines.
  const ownLines = directives
    .filter((d) => ["hero", "band", "quote", "image"].includes(d.name))
    .map((d) => d.headRange);
  assert.deepEqual(
    diagnostics.filter((d) =>
      ownLines.some(([a, b]) => d.range[0] >= a && d.range[1] <= b),
    ),
    [],
  );
});

test("a hero's image is an image src; a dark quote takes one", () => {
  const text = [
    ":::hero{variant=cover image=https://example.com/x.png}",
    ":::",
    "",
    `:::band{tone=dark image=${PICTURE}}`,
    `::image{src=${PICTURE} alt="" background=false}`,
    ":::",
    "",
    `:::quote{by="A" tone=dark image=${PICTURE}}`,
    "Q.",
    ":::",
    "",
  ].join("\n");
  assert.deepEqual(tokens(text), [
    {
      code: "bad-ref",
      severity: "error",
      token: "https://example.com/x.png",
    },
  ]);
});

test("a main hero takes editorial, split or cover; a sub hero split or plain", () => {
  const text = [
    ":::hero{variant=plain}",
    ":::",
    "",
    "## Section {#s}",
    "",
    ":::hero{variant=cover}",
    ":::",
    "",
  ].join("\n");
  assert.deepEqual(tokens(text), [
    { code: "bad-value", severity: "warning", token: "plain" },
    { code: "bad-value", severity: "warning", token: "cover" },
  ]);
  const { directives, headings } = parse(text);
  assert.equal(directives[0].heroOf, "document");
  assert.equal(directives[1].heroOf, 0);
  assert.equal(headings[0].hero, 1);
});

test("a second main hero right after the first is a warning and drawn standalone", () => {
  const text = [
    "::decoration{ref=design/streak-light at=top-right size=0.7}",
    "",
    ":::hero{variant=cover}",
    ":::",
    "",
    "::decoration{ref=design/swoosh at=behind-next size=1}",
    ":::hero{variant=split}",
    ":::",
    "",
  ].join("\n");
  assert.deepEqual(tokens(text), [
    {
      code: "second-hero",
      severity: "warning",
      token: ":::hero{variant=split}",
    },
  ]);
  const { directives, heroSynthesised } = parse(text);
  assert.deepEqual(
    directives.filter((d) => d.name === "hero").map((d) => d.heroOf),
    ["document", null],
  );
  assert.equal(heroSynthesised, false);
  // Text between: a later hero is standalone and needs its title.
  const later = [
    ":::hero{variant=cover}",
    ":::",
    "",
    "Text.",
    "",
    ":::hero{variant=split}",
    ":::",
    "",
  ].join("\n");
  assert.deepEqual(
    tokens(later).map((d) => d.code),
    ["missing-prop"],
  );
});

test("a hero after text or inside a block is not the main hero; a document without one is synthesised", () => {
  for (const text of [
    "Intro.\n\n:::hero{title=T}\n:::\n",
    ":::band\n:::hero{title=T}\n:::\n:::\n",
    "# Heading\n\nText.\n",
    "",
  ]) {
    const parsed = parse(text);
    assert.equal(parsed.heroSynthesised, true, text);
    assert.deepEqual(parsed.diagnostics, [], text);
  }
  // A heading's sub hero is only the first hero under it.
  const { directives } = parse(
    "## A {#a}\n:::hero\n:::\n:::hero{title=T}\n:::\n",
  );
  assert.deepEqual(
    directives.map((d) => d.heroOf),
    [0, null],
  );
});

test("the front matter's hero and each kind's default variant", () => {
  assert.deepEqual(
    Object.fromEntries(kinds.DOCUMENT_KINDS.map((k) => [k.id, k.heroDefault])),
    {
      "solution-design": "editorial",
      "reference-architecture": "editorial",
      "product-description": "split",
      research: "editorial",
      // DG-255 (RS-20 contract §1).
      "customer-story": "split",
      "release-notes": "editorial",
    },
  );
  assert.equal(kinds.heroVariantOf(null), "editorial");
  assert.equal(kinds.heroVariantOf({ kind: "product-description" }), "split");
  assert.equal(
    kinds.heroVariantOf({ kind: "product-description", hero: "cover" }),
    "cover",
  );
  assert.equal(
    kinds.heroVariantOf({ hero: "cover" }, "editorial"),
    "editorial",
    "the body's own main hero wins",
  );
  assert.equal(kinds.heroVariantOf({ hero: "plain" }, "plain"), "editorial");
  assert.deepEqual(kinds.frontMatterDiagnostics({ hero: "split" }), []);
  assert.deepEqual(
    kinds.frontMatterDiagnostics({ hero: "band" }).map((d) => [d.code, d.path]),
    [["not-in-enum", "hero"]],
  );
});

test("the Web body marks hero positions and variants, band pictures, and maps them to print", async () => {
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  const { layoutWebBody, printFormOf } = await load(
    "src/managed/document-web/web-layout.ts",
  );
  const text = [
    ":::hero{variant=plain}",
    ":::",
    "",
    "## Section {#s}",
    ":::hero{variant=cover}",
    ":::",
    "",
    "## Other {#o}",
    ":::hero{variant=plain}",
    ":::",
    "",
    `:::band{tone=dark image=${PICTURE}}`,
    "Text.",
    ":::",
    "",
  ].join("\n");
  const { blocks } = readWebBody(text);
  const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
  assert.deepEqual(byId["hero#0"].marks, ["main", "editorial"]);
  assert.deepEqual(byId["hero#1"].marks, ["sub", "split"]);
  assert.deepEqual(byId["hero#2"].marks, ["sub", "plain"]);
  assert.ok(byId["band#0"].marks.includes("image"));
  const { placements } = layoutWebBody(blocks, { wide: true });
  const track = Object.fromEntries(placements.map((p) => [p.block, p.track]));
  assert.equal(track["hero#0"], "wide");
  assert.equal(track["hero#1"], "wide");
  assert.equal(track["hero#2"], "body");
  const print = (id) => printFormOf(byId[id], track[id]);
  assert.equal(print("hero#0"), "cover (design)");
  assert.equal(print("hero#1"), "picture at print width beside the heading");
  assert.equal(print("hero#2"), "numbered eyebrow above the heading");
  assert.equal(print("band#0"), "band with the picture as page art");
  assert.equal(printFormOf(byId["heading s"], "body"), "text column");
});

test("a hero's ::image leaves: the first is its picture, a background=true one its fill", async () => {
  const { brandBlockModel } = await load(
    "src/document-editor/blocks/brand-blocks.ts",
  );
  const heroModel = (attributes, body, leaves) =>
    brandBlockModel("hero", attributes, body, leaves);
  const other = "asset:7c1d2e3f-0000-4000-8000-00000000000d";
  const model = heroModel({ title: "T", image: other }, "", [
    { attributes: { src: PICTURE, alt: "Fill", background: "true" } },
    { attributes: { src: other, alt: "Art" } },
  ]);
  assert.deepEqual(model.picture, { alt: "Art", src: other });
  assert.deepEqual(model.background, { alt: "Fill", src: PICTURE });
  // Without a picture leaf the `image` attribute is the picture; no fill leaf, no fill.
  const own = heroModel({ title: "T", image: PICTURE }, "", []);
  assert.deepEqual(own.picture, { alt: "", src: PICTURE });
  assert.equal(own.background, null);
});

const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");

async function drawWeb(text, meta) {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { webLayoutExtension } = await load(
    "src/managed/document-web/web-layout-extension.tsx",
  );
  return renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(text, null, { images: null }),
        webLayoutExtension(text, meta),
      ],
    }),
  );
}

/** The `[data-part]` texts of the first web hero in `markup`. */
function heroOf(markup, position = "main") {
  const at = markup.search(
    new RegExp(
      `<section data-slot="atlas-web-hero" data-position="${position}"`,
    ),
  );
  assert.ok(at >= 0, `a ${position} hero`);
  const section = markup.slice(at, markup.indexOf("</section>", at));
  const part = (name) =>
    section
      .match(
        new RegExp(`data-part="${name}"[^>]*>([\\s\\S]*?)</(?:p|div)>`),
      )?.[1]
      ?.replace(/<[^>]+>/g, "");
  return { section, tag: section.slice(0, section.indexOf(">") + 1), part };
}

test("P2: a document without a main hero opens with one drawn from its front matter", async () => {
  const text = [
    "---",
    "title: Data products",
    "subtitle: Faster outcomes",
    "kind: product-description",
    "customer: Acme",
    "version: 2.1",
    "---",
    "# Overview {#o}",
    "",
    "Text.",
    "",
  ].join("\n");
  const markup = await drawWeb(text, {
    name: "data-products",
    ownerName: "Ada Owner",
    updatedAt: "2026-10-20T10:00:00Z",
    timeZone: "UTC",
  });
  const hero = heroOf(markup);
  assert.match(hero.tag, /data-variant="split"/, "the kind's heroDefault");
  assert.equal(hero.part("eyebrow"), "Product description · Acme");
  assert.equal(hero.part("title"), "Data products");
  assert.equal(hero.part("subtitle"), "Faster outcomes");
  // The owner is the author: their initials stand before their name.
  assert.match(
    hero.section,
    /data-part="byline"[^>]*><span[^>]*data-slot="person-avatar"/,
  );
  assert.equal(
    hero.part("byline").replace(/^AO/, ""),
    "Ada Owner·Version 2.1·Updated 20 October 2026",
  );
  // The title is not a heading: the document's first heading is still the first one drawn.
  assert.doesNotMatch(hero.section, /<h[1-6]/);
  assert.match(markup, /<\/section>[\s\S]*<h3[^>]*>Overview<\/h3>/);
  // The front matter `hero` overrides the kind; no front matter still gets a hero.
  assert.match(
    heroOf(await drawWeb("---\ntitle: T\nhero: cover\n---\nText.\n")).tag,
    /data-variant="cover"[^>]*data-tone="dark"/,
  );
  const bare = heroOf(await drawWeb("Text.\n", { name: "notes" }));
  assert.equal(bare.part("title"), "notes");
  assert.equal(bare.part("byline"), "Draft");
});

test("the byline's avatar is the owner's: a written author who is not them has none", async () => {
  const text = "---\ntitle: T\nauthor: Acme\n---\nText.\n";
  const meta = { name: "t", ownerName: "Ada Owner", ownerId: "u-1" };
  const written = heroOf(await drawWeb(text, meta));
  assert.doesNotMatch(written.section, /person-avatar/);
  assert.equal(written.part("byline"), "Acme·Draft");
  const owned = heroOf(await drawWeb("Text.\n", meta));
  assert.match(owned.section, /data-slot="person-avatar"/);
  assert.match(owned.section, /src="\/api\/avatars\/u-1"|>AO</);
  // Nobody known: no author, no face.
  assert.doesNotMatch(
    heroOf(await drawWeb("Text.\n", { name: "t" })).section,
    /person-avatar/,
  );
});

test("a top-level first heading that repeats the title is drawn once, as the hero's title", async () => {
  const text = [
    "---",
    "title: Compare paper",
    "---",
    "# Compare paper {#top}",
    "",
    "Intro text stays.",
    "",
    "## Scope",
    "",
  ].join("\n");
  const markup = await drawWeb(text);
  const hero = heroOf(markup);
  assert.equal(hero.part("title"), "Compare paper");
  // The heading itself is the title (contents and anchors find it), and it is not drawn again.
  assert.match(
    hero.section,
    /data-part="title"[^>]*><h3[^>]*>Compare paper<\/h3>/,
  );
  assert.equal(
    (markup.match(/Compare paper/g) ?? []).length,
    2,
    "title and aria-label",
  );
  assert.match(
    markup,
    /<\/section>[\s\S]*Intro text stays\.[\s\S]*<h4[^>]*>Scope<\/h4>/,
  );
  // A different first heading, or a second-level one, stays in the body.
  for (const other of [
    text.replace("# Compare paper {#top}", "# Overview"),
    text.replace("# Compare paper", "## Compare paper"),
  ]) {
    const drawn = await drawWeb(other);
    assert.doesNotMatch(heroOf(drawn).section, /<h[1-6]/);
    assert.match(
      drawn,
      /<\/section>[\s\S]*<h[34][^>]*>(?:Overview|Compare paper)</,
    );
  }
});

test("an editorial hero draws its opening band's picture, or its art on the band's tone, under the byline", async () => {
  const lead = [":::lead", "The lead.", ":::", ":::", "", "Body.", ""];
  const art = await drawWeb(
    [
      "---",
      "title: T",
      "---",
      ":::band{tone=dark}",
      '::decoration{ref="design/streak-on-dark" at="top-right" size="0.6"}',
      "",
      ...lead,
    ].join("\n"),
  );
  const hero = heroOf(art);
  assert.match(hero.tag, /data-variant="editorial"/);
  assert.equal(hero.part("dek").trim(), "The lead.");
  assert.match(
    hero.section,
    /data-part="byline"[\s\S]*data-part="picture"><div data-slot="atlas-web-hero-art" data-tone="dark"[^>]*><img src="\/icons\/design\/streak-on-dark\.svg" alt="" style="object-position:right top"/,
  );
  const picture = heroOf(
    await drawWeb(
      [
        "---",
        "title: T",
        "---",
        `:::band{tone=teal image=${PICTURE}}`,
        ...lead,
      ].join("\n"),
    ),
  );
  // The band's image node (unresolved here: no image route) is the picture, not a fill.
  assert.match(
    picture.section,
    /data-part="byline"[\s\S]*data-part="picture">/,
  );
  assert.doesNotMatch(picture.section, /data-part="background"/);
  assert.doesNotMatch(picture.tag, /data-tone=/);
});

test("P3: an opening band's lead is the hero's dek and its tone fills a split hero", async () => {
  const text = [
    "---",
    "title: T",
    "hero: split",
    "---",
    `:::band{tone=teal image=${PICTURE}}`,
    ":::lead",
    "The lead.",
    ":::",
    ":::",
    "",
    "Body.",
    "",
  ].join("\n");
  const markup = await drawWeb(text);
  const hero = heroOf(markup);
  assert.equal(hero.part("dek").trim(), "The lead.");
  assert.match(
    hero.tag,
    new RegExp(`data-tone="teal"[^>]*data-theme="${APP_THEMES.dark}"`),
  );
  // The band's picture fills the hero, as one background layer; the band itself is gone.
  assert.equal((hero.section.match(/data-part="background"/g) ?? []).length, 1);
  assert.doesNotMatch(markup, /data-slot="atlas-band"/);
  // Editorial takes no fill from the band; a band with more than a lead stays a band.
  const editorial = await drawWeb(
    text
      .replace("hero: split", "hero: editorial")
      .replace(":::\n:::\n", ":::\nMore.\n:::\n"),
  );
  assert.doesNotMatch(heroOf(editorial).tag, /data-tone=/);
  assert.match(editorial, /data-slot="atlas-band"[\s\S]*More\./);
});

test("P1: a sub hero draws its section's heading, numbered, and split ones alternate sides", async () => {
  const text = [
    ":::hero{title=Main}",
    ":::",
    "",
    "## First {#a}",
    `:::hero{image=${PICTURE}}`,
    "A.",
    ":::",
    "",
    "## Second {#b}",
    `:::hero{image=${PICTURE}}`,
    ":::",
    "",
    "## Third {#c}",
    ":::hero{variant=plain}",
    ":::",
    "",
  ].join("\n");
  const markup = await drawWeb(text);
  const subs = [
    ...markup.matchAll(
      /<section data-slot="atlas-web-hero" data-position="sub"[^>]*>/g,
    ),
  ].map((m) => m[0]);
  assert.equal(subs.length, 3);
  assert.match(subs[0], /data-variant="split" data-align="left"/);
  assert.match(subs[1], /data-variant="split" data-align="right"/);
  assert.match(subs[2], /data-variant="plain"/);
  const first = heroOf(markup, "sub");
  assert.equal(first.part("eyebrow"), "01");
  assert.match(first.section, /data-part="heading"><h4[^>]*>First<\/h4>/);
  // Each heading is drawn once, inside its hero, in the document's order.
  assert.deepEqual(
    [...markup.matchAll(/<h4[^>]*>([^<]*)<\/h4>/g)].map((m) => m[1]),
    ["First", "Second", "Third"],
  );
  for (const sub of markup.split('data-position="sub"').slice(1))
    assert.match(sub.slice(0, sub.indexOf("</section>")), /<h4/);
  assert.match(markup, /data-variant="plain"[\s\S]*?>03</);
});

test("a band's or a dark quote's image and a background=true ::image draw one fill layer", async () => {
  const text = [
    ":::hero{title=Main}",
    ":::",
    "",
    `:::band{tone=dark image=${PICTURE}}`,
    "Band.",
    ":::",
    "",
    `:::quote{by="A" tone=dark image=${PICTURE}}`,
    "Quote.",
    ":::",
    "",
    ":::band{tone=light}",
    `::image{src=${PICTURE} alt="" background=true}`,
    "Leaf.",
    ":::",
    "",
  ].join("\n");
  const markup = await drawWeb(text);
  const layers = markup.match(
    /<div data-part="background" aria-hidden="true">/g,
  );
  assert.equal(layers?.length, 3);
  assert.doesNotMatch(
    markup,
    /data-part="background"[^>]*>(?:(?!<\/div>)[\s\S])*data-part="background"/,
    "never one layer inside another",
  );
  assert.match(
    markup,
    /class="atlas-quote__text"[^>]*><div data-part="background"/,
  );
});
