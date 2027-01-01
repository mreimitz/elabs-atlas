/**
 * DG-652: a PowerPoint's slide layouts in the story design a design system starts with
 * (server/managed/design-import-slide-layouts.mjs), on decks built here. Each test reads the deck
 * with the real reader and checks the text with the real validator; the colour test draws slides
 * with the real slide renderer.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import {
  cleanText,
  MAX_IMPORT_LAYOUTS,
} from "../../server/managed/design-import-common.mjs";
import {
  slideLayoutsOf,
  withSlideLayouts,
} from "../../server/managed/design-import-slide-layouts.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { importPresentation } from "../../server/managed/story-import.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import { createTemplateImportServices } from "../../server/managed/template-import-services.mjs";
import { newStoryDesignText } from "../../server/managed/story-template-start.mjs";
import {
  contractFromManifest,
  MAX_TEMPLATE_LENGTH,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import {
  deckEntries,
  rels,
  slotColours,
  zip,
} from "./helpers/presentation-deck.mjs";

const START = newStoryDesignText({ name: "harbour", label: "Harbour" });
const EMU = 6350; // per canvas px of a slide 12192000 EMU wide
const OOXML = "http://schemas.openxmlformats.org";
const NS = `xmlns:a="${OOXML}/drawingml/2006/main" xmlns:r="${OOXML}/officeDocument/2006/relationships" xmlns:p="${OOXML}/presentationml/2006/main"`;
const escaped = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll("\n", "&#10;");
let shapeId = 100;
const frame = (box, scale) => {
  const [x, y, w, h] = box.map((n) => Math.round(n * EMU * scale));
  return `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
};
const SHADOW =
  '<a:effectLst><a:outerShdw blurRad="40000"><a:schemeClr val="tx1"/></a:outerShdw></a:effectLst>';
/**
 * `look`: "shadow" adds an effect, "crop" crops a picture, "star" and "star-shadow" make a
 * rectangle a star.
 */
const shape = ([type, box, name = type, look], scale) => {
  const id = shapeId++;
  const label = `<p:cNvPr id="${id}" name="${escaped(name)}"/>`;
  const place = `<p:spPr>${frame(box, scale)}</p:spPr>`;
  if (type === "rectangle")
    return `<p:sp><p:nvSpPr>${label}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${frame(box, scale)}<a:prstGeom prst="${look?.startsWith("star") ? "star5" : "rect"}"/><a:solidFill><a:schemeClr val="accent1"/></a:solidFill>${look?.endsWith("shadow") ? SHADOW : ""}</p:spPr></p:sp>`;
  const image = { picture: "rId2", photo: "rId3" }[type];
  return image
    ? `<p:pic><p:nvPicPr>${label}<p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${image}"/>${look === "crop" ? '<a:srcRect l="10000" t="0" r="0" b="0"/>' : ""}</p:blipFill><p:spPr>${frame(box, scale)}${look === "shadow" ? SHADOW : ""}</p:spPr></p:pic>`
    : `<p:sp><p:nvSpPr>${label}<p:cNvSpPr/><p:nvPr><p:ph type="${type}" idx="${id}"/></p:nvPr></p:nvSpPr>${place}</p:sp>`;
};

/**
 * The helper's deck with other layouts: `[{ name, bg, shapes: [[type, box, name?]] }]`, `bg` a slot
 * of the colour scheme, boxes in canvas px; a "picture" and a "photo" are two files. `size` is the
 * slide in EMU; boxes scale by its width. `master` adds shapes to the slide master.
 */
function deckOf(
  layouts,
  { size = [12192000, 6858000], master: more = [] } = {},
) {
  const scale = size[0] / 12192000;
  const entries = deckEntries().filter(
    ({ name }) =>
      !name.includes("slideLayouts/") &&
      !name.endsWith("slideMaster1.xml.rels"),
  );
  const master = entries.find((e) => e.name.endsWith("/slideMaster1.xml"));
  const [before, rest] = master.data.split("<p:sldLayoutIdLst>");
  const ids = layouts.map(
    (_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`,
  );
  const end = "</p:sldLayoutIdLst>";
  // The master's own boxes scale with the slide too.
  const scaled = before.replace(
    /\b(x|y|cx|cy)="(\d+)"/g,
    (_, key, n) => `${key}="${Math.round(n * scale)}"`,
  );
  // In the master's own relationships its pictures are rId902 and rId903.
  const added = more
    .map((s) => shape(s, scale).replaceAll('r:embed="rId', 'r:embed="rId90'))
    .join("");
  const filled = scaled.replace("</p:spTree>", `${added}</p:spTree>`);
  master.data = `${filled}<p:sldLayoutIdLst>${ids.join("")}${rest.slice(rest.indexOf(end))}`;
  const presentation = entries.find((e) => e.name === "ppt/presentation.xml");
  presentation.data = presentation.data.replace(
    'cx="12192000" cy="6858000"',
    `cx="${size[0]}" cy="${size[1]}"`,
  );
  return zip([
    ...entries,
    {
      name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      data: rels([
        ...layouts.map((_, i) => [
          `rId${i + 1}`,
          "slideLayout",
          `../slideLayouts/slideLayout${i + 1}.xml`,
        ]),
        ["rId900", "theme", "../theme/theme1.xml"],
        ["rId902", "image", "../media/image1.png"],
        ["rId903", "image", "../media/image2.png"],
      ]),
    },
    ...layouts.flatMap(({ name, bg = "lt1", shapes }, i) => [
      {
        name: `ppt/slideLayouts/slideLayout${i + 1}.xml`,
        data: `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NS}><p:cSld name="${escaped(name)}"><p:bg><p:bgPr><a:solidFill><a:schemeClr val="${bg}"/></a:solidFill></p:bgPr></p:bg><p:spTree>${shapes.map((s) => shape(s, scale)).join("")}</p:spTree></p:cSld></p:sldLayout>`,
      },
      {
        name: `ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`,
        data: rels([
          ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
          ["rId2", "image", "../media/image1.png"],
          ["rId3", "image", "../media/image2.png"],
        ]),
      },
    ]),
  ]);
}

const quote = (name, x = 300) => ({
  name,
  bg: "accent3",
  shapes: [
    ["title", [x, 200, 1300, 500]],
    ["subTitle", [x, 720, 1300, 70]],
  ],
});
const content = (name, bg, y = 280, more = []) => ({
  name,
  bg,
  shapes: [
    ["title", [80, 60, 1760, 120]],
    ["body", [80, y, 1760, 600]],
    ...more,
  ],
});
/** A dark content layout with a picture along the top and a logo at the bottom left. */
const branded = () =>
  content("Branded", "dk2", 300, [
    ["picture", [400, 0, 1520, 100], "Top"],
    ["picture", [40, 1000, 120, 60], "Mark"],
  ]);
const read = (bytes) => importPresentation(bytes, { withMedia: true });
const slidesOf = (layouts, options) =>
  slideLayoutsOf(read(deckOf(layouts, options)));
const run = (layouts, options, deck) =>
  withSlideLayouts(START, slidesOf(layouts, deck), options);
/** The rows about `key`, as many as there are. */
const rowsOf = (out, key) =>
  out.leftOut.filter((r) => r.key === key).map((r) => r.reason);
const valid = (text) => {
  const { manifest, diagnostics } = parseTemplate(text);
  assert.deepEqual(diagnostics, []);
  return manifest;
};
const reasonOf = (out, key) => out.leftOut.find((r) => r.key === key)?.reason;

test("a picked layout gives its boxes and surface; the rest of the starter stays", () => {
  const out = run([content("Deep Content", "dk2"), quote("Big Quote")]);
  const manifest = valid(out.text);
  const start = valid(START);
  assert.deepEqual(out.taken, [
    { layout: "title-content", name: "Deep Content", index: 1 },
    { layout: "quote", name: "Big Quote", index: 2 },
  ]);
  const main = manifest.layouts["title-content"];
  assert.deepEqual(main.regions.title.at, { x: 80, y: 60, w: 1760, h: 120 });
  assert.deepEqual(main.regions.content, {
    ...start.layouts["title-content"].regions.content,
    at: { x: 80, y: 280, w: 1760, h: 600 },
  });
  assert.equal(main.surface, "dark");
  assert.equal(
    main.regions.subtitle,
    undefined,
    "an optional region the deck has no placeholder for goes",
  );
  assert.equal(manifest.layouts.quote.surface, "accent-2");
  assert.deepEqual(manifest.layouts.quote.surfaces, [
    "accent-2",
    ...start.layouts.quote.surfaces,
  ]);
  // The starter writes the light layout as an alias of the dark one's regions: it must not move.
  for (const id of Object.keys(start.layouts))
    if (!["title-content", "quote"].includes(id))
      assert.deepEqual(manifest.layouts[id], start.layouts[id], id);
  for (const line of START.split("\n").filter((l) => /^\s*# /.test(l)))
    assert.ok(out.text.includes(line.trim()), `kept: ${line}`);
});

test("two layouts for one slide layout: the first in the master wins, whatever the input order", () => {
  const layouts = [
    quote("Quote One", 300),
    quote("Quote Two", 400),
    content("Deep Content", "dk2"),
    quote("Quote Two", 500),
  ];
  const out = run(layouts);
  assert.equal(valid(out.text).layouts.quote.regions.quote.at.x, 300);
  assert.equal(
    reasonOf(out, "Quote Two"),
    'The slide layout quote is already filled from "Quote One".',
  );
  assert.deepEqual(
    out.leftOut.map((r) => r.key),
    ["Quote Two", "Quote Two (4)"],
  );

  // The order of the reader's lists and keys changes nothing.
  const result = read(deckOf(layouts));
  const reversed = {
    ...result,
    layouts: [...result.layouts].reverse(),
    manifest: {
      ...result.manifest,
      layouts: Object.fromEntries(
        Object.entries(result.manifest.layouts).reverse(),
      ),
    },
  };
  assert.deepEqual(
    withSlideLayouts(START, slideLayoutsOf(reversed)),
    withSlideLayouts(START, slideLayoutsOf(result)),
  );

  // The master's own order is the rule: swapped there, the other one wins.
  const swapped = run([layouts[1], layouts[0], layouts[2]]);
  assert.equal(valid(swapped.text).layouts.quote.regions.quote.at.x, 400);
  assert.match(reasonOf(swapped, "Quote One"), /filled from "Quote Two"/);
});

test("a content layout with a top picture and a logo goes before an earlier one without", () => {
  const out = run([content("Plain", "dk2", 250), branded()]);
  const { regions } = valid(out.text).layouts["title-content"];
  assert.equal(regions.content.at.y, 300);
  assert.match(reasonOf(out, "Plain"), /already filled from "Branded"/);
});

test("a light content layout alone fills both content layouts", () => {
  const out = run([content("Light Content", "lt1")]);
  const { layouts } = valid(out.text);
  assert.deepEqual(
    out.taken.map((t) => [t.layout, t.index]),
    [
      ["title-content", 1],
      ["title-content-light", 1],
    ],
  );
  assert.equal(layouts["title-content"].surface, "light");
  assert.deepEqual(
    layouts["title-content"].regions,
    layouts["title-content-light"].regions,
  );
  assert.equal(reasonOf(out, "Light Content"), undefined);
});

test("a master that is not 16:9 keeps the starter layouts with one reason; its colours go in", () => {
  const out = withSlideLayouts(
    START,
    slidesOf([content("Deep Content", "dk2"), quote("Big Quote")], {
      size: [9144000, 6858000],
    }),
    { logos: { dark: "logo-dark" } },
  );
  const manifest = valid(out.text);
  const start = valid(START);
  assert.deepEqual(manifest.layouts, start.layouts);
  assert.deepEqual(manifest.fixed, start.fixed);
  assert.deepEqual(out.taken, []);
  assert.equal(out.leftOut.length, 1);
  assert.match(out.leftOut[0].reason, /not 16:9 \(1920 by 1440/);
  assert.equal(
    manifest.tokens.accent.toLowerCase(),
    `#${slotColours().accent1}`.toLowerCase(),
  );
});

test("a 16:9 master of another size is scaled to 1920 by 1080", () => {
  const layouts = [content("Deep Content", "dk2"), quote("Big Quote")];
  const small = slidesOf(layouts, { size: [9144000, 5143500] });
  assert.equal(small.fits, true);
  assert.equal(withSlideLayouts(START, small).text, run(layouts).text);
});

test("bad layouts stay out with their reason and the good one goes in", () => {
  const out = run([
    quote("Off Slide Quote", 2500),
    { name: "Cover", shapes: [["body", [100, 100, 800, 80]]] },
    content("Deep Content", "dk2"),
  ]);
  const manifest = valid(out.text);
  const start = valid(START);
  assert.deepEqual(
    out.taken.map((t) => t.layout),
    ["title-content"],
  );
  assert.match(
    reasonOf(out, "Off Slide Quote"),
    /quote lies outside the slide/,
  );
  assert.match(reasonOf(out, "Cover"), /needs an area for title/);
  assert.deepEqual(manifest.layouts.quote, start.layouts.quote);
  assert.deepEqual(manifest.layouts.cover, start.layouts.cover);
});

test("a layout only the validator refuses stays out alone", () => {
  const good = content("Deep Content", "dk2");
  // A story design so long that the quote layout's extra surface takes it over the limit.
  const room = MAX_TEMPLATE_LENGTH - run([good]).text.length;
  const long = `# ${"x".repeat(room - 3)}\n${START}`;
  valid(long);
  const slides = slidesOf([good, quote("Big Quote")]);
  const out = withSlideLayouts(long, slides);
  const manifest = valid(out.text);
  assert.deepEqual(
    out.taken.map((t) => t.layout),
    ["title-content"],
  );
  assert.equal(
    reasonOf(out, "Big Quote"),
    "The story design would not be valid with it.",
  );
  assert.equal(
    manifest.layouts["title-content"].regions.content.at.y,
    280,
    "the good layout is in",
  );
  assert.deepEqual(manifest.layouts.quote, valid(START).layouts.quote);
});

test("hostile names: no YAML, markup or prototype key reaches the story design", () => {
  const names = [
    "__proto__ quote",
    "constructor quote",
    "quote: { x: 1 }\nlayouts: null # &a *a",
    '"><img src=x onerror=alert(1)> quote',
    `quote ${"y".repeat(5000)}`,
    "quote \u202Eevil\u200B",
  ];
  const layouts = [
    ...names.map((name, i) => quote(name, 300 + i)),
    content("__proto__", "dk2"),
    { name: "constructor", shapes: [["title", [80, 60, 900, 100]]] },
  ];
  const out = run(layouts);
  const plain = run(
    layouts.map((l, i) => ({
      ...l,
      name: `${i < 6 ? "quote" : "plain"} ${i}`,
    })),
  );
  valid(out.text);
  assert.equal(out.text, plain.text, "a name changes nothing in the text");
  assert.deepEqual(
    out.taken.map((t) => [t.layout, t.index]),
    [
      ["quote", 1],
      ["title-content", 7],
    ],
  );
  assert.equal({}.x, undefined);
  assert.equal(Object.getPrototypeOf(parse(out.text)), Object.prototype);
  assert.ok(out.leftOut.length >= 5);
  for (const text of [
    ...out.leftOut.flatMap((r) => [r.key, r.reason]),
    ...out.taken.map((t) => t.name),
  ]) {
    assert.equal(cleanText(text, 4096), text, "one clean line");
    assert.ok([...text].length <= 1000, `bounded: ${text.length}`);
  }
});

test("many layouts: the listed ones are bounded, the rest counted, and equal names stay apart", () => {
  const slides = slidesOf(
    Array.from({ length: MAX_IMPORT_LAYOUTS + 4 }, () => quote("Quote")),
  );
  assert.equal(slides.layouts[0].index, 1);
  assert.equal(slides.leftOut.length, MAX_IMPORT_LAYOUTS);
  assert.equal(slides.omitted, 3);
  assert.equal(slides.leftOut[0].key, "Quote (2)");
  const keys = new Set(slides.leftOut.map((r) => r.key));
  assert.equal(keys.size, MAX_IMPORT_LAYOUTS);
});

test("pictures inside a taken layout are named, not placed", () => {
  const out = run([
    {
      name: "Cover",
      bg: "dk2",
      shapes: [
        ["title", [100, 300, 900, 300]],
        ["picture", [1000, 100, 900, 900], "Harbour"],
        ["picture", [1000, 100, 100, 100], "Badge"],
      ],
    },
  ]);
  const manifest = valid(out.text);
  assert.deepEqual(manifest.artwork, {});
  assert.equal(manifest.layouts.cover.artwork, undefined);
  assert.match(reasonOf(out, "Cover: Harbour"), /not placed on the slides/);
  assert.equal(rowsOf(out, "Cover: Badge").length, 1);
  assert.match(reasonOf(out, "Cover: Badge"), /not placed on the slides/);
});

test("a picture and a filled shape on a taken content layout are named, the logo and the top picture once", () => {
  const more = [
    ["photo", [1300, 300, 500, 500], "Harbour"],
    ["rectangle", [80, 950, 900, 8], "Rule"],
  ];
  const deep = branded();
  const layouts = [
    { ...deep, shapes: [...deep.shapes, ...more] },
    { ...quote("Big Quote"), shapes: [...quote("").shapes, more[0]] },
    { ...quote("Left Out"), shapes: [...quote("").shapes, more[0]] },
  ];
  const out = run(layouts);
  valid(out.text);
  assert.match(reasonOf(out, "Branded: Harbour"), /^Pictures .* not placed/);
  assert.match(reasonOf(out, "Branded: Rule"), /^Filled shapes .* not placed/);
  assert.match(reasonOf(out, "Big Quote: Harbour"), /not placed/);
  assert.deepEqual(
    out.leftOut.map((r) => r.key).sort(),
    [
      "Big Quote: Harbour",
      "Branded: Harbour",
      "Branded: Rule",
      "Branded: Top",
      "Left Out",
    ],
    "no row for the logo or for a layout left out whole, and none twice",
  );
  // A picture the import took as a logo is no picture left behind.
  const logo = slideLayoutsOf(read(deckOf(layouts)), {
    logoParts: ["ppt/media/image2.png"],
  });
  assert.ok(!logo.pictures.some((p) => p.key.endsWith(": Harbour")));
  // The wide top picture is no logo, also when the logo uses the same file.
  const same = slideLayoutsOf(read(deckOf(layouts)), {
    logoParts: ["ppt/media/image1.png"],
  });
  const keys = same.pictures.map((p) => p.key);
  assert.ok(keys.includes("Branded: Top"));
  assert.ok(!keys.includes("Branded: Mark"));
});

// The logo is another file here, so only the top picture's own file is in question.
const TOP = ["picture", [400, 0, 1520, 100], "Top"];
const MARK = ["photo", [40, 1000, 120, 60], "Mark"];

test("a top picture shared by several taken layouts is named on each of them", () => {
  const again = ["picture", [900, 400, 300, 300], "Again"];
  const dark = content("Dark", "dk2", 300, [TOP, MARK, again]);
  const light = content("Light", "lt1", 280, [TOP, MARK]);
  const cited = { ...quote("Big Quote"), shapes: [...quote("").shapes, TOP] };
  const out = run([dark, light, cited]);
  valid(out.text);
  assert.deepEqual(
    out.taken.map((t) => t.name),
    ["Dark", "Light", "Big Quote"],
  );
  assert.deepEqual(out.leftOut.map((r) => r.key).sort(), [
    "Big Quote: Top",
    "Dark: Again",
    "Dark: Top",
    "Light: Top",
  ]);
});

test("a content layout that cannot be used does not hide the top picture of a taken one", () => {
  const light = content("Light", "lt1", 280, [TOP, MARK]);
  // The reader takes the footers and the top picture from the dark layout; its text is off the slide.
  const unusable = {
    name: "Dark",
    bg: "dk2",
    shapes: [
      ["title", [80, 60, 1760, 120]],
      ["body", [2000, 300, 1760, 600]],
      TOP,
      MARK,
    ],
  };
  const slides = slidesOf([unusable, light]);
  assert.equal(slides.layouts[0].name, "Dark", "still the reader's pick");
  const rest = withSlideLayouts(START, slides);
  assert.deepEqual(
    rest.taken.map((t) => t.name),
    ["Light"],
  );
  assert.deepEqual(rest.leftOut.map((r) => r.key).sort(), [
    "Dark",
    "Light: Top",
  ]);
});

test("a cropped or shadowed shape has one row that does not contradict itself", () => {
  const box = [1300, 300, 300, 300];
  const more = [
    ["photo", box, "Cropped", "crop"],
    ["photo", box, "Soft", "shadow"],
    ["rectangle", box, "Panel", "shadow"],
    ["rectangle", box, "Star", "star-shadow"],
  ];
  const cover = {
    name: "Cover",
    shapes: [["title", [100, 300, 900, 300]], more[0]],
  };
  const out = run([content("Deep Content", "dk2", 280, more), cover]);
  valid(out.text);
  assert.equal(out.taken.length, 2);
  for (const key of [
    "Deep Content: Cropped",
    "Deep Content: Soft",
    "Deep Content: Panel",
    "Cover: Cropped",
  ]) {
    const rows = rowsOf(out, key);
    assert.equal(rows.length, 1, key);
    assert.match(rows[0], /not placed on the slides/);
  }
  const star = rowsOf(out, "Deep Content: Star");
  assert.equal(star.length, 1);
  assert.match(star[0], /A star5 shape is not imported/);
  // A logo has no row of its own, so what happened to its crop is still said.
  const [, , , mark] = branded().shapes;
  const logo = run([
    content("Branded", "dk2", 300, [
      ["photo", [400, 0, 1520, 100], "Top"],
      [...mark.slice(0, 3), "crop"],
    ]),
  ]);
  assert.match(reasonOf(logo, "Branded: Mark"), /imported uncropped/);
});

test("what the slide master carries is named, each once", () => {
  const box = [1300, 300, 300, 300];
  const deck = {
    master: [
      ["photo", box, "Harbour", "crop"],
      ["rectangle", [0, 1070, 1920, 10], "Rule"],
      ["rectangle", box, "Star", "star"],
    ],
  };
  const layouts = [content("Deep Content", "dk2")];
  const out = run(layouts, {}, deck);
  valid(out.text);
  assert.deepEqual(
    out.leftOut.map((r) => r.key),
    ["Slide master: Harbour", "Slide master: Rule", "Slide master: Star"],
  );
  assert.match(
    reasonOf(out, "Slide master: Harbour"),
    /^Pictures on the slide master are not placed/,
  );
  assert.match(
    reasonOf(out, "Slide master: Rule"),
    /^Filled shapes on the slide master are not placed/,
  );
  assert.match(
    reasonOf(out, "Slide master: Star"),
    /^Not taken from the slide master: .*star5/,
  );
  // A master picture the import took as the logo is not left behind; only its crop is.
  const { pictures } = slideLayoutsOf(read(deckOf(layouts, deck)), {
    logoParts: ["ppt/media/image2.png"],
  });
  const logo = pictures.filter((p) => p.key === "Slide master: Harbour");
  assert.equal(logo.length, 1);
  assert.match(logo[0].reason, /imported uncropped/);
});

test("a left-out layout's shapes are not named under a taken one of the same name", () => {
  const box = [1300, 300, 300, 300];
  const second = quote("Quote");
  const out = run([
    quote("Quote"),
    {
      ...second,
      shapes: [
        ...second.shapes,
        ["photo", box, "Harbour"],
        ["rectangle", box, "Star", "star"],
      ],
    },
  ]);
  valid(out.text);
  assert.deepEqual(
    out.taken.map((t) => t.index),
    [1],
  );
  assert.deepEqual(
    out.leftOut.map((r) => r.key),
    ["Quote (2)"],
  );
});

test("the template import's answer does not carry what the design system import reads", async () => {
  const services = createTemplateImportServices({
    contentServices: {
      authorizeCreate: async () => true,
      createTemplate: async ({ manifest }) => ({ value: manifest, etag: "e" }),
    },
  });
  const { value } = await services.importTemplate({
    actor: {},
    folderId: "7d8f4a52-6f0e-4a63-9d5b-1c2f3a4b5c6d",
    title: "Harbour",
    bytes: deckOf(
      [
        content("Deep Content", "dk2", 280, [
          ["photo", [1300, 300, 500, 500], "Harbour"],
        ]),
      ],
      { master: [["rectangle", [0, 1070, 1920, 10], "Rule"]] },
    ),
    requestId: "7d8f4a52-6f0e-4a63-9d5b-1c2f3a4b5c6e",
  });
  assert.deepEqual(Object.keys(value.report.layouts[0]), [
    "index",
    "name",
    "suggested",
    "reason",
    "surface",
  ]);
  assert.deepEqual(value.report.notImported, []);
  assert.doesNotMatch(JSON.stringify(value), /unplaced/);
});

test("a slide two pixels off 16:9 counts as 16:9, three do not; boxes end on the slide", () => {
  const layouts = [
    { name: "Cover", shapes: [["title", [100, 700, 1820, 500]]] },
    content("Deep Content", "dk2"),
  ];
  const at = (height) => slidesOf(layouts, { size: [12192000, height * EMU] });
  for (const [height, fits] of [
    [1077, false],
    [1078, true],
    [1082, true],
    [1083, false],
  ]) {
    const slides = at(height);
    assert.equal(slides.fits, fits, String(height));
    const out = withSlideLayouts(START, slides);
    const { layouts: written, fixed } = valid(out.text);
    assert.equal(out.taken.length, fits ? 2 : 0);
    assert.equal(reasonOf(out, "Slide size") === undefined, fits);
    if (!fits) continue;
    assert.deepEqual(written.cover.regions.title.at, {
      x: 100,
      y: 700,
      w: 1820,
      h: 380,
    });
    for (const box of [
      ...Object.values(written).flatMap((l) =>
        Object.values(l.regions).map((r) => r.at),
      ),
      ...Object.values(fixed),
    ]) {
      assert.ok(box.x >= 0 && box.x + box.w <= 1920, JSON.stringify(box));
      assert.ok(box.y >= 0 && box.y + box.h <= 1080, JSON.stringify(box));
    }
  }
  // 1366 by 768 px, a common screen size, is 1920 by 1079.
  const laptop = slidesOf(layouts, { size: [1366 * 9525, 768 * 9525] });
  assert.deepEqual([laptop.size, laptop.fits], ["1920 by 1079", true]);
});

/** The declarations of every rule whose selector passes `match`, later ones last. */
const declarations = (css, match) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => match(selector))
    .map(([, , body]) => body)
    .join(";");
/** The colour `html`'s slide element gets for `property`, through the role variables. */
function drawn(css, html, property) {
  const classes = /^<div class="([^"]*)"/.exec(html)[1].split(" ");
  const surface = classes.find((c) => c !== "pr-slide");
  const body = declarations(css, (s) =>
    new RegExp(`\\.${surface}\\s*$`).test(s.split(",").at(-1).trim()),
  );
  const role = new RegExp(
    `(?:^|[;\\s])${property}:\\s*var\\(--pr-([a-z0-9-]+)`,
  ).exec(body)?.[1];
  assert.ok(role, `${property} of ${surface}: ${body}`);
  return new RegExp(`--pr-${role}:\\s*(#[0-9a-f]{6})`, "i")
    .exec(css)?.[1]
    .toLowerCase();
}

test("a slide drawn on an imported layout has the deck's colours, boxes and theme logo", () => {
  const out = run([branded(), quote("Big Quote")], {
    logos: { light: "logo-light", dark: "logo-dark" },
  });
  const manifest = valid(out.text);
  const compiled = compilePresentation(
    "---\nkind: customer-pitch\ntemplate: harbour\ntitle: Harbour\ncustomer: Contoso\n---\n\n--- {#s-one layout=title-content}\n# A title\n\nBody text\n\n--- {#s-two layout=quote}\n# Words\n\n::slot{name=attribution}\nThe author\n",
    contractFromManifest(manifest),
    null,
  );
  assert.deepEqual(
    compiled.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  const [first, second] = compiled.tree.slides;
  const css = presentationStylesheet(manifest);
  const options = { resolve: (ref) => `/art/${ref}`, number: 1 };
  const one = renderSlide(first, manifest, options);
  const two = renderSlide(second, manifest, options);
  const colours = slotColours();
  const hex = (slot) => `#${colours[slot]}`.toLowerCase();
  const before = valid(START).tokens;
  assert.notEqual(before["accent-2"].toLowerCase(), hex("accent3"));
  assert.equal(drawn(css, one, "background-color"), hex("dk2"));
  assert.equal(drawn(css, one, "color"), hex("lt1"));
  assert.equal(drawn(css, two, "background-color"), hex("accent3"));

  assert.match(one, /Body text/);
  const region = declarations(
    css,
    (s) =>
      s.includes('[data-layout="title-content"]') &&
      s.includes('[data-region="content"]'),
  );
  assert.match(region, /left: 80px/);
  assert.match(region, /top: 300px/);
  // The theme's own picture for a dark ground, in the deck's place.
  assert.ok(one.includes("/art/design/logo-dark"), one);
  const zone = declarations(css, (s) => s.includes(".pr-fixed-logo"));
  assert.match(zone, /left: 40px/);
  assert.match(zone, /top: 1000px/);
  // No footer line runs under the logo.
  const { logo } = manifest.fixed;
  for (const name of ["footnote", "confidentiality"])
    assert.ok(manifest.fixed[name].x >= logo.x + logo.w, name);
});

test("the logo: none stored, no place, and a place that would cover a footer", () => {
  const slides = slidesOf([content("Deep Content", "dk2")]);
  const logos = { light: "logo-light" };
  const plain = withSlideLayouts(START, slides);
  assert.equal(valid(plain.text).fixed.logo, undefined);
  assert.equal(reasonOf(plain, "Logo"), undefined);
  const none = withSlideLayouts(START, slides, { logos });
  assert.match(reasonOf(none, "Logo"), /no place on the slide/);
  const over = withSlideLayouts(
    START,
    { ...slides, logo: { x: 0, y: 1000, w: 1900, h: 60 } },
    { logos },
  );
  assert.match(reasonOf(over, "Logo"), /cover a footer/);
  assert.equal(valid(over.text).fixed.logo, undefined);
  // At the bottom right the page number ends before it.
  const right = withSlideLayouts(
    START,
    { ...slides, logo: { x: 1700, y: 1010, w: 150, h: 60 } },
    { logos },
  );
  const { fixed, artwork } = valid(right.text);
  assert.ok(fixed["page-number"].x + fixed["page-number"].w <= 1700);
  assert.deepEqual(artwork.logo, {
    ref: "design/logo-light",
    anchor: "right",
    flip: false,
  });
  assert.equal(right.taken.length, 1);
});

test("a logo only for dark slides is placed and named for a check on light ones", () => {
  const slides = slidesOf([branded()]);
  const dark = withSlideLayouts(START, slides, {
    logos: { dark: "logo-dark" },
  });
  assert.deepEqual(valid(dark.text).fixed.logo.logo, { dark: "logo-inverse" });
  assert.match(reasonOf(dark, "Logo"), /made for dark slides.*Check/);
  for (const logos of [
    { light: "logo-light" },
    { light: "logo-light", dark: "logo-dark" },
  ])
    assert.equal(
      reasonOf(withSlideLayouts(START, slides, { logos }), "Logo"),
      undefined,
    );
});

test("nothing to write: the story design comes back as it was", () => {
  assert.deepEqual(withSlideLayouts(START, undefined), {
    text: START,
    taken: [],
    leftOut: [],
  });
});
