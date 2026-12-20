// DG-628: a design system as CSS variables, W3C design tokens JSON and a brand pack
// (server/managed/design-export.mjs): the writers' exact output for one fixture system, the
// tokens round trip through the DG-609 importer's tokens-json extractor, the brand pack read
// back as a zip with its size bound, and the export route's formats, headers and refusals.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BRAND_PACK_MANIFEST,
  BrandPackTooLargeError,
  brandPackOf,
  designCssOf,
  designTokensOf,
  DESIGN_EXPORT_FILES,
  DESIGN_EXPORT_FORMATS,
  MAX_BRAND_PACK_BYTES,
  parseDesignTokens,
} from "../../server/managed/design-export.mjs";
import { designMdData, designMdOf } from "../../server/managed/design-md.mjs";
import {
  extractImport,
  IMPORT_EXTRACTORS,
  IMPORT_FORMATS,
  importFile,
} from "../../server/managed/design-import.mjs";
import { DesignImportError } from "../../server/managed/design-import-common.mjs";
import { openPackage } from "../../server/managed/ooxml-package.mjs";
import {
  designExportError,
  personalAdapter,
  personalRoutes,
} from "../../server/managed/routes/personal.mjs";
import { COOKIE_NAMES } from "../../server/managed/routes/transport.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const FONT = "a".repeat(64);
const LIGHT_LOGO = "b".repeat(64);
const DARK_LOGO = "c".repeat(64);
const WAVES = "d".repeat(64);
const MISSING = "e".repeat(64);
const fontUrl = (hash) => `/api/v1/theme-fonts?font=sha256:${hash}`;
const imageUrl = (hash) => `/api/v1/theme-artwork?image=sha256:${hash}`;

/** A `DesignSystem` body (design-systems.mjs `systemDetail`) with the parts the exports read. */
const tide = () => ({
  id: "22222222-2222-4222-8222-222222222222",
  name: "tide",
  label: "Tide",
  description: "Sea blues for the tide teams.",
  version: "2.0.0",
  colours: {
    families: [
      {
        id: "surfaces",
        groups: [
          {
            id: "surfaces",
            rows: [
              {
                role: "surface",
                label: "Surface",
                light: { hex: "#FFFFFF" },
                dark: { hex: "#0B1D2A" },
              },
              {
                role: "brand.accent",
                label: "Accent",
                light: { hex: "#1A6FB0" },
                dark: { hex: "#5AA9E6" },
              },
              { role: "ink", label: "Ink", light: { hex: "#102030" } },
            ],
          },
        ],
      },
    ],
  },
  type: {
    families: [
      {
        role: "display",
        label: "Headings",
        family: "Tide Sans",
        weights: [{ weight: 700, style: "normal" }],
        embedded: true,
        system: false,
        licence: "SIL Open Font License 1.1",
        downloads: [{ weight: 700, style: "normal", url: fontUrl(FONT) }],
      },
      {
        role: "body",
        label: "Text",
        family: "system-ui",
        weights: [{ weight: 400, style: "normal" }],
        embedded: false,
        system: true,
        licence: null,
      },
    ],
    scale: [
      {
        id: "title",
        label: "Title",
        surface: "slides",
        size: 40,
        leading: 48,
        unit: "px",
        weight: 700,
        family: "Tide Sans",
      },
      {
        id: "body",
        label: "Body",
        surface: "documents",
        size: 10.5,
        leading: null,
        unit: "pt",
        weight: null,
        family: null,
      },
    ],
  },
  logos: {
    light: {
      id: "logo-main",
      label: "Main logo",
      format: "svg",
      download: { url: imageUrl(LIGHT_LOGO), filename: "logo-main.svg" },
    },
    dark: {
      id: "logo-white",
      label: "White logo",
      format: "png",
      download: { url: imageUrl(DARK_LOGO), filename: "logo-white.png" },
    },
    others: [
      // A picture the store no longer holds: named in notCarried, never a broken file.
      {
        id: "logo-mark",
        label: "Mark",
        format: "svg",
        download: { url: imageUrl(MISSING), filename: "logo-mark.svg" },
      },
    ],
  },
  artwork: {
    total: 2,
    kinds: [
      {
        kind: "pattern",
        label: "Patterns",
        count: 2,
        pieces: [
          {
            id: "waves",
            label: "Waves",
            kind: "pattern",
            format: "svg",
            download: { url: imageUrl(WAVES), filename: "waves.svg" },
          },
          // No picture at all: not carried, with its reason.
          { id: "grid", label: "Grid", kind: "pattern", format: "webp" },
        ],
      },
    ],
  },
});

const held = () => ({
  fonts: new Map([
    [FONT, { mediaType: "font/woff2", bytes: Buffer.from("wOF2 tide sans") }],
  ]),
  pictures: new Map([
    [
      LIGHT_LOGO,
      { mediaType: "image/svg+xml", bytes: Buffer.from("<svg>light</svg>") },
    ],
    [DARK_LOGO, { mediaType: "image/png", bytes: Buffer.from("PNG dark") }],
    [
      WAVES,
      { mediaType: "image/svg+xml", bytes: Buffer.from("<svg>waves</svg>") },
    ],
  ]),
});

const EXPECTED_CSS = [
  "/* Tide (version 2.0.0): the CSS variables of an Atlas design system. */",
  '/* Light values on :root; dark values under prefers-color-scheme: dark and [data-theme="dark"]. */',
  "",
  ":root {",
  "  /* Colours */",
  "  --color-surface: #ffffff;",
  "  --color-brand-accent: #1a6fb0;",
  "  --color-ink: #102030;",
  "  /* Type families */",
  '  --font-headings: "Tide Sans";',
  "  --font-text: system-ui;",
  "  /* Type scale */",
  "  --type-slides-title-size: 40px;",
  "  --type-slides-title-leading: 48px;",
  "  --type-slides-title-weight: 700;",
  "  --type-documents-body-size: 10.5pt;",
  "}",
  "",
  "@media (prefers-color-scheme: dark) {",
  '  :root:not([data-theme="light"]) {',
  "    --color-surface: #0b1d2a;",
  "    --color-brand-accent: #5aa9e6;",
  "  }",
  "}",
  "",
  ':root[data-theme="dark"] {',
  "  --color-surface: #0b1d2a;",
  "  --color-brand-accent: #5aa9e6;",
  "}",
  "",
].join("\n");

const colourToken = (role, label, hex, components) => ({
  $value: { colorSpace: "srgb", components, hex },
  $description: label,
  $extensions: { atlas: { role } },
});
const EXPECTED_TOKENS = {
  $description:
    "Tide (version 2.0.0): the design tokens of an Atlas design system, light and dark colours as the groups color.light and color.dark.",
  $extensions: {
    atlas: {
      name: "Tide",
      packageName: "tide",
      version: "2.0.0",
      description: "Sea blues for the tide teams.",
    },
  },
  color: {
    $type: "color",
    light: {
      surface: colourToken("surface", "Surface", "#ffffff", [1, 1, 1]),
      brand: {
        accent: colourToken(
          "brand.accent",
          "Accent",
          "#1a6fb0",
          [0.102, 0.4353, 0.6902],
        ),
      },
      ink: colourToken("ink", "Ink", "#102030", [0.0627, 0.1255, 0.1882]),
    },
    dark: {
      surface: colourToken(
        "surface",
        "Surface",
        "#0b1d2a",
        [0.0431, 0.1137, 0.1647],
      ),
      brand: {
        accent: colourToken(
          "brand.accent",
          "Accent",
          "#5aa9e6",
          [0.3529, 0.6627, 0.902],
        ),
      },
    },
  },
  font: {
    family: {
      headings: {
        $type: "fontFamily",
        $value: "Tide Sans",
        $extensions: {
          atlas: {
            use: "Headings",
            weights: [{ weight: 700, style: "normal" }],
            embedding: "embedded",
            licence: "SIL Open Font License 1.1",
          },
        },
      },
      text: {
        $type: "fontFamily",
        $value: "system-ui",
        $extensions: {
          atlas: {
            use: "Text",
            weights: [{ weight: 400, style: "normal" }],
            embedding: "system",
            licence: null,
          },
        },
      },
    },
  },
  type: {
    slides: {
      title: {
        $extensions: { atlas: { label: "Title", surface: "slides" } },
        size: { $type: "dimension", $value: { value: 40, unit: "px" } },
        leading: { $type: "dimension", $value: { value: 48, unit: "px" } },
        weight: { $type: "fontWeight", $value: 700 },
        family: { $type: "fontFamily", $value: "Tide Sans" },
      },
    },
    documents: {
      body: {
        $extensions: { atlas: { label: "Body", surface: "documents" } },
        // A document's pt step as px (x 4/3), the pt value kept for the round trip.
        size: {
          $type: "dimension",
          $value: { value: 14, unit: "px" },
          $extensions: { atlas: { value: 10.5, unit: "pt" } },
        },
      },
    },
  },
};

test("the export constants name four formats, each with its file and media type", () => {
  assert.deepEqual(DESIGN_EXPORT_FORMATS, [
    "design-md",
    "css",
    "tokens-json",
    "brand-pack",
  ]);
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(DESIGN_EXPORT_FILES).map(([format, file]) => [
        format,
        [file.filename, file.mediaType],
      ]),
    ),
    {
      "design-md": ["DESIGN.md", "text/markdown; charset=utf-8"],
      css: ["design-system.css", "text/css; charset=utf-8"],
      "tokens-json": ["design.tokens.json", "application/json; charset=utf-8"],
      "brand-pack": ["brand-pack.zip", "application/zip"],
    },
  );
  assert.equal(MAX_BRAND_PACK_BYTES, 32 * 1024 * 1024);
  assert.ok(IMPORT_FORMATS.includes("tokens-json"));
});

test("the CSS variables are the fixture: every colour role in light and dark, the fonts and the scale", () => {
  assert.equal(designCssOf(tide()), EXPECTED_CSS);
  assert.equal(designCssOf(tide()), designCssOf(tide()));
});

test("CSS text from authored values cannot leave its value or its comment", () => {
  const system = tide();
  system.label = "Tide */ body { color: red } /*";
  system.type.families[0].family = 'Evil"; } body { x: "';
  const css = designCssOf(system);
  assert.ok(!css.includes("*/ body"));
  assert.match(css, /--font-headings: "Evil\\"; } body { x: \\"";/);
  // The authored comment text is one comment: its closing run is broken up.
  assert.ok(css.startsWith("/* Tide * / body { color: red } /* (version"));
});

test("the design tokens JSON is the fixture, in the W3C format with modes as groups", () => {
  const text = designTokensOf(tide());
  assert.ok(text.endsWith("}\n"));
  assert.deepEqual(JSON.parse(text), EXPECTED_TOKENS);
  assert.equal(text, designTokensOf(tide()));
});

test("tokens round trip: the tokens-json extractor reads the export back to the same roles, families and sizes", async () => {
  const data = designMdData(tide());
  const text = designTokensOf(tide());
  const extracted = await IMPORT_EXTRACTORS["tokens-json"](text);
  assert.deepEqual(extracted.checks, []);
  assert.deepEqual(extracted.problems, []);
  assert.deepEqual(extracted.data.colours, data.colours);
  assert.deepEqual(extracted.data.type, data.type);
  assert.deepEqual(extracted.data.scale, data.scale);
  assert.equal(extracted.data.name, data.name);
  assert.equal(extracted.data.packageName, data.packageName);
  assert.equal(extracted.data.version, data.version);
  assert.equal(extracted.data.description, data.description);
  // Through the importer's own entry, as the import service calls it.
  const viaTable = await extractImport({ format: "tokens-json", text });
  assert.deepEqual(viaTable.data.colours, data.colours);
  assert.deepEqual(viaTable.checks, []);
  // Malformed JSON through the same entry: 422 validation-failed, nothing read.
  await assert.rejects(
    extractImport({ format: "tokens-json", text: "{broken" }),
    (e) =>
      e.code === "invalid-upload" &&
      e.upload.status === 422 &&
      e.upload.code === "validation-failed",
  );
  // The import request takes the text as design-md does, never base64.
  assert.equal(importFile({ format: "tokens-json", text }), text);
  assert.throws(
    () => importFile({ format: "tokens-json", file: "AAAA" }),
    (e) => e instanceof StoreError && e.code === "invalid-input",
  );
});

test("a hand-written tokens file: hex strings, string dimensions, a nested mode, unread tokens as problems", () => {
  const parsed = parseDesignTokens(
    `\uFEFF${JSON.stringify({
      colors: {
        $type: "color",
        brand: { primary: { light: { $value: "#ABC" } } },
        odd: { $value: "rebeccapurple" },
      },
      type: {
        slides: {
          heading: {
            size: { $type: "dimension", $value: "32px" },
            weight: { $type: "fontWeight", $value: 600 },
          },
          empty: { weight: { $type: "fontWeight", $value: 400 } },
        },
      },
    })}`,
  );
  assert.deepEqual(parsed.colours, [
    {
      role: "brand.primary",
      label: "brand.primary",
      light: "#aabbcc",
      dark: null,
    },
  ]);
  assert.deepEqual(parsed.scale, [
    {
      label: "Heading",
      surface: "slides",
      size: 32,
      leading: null,
      unit: "px",
      weight: 600,
      family: null,
    },
  ]);
  assert.equal(parsed.problems.length, 2);
  assert.match(parsed.problems[0].message, /colors\.odd/);
});

test("text that is not JSON, or whose top is not a group, is the importer's refusal", async () => {
  for (const [source, reason] of [
    ["{not json", "not-json"],
    ["", "not-json"],
    ["[1, 2]", "not-a-token-group"],
    ["42", "not-a-token-group"],
  ]) {
    assert.throws(
      () => parseDesignTokens(source),
      (e) =>
        e instanceof DesignImportError &&
        e.reason === reason &&
        e.status === 422 &&
        e.code === "validation-failed",
    );
    await assert.rejects(
      async () => IMPORT_EXTRACTORS["tokens-json"](source),
      (e) => e instanceof DesignImportError && e.reason === reason,
    );
  }
});

test("a deep or wide tokens file is read as far as its bounds and never throws", () => {
  let deep = { $value: "#000000", $type: "color" };
  for (let i = 0; i < 40; i += 1) deep = { [`g${i}`]: deep };
  const parsed = parseDesignTokens(JSON.stringify({ color: deep }));
  assert.deepEqual(parsed.colours, []);
  assert.ok(parsed.problems.some((p) => /deeper than/.test(p.message)));
  const wide = Object.fromEntries(
    Array.from({ length: 25_000 }, (_, i) => [`k${i}`, {}]),
  );
  const parsedWide = parseDesignTokens(JSON.stringify(wide));
  assert.ok(parsedWide.problems.some((p) => /more than/.test(p.message)));
});

test("the brand pack reads back as a zip: every file, DESIGN.md as designMdOf, the manifest", () => {
  const pack = brandPackOf(tide(), held());
  const pkg = openPackage(pack.archive);
  assert.deepEqual([...pkg.names].sort(), [
    "DESIGN.md",
    "artwork/waves.svg",
    BRAND_PACK_MANIFEST,
    "design-system.css",
    "design.tokens.json",
    "fonts/tide-sans-700.woff2",
    "logos/dark-logo-white.png",
    "logos/light-logo-main.svg",
  ]);
  assert.equal(pkg.text("DESIGN.md"), designMdOf(tide()));
  assert.equal(pkg.text("design-system.css"), designCssOf(tide()));
  assert.equal(pkg.text("design.tokens.json"), designTokensOf(tide()));
  assert.equal(
    pkg.read("fonts/tide-sans-700.woff2").toString(),
    "wOF2 tide sans",
  );
  assert.equal(pkg.read("artwork/waves.svg").toString(), "<svg>waves</svg>");
  const manifest = JSON.parse(pkg.text(BRAND_PACK_MANIFEST));
  assert.equal(manifest.format, "atlas-brand-pack");
  assert.equal(manifest.formatVersion, 1);
  assert.equal(manifest.name, "Tide");
  assert.equal(manifest.packageName, "tide");
  assert.equal(manifest.version, "2.0.0");
  // The manifest lists every other file with its size; the answer lists the manifest last.
  assert.deepEqual(
    manifest.files.map((f) => [f.path, f.bytes]),
    pack.files.slice(0, -1).map((f) => [f.path, f.bytes]),
  );
  assert.equal(pack.files.at(-1).path, BRAND_PACK_MANIFEST);
  for (const file of pack.files)
    assert.equal(file.bytes, pkg.read(file.path).length, file.path);
  const left = manifest.notCarried.map((n) => `${n.kind}:${n.name}`).sort();
  assert.deepEqual(left, ["artwork:Grid", "font:system-ui", "logo:Mark"]);
  assert.deepEqual(manifest.notCarried, pack.notCarried);
  assert.ok(manifest.notCarried.every((n) => n.reason.length > 0));
  // Deterministic: the same read gives the same bytes.
  assert.ok(brandPackOf(tide(), held()).archive.equals(pack.archive));
});

test("a brand pack past its bound is refused whole, never cut", () => {
  const whole = brandPackOf(tide(), held()).archive.length;
  for (const limit of [64, whole - 1]) {
    assert.throws(
      () => brandPackOf(tide(), held(), { limit }),
      (e) =>
        e instanceof BrandPackTooLargeError &&
        e.name === "BrandPackTooLargeError" &&
        e.limit === limit,
    );
  }
  assert.equal(
    brandPackOf(tide(), held(), { limit: whole }).archive.length,
    whole,
  );
  const mapped = designExportError(new BrandPackTooLargeError(64));
  assert.equal(mapped.status, 413);
  assert.equal(mapped.code, "request-too-large");
  // Every other failure maps as a domain read's.
  assert.equal(designExportError(new StoreError("not-found")).status, 404);
});

// The export route, through its handler with a stand-in read service.
const ACTOR = { id: "reader", tenantId: "T" };
function exportRoute(designSystemExport) {
  const calls = [];
  const personal = personalAdapter({
    folderServices: {
      async ensurePersonalArea() {},
      async ensurePublicArea() {},
    },
    readServices: {
      async personal() {},
      async shared() {},
      async public() {},
      async designSystemExport(input) {
        calls.push(input);
        return designSystemExport(input);
      },
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
  });
  const route = personalRoutes.find((r) => r.name === "design-system-export");
  const call = async (system, query) => {
    const sent = { headers: {}, body: null };
    const res = {
      setHeader(name, value) {
        sent.headers[name] = value;
      },
      writeHead(status, headers) {
        sent.status = status;
        Object.assign(sent.headers, headers);
      },
      end(body) {
        sent.body = body ?? null;
      },
    };
    const req = {
      method: "GET",
      url: `/api/v1/design-systems/${system}/export${query}`,
      headersDistinct: { cookie: [`${COOKIE_NAMES.session}=session-token`] },
    };
    await route.handler({
      req,
      res,
      params: { system },
      dependencies: {
        identity: { authenticate: async () => ACTOR },
        personal,
      },
    });
    return sent;
  };
  return { call, calls };
}
const answerFor = ({ format }) =>
  format === "brand-pack"
    ? brandPackOf(tide(), held())
    : {
        name: "Tide",
        version: "2.0.0",
        text:
          format === "css"
            ? designCssOf(tide())
            : format === "tokens-json"
              ? designTokensOf(tide())
              : designMdOf(tide()),
      };

test("the export route answers each format with its type, file name and the same security headers", async () => {
  const { call, calls } = exportRoute(answerFor);
  for (const format of DESIGN_EXPORT_FORMATS) {
    const sent = await call("base", `?format=${format}`);
    const { filename, mediaType } = DESIGN_EXPORT_FILES[format];
    assert.equal(sent.status, 200, format);
    assert.equal(sent.headers["Content-Type"], mediaType);
    assert.equal(
      sent.headers["Content-Disposition"],
      `attachment; filename="${filename}"; filename*=UTF-8''${filename}`,
    );
    assert.equal(sent.headers["X-Content-Type-Options"], "nosniff");
    assert.equal(
      sent.headers["Content-Security-Policy"],
      "default-src 'none'; sandbox",
    );
    assert.equal(sent.headers["Cross-Origin-Resource-Policy"], "same-origin");
    assert.equal(sent.headers["Cache-Control"], "no-store");
    assert.equal(sent.headers["Content-Length"], String(sent.body.length));
  }
  // base is allowed, and every format reads through the one read with its format.
  assert.deepEqual(
    calls.map((c) => [c.system, c.format]),
    DESIGN_EXPORT_FORMATS.map((f) => ["base", f]),
  );
  const pack = await call("base", "?format=brand-pack");
  assert.deepEqual(
    [...openPackage(pack.body).names].sort(),
    [...brandPackOf(tide(), held()).files.map((f) => f.path)].sort(),
  );
  const css = await call("22222222-2222-4222-8222-222222222222", "?format=css");
  assert.equal(css.body.toString("utf8"), EXPECTED_CSS);
});

test("the export route refuses an unknown or missing format with 400 naming the four, before any read", async () => {
  const { call, calls } = exportRoute(answerFor);
  for (const query of ["?format=pdf", "", "?format=CSS"]) {
    await assert.rejects(call("base", query), (e) => {
      assert.equal(e.status, 400);
      assert.equal(e.code, "invalid-request");
      if (query !== "")
        for (const format of DESIGN_EXPORT_FORMATS)
          assert.ok(e.message.includes(format), e.message);
      return true;
    });
  }
  await assert.rejects(call("not-a-system", "?format=css"), { status: 400 });
  assert.equal(calls.length, 0);
});

test("the export route: an unreadable system is 404, a pack past its bound 413", async () => {
  const unreadable = exportRoute(() => {
    throw new StoreError("not-found");
  });
  for (const format of DESIGN_EXPORT_FORMATS)
    await assert.rejects(
      unreadable.call(
        "33333333-3333-4333-8333-333333333333",
        `?format=${format}`,
      ),
      { status: 404, code: "not-found" },
    );
  const tooLarge = exportRoute(() => {
    throw new BrandPackTooLargeError(MAX_BRAND_PACK_BYTES);
  });
  await assert.rejects(tooLarge.call("base", "?format=brand-pack"), {
    status: 413,
    code: "request-too-large",
  });
});
