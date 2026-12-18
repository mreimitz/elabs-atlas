import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkFontBytes,
  MAX_THEME_FONT_BYTES,
  sniffFontType,
} from "../../src/spec/theme-font-rules.mjs";
import {
  readTypeface,
  setTypeface,
  typefaceWithFile,
} from "../../src/spec/typeface-splice.mjs";
import {
  SHIPPED_BASE,
  usableTypefaces,
  withUsableTypefaces,
} from "../../src/spec/theme-resolution.mjs";
import { newThemeText, parseTheme } from "../../server/managed/theme.mjs";
import {
  checkThemeFont,
  namedTypefaces,
  themeFontDiagnostics,
  themeFontHashes,
} from "../../server/managed/theme-font-services.mjs";
import { typefaceList } from "../../server/managed/mcp/design-area-tools.mjs";
import {
  fontData,
  otfFont,
  ttfFont,
  woff2Font,
} from "./helpers/theme-fonts.mjs";

// DG-549 part 1: the font files a theme's typefaces name. The checks of an uploaded file, the
// theme schema of `typefaces` (source and licence optional, owner decision 2026-12-18), the save
// warnings, the base-font fallback and the span-scoped `typefaces` edit.

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const theme = (extra = "") =>
  newThemeText({ name: "acme", label: "Acme" }) + extra;

test("a font file is told by its own first bytes, and a cut or foreign file is refused", () => {
  assert.equal(sniffFontType(woff2Font()), "font/woff2");
  assert.equal(sniffFontType(ttfFont()), "font/ttf");
  assert.equal(sniffFontType(otfFont()), "font/otf");
  assert.equal(sniffFontType(Buffer.from("\x89PNG\r\n\x1a\n")), null);
  assert.equal(sniffFontType(Buffer.from("ab")), null);
  for (const font of [woff2Font(), ttfFont(), otfFont()])
    assert.equal(checkFontBytes(font).problem, undefined);
  assert.match(checkFontBytes(new Uint8Array(0)).problem, /empty/);
  assert.match(
    checkFontBytes(Buffer.from("<svg></svg>")).problem,
    /not a font/,
  );
  assert.match(
    checkFontBytes(woff2Font().subarray(0, 40)).problem,
    /WOFF2 file is cut short/,
  );
  assert.match(
    checkFontBytes(ttfFont().subarray(0, 20)).problem,
    /table directory runs past the end/,
  );
  const noTables = Buffer.from(ttfFont());
  noTables.writeUInt16BE(0, 4);
  assert.match(checkFontBytes(noTables).problem, /no usable number of tables/);
});

test("an upload takes base64 or a data URL or raw bytes, and answers 400, 413 and 422 in its own words", () => {
  const woff2 = woff2Font("upload");
  assert.equal(
    checkThemeFont({ data: woff2.toString("base64") }).mediaType,
    "font/woff2",
  );
  const fromUrl = checkThemeFont({ data: fontData(ttfFont(), "font/ttf") });
  assert.equal(fromUrl.mediaType, "font/ttf");
  assert.deepEqual(Buffer.from(fromUrl.bytes), ttfFont());
  assert.equal(checkThemeFont({ bytes: otfFont() }).mediaType, "font/otf");
  const status = (body) => {
    try {
      checkThemeFont(body);
    } catch (error) {
      return error.upload?.status;
    }
    return "accepted";
  };
  assert.equal(status(null), 400);
  assert.equal(status({ data: "not base64!" }), 400);
  assert.equal(status({ data: "AAAA", name: "x.woff2" }), 400);
  assert.equal(status({ data: 42 }), 400);
  assert.equal(
    status({ data: "A".repeat(Math.ceil((MAX_THEME_FONT_BYTES * 4) / 3) + 8) }),
    413,
  );
  assert.equal(
    status({ bytes: new Uint8Array(MAX_THEME_FONT_BYTES + 1) }),
    413,
  );
  assert.equal(
    status({ data: Buffer.from("plain text").toString("base64") }),
    422,
  );
  assert.equal(status({ bytes: woff2.subarray(0, 30) }), 422);
});

test("a theme's typefaces validate with or without source and licence", () => {
  const bare = parseTheme(
    theme(
      `fonts:\n  body: Acme Sans\ntypefaces:\n  Acme Sans:\n    files:\n      - file: sha256:${A}\n        weight: 400\n        style: normal\n`,
    ),
  );
  assert.deepEqual(bare.diagnostics, []);
  assert.equal(bare.manifest.typefaces["Acme Sans"].files[0].weight, 400);
  const noted = parseTheme(
    theme(
      `typefaces:\n  Acme Sans:\n    source: https://fonts.example/acme\n    licence: SIL Open Font License 1.1\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n      - { file: sha256:${B}, weight: 700, style: italic }\n`,
    ),
  );
  assert.deepEqual(noted.diagnostics, []);
  const plainLicence = parseTheme(
    theme(
      `typefaces:\n  Acme Sans:\n    licence: Bought by the brand team, all rights\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n`,
    ),
  );
  assert.deepEqual(
    plainLicence.diagnostics,
    [],
    "a licence need not be a link",
  );
  const retired = parseTheme(theme("typefaces:\n  Acme Sans: null\n"));
  assert.deepEqual(retired.diagnostics, []);
});

test("a theme refuses a typeface that names no file, a bad file, a second file of one weight and style", () => {
  const refused = (extra) => parseTheme(theme(extra)).diagnostics;
  assert.ok(refused("typefaces:\n  Acme Sans:\n    source: x\n").length);
  assert.ok(
    refused(
      "typefaces:\n  Acme Sans:\n    files:\n      - { file: sha256:ABC, weight: 400, style: normal }\n",
    ).length,
  );
  assert.ok(
    refused(
      `typefaces:\n  Acme Sans:\n    files:\n      - { file: sha256:${A}, weight: 450, style: normal }\n`,
    ).length,
  );
  assert.ok(
    refused(
      `typefaces:\n  "Acme/Sans":\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n`,
    ).length,
  );
  assert.ok(
    refused(
      `typefaces:\n  Acme Sans:\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n    colour: red\n`,
    ).length,
  );
  const twice = refused(
    `typefaces:\n  Acme Sans:\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n      - { file: sha256:${B}, weight: 400, style: normal }\n`,
  );
  assert.equal(twice.length, 1);
  assert.equal(twice[0].keyword, "uniqueItems");
  assert.equal(twice[0].path, "/typefaces/Acme Sans/files/1");
  assert.match(twice[0].message, /one file per weight and style/);
});

/** A transaction whose font store holds `fonts`: hash to bytes. */
const fakeTx = (fonts) => ({
  themeFonts: {
    async known({ hashes }) {
      return new Map(
        hashes
          .filter((hash) => fonts.has(hash))
          .map((hash) => {
            const bytes = fonts.get(hash);
            return [
              hash,
              {
                mediaType: sniffFontType(bytes),
                byteLength: bytes.length,
                head: new Uint8Array(bytes.subarray(0, 64)),
              },
            ];
          }),
      );
    },
  },
});

test("a save warns font-unknown and font-broken, and never about a missing source or licence", async () => {
  const broken = Buffer.from(woff2Font("broken"));
  broken.writeUInt32BE(9999, 8);
  const tx = fakeTx(
    new Map([
      [A, woff2Font("held")],
      [B, broken],
    ]),
  );
  const text = theme(
    `typefaces:\n  Acme Sans:\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n      - { file: sha256:${B}, weight: 700, style: normal }\n  Acme Serif:\n    files:\n      - { file: sha256:${C}, weight: 400, style: italic }\n  Gone: null\n`,
  );
  assert.deepEqual(themeFontHashes(text).sort(), [A, B, C]);
  assert.deepEqual(
    namedTypefaces({ typefaces: { Gone: null, X: { files: "no" } } }),
    [{ family: "X", files: [] }],
  );
  const found = await themeFontDiagnostics(tx, { tenantId: "t", text });
  assert.deepEqual(
    found.map((d) => [d.code, d.severity]),
    [
      ["font-broken", "warning"],
      ["font-unknown", "warning"],
    ],
  );
  assert.match(found[0].message, /typefaces\.Acme Sans \(weight 700, normal\)/);
  assert.match(found[1].message, new RegExp(`sha256:${C}`));
  assert.match(found[1].message, /drawn with the base font/);
  const whole = theme(
    `typefaces:\n  Acme Sans:\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n`,
  );
  assert.deepEqual(
    await themeFontDiagnostics(tx, { tenantId: "t", text: whole }),
    [],
  );
  assert.deepEqual(
    await themeFontDiagnostics(tx, { tenantId: "t", text: theme() }),
    [],
  );
  assert.deepEqual(
    await themeFontDiagnostics(tx, { tenantId: "t", text: "a: [" }),
    [],
  );
  await assert.rejects(
    themeFontDiagnostics({}, { tenantId: "t", text: whole }),
    { code: "unavailable" },
  );
});

test("a family with no usable file falls back to the base font; a usable one keeps only its usable files", () => {
  const effective = {
    fonts: { display: "Acme Serif", body: "Acme Sans", mono: "JetBrains Mono" },
    typefaces: {
      "Acme Sans": {
        licence: "OFL",
        files: [
          { file: `sha256:${A}`, weight: 400, style: "normal" },
          { file: `sha256:${B}`, weight: 700, style: "normal" },
        ],
      },
      "Acme Serif": {
        files: [{ file: `sha256:${C}`, weight: 400, style: "normal" }],
      },
      Gone: null,
    },
  };
  const usable = new Set([A]);
  const out = usableTypefaces(effective, usable);
  assert.deepEqual(Object.keys(out.typefaces), ["Acme Sans"]);
  assert.deepEqual(out.typefaces["Acme Sans"], {
    licence: "OFL",
    files: [{ file: `sha256:${A}`, weight: 400, style: "normal" }],
  });
  assert.deepEqual(out.fallbacks, [{ role: "display", family: "Acme Serif" }]);
  const role = SHIPPED_BASE.defaults.fonts.display;
  const baseDisplay =
    SHIPPED_BASE.atlas.light?.[role] ?? SHIPPED_BASE.tokens.light?.[role];
  assert.equal(out.fonts.display, baseDisplay);
  assert.equal(out.fonts.body, "Acme Sans");
  assert.equal(
    out.fonts.mono,
    "JetBrains Mono",
    "a family with no typeface stays",
  );
  assert.equal(
    effective.typefaces["Acme Sans"].files.length,
    2,
    "the effective theme is not changed",
  );
  const drawn = withUsableTypefaces(effective, [A]);
  assert.deepEqual(drawn.typefaces, out.typefaces);
  assert.deepEqual(drawn.fonts, out.fonts);
  const none = { fonts: { body: "Inter" } };
  assert.equal(withUsableTypefaces(none, new Set()), none);
});

test("setTypeface adds a family with no source or licence, a second weight, and retires it, touching nothing else", () => {
  const start = `# brand theme\n${theme("fonts:\n  body: Acme Sans # the body\n")}`;
  const first = typefaceWithFile(undefined, {
    file: `sha256:${A}`,
    weight: 400,
    style: "normal",
  });
  assert.deepEqual(first, {
    files: [{ file: `sha256:${A}`, weight: 400, style: "normal" }],
  });
  const added = setTypeface(start, {
    family: "Acme Sans",
    value: first,
    read: undefined,
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.ok(added.text.startsWith("# brand theme\n"));
  assert.ok(added.text.includes("body: Acme Sans # the body"));
  assert.deepEqual(parseTheme(added.text).diagnostics, []);
  assert.deepEqual(readTypeface(added.text, "Acme Sans"), {
    ok: true,
    value: first,
  });

  const second = typefaceWithFile(first, {
    file: `sha256:${B}`,
    weight: 700,
    style: "italic",
    licence: "SIL Open Font License 1.1",
  });
  const more = setTypeface(added.text, {
    family: "Acme Sans",
    value: second,
    read: first,
  });
  assert.equal(more.ok, true, JSON.stringify(more));
  assert.deepEqual(parseTheme(more.text).diagnostics, []);
  assert.equal(
    parseTheme(more.text).manifest.typefaces["Acme Sans"].licence,
    "SIL Open Font License 1.1",
  );
  assert.equal(
    parseTheme(more.text).manifest.typefaces["Acme Sans"].files.length,
    2,
  );
  const swapped = typefaceWithFile(second, {
    file: `sha256:${C}`,
    weight: 700,
    style: "italic",
  });
  assert.deepEqual(
    swapped.files.map((f) => f.file),
    [`sha256:${A}`, `sha256:${C}`],
  );
  assert.equal(swapped.licence, "SIL Open Font License 1.1");

  const stale = setTypeface(more.text, {
    family: "Acme Sans",
    value: null,
    read: first,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, "changed");

  const retired = setTypeface(more.text, {
    family: "Acme Sans",
    value: null,
    read: second,
  });
  assert.equal(retired.ok, true);
  assert.deepEqual(parseTheme(retired.text).diagnostics, []);
  assert.equal(parseTheme(retired.text).manifest.typefaces["Acme Sans"], null);
  assert.ok(retired.text.includes("body: Acme Sans # the body"));
});

test("setTypeface refuses a bad family, a bad value, a missing read, and keeps a flow mapping and CRLF", () => {
  const start = theme();
  const value = {
    files: [{ file: `sha256:${A}`, weight: 400, style: "normal" }],
  };
  assert.equal(
    setTypeface(start, { family: "Acme/Sans", value, read: undefined }).reason,
    "invalid",
  );
  assert.equal(
    setTypeface(start, { family: "Acme Sans", value }).reason,
    "invalid",
  );
  for (const bad of [
    { files: [] },
    { files: [{ file: "sha256:abc", weight: 400, style: "normal" }] },
    { files: [{ file: `sha256:${A}`, weight: 450, style: "normal" }] },
    { files: [{ file: `sha256:${A}`, weight: 400, style: "oblique" }] },
    { source: "", files: value.files },
    {
      files: [
        { file: `sha256:${A}`, weight: 400, style: "normal" },
        { file: `sha256:${B}`, weight: 400, style: "normal" },
      ],
    },
  ])
    assert.equal(
      setTypeface(start, { family: "Acme Sans", value: bad, read: undefined })
        .reason,
      "invalid",
      JSON.stringify(bad),
    );

  const flow = theme(
    `typefaces: { Acme Sans: { files: [{ file: sha256:${B}, weight: 700, style: normal }] } }\n`,
  );
  const inFlow = setTypeface(flow, {
    family: "Acme Mono",
    value: { source: "https://fonts.example/mono", files: value.files },
    read: undefined,
  });
  assert.equal(inFlow.ok, true, JSON.stringify(inFlow));
  assert.deepEqual(parseTheme(inFlow.text).diagnostics, []);
  assert.equal(
    parseTheme(inFlow.text).manifest.typefaces["Acme Mono"].source,
    "https://fonts.example/mono",
  );

  const crlf = start.replace(/\n/g, "\r\n");
  const added = setTypeface(crlf, {
    family: "Acme Sans",
    value,
    read: undefined,
  });
  assert.equal(added.ok, true);
  assert.equal(added.text.replace(/\r\n/g, "").includes("\n"), false);
});

test("typefaceList lists the families in text order, with source and licence only when written", () => {
  const text = theme(
    `typefaces:\n  Acme Sans:\n    licence: OFL\n    files:\n      - { file: sha256:${A}, weight: 400, style: normal }\n  Gone: null\n`,
  );
  assert.deepEqual(typefaceList(text), {
    sourceOnly: false,
    typefaces: [
      {
        family: "Acme Sans",
        retired: false,
        licence: "OFL",
        files: [{ file: `sha256:${A}`, weight: 400, style: "normal" }],
      },
      { family: "Gone", retired: true, files: [] },
    ],
  });
  assert.deepEqual(typefaceList(theme()), { typefaces: [], sourceOnly: false });
  assert.deepEqual(typefaceList(theme("typefaces: [1]\n")), {
    typefaces: [],
    sourceOnly: true,
  });
  assert.deepEqual(typefaceList("a: ["), {
    typefaces: null,
    sourceOnly: false,
  });
});
