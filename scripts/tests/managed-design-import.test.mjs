import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { parse } from "yaml";

import {
  DESIGN_IMPORT_CONVERT_DEADLINE_MS,
  DESIGN_IMPORT_WAIT_MS,
  IMPORT_EXTRACTORS,
  MAX_BRAND_GUIDE_PAGES,
  MAX_IMPORT_FILE_BYTES,
  extractImport,
  extractorRefusal,
  importFile,
  importedPackageTexts,
  preparedImportPictures,
  storablePicture,
} from "../../server/managed/design-import.mjs";
import {
  DesignImportError,
  MAX_IMPORT_PICTURES,
} from "../../server/managed/design-import-common.mjs";
import {
  CONVERT_SERVICE_TRANSFER_MARGIN_MS,
  ConvertError,
  MAX_CONVERT_DEADLINE_MS,
} from "../../server/managed/convert-service-client.mjs";
import { MCP_LONG_CALL_BUDGET_MS } from "../../server/managed/mcp/protocol.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { configInput } from "./helpers/identity-harness.mjs";
import { SVG_LOGO, deck } from "./helpers/presentation-deck.mjs";
import {
  MAX_PACKAGE_CHECKS,
  checksProblems,
  packageChecks,
  sameChecks,
  validatePackage,
  withoutChecks,
} from "../../server/managed/design-packages.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";

/**
 * DG-609 deliverable D1: the import mapper, the "check this" marks of a package text and the
 * file bounds of an import. The service, route and database cases live in the route, MCP and
 * folder design system suites.
 */

const MARK = (part, key, from = "slide 1") => ({ part, key, from });

function imported(overrides = {}) {
  return {
    data: {
      name: null,
      packageName: null,
      version: null,
      description: "A calm system for harbour pilots.",
      colours: [
        { role: "slide.title", light: "#123456", dark: "#abcdef" },
        { role: "no-such-role", light: "#000000" },
      ],
      type: [],
      scale: [],
      logos: { light: { slug: "harbour-logo" }, dark: null, others: [] },
      artwork: [],
      rules: ["Keep a clear space around the logo."],
    },
    checks: [],
    problems: [{ line: 3, message: "A row could not be read." }],
    pictures: [],
    ...overrides,
  };
}

test("the mapper writes the imported values into the Empty, from Base texts and reports the rest", () => {
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported(),
  });
  const theme = out.members.find((m) => m.kind === "theme");
  assert.ok(theme, "the start's theme is kept");
  assert.match(theme.text, /#123456/i);
  assert.match(theme.text, /#abcdef/i);
  assert.match(
    theme.text,
    /# - Keep a clear space around the logo\./,
    "a rule is a comment line of the theme",
  );
  assert.equal(
    parse(out.text).description,
    "A calm system for harbour pilots.",
  );
  assert.equal(out.report.brought.colours > 0, true);
  assert.equal(out.report.brought.rules, 1);
  assert.equal(out.report.brought.layouts, 0, "a DESIGN.md has none");
  assert.ok(
    out.report.notImported.some(
      (row) => row.part === "colours" && row.key === "no-such-role",
    ),
    "an unknown role is reported",
  );
  assert.ok(
    out.report.notImported.some(
      (row) => row.part === "logos" && row.key === "harbour-logo",
    ),
    "a logo slug no stored picture holds is reported",
  );
  assert.deepEqual(out.report.problems, [
    { line: 3, message: "A row could not be read." },
  ]);
  assert.equal(out.report.checks, 0);
  assert.deepEqual(packageChecks(out.text), [], "DESIGN.md carries no mark");
  assert.deepEqual(validatePackage(parse(out.text)), []);
});

test("the request's name and label win over the file's", () => {
  const data = { ...imported().data, name: "Other", packageName: "other" };
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported({ data }),
  });
  const manifest = parse(out.text);
  assert.equal(manifest.package, "harbour");
  assert.equal(manifest.version, "1.0.0");
});

test("an extractor's marks become the package's checks list", () => {
  const checks = [MARK("colours", "slide.title"), MARK("brand", "description")];
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported({ checks }),
  });
  assert.deepEqual(packageChecks(out.text), checks);
  assert.equal(out.report.checks, 2);
  assert.deepEqual(validatePackage(parse(out.text)), []);
});

test("the checks list is bounded: parts, short one-line texts, no duplicates, at most 500", () => {
  assert.deepEqual(checksProblems([MARK("colours", "slide.title")]), []);
  assert.ok(checksProblems("all").length, "not a list");
  assert.ok(checksProblems([MARK("fonts", "body")]).length, "unknown part");
  assert.ok(checksProblems([MARK("colours", "")]).length, "empty key");
  assert.ok(checksProblems([MARK("colours", "a\nb")]).length, "two lines");
  assert.ok(checksProblems([MARK("colours", "x".repeat(201))]).length);
  assert.ok(
    checksProblems([{ ...MARK("colours", "a"), extra: 1 }]).length,
    "unknown field",
  );
  assert.ok(
    checksProblems([MARK("colours", "a"), MARK("colours", "a", "slide 2")])
      .length,
    "the same part and key twice",
  );
  const many = Array.from({ length: MAX_PACKAGE_CHECKS + 1 }, (_, i) =>
    MARK("colours", `role-${i}`),
  );
  assert.ok(checksProblems(many).length, "more than 500");
  assert.deepEqual(checksProblems(many.slice(0, MAX_PACKAGE_CHECKS)), []);
});

test("sameChecks compares part, key and from in any order", () => {
  const a = [MARK("colours", "x"), MARK("type", "body")];
  assert.equal(sameChecks(a, [...a].reverse()), true);
  assert.equal(sameChecks(a, a.slice(1)), false, "a dropped mark");
  assert.equal(
    sameChecks(a, [...a, MARK("scale", "Slide title")]),
    false,
    "an added mark",
  );
  assert.equal(
    sameChecks(a, [MARK("colours", "x", "slide 9"), MARK("type", "body")]),
    false,
    "a reworded from",
  );
});

const MARKED = `# The package of an imported system.
package: harbour
label: Harbour
version: 1.0.0
theme: harbour
# Values read from the deck; confirm each one.
checks:
  - part: colours
    key: slide.title
    from: slide 1
  - part: type
    key: body
    from: slide 2
`;

test("withoutChecks removes only the named marks and keeps every comment", () => {
  const one = withoutChecks(MARKED, [{ part: "colours", key: "slide.title" }]);
  assert.deepEqual(one.confirmed, [MARK("colours", "slide.title")]);
  assert.deepEqual(packageChecks(one.text), [MARK("type", "body", "slide 2")]);
  assert.match(one.text, /# The package of an imported system\./);
  assert.match(one.text, /# Values read from the deck; confirm each one\./);
  const all = withoutChecks(MARKED, "all");
  assert.equal(all.confirmed.length, 2);
  assert.equal(parse(all.text).checks, undefined, "the key goes when empty");
  assert.match(all.text, /# The package of an imported system\./);
});

test("withoutChecks refuses a mark the text does not hold and an empty list", () => {
  for (const keys of [[{ part: "colours", key: "other" }], []])
    assert.throws(
      () => withoutChecks(MARKED, keys),
      (error) => error instanceof StoreError && error.code === "invalid-input",
    );
  assert.throws(() => withoutChecks("package: harbour\n", "all"), StoreError);
});

test("an import file: the right field for its format, canonical base64, 413 past 5 MiB", () => {
  assert.equal(importFile({ format: "design-md", text: "# A\n" }), "# A\n");
  assert.throws(
    () => importFile({ format: "design-md", file: "AAAA" }),
    (e) => e.code === "invalid-input",
  );
  assert.throws(
    () => importFile({ format: "pptx", file: "not base64!" }),
    (e) => e.code === "invalid-input",
  );
  assert.deepEqual([...importFile({ format: "pdf", file: "AAEC" })], [0, 1, 2]);
  const big = Buffer.alloc(MAX_IMPORT_FILE_BYTES + 3).toString("base64");
  assert.throws(
    () => importFile({ format: "pptx", file: big }),
    (e) =>
      e.code === "invalid-upload" &&
      e.upload.status === 413 &&
      e.upload.code === "request-too-large",
  );
});

test("a format without its reader is refused with import-format-unavailable before anything else", async () => {
  await assert.rejects(
    extractImport(
      { format: "pptx", file: "AAAA" },
      { extractors: { ...IMPORT_EXTRACTORS, pptx: null } },
    ),
    (e) =>
      e instanceof StoreError &&
      e.code === "invalid-content" &&
      e.rule === "import-format-unavailable",
  );
});

test("an extractor's own failures map to 413 or 422, never a bare error", async () => {
  const tooBig = Object.assign(new Error("deck too large"), {
    code: "slides-too-large",
  });
  const damaged = Object.assign(new Error("bad zip"), { code: "package" });
  for (const [error, status] of [
    [tooBig, 413],
    [Object.assign(new Error("x"), { status: 413 }), 413],
    [damaged, 422],
  ]) {
    const extractors = {
      pptx: () => {
        throw error;
      },
    };
    await assert.rejects(
      extractImport({ format: "pptx", file: "AAAA" }, { extractors }),
      (e) => e.code === "invalid-upload" && e.upload.status === status,
    );
  }
  const bug = new TypeError("a bug");
  assert.equal(extractorRefusal(bug), bug, "a programming error stays itself");
});

test("the picture seam maps the extractors' shape to the store's", async () => {
  const bytes = Buffer.from([1, 2, 3]);
  assert.deepEqual(
    storablePicture({
      slug: "harbour-logo",
      name: "Harbour logo",
      mediaType: "image/png",
      bytes,
      use: "logo",
    }),
    {
      slug: "harbour-logo",
      label: "Harbour logo",
      format: "png",
      mediaType: "image/png",
      kind: "logo",
      bytes,
    },
  );
  const out = await extractImport(
    { format: "pptx", file: "AAAA" },
    {
      extractors: {
        pptx: () => ({
          data: {},
          checks: [MARK("logos", "light")],
          problems: [],
          pictures: [
            {
              slug: "a",
              name: "A",
              mediaType: "image/svg+xml",
              bytes,
              use: "x",
            },
          ],
        }),
      },
    },
  );
  assert.deepEqual(out.pictures[0].label, "A");
  assert.deepEqual(out.checks, [MARK("logos", "light")]);
});

// ---------------------------------------------------------------------------------------------
// DG-609 D5: the PowerPoint and PDF readers in the format table, the convert service's own
// answers, the reader's own refusals, the pictures of an import and a layout mark.

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const GUIDE = [
  "# Harbour brand guide",
  "",
  "## Colour palette",
  "",
  "| Name | Hex |",
  "| --- | --- |",
  "| Primary Green | #0A9646 |",
  "",
].join("\n");

test("a PowerPoint import reaches the real deck reader of the format table", async () => {
  // Without the reader in the table this was import-format-unavailable.
  const out = await extractImport({ format: "pptx", file: b64(deck()) });
  const parts = new Set(out.checks.map((c) => c.part));
  for (const part of ["colours", "type", "layouts"])
    assert.ok(parts.has(part), `a ${part} mark`);
  assert.ok(out.data.colours.length > 0, "colours read from the deck");
  const logo = out.pictures.find((p) => p.slug === "logo-dark");
  assert.ok(logo, "the dark logo comes with the import");
  assert.equal(logo.format, "svg");
  assert.equal(logo.mediaType, "image/svg+xml");
  assert.equal(logo.kind, "logo");
  // A file that is no PowerPoint is the reader's own 422, never a bare error.
  await assert.rejects(
    extractImport({ format: "pptx", file: b64(Buffer.from("not a zip")) }),
    (e) =>
      e.code === "invalid-upload" &&
      e.upload.status === 422 &&
      e.upload.code === "validation-failed",
  );
});

test("a brand guide PDF is read through the caller's convert service, with a tight deadline", async () => {
  const asked = [];
  const signal = new AbortController().signal;
  const convert = async (file, options) => {
    asked.push({ file, options });
    return { markdown: GUIDE, pictures: [], report: { pages: 3 } };
  };
  const out = await extractImport(
    { format: "pdf", file: b64(PDF) },
    { context: { convert, signal } },
  );
  assert.equal(asked.length, 1);
  assert.equal(asked[0].file.mediaType, "application/pdf");
  assert.match(asked[0].file.fileName, /\.pdf$/);
  assert.deepEqual(Buffer.from(asked[0].file.bytes), PDF);
  assert.equal(asked[0].file.deadlineMs, DESIGN_IMPORT_CONVERT_DEADLINE_MS);
  assert.equal(asked[0].options.signal, signal, "the caller's signal cuts it");
  assert.deepEqual(
    out.data.colours.map((c) => [c.role, c.light]),
    [["brand.accent", "#0a9646"]],
  );
  assert.deepEqual(out.checks, [
    {
      part: "colours",
      key: "brand.accent",
      from: 'section "Colour palette"',
    },
  ]);
  // The deadline is the client's to keep: well inside its ceiling, and its cut (plus the
  // transfer margin) inside the MCP long call and the route's wait.
  const cut =
    DESIGN_IMPORT_CONVERT_DEADLINE_MS + CONVERT_SERVICE_TRANSFER_MARGIN_MS;
  assert.ok(DESIGN_IMPORT_CONVERT_DEADLINE_MS < MAX_CONVERT_DEADLINE_MS);
  assert.ok(cut < MCP_LONG_CALL_BUDGET_MS, "inside the MCP long call");
  assert.ok(cut < DESIGN_IMPORT_WAIT_MS, "inside the route's wait");
});

test("a brand guide past its page cap is 413 with the cap in its words", async () => {
  const convert = async () => ({
    markdown: GUIDE,
    pictures: [],
    report: { pages: MAX_BRAND_GUIDE_PAGES + 1 },
  });
  await assert.rejects(
    extractImport({ format: "pdf", file: b64(PDF) }, { context: { convert } }),
    (e) =>
      e.code === "invalid-upload" &&
      e.upload.status === 413 &&
      e.upload.code === "request-too-large" &&
      e.upload.message.includes(`${MAX_BRAND_GUIDE_PAGES} pages`) &&
      !/5 MiB/.test(e.upload.message),
  );
});

test("a PDF without a convert service is 503 convert-unavailable, not retryable", async () => {
  // Before D5 the PDF had no reader: import-format-unavailable; a reader that swallowed the
  // service's refusal would answer 422 "could not read".
  await assert.rejects(
    extractImport({ format: "pdf", file: b64(PDF) }),
    (e) =>
      e instanceof ConvertError &&
      e.code === "convert-unavailable" &&
      e.status === 503 &&
      e.retryable === false,
  );
});

test("a convert service failure keeps its own status, code and retryable flag", async () => {
  for (const [code, status, retryable] of [
    ["convert-timeout", 503, true],
    ["capacity-exceeded", 429, true],
    ["convert-encrypted", 422, false],
    ["convert-no-content", 422, false],
    ["convert-failed", 500, false],
  ]) {
    const failure = new ConvertError(code, status, { retryable });
    await assert.rejects(
      extractImport(
        { format: "pdf", file: b64(PDF) },
        {
          context: {
            convert: async () => {
              throw failure;
            },
          },
        },
      ),
      (e) => e === failure,
      code,
    );
  }
  // Only a request the client refused before sending it (the bytes are no PDF) is the file's.
  const refused = extractorRefusal(new ConvertError("invalid-request", 400));
  assert.equal(refused.code, "invalid-upload");
  assert.equal(refused.upload.status, 422);
  assert.equal(refused.upload.code, "validation-failed");
});

test("a reader's own refusal keeps its status and its words", () => {
  const bound = new DesignImportError("too-many-layouts", {
    bound: true,
    what: "PowerPoint file",
  });
  const mapped = extractorRefusal(bound);
  assert.equal(mapped.upload.status, 413);
  assert.equal(mapped.upload.code, "request-too-large");
  assert.equal(mapped.upload.message, bound.message);
  assert.match(mapped.upload.message, /too-many-layouts/);
  assert.doesNotMatch(mapped.upload.message, /5 MiB/);
  const content = new DesignImportError("not-a-package", {
    what: "PowerPoint file",
  });
  const unread = extractorRefusal(content);
  assert.equal(unread.upload.status, 422);
  assert.equal(unread.upload.code, "validation-failed");
  assert.equal(unread.upload.message, content.message);
  // A raw file past 5 MiB keeps the file's own sentence.
  assert.throws(
    () =>
      importFile({
        format: "pptx",
        file: "A".repeat(Math.ceil(MAX_IMPORT_FILE_BYTES / 3) * 4 + 4),
      }),
    (e) => e.upload.status === 413 && /5 MiB/.test(e.upload.message),
  );
});

test("an import's pictures: a safe logo is kept and placed, the rest left out and reported", async () => {
  const out = await extractImport({ format: "pptx", file: b64(deck()) });
  const unsafe = {
    slug: "unsafe",
    label: "Unsafe",
    format: "svg",
    mediaType: "image/svg+xml",
    kind: "element",
    bytes: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    ),
  };
  const marked = { ...unsafe, slug: "marked", safe: false };
  const prepared = preparedImportPictures([...out.pictures, unsafe, marked]);
  // The deck's PNGs are only their first bytes, so the PNG check refuses them.
  assert.deepEqual(
    prepared.map((p) => p.slug),
    ["logo-dark"],
  );
  const [logo] = prepared;
  const hex = createHash("sha256").update(SVG_LOGO).digest("hex");
  assert.equal(logo.image, `sha256:${hex}`);
  assert.equal(logo.format, "svg");
  assert.equal(logo.kind, "logo");
  assert.equal(logo.mediaType, "image/svg+xml");
  assert.deepEqual(Buffer.from(logo.bytes), Buffer.from(SVG_LOGO));
  const texts = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: { ...out, pictures: prepared },
  });
  const theme = parse(texts.members.find((m) => m.kind === "theme").text);
  const piece = Object.entries(theme.artwork ?? {}).find(
    ([, value]) => value.image === logo.image,
  );
  assert.ok(piece, "the logo is an artwork piece of the theme");
  assert.equal(piece[1].kind, "logo");
  assert.equal(theme.logos.inverse, piece[0], "placed on dark grounds");
  assert.equal(texts.report.brought.logos, 1);
  assert.ok(
    texts.report.notImported.some(
      (row) => row.part === "artwork" && row.key === "contrail-top",
    ),
    "a picture left out is reported",
  );
  // At most MAX_IMPORT_PICTURES are kept.
  const many = Array.from({ length: MAX_IMPORT_PICTURES + 3 }, (_, i) => ({
    slug: `p${i}`,
    label: `P${i}`,
    format: "svg",
    mediaType: "image/svg+xml",
    kind: "element",
    bytes: Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${i + 1} 1"/>`,
    ),
  }));
  assert.equal(preparedImportPictures(many).length, MAX_IMPORT_PICTURES);
});

test("an artwork mark is keyed by the theme's artwork slug, and a picture left out loses its mark", () => {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"/>',
  );
  const [picture] = preparedImportPictures([
    {
      slug: "master-hero",
      label: "Hero",
      format: "svg",
      mediaType: "image/svg+xml",
      kind: "element",
      bytes: svg,
    },
  ]);
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported({
      pictures: [picture],
      checks: [
        MARK("artwork", "master-hero", "slide master"),
        MARK("artwork", "master-left-out", "slide master"),
      ],
    }),
  });
  const theme = parse(out.members.find((m) => m.kind === "theme").text);
  const slugs = Object.keys(theme.artwork ?? {});
  assert.equal(slugs.length, 1, "the picture is a piece of the theme");
  assert.notEqual(slugs[0], "master-hero", "the piece's slug is its label's");
  assert.deepEqual(packageChecks(out.text), [
    MARK("artwork", slugs[0], "slide master"),
  ]);
  assert.equal(out.report.checks, 1);
});

test("a PowerPoint's slide layouts fill the story design; each has a mark naming its slide layout", async () => {
  const read = await extractImport({ format: "pptx", file: b64(deck()) });
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: {
      ...read,
      // The deck's own PNGs are only their first bytes: just the vector logo is stored.
      pictures: read.pictures
        .filter((p) => p.slug === "logo-dark")
        .map(({ slug, label, format, kind }) => ({
          slug,
          label,
          format,
          kind,
          image: `sha256:${"a".repeat(64)}`,
        })),
    },
  });
  const theme = parse(out.members.find((m) => m.kind === "theme").text);
  const { manifest, diagnostics } = parseTemplate(
    out.members.find((m) => m.kind === "story-template").text,
  );
  assert.deepEqual(diagnostics, []);
  const { regions } = manifest.layouts["title-content"];
  assert.deepEqual(regions.content.at, { x: 71, y: 289, w: 1778, h: 661 });
  // The logo is the theme's stored piece, not a copy.
  const piece = manifest.artwork["logo-inverse"].ref.replace("design/", "");
  assert.ok(Object.hasOwn(theme.artwork, piece), `${piece} in the theme`);
  assert.deepEqual(manifest.fixed.logo.logo, { dark: "logo-inverse" });

  const marks = packageChecks(out.text).filter((c) => c.part === "layouts");
  assert.deepEqual(
    marks.map((m) => m.key),
    ["title-content", "quote"],
  );
  for (const { key } of marks) assert.ok(Object.hasOwn(manifest.layouts, key));
  assert.deepEqual(validatePackage(parse(out.text)), []);

  // The taken layouts stand beside the report, which only counts them.
  assert.deepEqual(
    out.slideLayouts.map((l) => l.layout),
    ["title-content", "quote"],
  );
  assert.deepEqual(Object.keys(out.report).sort(), [
    "brought",
    "checks",
    "notImported",
    "notImportedOmitted",
    "problems",
  ]);
  assert.equal(out.report.brought.layouts, 2);
});

test("a layout mark stays only when its slide layout was filled", async () => {
  const mark = MARK("layouts", "quote", "slide master, layout 2");
  assert.deepEqual(checksProblems([mark]), []);
  const none = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported({ checks: [mark] }),
  });
  assert.deepEqual(packageChecks(none.text), []);
  assert.deepEqual(none.slideLayouts, []);

  const read = await extractImport({ format: "pptx", file: b64(deck()) });
  read.slides.layouts.find((l) => l.layout === "quote").regions.quote.x = 5000;
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: { ...read, pictures: [] },
  });
  assert.deepEqual(
    packageChecks(out.text)
      .filter((c) => c.part === "layouts")
      .map((c) => c.key),
    ["title-content"],
  );
  const row = out.report.notImported.find(
    (r) => r.part === "layouts" && r.key === "Quote",
  );
  assert.match(row.reason, /outside the slide/);
});

test("composition gives the import its convert service and the default reader and picture step", async () => {
  // Without D5 the content services had no convert service, and every PDF was refused as a
  // format without a reader.
  let config = null;
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
    },
    clock: () => Date.parse("2026-12-20T12:00:00Z"),
    logger: () => {},
    seams: {
      store: {
        ready: async () => true,
        read: async () => ({ rows: [] }),
        transaction: async () => ({ rows: [] }),
        close: async () => {},
      },
      createContentServices: (given) => {
        config = given;
        return createContentServices(given);
      },
    },
  });
  await composed.close();
  assert.ok(config, "the composition builds the content services");
  assert.equal(typeof config.convertService?.convert, "function");
  // No reader table and no picture step of its own: the import uses the real ones.
  assert.equal(config.importExtractors, undefined);
  assert.equal(config.storeImportedPictures, undefined);
  // This configuration has no convert service, so its convert is the setup refusal.
  await assert.rejects(
    config.convertService.convert({
      fileName: "brand-guide.pdf",
      mediaType: "application/pdf",
      bytes: PDF,
    }),
    (e) => e instanceof ConvertError && e.code === "convert-unavailable",
  );
  // The default table reads both file formats.
  assert.equal(typeof IMPORT_EXTRACTORS.pptx, "function");
  assert.equal(typeof IMPORT_EXTRACTORS.pdf, "function");
});
