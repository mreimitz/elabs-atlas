/**
 * DG-249: main and sub heroes and picture backgrounds (RS-20 contract §1, §2 P1-P3, §7). The
 * contract fixtures 01 and 02 also hold other items' roles, so their DG-249 entries are checked
 * here; fixture 03 and 05's hero keys run in web-document-contract.test.mjs.
 *
 * DG-373 (RS-33 contract 3 §2, decision D6): a document whose body writes no main hero and whose
 * front matter names no `hero` variant opens with the masthead, not its kind's RS-20 default
 * hero; a main hero's title is the one `h1`. The Web view is drawn here as the page draws it
 * (`readerWebLayoutExtension`).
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
  // DG-568 contract change: an editorial main hero and a split sub hero were wide; they stand on
  // the text track now. Their print forms (below) are unchanged.
  assert.equal(track["hero#0"], "body");
  assert.equal(track["hero#1"], "body");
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

async function drawWeb(text, meta, facts) {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { readerWebLayoutExtension } = await load(
    "src/managed/document-web/masthead-extension.tsx",
  );
  return renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(text, null, { images: null }),
        readerWebLayoutExtension(text, meta, facts),
      ],
    }),
  );
}

/** The `[data-part]` texts of the first web hero in `markup` (DG-373: a masthead is a header). */
function heroOf(markup, position = "main") {
  const at = markup.search(
    new RegExp(
      `<(?:section|header) data-slot="atlas-web-hero" data-position="${position}"`,
    ),
  );
  assert.ok(at >= 0, `a ${position} hero`);
  const element = markup.startsWith("<header", at) ? "header" : "section";
  const section = markup.slice(at, markup.indexOf(`</${element}>`, at));
  const part = (name) =>
    section
      .match(
        new RegExp(`data-part="${name}"[^>]*>([\\s\\S]*?)</(?:p|div|h1)>`),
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
  // RS-33 D6 replaces the kind's RS-20 heroDefault (split here) with the masthead.
  assert.match(hero.tag, /^<header [^>]*data-variant="masthead"/);
  // The eyebrow is the kind's label and the front matter's category (none here).
  assert.equal(hero.part("eyebrow"), "Product description");
  // The title is the one h1; the subtitle is the dek.
  assert.match(hero.section, /<h1 data-part="title"[^>]*>Data products<\/h1>/);
  assert.equal(hero.part("subtitle"), "Faster outcomes");
  assert.equal((markup.match(/<h1[\s>]/g) ?? []).length, 1);
  // The byline gave way to the trust strip.
  assert.doesNotMatch(hero.section, /data-part="byline"/);
  assert.match(hero.section, /data-part="strip"/);
  // The title has no heading id: the document's first heading is still the first one listed.
  assert.doesNotMatch(hero.section, /<h[2-6]/);
  assert.match(markup, /<\/header>[\s\S]*<h2[^>]*>Overview<\/h2>/);
  // With a category, the eyebrow names both.
  assert.equal(
    heroOf(
      await drawWeb(text.replace("customer: Acme", "category: Data platforms")),
    ).part("eyebrow"),
    "Product description · Data platforms",
  );
  // The front matter `hero` is an author's choice: it draws as RS-20 defines, title as h1.
  const cover = heroOf(
    await drawWeb("---\ntitle: T\nhero: cover\n---\nText.\n"),
  );
  assert.match(
    cover.tag,
    /^<section [^>]*data-variant="cover"[^>]*data-tone="dark"/,
  );
  assert.match(cover.section, /<h1 data-part="title"[^>]*>T<\/h1>/);
  // No front matter still gets a masthead, named after the document, a draft.
  const bare = heroOf(await drawWeb("Text.\n", { name: "notes" }));
  assert.match(bare.tag, /data-variant="masthead"/);
  assert.equal(bare.part("title"), "notes");
  assert.match(bare.section, /data-field="publication"[\s\S]*?>Draft</);
});

test("the byline's avatar is the owner's: a written author who is not them has none", async () => {
  // DG-373: the byline is an RS-20 hero's, drawn when the author chose a variant (`hero:`).
  const text = "---\ntitle: T\nhero: editorial\nauthor: Acme\n---\nText.\n";
  const meta = { name: "t", ownerName: "Ada Owner", ownerId: "u-1" };
  const written = heroOf(await drawWeb(text, meta));
  assert.doesNotMatch(written.section, /person-avatar/);
  assert.equal(written.part("byline"), "Acme·Draft");
  const chosen = "---\nhero: editorial\n---\nText.\n";
  const owned = heroOf(await drawWeb(chosen, meta));
  assert.match(owned.section, /data-slot="person-avatar"/);
  // DG-664: a byline's face is the 24 px one.
  assert.match(owned.section, /data-face-size="sm"/);
  assert.match(owned.section, /src="\/api\/avatars\/u-1"|>AO</);
  // Nobody known: no author, no face.
  assert.doesNotMatch(
    heroOf(await drawWeb(chosen, { name: "t" })).section,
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
  // The heading itself is the title, and it is not drawn again. RS-33 D6: the masthead's title
  // is the document's one h1, so the heading is drawn as that h1 (it was a prose h3 in a div).
  assert.match(hero.section, /<h1 data-part="title"[^>]*>Compare paper<\/h1>/);
  assert.doesNotMatch(hero.section, /<h[2-6]/);
  assert.equal(
    (markup.match(/Compare paper/g) ?? []).length,
    1,
    "the title only: a masthead has no aria-label",
  );
  assert.match(
    markup,
    /<\/header>[\s\S]*Intro text stays\.[\s\S]*<h3[^>]*>Scope<\/h3>/,
  );
  // A different first heading, or a second-level one, stays in the body.
  for (const other of [
    text.replace("# Compare paper {#top}", "# Overview"),
    text.replace("# Compare paper", "## Compare paper"),
  ]) {
    const drawn = await drawWeb(other);
    // RS-33 D6: the title is the h1 either way; the heading is not in the masthead.
    assert.match(
      heroOf(drawn).section,
      /<h1 data-part="title"[^>]*>Compare paper<\/h1>/,
    );
    assert.doesNotMatch(heroOf(drawn).section, /<h[2-6]/);
    assert.match(
      drawn,
      /<\/header>[\s\S]*<h[23][^>]*>(?:Overview|Compare paper)</,
    );
  }
});

test("an editorial hero draws its opening band's picture, or its art on the band's tone, under the byline", async () => {
  const lead = [":::lead", "The lead.", ":::", ":::", "", "Body.", ""];
  // DG-373: an RS-20 editorial hero is the author's choice now (`hero: editorial`).
  const art = await drawWeb(
    [
      "---",
      "title: T",
      "hero: editorial",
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
        "hero: editorial",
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

test("DG-373: the masthead takes no byline; an opening band's art decorates its corner, its picture is checked, and its lead follows it", async () => {
  // RS-33 contract 3 §2: brand artwork is never stretched into a picture box; a picture draws
  // only when heroPicture allows it; the lead goes under the masthead, not inside it.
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
  assert.match(hero.tag, /data-variant="masthead"/);
  assert.doesNotMatch(hero.tag, /data-tone=/);
  assert.doesNotMatch(hero.section, /data-part="(?:byline|picture|dek)"/);
  assert.match(
    hero.section,
    /^<header[^>]*><div data-part="decoration" aria-hidden="true"><img src="\/icons\/design\/streak-on-dark\.svg" alt="" data-at="top-right"\/><\/div>/,
  );
  assert.match(
    art,
    /<\/header><div data-slot="atlas-web-lead">[\s\S]*?The lead\.[\s\S]*?<\/div>/,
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
  // The band's image is a candidate picture: hidden until heroPicture has read its size.
  assert.match(picture.section, /data-part="picture" data-state="checking"/);
  assert.doesNotMatch(picture.section, /data-part="(?:background|decoration)"/);
});

test("DG-373: the typographic masthead is on the body track for every kind", async () => {
  // RS-33 contract 3 §2 and contract 1: a split default (customer story, product description) put
  // the hero on the full track, whose padded subgrid set the text 65 px inside the body and drew
  // the lead in a 48 px gutter.
  for (const kind of ["research", "customer-story", "product-description"]) {
    const markup = await drawWeb(
      [
        "---",
        "title: T",
        `kind: ${kind}`,
        "---",
        ":::band{tone=teal}",
        ":::lead",
        "The lead.",
        ":::",
        ":::",
        "",
        "Body.",
        "",
      ].join("\n"),
    );
    const block = markup.match(/<div data-web-block="hero#main"[^>]*>/)?.[0];
    assert.ok(block, kind);
    assert.match(block, /data-track="body"/, kind);
    assert.doesNotMatch(block, /data-wide-track=/, kind);
    assert.match(
      markup,
      /data-variant="masthead"[\s\S]*?<\/header><div data-slot="atlas-web-lead">/,
      kind,
    );
  }
});

test("DG-373: the trust strip says who, what state, when and how long; no references chip, no button but the owner's face (owner 2026-11-29, DG-665)", async () => {
  const text = [
    "---",
    "title: T",
    "kind: whitepaper",
    "version: 2.1",
    "---",
    "One two three four five.",
    "",
  ].join("\n");
  const facts = {
    owner: { id: "u-1", name: "Ada Owner" },
    publicationNumber: 3,
    updatedAt: "2026-10-20T09:00:00Z",
    // What the strip used to draw a chip and two buttons from (owner 2026-11-29: no longer).
    embeds: [
      { state: "published", changedSinceApproval: false },
      { state: "draft", changedSinceApproval: false },
    ],
    copyLink: () => {},
    copyMarkdown: () => {},
    locale: "en-GB",
    timeZone: "UTC",
  };
  const masthead = heroOf(await drawWeb(text, { name: "t" }, facts)).section;
  const strip = masthead.slice(masthead.indexOf('data-part="strip"'));
  assert.match(
    strip,
    /^data-part="strip" role="group" aria-label="About this document"/,
  );
  const fields = [...strip.matchAll(/data-field="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(fields, ["owner", "publication", "updated", "reading"]);
  // DG-665: the owner's face opens their card. It is the strip's one button.
  assert.deepEqual(
    [...strip.matchAll(/<button[^>]*?data-slot="([a-z-]+)"/g)].map((m) => m[1]),
    ["person-button"],
  );
  assert.equal(
    strip.match(/<button/g).length,
    1,
    "the strip holds no other button",
  );
  assert.doesNotMatch(strip, /live reference|Copy link|Copy Markdown/);
  const said = (field) =>
    strip
      .match(
        new RegExp(`data-field="${field}"[^>]*>([\\s\\S]*?)</span></span>`),
      )?.[1]
      ?.replace(/<[^>]+>/g, "");
  assert.match(
    strip,
    /data-field="owner"[^>]*><button[^>]*data-slot="person-button"[^>]*>(<span[^>]*>){2}<span[^>]*data-slot="person-avatar"/,
  );
  assert.match(
    strip,
    /data-field="owner"[\s\S]*?<span class="text-foreground">Ada Owner<\/span><\/span>/,
  );
  // The cover's version rule (as the PDF's cover says it): the front matter's version, else the
  // publication's number.
  assert.equal(said("publication"), "Published · Version 2.1");
  const numbered = heroOf(
    await drawWeb(text.replace("version: 2.1\n", ""), { name: "t" }, facts),
  ).section;
  assert.match(
    numbered,
    /data-field="publication"[\s\S]*?>Published · Version 3</,
  );
  assert.match(strip, /data-state="published"/);
  assert.match(strip, /data-field="updated">Updated 20 October 2026</);
  assert.match(strip, /data-field="reading">1 min read</);
  // Without the page's facts, nothing is invented: a draft and its reading time.
  const bare = heroOf(await drawWeb(text, { name: "t" })).section;
  assert.deepEqual(
    [...bare.matchAll(/data-field="([a-z]+)"/g)].map((m) => m[1]),
    ["publication", "reading"],
  );
  assert.doesNotMatch(bare.slice(bare.indexOf('data-part="strip"')), /<button/);
  assert.match(bare, /data-field="publication"[\s\S]*?>Draft · Version 2\.1</);
});

test("DG-373: the strip's reading time adds the included documents' words (contract 3 §3)", async () => {
  const text = "---\ntitle: T\n---\nOne two three.\n";
  const minutes = async (includedWords) =>
    heroOf(await drawWeb(text, { name: "t" }, { includedWords })).section.match(
      /data-field="reading">(\d+) min read</,
    )?.[1];
  assert.equal(await minutes(0), "1");
  // 920 included words at 230 a minute: four minutes in all.
  assert.equal(await minutes(920), "4");
});

test("DG-373: a hero the author wrote draws as RS-20 defines, its title the one h1", async () => {
  const markup = await drawWeb(
    [
      "---",
      "title: T",
      "kind: whitepaper",
      "---",
      ':::hero{variant=cover title="Written title"}',
      ":::",
      "",
      "Body.",
      "",
    ].join("\n"),
  );
  const hero = heroOf(markup);
  assert.match(hero.tag, /^<section [^>]*data-variant="cover"/);
  assert.match(hero.section, /<h1 data-part="title"[^>]*>Written title<\/h1>/);
  assert.doesNotMatch(markup, /data-variant="masthead"|data-part="strip"/);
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
  assert.match(first.section, /data-part="heading"><h3[^>]*>First<\/h3>/);
  // Each heading is drawn once, inside its hero, in the document's order.
  assert.deepEqual(
    [...markup.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1]),
    ["First", "Second", "Third"],
  );
  for (const sub of markup.split('data-position="sub"').slice(1))
    assert.match(sub.slice(0, sub.indexOf("</section>")), /<h3/);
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
