/**
 * DG-328: the theme artwork services' pure parts: the upload body and picture checks, the save
 * diagnostics over a fake store, and the route adapter and image headers. The stored rows,
 * permissions and routes run against PostgreSQL in
 * scripts/integration/hosted-theme-artwork.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkThemeArtwork,
  themeArtworkDiagnostics,
} from "../../server/managed/theme-artwork-services.mjs";
import {
  THEME_ARTWORK_HEADERS,
  themeArtworkAdapter,
} from "../../server/managed/routes/theme-artwork.mjs";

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

test("an upload body is exactly { data } with an SVG or PNG data URL", () => {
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

test("a scripted SVG or a broken PNG is 422; a picture over 512 KiB is 413", () => {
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

const TENANT = "00000000-0000-4000-8000-000000000001";
const H = (c) => c.repeat(64);
const fakeTx = (held) => {
  const calls = [];
  return {
    calls,
    themeArtwork: {
      async known({ tenantId, hashes }) {
        calls.push({ tenantId, hashes });
        return new Set(hashes.filter((hash) => held.includes(hash)));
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

test("the read headers keep a picture inert and the adapter needs both methods", () => {
  assert.equal(THEME_ARTWORK_HEADERS["X-Content-Type-Options"], "nosniff");
  assert.match(THEME_ARTWORK_HEADERS["Content-Security-Policy"], /sandbox/);
  assert.match(
    THEME_ARTWORK_HEADERS["Content-Security-Policy"],
    /default-src 'none'/,
  );
  assert.equal(THEME_ARTWORK_HEADERS["Cache-Control"], "no-store");
  assert.throws(() => themeArtworkAdapter({ themeArtwork: { upload() {} } }));
  const adapter = themeArtworkAdapter({
    themeArtwork: { upload: (x) => ["u", x], read: (x) => ["r", x] },
  });
  assert.deepEqual(adapter.read(1), ["r", 1]);
});
