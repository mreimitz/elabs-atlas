/**
 * DG-328 (B2): artwork add, replace and retire into a theme draft. The upload goes to the draft's
 * document once; the piece is then one span splice of the draft's text, handed to `apply`.
 * Every failure leaves the text as it was and says why.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// One module graph for the client and the session-end module it reports to.
const server = await ssrTestServer(root);
after(() => server.close());
const client = await server.ssrLoadModule(
  "/src/design/theme-artwork-client.ts",
);
const {
  addArtwork,
  replaceArtwork,
  retireArtwork,
  undoRetireArtwork,
  uploadThemeArtwork,
  artworkPiecesOf,
  artworkFileRefusal,
  artworkKindOf,
  likelyArtworkKind,
  artworkIsSourceOnly,
  humaniseSlug,
  retiredMemoryOf,
  ThemeArtworkError,
} = client;
const { armSessionEnd, onSessionEnded } = await server.ssrLoadModule(
  "/src/managed/session-end.ts",
);

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;
const TEXT = `# Corporate theme
theme: corporate
label: Corporate
artwork:
  harbour:
    image: ${HASH_A}
    format: svg
    label: Harbour
    family: background
`;
const svg = (name = "wave.svg", size = 40) =>
  new File(["<svg xmlns='http://www.w3.org/2000/svg'/>".padEnd(size)], name, {
    type: "image/svg+xml",
  });

/** A draft as the page holds it: its text, the writes it took, the uploads it made. */
function draft(
  text = TEXT,
  documentId = "11111111-1111-4111-8111-111111111111",
) {
  const state = { text, writes: [], uploads: [] };
  const target = {
    text: () => state.text,
    apply: (next) => {
      state.writes.push(next);
      state.text = next;
    },
    documentId,
  };
  const upload = (id, file) => {
    state.uploads.push({ id, name: file.name });
    return Promise.resolve({ image: HASH_B, format: "svg" });
  };
  return { state, target, upload };
}

test("an add uploads once to the draft's document and writes exactly one new piece", async () => {
  const { state, target, upload } = draft();
  const result = await addArtwork(
    target,
    { name: "Cover, harbour", file: svg() },
    upload,
  );
  assert.deepEqual(result, { ok: true, slug: "cover-harbour" });
  assert.deepEqual(state.uploads, [
    { id: "11111111-1111-4111-8111-111111111111", name: "wave.svg" },
  ]);
  assert.equal(state.writes.length, 1);
  const pieces = artworkPiecesOf(state.text);
  assert.deepEqual(
    pieces.map((p) => p.slug),
    ["harbour", "cover-harbour"],
  );
  assert.equal(pieces[1].image, HASH_B);
  assert.equal(pieces[1].label, "Cover, harbour");
  // The rest of the text, comment included, is untouched.
  assert.ok(state.text.startsWith(TEXT));
});

test("a replace changes only that piece's image", async () => {
  const { state, target, upload } = draft();
  const result = await replaceArtwork(
    target,
    { slug: "harbour", file: svg() },
    upload,
  );
  assert.equal(result.ok, true);
  assert.equal(state.text, TEXT.replace(HASH_A, HASH_B));
  assert.equal(state.uploads.length, 1);
});

test("DG-551: a kind is written when it is not the default, and a replace writes only a changed one", async () => {
  const { state, target, upload } = draft();
  const photo = new File(["x"], "skyline.jpg", { type: "image/jpeg" });
  const jpeg = async (id, file) => ({
    ...(await upload(id, file)),
    format: "jpeg",
  });
  await addArtwork(
    target,
    { name: "Skyline", file: photo, kind: "background" },
    jpeg,
  );
  await addArtwork(
    target,
    { name: "Dot", file: svg(), kind: "element" },
    upload,
  );
  const kinds = () =>
    Object.fromEntries(
      artworkPiecesOf(state.text).map((p) => [p.slug, p.stored.kind]),
    );
  assert.deepEqual(kinds(), {
    harbour: undefined,
    skyline: "background",
    dot: undefined,
  });
  assert.equal(
    artworkPiecesOf(state.text).find((p) => p.slug === "skyline").stored.format,
    "jpeg",
  );
  await replaceArtwork(
    target,
    { slug: "harbour", file: svg(), kind: "element" },
    upload,
  );
  assert.equal(kinds().harbour, undefined);
  await replaceArtwork(
    target,
    { slug: "harbour", file: photo, kind: "photo" },
    jpeg,
  );
  assert.equal(kinds().harbour, "photo");
  await replaceArtwork(
    target,
    { slug: "skyline", file: svg(), kind: "element" },
    upload,
  );
  assert.equal(
    artworkKindOf(
      artworkPiecesOf(state.text).find((p) => p.slug === "skyline").stored,
    ),
    "element",
  );
});

test("DG-551: the likely kind of a file: a JPEG, a WebP and a large PNG are backgrounds", () => {
  const of = (name, size = 10) => likelyArtworkKind({ name, type: "", size });
  assert.equal(of("a.jpg"), "background");
  assert.equal(of("a.webp"), "background");
  assert.equal(of("a.png"), "element");
  assert.equal(of("a.png", 600_000), "background");
  assert.equal(of("a.svg", 600_000), "element");
  assert.equal(likelyArtworkKind(null), "element");
  assert.equal(artworkKindOf({ kind: "wallpaper" }), "element");
});

test("a retire marks the slug null; undo with the piece puts it back", () => {
  const { state, target } = draft();
  const stored = artworkPiecesOf(TEXT)[0].stored;
  assert.equal(retireArtwork(target, "harbour").ok, true);
  assert.deepEqual(artworkPiecesOf(state.text)[0], {
    slug: "harbour",
    // A retired piece names no label in the text: its slug reads as words, never as the code.
    label: "Harbour",
    retired: true,
    stored: null,
  });
  assert.equal(undoRetireArtwork(target, "harbour", stored).ok, true);
  assert.equal(artworkPiecesOf(state.text)[0].image, HASH_A);
  assert.equal(artworkPiecesOf(state.text)[0].retired, false);
});

test("a taken name writes and uploads nothing", async () => {
  const { state, target, upload } = draft();
  const result = await addArtwork(
    target,
    { name: "Harbour", file: svg() },
    upload,
  );
  assert.equal(result.ok, false);
  assert.equal(result.kind, "taken");
  assert.equal(state.uploads.length, 0);
  assert.equal(state.text, TEXT);
  const inherited = await addArtwork(
    target,
    { name: "Sunrise", file: svg(), inUse: ["sunrise"] },
    upload,
  );
  assert.equal(inherited.kind, "taken");
  assert.equal(state.writes.length, 0);
});

for (const [status, words] of [
  [413, /An SVG may have 512 KB, another picture 8 MB/],
  [422, /cannot use this picture/],
]) {
  test(`an upload refused with ${status} leaves the text unchanged and says why`, async () => {
    const { state, target } = draft();
    const fetcher = async (path) =>
      path === "/api/auth/csrf"
        ? Response.json({ token: "t".repeat(40) })
        : Response.json(
            { error: "SVG holds a script.", code: "x", requestId: "r" },
            { status },
          );
    const upload = (id, file) => uploadThemeArtwork(id, file, fetcher);
    for (const result of [
      await addArtwork(target, { name: "Wave", file: svg() }, upload),
      await replaceArtwork(target, { slug: "harbour", file: svg() }, upload),
    ]) {
      assert.equal(result.ok, false);
      assert.equal(result.kind, "upload");
      assert.equal(result.status, status);
      assert.match(result.message, words);
    }
    assert.equal(state.text, TEXT);
    assert.equal(state.writes.length, 0);
  });
}

test("the upload request carries the CSRF token, the picture's own bytes and the draft's document id", async () => {
  const calls = [];
  const fetcher = async (path, init) => {
    calls.push({ path, init });
    return path === "/api/auth/csrf"
      ? Response.json({ token: "t".repeat(40) })
      : Response.json({ image: HASH_B, format: "svg", created: true });
  };
  const got = await uploadThemeArtwork("doc-1", svg(), fetcher);
  assert.deepEqual(got, { image: HASH_B, format: "svg" });
  assert.equal(calls[1].path, "/api/v1/documents/doc-1/theme-artwork");
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].init.headers["X-CSRF-Token"], "t".repeat(40));
  // DG-551: a multipart form, and the browser writes its Content-Type with the boundary.
  assert.equal(calls[1].init.headers["Content-Type"], undefined);
  const form = calls[1].init.body;
  assert.deepEqual([...form.keys()], ["contentType", "file"]);
  assert.equal(form.get("contentType"), "image/svg+xml");
  assert.equal(await form.get("file").text(), await svg().text());
});

test("a source-only answer writes nothing and says only Source can change it", async () => {
  const text = `theme: corporate
artwork: [harbour]
`;
  const { state, target, upload } = draft(text);
  const result = await addArtwork(
    target,
    { name: "Wave", file: svg() },
    upload,
  );
  assert.equal(result.ok, false);
  assert.equal(result.kind, "source-only");
  assert.match(result.message, /Source/);
  assert.doesNotMatch(result.message, /shared|piece/i);
  // Refused before the picture is stored: nothing is uploaded for a text that cannot take it.
  assert.equal(state.uploads.length, 0);
  assert.equal(state.text, text);
  assert.equal(state.writes.length, 0);
});

test("only an artwork written as something other than pieces is source-only", () => {
  assert.equal(artworkIsSourceOnly("theme: x\nartwork: [wave]\n"), true);
  assert.equal(artworkIsSourceOnly("theme: x\nartwork: wave\n"), true);
  assert.equal(artworkIsSourceOnly("theme: x\n"), false);
  assert.equal(artworkIsSourceOnly("theme: x\nartwork:\n"), false);
  assert.equal(artworkIsSourceOnly(TEXT), false);
  assert.equal(artworkIsSourceOnly("theme: [unclosed\n"), false);
});

test("a cancelled add or replace stores nothing in the draft", async () => {
  for (const run of [
    (target, upload) =>
      addArtwork(
        target,
        { name: "Wave", file: svg(), cancelled: () => true },
        upload,
      ),
    (target, upload) =>
      replaceArtwork(
        target,
        { slug: "harbour", file: svg(), cancelled: () => true },
        upload,
      ),
  ]) {
    const { state, target, upload } = draft();
    const result = await run(target, upload);
    assert.equal(result.ok, false);
    assert.equal(result.kind, "cancelled");
    assert.equal(state.writes.length, 0);
    assert.equal(state.text, TEXT);
  }
});

test("the retire memory is one map per draft and outlives the section that made it", () => {
  const piece = artworkPiecesOf(TEXT)[0].stored;
  retiredMemoryOf("draft-1").set("harbour", piece);
  assert.equal(retiredMemoryOf("draft-1").get("harbour"), piece);
  assert.equal(retiredMemoryOf("draft-2").has("harbour"), false);
});

test("a draft without a document id shares no retire memory", () => {
  retiredMemoryOf(undefined).set("harbour", null);
  assert.equal(retiredMemoryOf(undefined).has("harbour"), false);
  assert.notEqual(retiredMemoryOf(undefined), retiredMemoryOf(undefined));
});

test("a slug without a label reads as words", () => {
  assert.equal(humaniseSlug("harbour-wave"), "Harbour wave");
  assert.equal(humaniseSlug("cover_page"), "Cover page");
});

test("the server's sentence is joined as a sentence of its own", async () => {
  const fetcher = async (path) =>
    path === "/api/auth/csrf"
      ? Response.json({ token: "t".repeat(40) })
      : Response.json(
          { error: "the SVG may not hold scripts" },
          { status: 422 },
        );
  await assert.rejects(uploadThemeArtwork("d", svg(), fetcher), (error) => {
    assert.equal(
      error.message,
      "Atlas cannot use this picture. The SVG may not hold scripts.",
    );
    return true;
  });
});

test("a 401 from the upload reports the ended session once, with its sign-in words", async () => {
  armSessionEnd();
  let ended = 0;
  const off = onSessionEnded(() => (ended += 1));
  const fetcher = async (path) =>
    path === "/api/auth/csrf"
      ? Response.json({ token: "t".repeat(40) })
      : Response.json(
          { error: "Sign in.", code: "authentication-required" },
          { status: 401 },
        );
  await assert.rejects(uploadThemeArtwork("d", svg(), fetcher), (error) => {
    assert.equal(error.status, 401);
    assert.match(error.message, /Sign in again/);
    return true;
  });
  off();
  assert.equal(ended, 1);
});

test("a stale CSRF token is fetched again and the upload retried once", async () => {
  const calls = [];
  const fetcher = async (path) => {
    calls.push(path);
    if (path === "/api/auth/csrf")
      return Response.json({ token: `t${calls.length}`.padEnd(40, "x") });
    return calls.filter((c) => c !== "/api/auth/csrf").length === 1
      ? Response.json({ error: "stale", code: "csrf-invalid" }, { status: 403 })
      : Response.json({ image: HASH_B, format: "svg", created: true });
  };
  const got = await uploadThemeArtwork("d", svg(), fetcher);
  assert.deepEqual(got, { image: HASH_B, format: "svg" });
  assert.equal(calls.length, 4);
  // A token that stays refused is not retried again.
  const always = [];
  await assert.rejects(
    uploadThemeArtwork("d", svg(), async (path) => {
      always.push(path);
      return path === "/api/auth/csrf"
        ? Response.json({ token: "t".repeat(40) })
        : Response.json({ error: "x", code: "csrf-invalid" }, { status: 403 });
    }),
  );
  assert.equal(always.length, 4);
});

test("no upload is attempted without the draft's document id", async () => {
  const { state, target, upload } = draft(TEXT, "");
  const result = await addArtwork(
    target,
    { name: "Wave", file: svg() },
    upload,
  );
  assert.equal(result.ok, false);
  assert.equal(result.kind, "no-document");
  assert.equal(state.uploads.length, 0);
  assert.equal(state.text, TEXT);
});

test("a text that moved during the upload answers changed and writes nothing", async () => {
  const { state, target } = draft();
  const upload = async () => {
    state.text = state.text.replace("Harbour", "Quay");
    return { image: HASH_B, format: "svg" };
  };
  const moved = state.text;
  const result = await replaceArtwork(
    target,
    { slug: "harbour", file: svg() },
    upload,
  );
  assert.equal(result.ok, false);
  assert.equal(result.kind, "changed");
  assert.notEqual(state.text, moved.replace(HASH_A, HASH_B));
  assert.equal(state.writes.length, 0);
});

test("files are refused before they are sent", () => {
  assert.match(artworkFileRefusal(null), /Choose/);
  assert.match(
    artworkFileRefusal({ name: "a.gif", type: "image/gif", size: 5 }),
    /SVG, PNG, JPEG and WebP/,
  );
  const png = { name: "a.png", type: "image/png", size: 600_000 };
  assert.match(artworkFileRefusal(png), /larger than 512 KB.*an element/);
  assert.match(artworkFileRefusal(png, "logo"), /a logo/);
  // DG-551: a background or a photo may have 8 MB; an SVG never more than 512 KB.
  assert.equal(artworkFileRefusal(png, "background"), null);
  assert.equal(artworkFileRefusal(png, "photo"), null);
  assert.match(
    artworkFileRefusal({ ...png, size: 9_000_000 }, "background"),
    /larger than 8 MB/,
  );
  assert.match(
    artworkFileRefusal(
      { name: "a.svg", type: "image/svg+xml", size: 600_000 },
      "background",
    ),
    /SVG is at most 512 KB/,
  );
  assert.equal(
    artworkFileRefusal({ name: "a.svg", type: "", size: 100 }),
    null,
  );
  assert.ok(new ThemeArtworkError(413, "x") instanceof Error);
});
