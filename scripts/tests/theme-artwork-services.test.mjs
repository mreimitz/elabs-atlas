/**
 * DG-328: the theme artwork services' pure parts: the upload body and picture checks, the save
 * diagnostics over a fake store, and the route adapter and image headers. The stored rows,
 * permissions and routes run against PostgreSQL in
 * scripts/integration/hosted-theme-artwork.test.mjs.
 */
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import {
  checkThemeArtwork,
  themeArtworkDiagnostics,
} from "../../server/managed/theme-artwork-services.mjs";
import {
  THEME_ARTWORK_HEADERS,
  themeArtworkAdapter,
  themeArtworkRoutes,
} from "../../server/managed/routes/theme-artwork.mjs";
import { projectDiagnostic } from "../../server/managed/projections.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { validateTheme } from "../../server/managed/theme.mjs";
import {
  MAX_THEME_ARTWORK_BYTES,
  SMALL_THEME_ARTWORK_BYTES,
  THEME_ARTWORK_FORMATS,
  THEME_ARTWORK_KINDS,
  themeArtworkExtension,
  themeArtworkFormat,
  themeArtworkLimit,
} from "../../server/managed/theme-artwork-rules.mjs";
import { WEBP_PICTURE, jpegPicture } from "./helpers/theme-pictures.mjs";

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
);
const dataUrl = (bytes, type = "image/svg+xml") =>
  `data:${type};base64,${bytes.toString("base64")}`;
const refusal = (fn, status) =>
  assert.throws(fn, (error) => {
    assert.equal(error.code, "invalid-upload");
    assert.equal(error.upload.status, status);
    return true;
  });

test("an upload body is exactly { data } with a picture's data URL", () => {
  const picture = checkThemeArtwork({ data: dataUrl(SVG) });
  assert.equal(picture.mediaType, "image/svg+xml");
  assert.deepEqual(Buffer.from(picture.bytes), SVG);
  for (const body of [
    null,
    [],
    {},
    { data: 1 },
    { data: dataUrl(SVG), name: "x" },
    { data: "data:image/gif;base64,AAAA" },
    { data: `data:text/html;base64,${SVG.toString("base64")}` },
  ])
    refusal(() => checkThemeArtwork(body), 400);
});

test("a scripted SVG or a broken PNG is 422; an SVG over 512 KiB is 413", () => {
  refusal(
    () =>
      checkThemeArtwork({
        data: dataUrl(
          Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          ),
        ),
      }),
    422,
  );
  refusal(
    () =>
      checkThemeArtwork({
        data: dataUrl(Buffer.from("not a png at all"), "image/png"),
      }),
    422,
  );
  const big = Buffer.concat([
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><!--'),
    Buffer.alloc(600 * 1024, 0x61),
    Buffer.from("--></svg>"),
  ]);
  refusal(() => checkThemeArtwork({ data: dataUrl(big) }), 413);
});

test("DG-551: a JPEG of 4 MB and a WebP are accepted; damaged, mislabelled and over 8 MiB are not", () => {
  const large = jpegPicture({ atLeast: 4 * 1024 * 1024 });
  assert.ok(large.length > 4 * 1024 * 1024);
  const jpeg = checkThemeArtwork({ contentType: "image/jpeg", bytes: large });
  assert.equal(jpeg.mediaType, "image/jpeg");
  assert.deepEqual(Buffer.from(jpeg.bytes), large);
  assert.equal(
    checkThemeArtwork({ data: dataUrl(WEBP_PICTURE, "image/webp") }).mediaType,
    "image/webp",
  );
  const refused = (contentType, bytes, status) =>
    refusal(() => checkThemeArtwork({ contentType, bytes }), status);
  refused("image/jpeg", large.subarray(0, large.length - 20), 422);
  refused("image/png", large, 422);
  refused("image/jpeg", WEBP_PICTURE, 422);
  refused(
    "image/jpeg",
    jpegPicture({ atLeast: MAX_THEME_ARTWORK_BYTES + 1 }),
    413,
  );
});

const THEME_ID = "11111111-1111-4111-8111-111111111111";
/** Runs the upload route with a multipart body; the order of what it called is in `calls`. */
async function formUpload(parts, overrides = {}) {
  const calls = [];
  const boundary = "xYzZY";
  const body = Buffer.concat([
    ...parts.flatMap(([name, value, file]) => [
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"${file ? '; filename="artwork"' : ""}\r\n\r\n`,
      ),
      Buffer.from(value),
      Buffer.from("\r\n"),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  const req = Readable.from(
    (function* () {
      calls.push("body");
      yield body;
    })(),
  );
  Object.assign(req, {
    method: "POST",
    url: `/api/v1/documents/${THEME_ID}/theme-artwork`,
    headers: {
      cookie: `__Host-atlas_session=${"s".repeat(43)}`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
  });
  req.rawHeaders = Object.entries(req.headers).flat();
  req.headersDistinct = Object.fromEntries(
    Object.entries(req.headers).map(([key, value]) => [key, [value]]),
  );
  const answer = {};
  const res = {
    setHeader() {},
    writeHead(status) {
      answer.status = status;
    },
    end(text) {
      answer.body = text;
    },
  };
  const themeArtwork = {
    authorizeUpload: async (input) => {
      calls.push(["authorizeUpload", input.documentId]);
      if (overrides.refuse) throw new StoreError("not-found");
    },
    upload: async ({ body: picture }) => {
      calls.push(["upload", picture]);
      return { image: `sha256:${"a".repeat(64)}` };
    },
    read: async () => null,
  };
  const route = themeArtworkRoutes.find(
    (r) => r.name === "theme-artwork-upload",
  );
  const run = route.handler({
    req,
    res,
    params: { documentId: THEME_ID },
    requestId: "r",
    bodyLimit: route.maxBodyBytes,
    dependencies: {
      themeArtwork,
      identity: {
        authenticateUnsafe: async () => {
          calls.push("authenticate");
          return { id: "p" };
        },
      },
    },
  });
  return { run, calls, answer };
}

test("DG-551: the multipart upload decides on the theme before it reads the picture", async () => {
  const parts = [
    ["contentType", "image/webp"],
    ["file", WEBP_PICTURE, true],
  ];
  const sent = await formUpload(parts);
  await sent.run;
  assert.equal(sent.answer.status, 200);
  assert.deepEqual(sent.calls.slice(0, 3), [
    "authenticate",
    ["authorizeUpload", THEME_ID],
    "body",
  ]);
  const picture = sent.calls[3][1];
  assert.equal(picture.contentType, "image/webp");
  assert.deepEqual(Buffer.from(picture.bytes), WEBP_PICTURE);
  // Someone who may not edit the theme is answered without an upload.
  const refused = await formUpload(parts, { refuse: true });
  await assert.rejects(refused.run, { status: 404 });
  assert.ok(!refused.calls.some((call) => call[0] === "upload"));
  // A field more, a field less: refused before the service.
  for (const wrong of [parts.slice(1), [...parts, ["kind", "photo"]]]) {
    const bad = await formUpload(wrong);
    await assert.rejects(bad.run, { status: 400 });
    assert.ok(!bad.calls.some((call) => call[0] === "upload"));
  }
});

const TENANT = "00000000-0000-4000-8000-000000000001";
const H = (c) => c.repeat(64);
const fakeTx = (held) => {
  const calls = [];
  return {
    calls,
    themeArtwork: {
      async known({ tenantId, hashes }) {
        calls.push({ tenantId, hashes });
        // The repository answers a Map: hash to the picture's type and size.
        return new Map(
          hashes.flatMap((hash) => {
            const picture = held.find((h) => (h.hash ?? h) === hash);
            return picture
              ? [
                  [
                    hash,
                    {
                      mediaType: picture.mediaType ?? "image/svg+xml",
                      byteLength: picture.byteLength ?? 100,
                    },
                  ],
                ]
              : [];
          }),
        );
      },
    },
  };
};
const theme = (artwork) =>
  `name: T\nartwork:\n${Object.entries(artwork)
    .map(([slug, image]) =>
      image === null
        ? `  ${slug}: null\n`
        : `  ${slug}:\n    image: ${image}\n    format: svg\n`,
    )
    .join("")}`;

test("a save names only pictures the tenant holds; each other one is an unknown-art error", async () => {
  const tx = fakeTx([H("a")]);
  const diagnostics = await themeArtworkDiagnostics(tx, {
    tenantId: TENANT,
    text: theme({
      kept: `sha256:${H("a")}`,
      lost: `sha256:${H("b")}`,
      retired: null,
    }),
  });
  assert.deepEqual(tx.calls, [{ tenantId: TENANT, hashes: [H("a"), H("b")] }]);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, "unknown-art");
  assert.equal(diagnostics[0].severity, "error");
  assert.match(diagnostics[0].message, /artwork\.lost/);
  assert.match(diagnostics[0].message, new RegExp(H("b")));
});

test("a theme over the piece limit gets unknown-art errors in store-sized batches, not a refusal", async () => {
  const hex = (n) => n.toString(16).padStart(64, "0");
  const held = [hex(1), hex(299)];
  const tx = fakeTx(held);
  const limited = tx.themeArtwork.known;
  // The repository refuses more than 256 hashes in one call (invalid-input, a 400).
  tx.themeArtwork.known = (args) => {
    if (args.hashes.length > 256) throw new Error("invalid-input");
    return limited(args);
  };
  const pieces = {};
  for (let n = 0; n < 300; n += 1) pieces[`p${n}`] = `sha256:${hex(n)}`;
  pieces.again = `sha256:${hex(5)}`; // a repeated picture is asked once
  const diagnostics = await themeArtworkDiagnostics(tx, {
    tenantId: TENANT,
    text: theme(pieces),
  });
  assert.deepEqual(
    tx.calls.map((call) => call.hashes.length),
    [256, 44],
  );
  assert.equal(new Set(tx.calls.flatMap((call) => call.hashes)).size, 300);
  assert.equal(diagnostics.length, 301 - held.length);
  assert.ok(diagnostics.every((d) => d.code === "unknown-art"));
  assert.ok(diagnostics.some((d) => /artwork\.again/.test(d.message)));
  assert.ok(!diagnostics.some((d) => /artwork\.p1 /.test(d.message)));
});

test("a theme naming no stored picture asks the store nothing", async () => {
  const tx = fakeTx([]);
  for (const text of ["name: T\n", theme({ gone: null }), "a: ["])
    assert.deepEqual(
      await themeArtworkDiagnostics(tx, { tenantId: TENANT, text }),
      [],
    );
  assert.deepEqual(tx.calls, []);
});

test("DG-551: a picture too large for its piece's kind is an art-too-large error", async () => {
  const large = {
    hash: H("a"),
    mediaType: "image/jpeg",
    byteLength: 4 * 1024 * 1024,
  };
  const text = (kind) =>
    `name: T\nartwork:\n  sky:\n    image: sha256:${H("a")}\n    format: jpeg\n${kind ? `    kind: ${kind}\n` : ""}`;
  const of = (kind) =>
    themeArtworkDiagnostics(fakeTx([large]), {
      tenantId: TENANT,
      text: text(kind),
    });
  for (const kind of ["background", "photo"])
    assert.deepEqual(await of(kind), [], kind);
  for (const kind of [null, "element", "logo", "icon"]) {
    const [error, ...rest] = await of(kind);
    assert.deepEqual(rest, []);
    assert.equal(error.code, "art-too-large");
    assert.equal(error.severity, "error");
    assert.match(
      error.message,
      new RegExp(
        `artwork\\.sky is 4\\.0 MB, but a piece of kind ${kind ?? "element"} holds at most 512 KB`,
      ),
    );
  }
});

test("DG-551: a picture the caller stores with the theme is judged by its type and size", async () => {
  const hash = "c".repeat(64);
  const check = (kind, picture) =>
    themeArtworkDiagnostics(
      { themeArtwork: { known: async () => new Map() } },
      {
        tenantId: "00000000-0000-4000-8000-000000000001",
        text: `theme: house\nartwork:\n  ground: { image: "sha256:${hash}", format: jpeg, kind: ${kind} }\n`,
        available: [[hash, picture]],
      },
    );
  const large = { mediaType: "image/jpeg", byteLength: 600_000 };
  assert.deepEqual(await check("background", large), []);
  assert.deepEqual(
    (await check("logo", large)).map((found) => found.code),
    ["art-too-large"],
  );
});

test("DG-551: every artwork error is one a save can answer", async () => {
  // A save passes each on through the contract's Diagnostic: a code missing there answers 503.
  const named = [
    { hash: H("a"), mediaType: "image/jpeg", byteLength: 4 * 1024 * 1024 },
  ];
  const errors = await themeArtworkDiagnostics(fakeTx(named), {
    tenantId: TENANT,
    text: `name: T\nartwork:\n  sky:\n    image: sha256:${H("a")}\n  gone:\n    image: sha256:${H("b")}\n`,
  });
  assert.deepEqual(errors.map(projectDiagnostic), errors);
  assert.deepEqual(errors.map((error) => error.code).sort(), [
    "art-too-large",
    "unknown-art",
  ]);
});

test("DG-551: the shared rules: formats, extensions, limits by kind", () => {
  assert.deepEqual(THEME_ARTWORK_FORMATS, ["svg", "png", "jpeg", "webp"]);
  assert.equal(themeArtworkFormat("image/jpeg"), "jpeg");
  assert.equal(themeArtworkFormat("image/gif"), null);
  assert.equal(themeArtworkExtension("image/jpeg"), "jpg");
  assert.equal(themeArtworkExtension("image/gif"), null);
  for (const kind of THEME_ARTWORK_KINDS) {
    assert.equal(themeArtworkLimit("svg", kind), SMALL_THEME_ARTWORK_BYTES);
    assert.equal(
      themeArtworkLimit("jpeg", kind),
      ["background", "photo"].includes(kind)
        ? MAX_THEME_ARTWORK_BYTES
        : SMALL_THEME_ARTWORK_BYTES,
    );
  }
});

test("DG-551: the theme schema takes 400 pieces, the four formats and a known kind only", () => {
  const value = (n, piece = {}) => ({
    name: "t",
    artwork: Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `p${i}`,
        { image: `sha256:${H("a")}`, format: "svg", ...piece },
      ]),
    ),
  });
  const artworkErrors = (theme) =>
    validateTheme(theme).filter((e) => e.path.startsWith("/artwork"));
  assert.deepEqual(artworkErrors(value(400)), []);
  assert.ok(artworkErrors(value(401)).length > 0);
  for (const format of THEME_ARTWORK_FORMATS)
    assert.deepEqual(
      artworkErrors(value(1, { format, kind: "background" })),
      [],
      format,
    );
  assert.ok(artworkErrors(value(1, { format: "gif" })).length > 0);
  assert.ok(artworkErrors(value(1, { kind: "wallpaper" })).length > 0);
});

test("the read headers keep a picture inert and the adapter needs every method", () => {
  assert.equal(THEME_ARTWORK_HEADERS["X-Content-Type-Options"], "nosniff");
  assert.match(THEME_ARTWORK_HEADERS["Content-Security-Policy"], /sandbox/);
  assert.match(
    THEME_ARTWORK_HEADERS["Content-Security-Policy"],
    /default-src 'none'/,
  );
  assert.equal(THEME_ARTWORK_HEADERS["Cache-Control"], "no-store");
  assert.throws(() => themeArtworkAdapter({ themeArtwork: { upload() {} } }));
  const adapter = themeArtworkAdapter({
    themeArtwork: {
      authorizeUpload: (x) => ["a", x],
      upload: (x) => ["u", x],
      read: (x) => ["r", x],
    },
  });
  assert.deepEqual(adapter.read(1), ["r", 1]);
});
