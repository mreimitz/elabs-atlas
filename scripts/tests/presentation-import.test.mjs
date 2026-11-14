/**
 * DG-222-C: the PowerPoint template importer (server/managed/story-import.mjs) and its
 * bounded package reader (server/managed/ooxml-package.mjs), on decks built here. The theme's
 * colours are generated (no colour literal): the tests prove the roles follow the theme SLOT,
 * whatever value sits in it. Every bound of the reader has a hostile archive.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  openPackage,
  PACKAGE_LIMITS,
  PackageError,
  parseXml,
  resolveTarget,
  safeEntryName,
} from "../../server/managed/ooxml-package.mjs";
import {
  anchorOf,
  cropSvg,
  importPresentation,
  svgIsSafe,
  THEME_ROLES,
} from "../../server/managed/story-import.mjs";
import {
  parseTemplate,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import {
  deck,
  deckEntries,
  rels,
  slotColours,
  SVG_LOGO,
  zip,
} from "./helpers/presentation-deck.mjs";
import { createTemplateImportServices } from "../../server/managed/template-import-services.mjs";

test("import: the theme's colours map to roles by slot, never by value", () => {
  for (const swap of [false, true]) {
    const colours = slotColours(swap);
    const result = importPresentation(deck({ swap }));
    for (const [role, slot] of Object.entries(THEME_ROLES))
      assert.equal(
        result.manifest.tokens[role],
        `#${colours[slot]}`,
        `${role} <- ${slot}`,
      );
    // The swapped deck moves the accent with its slot, not with its old value.
    assert.equal(result.manifest.tokens.accent, `#${colours.accent1}`);
    assert.equal(result.manifest.tokens["accent-2"], `#${colours.accent3}`);
    assert.ok(result.manifest.tokens["surface-dark-deep"], "derived from dk2");
  }
  const roles = importPresentation(deck()).theme.roles;
  assert.equal(roles.accent, "accent1");
  assert.equal(roles["surface-dark"], "dk2");
});

test("import: zones, artwork with anchor and flip from xfrm, and the type scale", () => {
  const result = importPresentation(deck(), { withMedia: true });
  assert.deepEqual(result.canvas, {
    width: 1920,
    height: 1080,
    slide: { cx: 12192000, cy: 6858000 },
  });
  assert.deepEqual(result.zones.contrail, { x: 345, y: 0, w: 1575, h: 119 });
  assert.deepEqual(result.zones.logo, { x: 61, y: 991, w: 126, h: 70 });
  assert.deepEqual(result.zones.footnote, { x: 241, y: 1018, w: 1122, h: 31 });
  // The layout's slide number has no xfrm: it inherits the master's.
  assert.deepEqual(result.zones["page-number"], {
    x: 1417,
    y: 1003,
    w: 432,
    h: 57,
  });
  assert.equal(result.zones.confidentiality, undefined, "the deck has none");
  const contrail = result.artwork.find((a) => a.id === "contrail-top");
  assert.equal(contrail.anchor, "right");
  assert.equal(contrail.flip, true);
  assert.equal(contrail.flipV, false);
  assert.deepEqual(result.manifest.artwork["contrail-top"], {
    ref: "design/slide-contrail-top",
    anchor: "right",
    flip: true,
  });
  assert.equal(result.manifest.fixed.contrail.artwork, "contrail-top");
  // The logo's SVG form wins over its PNG fallback. The deck has only a dark reference layout,
  // so its logo is the inverse (dark-surface) one.
  const logo = result.pieces.find((p) => p.usedBy.includes("logo-inverse"));
  assert.equal(logo.part, "ppt/media/image3.svg");
  assert.equal(logo.mediaType, "image/svg+xml");
  assert.equal(logo.safe, true);
  assert.equal(logo.data.toString("utf8"), SVG_LOGO);
  assert.deepEqual(result.manifest.fixed.logo.logo, { dark: "logo-inverse" });
  assert.equal(result.manifest.scale.title, 64, "32 pt is 64 canvas px");
  assert.equal(result.manifest.scale.body, 36);
  assert.equal(result.manifest.fonts.family, "Test Sans");
});

test("DG-340: an imported panel keeps the width the master draws it at", () => {
  // The deck's dark layout as a divider, the kind of layout that takes artwork.
  const entries = deckEntries().map((entry) =>
    typeof entry.data === "string"
      ? {
          ...entry,
          data: entry.data.replace(
            "Dark Title, Subtitle and Content",
            "Section Divider",
          ),
        }
      : entry,
  );
  const result = importPresentation(zip(entries), { withMedia: true });
  const panels = result.artwork.filter(
    (piece) => piece.anchor !== "full" && !piece.zone,
  );
  assert.ok(panels.length, "the deck has a panel with an edge");
  assert.equal(result.manifest.artwork.divider.width, 1575);
  for (const piece of panels)
    assert.equal(result.manifest.artwork[piece.id].width, piece.at.w, piece.id);
  // A piece over the whole slide, and a zone's picture, take no width of their own.
  for (const piece of result.artwork.filter(
    (one) => one.anchor === "full" || one.zone,
  ))
    assert.equal(result.manifest.artwork[piece.id].width, undefined, piece.id);
  // This deck has no content layout, so the draft has its own gaps; none of them is the artwork.
  assert.deepEqual(
    validateTemplate(result.manifest).filter((one) =>
      one.path.includes("artwork"),
    ),
    [],
  );
});

test("import: layout names with a suggested Atlas layout each, and a valid draft", () => {
  const result = importPresentation(deck(), {
    template: "Test Brand",
    iconSet: "generic",
  });
  assert.deepEqual(
    result.layouts.map((l) => [l.name, l.suggested, l.surface]),
    [
      ["Dark Title, Subtitle and Content", "title-content", "dark"],
      ["Quote", "quote", "accent-2"],
    ],
  );
  assert.ok(
    result.layouts.every((l) => typeof l.reason === "string" && l.reason),
  );
  assert.equal(result.reference.dark, "Dark Title, Subtitle and Content");
  const content = result.manifest.layouts["title-content"];
  assert.deepEqual(content.regions.title.at, { x: 71, y: 76, w: 1778, h: 91 });
  assert.deepEqual(content.regions.content.at, {
    x: 71,
    y: 289,
    w: 1778,
    h: 661,
  });
  assert.equal(
    content.regions.footnote,
    undefined,
    "a fixed zone is not a region",
  );
  assert.deepEqual(result.manifest.layouts.quote.regions.quote.at, {
    x: 371,
    y: 257,
    w: 1132,
    h: 447,
  });
  assert.equal(result.manifest.layouts.quote.surface, "accent-2");
  // Atlas layouts the deck lacks get the generic default, so the draft is complete and valid.
  assert.equal(result.draftSources.cover, null);
  assert.equal(result.manifest.template, "test-brand");
  assert.deepEqual(Object.keys(result.manifest.icons.sets), ["generic"]);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(validateTemplate(result.manifest), []);
  const reparsed = parseTemplate(result.yaml);
  assert.deepEqual(reparsed.diagnostics, []);
  assert.deepEqual(reparsed.manifest, result.manifest);
});

test("import: not imported names the grouped quote marks, gradients and effects", () => {
  const { notImported } = importPresentation(deck());
  const find = (shape) => notImported.find((n) => n.shape === shape);
  assert.equal(find("Frame Group").reason, "grouped shape");
  assert.equal(find("Frame Group").label, "quote marks");
  assert.equal(find("Frame Group").layout, "Quote");
  assert.equal(find("Open Quote").label, "quote marks");
  assert.equal(find("Wash").reason, "gradient");
  assert.equal(find("Shadowed").reason, "effects");
});

test("import: catalog slugs, svg cropping and safety", () => {
  const result = importPresentation(deck(), {
    catalogSlugs: ["slide-contrail-top"],
    slugPrefix: "slide-",
  });
  assert.equal(
    result.pieces.find((p) => p.slug === "slide-contrail-top").inCatalog,
    true,
  );
  assert.equal(
    result.pieces.find((p) => p.slug === "slide-logo-inverse").inCatalog,
    false,
  );
  const cropped = cropSvg(SVG_LOGO, { l: 0.1, t: 0.2, r: 0.3, b: 0 });
  assert.match(
    cropped,
    /^<svg viewBox="90 100 540 400" preserveAspectRatio="none" xmlns=/,
  );
  assert.equal(
    cropSvg('<svg xmlns="http://www.w3.org/2000/svg"/>', {
      l: 0.1,
      t: 0,
      r: 0,
      b: 0,
    }),
    null,
  );
  assert.equal(svgIsSafe(SVG_LOGO), true);
  for (const bad of [
    "<svg><script>alert(1)</script></svg>",
    '<svg><a href="https://example.invalid/">x</a></svg>',
    '<svg onload="x()"></svg>',
    '<svg><image href="#a"/></svg>',
    '<svg><rect style="fill:url(https://example.invalid/x)"/></svg>',
    '<!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>',
    "not svg",
  ])
    assert.equal(svgIsSafe(bad), false, bad);
  assert.equal(anchorOf({ x: 0, y: 0, w: 1920, h: 1080 }, 1920, 1080), "full");
  assert.equal(
    anchorOf({ x: 1000, y: 0, w: 920, h: 1080 }, 1920, 1080),
    "right",
  );
  assert.equal(anchorOf({ x: 0, y: 0, w: 448, h: 1080 }, 1920, 1080), "left");
  assert.equal(anchorOf({ x: 300, y: 0, w: 400, h: 100 }, 1920, 1080), null);
});

// ---------------------------------------------------------------------------------------------
// The reader's bounds, each with a hostile archive.

const refuses = (bytes, code, limits) =>
  assert.throws(
    () => openPackage(bytes, limits),
    (error) => error instanceof PackageError && error.code === code,
    code,
  );

test("package: a well-formed package opens and reads", () => {
  const pkg = openPackage(
    zip([
      { name: "a/b.xml", data: "<x/>" },
      { name: "dir/", data: "" },
      { name: "c.bin", data: "stored", method: 0 },
    ]),
  );
  assert.deepEqual([...pkg.names], ["a/b.xml", "c.bin"]);
  assert.equal(pkg.text("a/b.xml"), "<x/>");
  assert.equal(pkg.read("c.bin").toString(), "stored");
  assert.equal(pkg.size("a/b.xml"), 4);
  assert.equal(pkg.has("nope"), false);
  assert.throws(
    () => pkg.read("nope"),
    (e) => e.code === "missing-part",
  );
});

test("package: refuses an archive over the byte bound, and anything that is not a ZIP", () => {
  refuses(zip([{ name: "a", data: "x".repeat(100) }]), "package-too-large", {
    maxArchiveBytes: 50,
  });
  refuses(
    Buffer.from("not a zip at all, just text that is long enough"),
    "not-a-package",
  );
  refuses(Buffer.alloc(4), "not-a-package");
  refuses("text", "not-a-package");
});

test("package: refuses more entries than the bound", () => {
  const entries = Array.from({ length: 5 }, (_, i) => ({
    name: `e${i}`,
    data: "x",
  }));
  refuses(zip(entries), "too-many-entries", { maxEntries: 4 });
  assert.equal(openPackage(zip(entries), { maxEntries: 5 }).names.length, 5);
});

test("package: refuses an entry, or a total, declared over the bounds, before inflating", () => {
  refuses(zip([{ name: "big", data: "x".repeat(2000) }]), "entry-too-large", {
    maxEntryBytes: 1000,
  });
  // A header that lies small cannot get past either: its declared size is what is bound.
  refuses(
    zip([{ name: "big", data: "x", size: PACKAGE_LIMITS.maxEntryBytes + 1 }]),
    "entry-too-large",
  );
  refuses(
    zip([
      { name: "a", data: "x".repeat(600) },
      { name: "b", data: "x".repeat(600) },
    ]),
    "package-too-large",
    { maxTotalBytes: 1000 },
  );
});

test("package: refuses a compression bomb by its ratio", () => {
  const zeros = Buffer.alloc(4 * 1024 * 1024);
  refuses(zip([{ name: "bomb", data: zeros }]), "compression-ratio");
  // Small entries are exempt from the ratio (XML compresses well).
  assert.equal(
    openPackage(zip([{ name: "small", data: Buffer.alloc(32 * 1024) }])).read(
      "small",
    ).length,
    32 * 1024,
  );
});

test("package: refuses traversal, absolute, backslash, drive and empty-segment names", () => {
  for (const name of [
    "../evil",
    "a/../../evil",
    "/etc/passwd",
    "a\\b",
    "C:evil",
    "a//b",
    "./a",
    "a/./b",
    "nul\0byte",
    "x".repeat(513),
  ])
    refuses(zip([{ name, data: "x" }]), "unsafe-entry-name");
  assert.equal(safeEntryName("ppt/slides/slide1.xml"), true);
  assert.equal(safeEntryName("dir/"), true);
});

test("package: refuses duplicate names, also by case", () => {
  refuses(
    zip([
      { name: "a.xml", data: "1" },
      { name: "a.xml", data: "2" },
    ]),
    "duplicate-entry",
  );
  refuses(
    zip([
      { name: "A.xml", data: "1" },
      { name: "a.xml", data: "2" },
    ]),
    "duplicate-entry",
  );
});

test("package: refuses encryption and unsupported compression", () => {
  refuses(zip([{ name: "a", data: "x", flags: 1 }]), "encrypted-package");
  refuses(
    zip([{ name: "a", data: "x", method: 12, compressed: Buffer.from("x") }]),
    "unsupported-package",
  );
});

test("package: an entry that inflates past its declared size, or fails its checksum, is refused on read", () => {
  const lying = openPackage(
    zip([{ name: "a", data: "x".repeat(500), size: 10 }]),
  );
  assert.throws(
    () => lying.read("a"),
    (e) => e.code === "corrupt-package",
  );
  const bad = openPackage(zip([{ name: "a", data: "hello", crc: 1 }]));
  assert.throws(
    () => bad.read("a"),
    (e) => e.code === "corrupt-package",
  );
  const short = openPackage(
    zip([{ name: "a", data: "hi", size: 5, method: 8 }]),
  );
  assert.throws(
    () => short.read("a"),
    (e) => e.code === "corrupt-package",
  );
});

test("package: relationship targets cannot leave the package", () => {
  assert.equal(
    resolveTarget("ppt/slideLayouts/slideLayout1.xml", "../media/image1.png"),
    "ppt/media/image1.png",
  );
  assert.equal(
    resolveTarget("ppt/presentation.xml", "/ppt/theme/theme1.xml"),
    "ppt/theme/theme1.xml",
  );
  assert.equal(resolveTarget("ppt/a.xml", "../../../etc/passwd"), null);
  assert.equal(
    resolveTarget("", "ppt/presentation.xml"),
    "ppt/presentation.xml",
  );
});

test("xml: refuses a DOCTYPE, too many elements, too deep nesting, and malformed text", () => {
  assert.equal(
    parseXml(
      '<?xml version="1.0"?><a x="1&amp;2"><b>t&#x41;</b><![CDATA[<c>]]></a>',
    ).children[0].text,
    "tA",
  );
  assert.equal(parseXml('<a x="1&amp;2"/>').attrs.x, "1&2");
  const code = (text, options) => {
    try {
      parseXml(text, options);
    } catch (error) {
      return error.code;
    }
    return null;
  };
  assert.equal(code('<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>'), "bad-xml");
  assert.equal(
    code("<a>" + "<b/>".repeat(20) + "</a>", { maxNodes: 10 }),
    "xml-too-large",
  );
  assert.equal(
    code("<a>".repeat(20) + "</a>".repeat(20), { maxDepth: 10 }),
    "xml-too-large",
  );
  for (const bad of ["<a>", "<a></b>", "<a/><b/>", "text", "<a><b></a></b>"])
    assert.equal(code(bad), "bad-xml", bad);
});

test("import: a deck with an unsafe entry, or no presentation, is refused", () => {
  assert.throws(
    () =>
      importPresentation(
        deck({ extra: [{ name: "../escape.xml", data: "<x/>" }] }),
      ),
    (e) => e instanceof PackageError && e.code === "unsafe-entry-name",
  );
  assert.throws(
    () => importPresentation(zip([{ name: "_rels/.rels", data: rels([]) }])),
    (e) => e instanceof PackageError && e.code === "missing-part",
  );
});

// ---------------------------------------------------------------------------------------------
// The import service (template-import-services.mjs) over a content-services double.

test("import service: creates the draft, maps reader refusals to 413 and 422, never echoes the file", async () => {
  const calls = [];
  const services = createTemplateImportServices({
    contentServices: {
      authorizeCreate: async (args) => calls.push(["authorize", args]),
      createTemplate: async (args) => {
        calls.push(["create", args]);
        return { value: { id: "doc" }, etag: '"e"' };
      },
    },
  });
  const actor = { id: "a" };
  const folderId = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  await services.authorize({ actor, folderId });
  const { value, etag } = await services.importTemplate({
    actor,
    folderId,
    title: "Test Brand",
    bytes: deck(),
    requestId: "r",
  });
  assert.equal(etag, '"e"');
  assert.deepEqual(value.document, { id: "doc" });
  assert.deepEqual(Object.keys(value.report), [
    "canvas",
    "theme",
    "zones",
    "layouts",
    "draftSources",
    "artwork",
    "pieces",
    "notImported",
    "notImportedOmitted",
  ]);
  const [, create] = calls.find(([kind]) => kind === "create");
  assert.equal(create.title, "Test Brand");
  assert.equal(parseTemplate(create.manifest).manifest.template, "test-brand");
  assert.equal(calls[0][0], "authorize");
  const refusal = async (bytes) => {
    try {
      await services.importTemplate({
        actor,
        folderId,
        title: "X",
        bytes,
        requestId: "r",
      });
    } catch (error) {
      return { storeCode: error.code, ...error.upload };
    }
    return null;
  };
  const crowded = zip(
    Array.from({ length: 2001 }, (_, i) => ({ name: `e${i}`, data: "x" })),
  );
  assert.deepEqual(await refusal(crowded), {
    storeCode: "invalid-upload",
    status: 413,
    code: "request-too-large",
    message: "The template is larger than an import may be (too-many-entries).",
  });
  const named = zip([{ name: `../${"secret".repeat(20)}`, data: "x" }]);
  assert.deepEqual(await refusal(named), {
    storeCode: "invalid-upload",
    status: 422,
    code: "validation-failed",
    message:
      "The file is not a PowerPoint template Atlas can import (unsafe-entry-name).",
  });
  assert.equal((await refusal(Buffer.from("text"))).status, 422);
  assert.equal(calls.filter(([kind]) => kind === "create").length, 1);
  await assert.rejects(
    services.importTemplate({
      actor,
      folderId,
      title: "X",
      bytes: "x",
      requestId: "r",
    }),
    (error) => error.code === "invalid-input",
  );
  assert.throws(() => createTemplateImportServices({ contentServices: {} }));
});

// DG-222-C review: svgIsSafe reads the parsed elements by local name, so a namespace prefix
// or SMIL animation cannot slip a script, an embed or a link past it.
test("svgIsSafe refuses namespace-prefixed and SMIL bypasses", () => {
  const NS = 'xmlns="http://www.w3.org/2000/svg"';
  for (const bad of [
    `<svg ${NS} xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>`,
    `<svg ${NS} xmlns:x="http://www.w3.org/2000/svg"><x:foreignObject width="9" height="9"/></svg>`,
    `<svg ${NS} xmlns:x="http://www.w3.org/2000/svg"><x:image width="9" height="9"/></svg>`,
    `<svg ${NS} xmlns:x="http://www.w3.org/2000/svg"><x:use width="9"/></svg>`,
    `<svg ${NS}><a><set attributeName="href" to="javascript:alert(1)"/><rect width="9" height="9"/></a></svg>`,
    `<svg ${NS}><a><animate attributeName="href" values="javascript:alert(1)"/><rect width="9" height="9"/></a></svg>`,
    `<svg ${NS}><rect width="9" height="9"><animateTransform attributeName="transform" type="rotate" from="0" to="9"/></rect></svg>`,
    `<svg ${NS} xmlns:l="http://www.w3.org/1999/xlink"><linearGradient id="g" l:href="&#106;avascript:x"/></svg>`,
    `<svg ${NS}><rect width="9" height="9"/>`,
  ])
    assert.equal(svgIsSafe(bad), false, bad);
  assert.equal(
    svgIsSafe(
      `<svg ${NS}><defs><linearGradient id="a"><stop offset="0"/></linearGradient><linearGradient id="b" href="#a"/></defs><g><path d="M0 0"/><rect width="1" height="1"/><circle r="1"/><ellipse rx="1" ry="1"/><line x2="1"/></g></svg>`,
    ),
    true,
  );
});

// DG-353: "svgIsSafe accepts every shipped slide artwork SVG" is a pack check
// (pack/<id>/checks/slide-artwork-safe.test.mjs): slide artwork is the organization pack's, the
// base ships none.

// DG-222-C review: deck-controlled keys never reach a plain object's prototype.
const hostile = (edit) =>
  zip(deckEntries().map((entry) => edit(entry) ?? entry));
test("import: a clrMap naming a prototype key is not a theme slot", () => {
  const result = importPresentation(
    hostile((entry) =>
      entry.name === "ppt/slideLayouts/slideLayout1.xml"
        ? {
            ...entry,
            data: entry.data.replace('bg2="dk2"', 'bg2="constructor"'),
          }
        : null,
    ),
  );
  assert.ok(result.manifest, "the deck still imports");
  assert.ok(
    !JSON.stringify(result).includes("constructor"),
    "no prototype key surfaces as a slot",
  );
  // A scheme colour naming a prototype key (`val="constructor"`) resolves to no slot either.
  const named = importPresentation(
    hostile((entry) =>
      entry.name === "ppt/slideLayouts/slideLayout2.xml"
        ? {
            ...entry,
            data: entry.data.replace(
              '<a:schemeClr val="accent3"/></a:solidFill><a:effectLst/></p:bgPr>',
              '<a:schemeClr val="constructor"/></a:solidFill><a:effectLst/></p:bgPr>',
            ),
          }
        : null,
    ),
  );
  assert.ok(named.manifest, "the deck still imports");
  assert.ok(!JSON.stringify(named).includes("constructor"));
});

test("import: a media part named *.constructor is unsupported media", () => {
  const result = importPresentation(
    hostile((entry) => {
      if (entry.name === "ppt/slideLayouts/_rels/slideLayout1.xml.rels")
        return {
          ...entry,
          data: entry.data.replace(
            "../media/image1.png",
            "../media/image1.constructor",
          ),
        };
      if (entry.name === "ppt/media/image1.png")
        return { ...entry, name: "ppt/media/image1.constructor" };
      return null;
    }),
    { withMedia: true },
  );
  for (const piece of result.artwork ?? [])
    assert.notEqual(piece.part, "ppt/media/image1.constructor");
  assert.ok(
    JSON.stringify(result).includes("unsupported media"),
    "the picture is reported as unsupported media",
  );
});
