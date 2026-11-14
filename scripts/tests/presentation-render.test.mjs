// DG-222 hardened check 7: the static slide renderer and the template preview builder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import {
  STRUCTURAL_CLASSES,
  escapeHtml,
  presentationStylesheet,
  renderSlide,
  rendererCss,
  slideDocument,
} from "../../server/managed/story-render.mjs";
import {
  PREVIEW_IMAGE,
  PREVIEW_IMAGE_URL,
  buildPreview,
  previewDocument,
  previewPageSize,
  previewSource,
  primitiveSurfaces,
  sampleText,
} from "../../server/managed/story-preview.mjs";
import {
  contractFromManifest,
  templateVocabulary,
} from "../../server/managed/story-template.mjs";
import { fixedFor, logoFor } from "../../server/managed/story-look.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import {
  iconSetOf,
  sampleBadgeIcons,
  sampleDesign,
  sampleIcon,
} from "./helpers/presentation-brand.mjs";

const manifest = await sampleDesign();
const set = iconSetOf(manifest);
const pilot = await sampleBadgeIcons();
const svgs = new Map();
for (const ref of pilot) svgs.set(ref, await sampleIcon(ref));
const icons = { [set]: pilot.map((ref) => ref.split("/")[1]) };
const resolveSafe = (ref) => `/assets/${encodeURIComponent(ref)}`;
const options = {
  icons,
  icon: (ref) => svgs.get(ref) ?? null,
  resolve: resolveSafe,
  confidentiality: "Confidential",
  footnote: "Sample footnote",
};
const preview = buildPreview(manifest, options);
const issued = new Set(templateVocabulary(manifest).issued);

/** Every class attribute value in a markup string, split into names. */
const classesIn = (html) =>
  [...html.matchAll(/\sclass="([^"]*)"/g)].flatMap((m) =>
    m[1].split(/\s+/).filter(Boolean),
  );
const isAllowedClass = (name) =>
  issued.has(name) ||
  STRUCTURAL_CLASSES.some((prefix) =>
    prefix.endsWith("-") ? name.startsWith(prefix) : name === prefix,
  );
/** Every attribute of every tag outside inline SVG, as `[tag, name, value]`. */
const attributesIn = (html) =>
  [
    ...html
      .replace(/<svg[\s\S]*?<\/svg>/g, "")
      .matchAll(/<([a-z][a-z0-9]*)((?:\s+[a-z][a-z0-9-]*="[^"]*")*)\s*\/?>/g),
  ].flatMap(([, tag, attrs]) =>
    [...attrs.matchAll(/\s+([a-z][a-z0-9-]*)="([^"]*)"/g)].map(([, n, v]) => [
      tag,
      n,
      v,
    ]),
  );
/** Open and close tags outside inline SVG (whose tags the icon module owns) must balance. */
function assertBalanced(html, label) {
  const stack = [];
  const body = html.replace(/<svg[\s\S]*?<\/svg>/g, "");
  for (const m of body.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/g)) {
    const [, close, tag] = m;
    if (["img", "br", "meta"].includes(tag)) continue;
    if (!close) stack.push(tag);
    else assert.equal(stack.pop(), tag, `${label}: </${tag}> closes its own`);
  }
  assert.deepEqual(stack, [], `${label}: every tag closed`);
}

test("the preview shows every layout on every allowed surface", () => {
  for (const [id, layout] of Object.entries(manifest.layouts))
    for (const surface of layout.surfaces ?? [layout.surface]) {
      const slides = preview.slides.filter(
        (s) => s.kind === "layout" && s.layout === id && s.surface === surface,
      );
      assert.equal(slides.length, 1, `layout ${id} on ${surface}`);
      const [slide] = slides;
      assert.ok(
        slide.html.startsWith(`<div data-preview="layout" class="pr-slide `),
        `${id}/${surface} is a preview slide`,
      );
      assert.ok(slide.html.includes(` data-layout="${id}"`), id);
      assert.ok(slide.html.includes(` data-surface="${surface}"`), surface);
      for (const region of Object.keys(layout.regions))
        assert.ok(
          slide.html.includes(` data-region="${region}"`),
          `${id}/${surface} region ${region} has sample content`,
        );
    }
});

test("the preview shows every primitive on every surface that can hold primitives", () => {
  // A surface can hold primitives when some layout offering it has a region allowing them.
  const expected = new Set();
  for (const layout of Object.values(manifest.layouts))
    if (
      Object.values(layout.regions).some((region) =>
        (region.allow ?? []).includes("primitives"),
      )
    )
      for (const surface of layout.surfaces ?? [layout.surface])
        expected.add(surface);
  const surfaces = primitiveSurfaces(manifest);
  assert.deepEqual([...surfaces].sort(), [...expected].sort());
  assert.ok(surfaces.length >= 2, "at least two surfaces");
  for (const id of Object.keys(manifest.primitives))
    for (const surface of surfaces)
      assert.ok(
        preview.slides.some(
          (s) =>
            s.surface === surface &&
            s.html.includes(` data-surface="${surface}"`) &&
            s.html.includes(`data-primitive="${id}"`),
        ),
        `primitive ${id} on ${surface}`,
      );
});

test("the generated sample content compiles with no diagnostic under the derived contract", () => {
  assert.ok(preview.contract, "the manifest derives a contract");
  assert.deepEqual(preview.diagnostics, []);
  assert.ok(preview.source.includes(`template-version: ${manifest.version}`));
});

test("sample text stays within its budget and is deterministic", () => {
  for (const max of [1, 8, 24, 48, 120, 400])
    for (const seed of [0, 7, 31]) {
      const text = sampleText(max, seed);
      assert.ok(text.length > 0, `${max}/${seed} not empty`);
      if (max >= 24)
        assert.ok(text.length <= max, `${max}/${seed} within budget`);
      assert.equal(text, sampleText(max, seed));
    }
});

test("the preview and its page are byte-identical across builds", () => {
  const again = buildPreview(manifest, options);
  assert.equal(JSON.stringify(again), JSON.stringify(preview));
  assert.equal(
    previewDocument(manifest, options).html,
    previewDocument(manifest, options).html,
  );
  assert.equal(
    previewSource(manifest, { icons }).source,
    previewSource(manifest, { icons }).source,
  );
});

test("the renderer uses only issued and structural classes", () => {
  const all = preview.slides.flatMap((s) => classesIn(s.html));
  assert.ok(all.length > 0);
  const unissued = [...new Set(all)].filter((name) => !isAllowedClass(name));
  assert.deepEqual(unissued, []);
  for (const slide of preview.slides) assertBalanced(slide.html, slide.id);
});

/**
 * The artwork pieces `slide` must draw (its layout's variant and every fixed zone's piece or
 * surface logo) that its markup does not draw as a resolved picture, as `slide.id: id`.
 */
function missingArtwork(slide, slides = preview.slides) {
  const layout = manifest.layouts[slide.layout];
  const expected = [];
  if (layout.artwork?.length) {
    const drawn = slide.html.match(
      /<div data-layer="artwork"><img data-artwork="([^"]+)"[^>]* src="[^"]+"/,
    );
    if (!drawn || !layout.artwork.includes(drawn[1]))
      expected.push(`${slide.id}: layout artwork`);
  }
  for (const [zone, def] of Object.entries(fixedFor(manifest, slide.layout))) {
    const id =
      def.artwork ?? (def.logo ? logoFor(def, manifest, slide.surface) : null);
    if (!id) continue;
    const zoneHtml = slide.html.slice(
      slide.html.indexOf(`data-zone="${zone}"`),
    );
    if (
      !new RegExp(
        `^data-zone="${zone}"><img data-artwork="${id}"[^>]* src="[^"]+"`,
      ).test(zoneHtml)
    )
      expected.push(`${slide.id}: ${zone} ${id}`);
  }
  assert.ok(slides.includes(slide));
  return expected;
}

test("the artwork check fails when a piece is not drawn", () => {
  // Self-test of missingArtwork: one piece the resolver cannot find is reported on every slide
  // that shows it, a layout without its picture too.
  const logo = manifest.fixed.logo.logo.dark;
  const ref = manifest.artwork[logo].ref;
  const cover = manifest.layouts.cover.artwork;
  const broken = buildPreview(manifest, {
    ...options,
    resolve: (r) =>
      r === ref || cover.some((id) => manifest.artwork[id].ref === r)
        ? null
        : resolveSafe(r),
  });
  const missing = broken.slides.flatMap((slide) =>
    missingArtwork(slide, broken.slides),
  );
  // The dark logo shows on every dark slide and on the agenda, whose band is dark on both surfaces.
  const dark = broken.slides.filter((slide) => slide.surface === "dark");
  const agendaLight = broken.slides.filter(
    (slide) => slide.layout === "agenda" && slide.surface === "light",
  );
  assert.equal(agendaLight.length, 1);
  assert.deepEqual(
    missing.filter((m) => m.endsWith(`logo ${logo}`)).sort(),
    [...dark, ...agendaLight].map((s) => `${s.id}: logo ${logo}`).sort(),
  );
  assert.ok(missing.some((m) => m.endsWith(": layout artwork")));
});

test("the engine's structural classes are never issued and the compiler refuses them", () => {
  const structural = [
    "pr-slide",
    ...Object.keys(manifest.fixed).map((z) => `pr-fixed-${z}`),
  ];
  const allowed = (name) =>
    STRUCTURAL_CLASSES.some((prefix) =>
      prefix.endsWith("-") ? name.startsWith(prefix) : name === prefix,
    );
  for (const name of structural) assert.ok(allowed(name), name);
  assert.deepEqual(
    [...issued].filter(allowed),
    [],
    "no issued class is a structural one",
  );
  const contract = contractFromManifest(manifest, { icons });
  // A valid presentation of the template's first kind, its fields filled.
  const [kind, kindDef] = Object.entries(manifest.kinds)[0];
  for (const name of structural) {
    const source = [
      "---",
      `kind: ${kind}`,
      `template: ${manifest.template}`,
      "title: Structural",
      ...(kindDef.fields ?? []).map((field) => `${field}: "Sample"`),
      "---",
      "",
      `--- {#s-a layout=${kindDef.defaultLayout}}`,
      "# T",
      `<div class="${name}">text</div>`,
      "",
    ].join("\n");
    const codes = compilePresentation(source, contract).diagnostics.map(
      (d) => d.code,
    );
    // A fixed-zone class is refused by the fixed-chrome rule, every other by the vocabulary.
    assert.deepEqual(
      codes,
      [name.startsWith("pr-fixed-") ? "L-110" : "L-102"],
      name,
    );
  }
});

test("the sample picture stand-in is a colourless data URL the renderer accepts", () => {
  assert.match(PREVIEW_IMAGE_URL, /^data:image\/svg\+xml,/);
  assert.doesNotMatch(
    decodeURIComponent(PREVIEW_IMAGE_URL),
    /#[0-9a-fA-F]{3,8}\b|fill="|stroke="/,
  );
  const shown = buildPreview(manifest, {
    ...options,
    resolve: (ref) =>
      ref === PREVIEW_IMAGE ? PREVIEW_IMAGE_URL : resolveSafe(ref),
  });
  assert.ok(
    shown.slides.some((slide) =>
      slide.html.includes(`src="${escapeHtml(PREVIEW_IMAGE_URL)}"`),
    ),
  );
});

test("the preview page size is the slides one below the other with the page's gaps", async () => {
  const { width, height } = manifest.canvas;
  const size = previewPageSize(manifest, preview.slides.length);
  // The page's own CSS (body padding and gap) should give the same numbers in a browser; no
  // browser test measures that yet. Here: arithmetic over the page's base rule.
  const { html } = previewDocument(manifest, options);
  const gap = Number(/gap: (\d+)px; padding: (\d+)px;/.exec(html)?.[1]);
  assert.ok(gap > 0);
  assert.deepEqual(size, {
    width: width + 2 * gap,
    height: gap + preview.slides.length * (height + gap),
  });
});

test("fixed zones and artwork follow the manifest", () => {
  const cover = preview.slides.find((s) => s.layout === "cover");
  for (const zone of Object.keys(fixedFor(manifest, "cover")))
    assert.ok(
      cover.html.includes(`class="pr-fixed-${zone}" data-zone="${zone}"`),
      `zone ${zone}`,
    );
  // What a layout says of a zone is what it draws: the agenda's light surface carries the logo for
  // the band it sits on, and the cover leaves out the contrail.
  const agenda = preview.slides.find(
    (s) => s.layout === "agenda" && s.surface === "light",
  );
  assert.match(
    agenda.html,
    /data-zone="logo"><img data-artwork="logo-inverse"/,
  );
  assert.equal(agenda.html.match(/data-zone="logo"/g).length, 1);
  assert.doesNotMatch(cover.html, /data-zone="contrail"/);
  for (const slide of preview.slides)
    for (const m of slide.html.matchAll(
      /<img data-artwork="([^"]+)" data-anchor="([^"]+)" data-flip="([^"]+)" data-ref="([^"]+)" src="([^"]+)"/g,
    )) {
      const [, id, anchor, flip, ref, src] = m;
      const piece = manifest.artwork[id];
      assert.ok(piece, `${slide.id}: ${id} is manifest artwork`);
      assert.equal(anchor, piece.anchor, `${slide.id}: ${id} anchor`);
      assert.equal(flip, String(piece.flip), `${slide.id}: ${id} flip`);
      assert.equal(ref, piece.ref);
      assert.equal(src, escapeHtml(resolveSafe(piece.ref)));
    }
  assert.deepEqual(
    preview.slides.flatMap((slide) => missingArtwork(slide)),
    [],
    "every slide draws all of its artwork",
  );
  // The surface's logo variant: an inverse logo on dark, the plain logo on light.
  const zone = manifest.fixed.logo.logo;
  for (const surface of ["dark", "light"]) {
    const slide = preview.slides.find((s) => s.surface === surface);
    assert.ok(slide.html.includes(`data-artwork="${zone[surface]}"`), surface);
  }
});

test("the renderer css derives colours from roles only and stays in its layer", () => {
  const css = rendererCss(manifest);
  assert.ok(css.length > 0);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "no hex colour");
  assert.doesNotMatch(css, /\b(?:rgba?|hsla?|hwb|lab|lch|oklch)\(/i);
  assert.match(css, /var\(--pr-[a-z0-9-]+\)/);
  const stack = presentationStylesheet(manifest);
  assert.ok(stack.startsWith("@layer "), "the layer order comes first");
  assert.ok(stack.includes("@layer layouts {"), "renderer css is layered");
  for (const zone of Object.keys(manifest.fixed))
    assert.ok(stack.includes(`.pr-fixed-${zone}`), `zone ${zone} styled`);
});

test("text, attributes and html from the tree are escaped or rebuilt", () => {
  const hostile = `<script>alert(1)</script> & "quoted" 'single'`;
  const slide = {
    type: "slide",
    id: "s-hostile",
    layout: "title-content",
    surface: "light",
    footnote: hostile,
    regions: [
      {
        name: "title",
        nodes: [{ type: "heading", depth: 1, segments: [{ text: hostile }] }],
      },
      {
        name: "subtitle",
        nodes: [
          {
            type: "heading",
            depth: 2,
            segments: [{ text: "</div></div>", mark: "key-phrase" }],
          },
        ],
      },
      {
        name: "content",
        nodes: [
          {
            type: "markdown",
            text: `Para </div><script>x()</script> & <span class="u-bold evil">kept</span> [x](javascript:alert(1))\n\n- item <img src=x onerror=alert(1)>`,
          },
          {
            type: "html",
            html: `<div class="t-body evil" onclick="x()" style="position:fixed"><script>bad()</script>ok</div></div></div>`,
          },
          {
            type: "primitive",
            name: "card",
            id: "c-1",
            classes: ["evil", "t-body"],
            attributes: { title: hostile, tone: `accent" onmouseover="x` },
            children: [{ type: "markdown", text: hostile }],
          },
          {
            type: "embed",
            name: "diagram",
            attributes: { ref: `ws/x"><script>`, caption: hostile },
          },
          { type: "code", text: "</pre><script>c()</script>" },
        ],
      },
    ],
  };
  const html = renderSlide(slide, manifest, {
    resolve: () => "javascript:alert(1)",
    number: `<b>1</b>`,
    confidentiality: hostile,
  });
  assert.doesNotMatch(html, /<script/i, "no script element");
  assert.doesNotMatch(html, /<b>/, "unlisted tags stay text");
  // Every tag is well formed (values never hold a raw quote) and carries no dangerous attribute.
  const markup = html.replace(/<svg[\s\S]*?<\/svg>/g, "");
  for (const tag of markup.match(/<[a-z][^>]*>/g))
    assert.match(
      tag,
      /^<[a-z][a-z0-9]*(?:\s+[a-z][a-z0-9-]*="[^"<>]*")*\s*\/?>$/,
      `well formed: ${tag}`,
    );
  const attributes = attributesIn(html);
  assert.ok(attributes.length > 0);
  for (const [tag, name, value] of attributes) {
    assert.doesNotMatch(name, /^on/, `${tag}: no ${name} handler`);
    assert.notEqual(name, "style", `${tag}: no inline style from the tree`);
    if (name === "href" || name === "src")
      assert.doesNotMatch(value, /^\s*javascript:/i, `${tag} ${name}`);
  }
  assert.ok(
    html.includes(
      "&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot;",
    ),
    "text is escaped",
  );
  assert.ok(
    html.includes(`data-tone="accent&quot; onmouseover=&quot;x"`),
    "attribute values are escaped",
  );
  assert.ok(
    html.includes(`<span class="u-bold">kept</span>`),
    "allowed inline html is rebuilt",
  );
  assert.deepEqual(
    [...new Set(classesIn(html))].filter((name) => !isAllowedClass(name)),
    [],
    "unissued classes are dropped",
  );
  assertBalanced(html, "hostile slide");
  // An unsafe URL is never used: the artwork falls back to a marked placeholder.
  assert.ok(html.includes(`data-missing="true"`));
});

test("annotate is the reveal seam: data attributes and classes, nothing else", () => {
  const slide = preview.slides.find((s) => s.kind === "primitive");
  const node = {
    type: "slide",
    id: "s-seam",
    layout: "title-content",
    surface: "dark",
    regions: [
      {
        name: "content",
        nodes: [
          {
            type: "primitive",
            name: "callout",
            build: { reveal: "2-" },
            attributes: {},
            children: [{ type: "markdown", text: "Body" }],
          },
        ],
      },
    ],
  };
  const html = renderSlide(node, manifest, {
    annotate: (n) =>
      n.type === "primitive"
        ? {
            class: 'fragment bad"name',
            "data-fragment-index": 2,
            onclick: "x()",
          }
        : null,
  });
  assert.ok(slide);
  assert.match(
    html,
    /<div data-primitive="callout"[^>]* class="fragment" data-reveal="2-" data-fragment-index="2">/,
  );
  assert.doesNotMatch(html, /onclick/);
  assert.equal((html.match(/class="pr-slide /g) ?? []).length, 1);
  assert.ok(html.startsWith(`<div class="pr-slide `), "one slide element");
});

test("the page is self-contained, script-free and escapes the stylesheet end", () => {
  const html = slideDocument({
    stylesheet: "a { color: inherit } </style><script>x()</script>",
    slides: ['<div class="pr-slide"></div>'],
    title: "<x>",
  });
  assert.equal(
    html.match(/<\/style/gi).length,
    1,
    "the stylesheet cannot end early",
  );
  assert.ok(html.includes("<title>&lt;x&gt;</title>"));
  assert.ok(html.includes("default-src 'none'"));
  const body = html.slice(html.indexOf("</style>"));
  assert.doesNotMatch(body, /<script/, "no script outside the stylesheet text");
});

/**
 * Every organization pack's names (docs/organization-pack.md: the neutral pack names none), so
 * this file names no organization; with no organization pack there is none to name.
 */
const root = fileURLToPath(new URL("../../", import.meta.url));
const organizationNames = readdirSync(join(root, "pack"))
  .filter((id) => id !== NEUTRAL_PACK)
  .flatMap((id) => {
    try {
      const { organization } = loadOrganizationPack({
        root,
        env: { ATLAS_PACK: id },
      }).manifest;
      return [organization.name, organization.shortName];
    } catch {
      return [];
    }
  });

test("the renderer and preview are client-safe and brand-neutral", async () => {
  for (const file of [
    "server/managed/story-render.mjs",
    "server/managed/story-preview.mjs",
  ]) {
    const source = await readFile(
      new URL(`../../${file}`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(
      source,
      /from\s+["']node:/,
      `${file}: no Node built-in`,
    );
    for (const m of source.matchAll(/from\s+["']([^"']+)["']/g))
      assert.match(m[1], /^\.\/story-[a-z-]+\.mjs$/, `${file}: ${m[1]}`);
    assert.doesNotMatch(
      source,
      /#[0-9a-fA-F]{3,8}\b/,
      `${file}: no hex colour`,
    );
    for (const brand of organizationNames)
      assert.ok(
        !source.toLowerCase().includes(brand.toLowerCase()),
        `${file}: no company name`,
      );
  }
});
