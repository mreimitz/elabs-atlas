import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import YAML from "yaml";
import { createHostedCatalogServices } from "../../server/managed/catalog-services.mjs";
import { createDesignDefaultServices } from "../../server/managed/design-default-services.mjs";
import { foldDesignArtwork } from "../../server/managed/design-fold.mjs";
import {
  MAX_COLOUR_READ_BYTES,
  MAX_COLOUR_SVG_BYTES,
} from "../../server/managed/design-system-artwork-logos.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createRenderGrants } from "../../server/managed/render-grant.mjs";
import { createStoryExports } from "../../server/managed/story-exports.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  NAME,
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import {
  WEBP_PICTURE,
  jpegPicture,
  svgPicture,
} from "../tests/helpers/theme-pictures.mjs";

/**
 * DG-328 deliverable B1: the theme artwork store (migration 094) over the real routes and a
 * real database. Erin administers; Theo is the named design owner of Themes; Nick is signed in
 * and owns nothing in the Design area.
 *
 * Run: node scripts/test-managed-db.mjs --suite hosted-theme-artwork
 */
const THEME = YAML.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/design/corporate.theme.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>',
);
const SCRIPTED = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
const dataUrl = (bytes, type = "image/svg+xml") =>
  `data:${type};base64,${bytes.toString("base64")}`;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const themeWith = (artwork, version = "1.0.0") =>
  YAML.stringify({ ...THEME, version, artwork });
/** The refusal of a shared theme's save naming `image`, unknown to the tenant, at `slug`. */
const unknownArt = (slug, image) => (error) => {
  assert.equal(error.code, "invalid-content");
  const found = (error.diagnostics ?? []).filter(
    (d) => d.code === "unknown-art",
  );
  assert.equal(found.length, 1, JSON.stringify(error.diagnostics));
  assert.equal(found[0].severity, "error");
  assert.equal(found[0].stage, "dependency");
  assert.match(found[0].message, new RegExp(`artwork\\.${slug} `));
  assert.ok(found[0].message.includes(image));
  return true;
};

async function artworkWorld(t) {
  const w = await templateWorld(t);
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  };
  const folders = createFolderServices({ ...settings, directory: w.directory });
  const reads = createManagedReadServices(settings);
  const erin = await w.employee("Erin", [w.adminGroup]),
    theo = await w.employee("Theo"),
    nick = await w.employee("Nick");
  const { children: sections } = await folders.ensureDesignArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const folderId = sections["design-themes"].id;
  await folders.setGrants({
    actor: erin.actor,
    folderId,
    input: {
      accessMode: "inherited",
      owners: [erin, theo].map(selection),
      grants: [erin, theo].map((who) => ({
        principal: selection(who),
        role: "folder-owner",
      })),
    },
    ifMatch: (await reads.folder({ actor: erin.actor, folderId })).etag,
    requestId: randomUUID(),
  });
  const theme = (
    await w.content.createDesign({
      actor: theo.actor,
      folderId,
      title: "House theme",
      manifest: themeWith({}),
      kind: "theme",
      requestId: randomUUID(),
    })
  ).value;
  // The fixture's cookie session, exact Origin and CSRF token.
  const { headers } = w;
  const upload = (who, documentId, body) =>
    call(w.port, `/api/v1/documents/${documentId}/theme-artwork`, {
      method: "POST",
      headers: headers(who, { "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
  const read = (who, image) =>
    call(w.port, `/api/v1/theme-artwork?image=${encodeURIComponent(image)}`, {
      headers: headers(who),
    });
  const save = async (who, documentId, yaml) => {
    const d = await w.record(documentId);
    return w.content.save({
      actor: who.actor,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Artwork",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: d.version,
      }),
      requestId: randomUUID(),
    });
  };
  return {
    ...w,
    erin,
    theo,
    nick,
    theme,
    upload,
    read,
    save,
    folders,
    reads,
    sections,
    selection,
  };
}

test("the theme's editor uploads a picture once; the same bytes answer the same hash", async (t) => {
  const w = await artworkWorld(t);
  const first = await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG) });
  assert.equal(first.status, 200, first.body);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.deepEqual(first.json, {
    image: `sha256:${sha(SVG)}`,
    format: "svg",
    mediaType: "image/svg+xml",
    byteLength: SVG.length,
    created: true,
  });
  const again = await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG) });
  assert.equal(again.status, 200, again.body);
  assert.equal(again.json.image, first.json.image);
  assert.equal(again.json.created, false);
  const rows = await w.store.read((tx) =>
    tx.query(
      "SELECT count(*)::int AS n FROM theme_artwork WHERE tenant_id=$1 AND content_hash=$2",
      [tenantId, sha(SVG)],
    ),
  );
  assert.equal(rows.rows[0].n, 1);
});

test("someone who may not edit the theme, or an unknown document, gets 404", async (t) => {
  const w = await artworkWorld(t);
  assertError(
    await w.upload(w.nick, w.theme.id, { data: dataUrl(SVG) }),
    404,
    "not-found",
  );
  assertError(
    await w.upload(w.theo, randomUUID(), { data: dataUrl(SVG) }),
    404,
    "not-found",
  );
});

test("a picture the catalog image rules refuse is never stored", async (t) => {
  const w = await artworkWorld(t);
  assertError(
    await w.upload(w.theo, w.theme.id, { data: dataUrl(SCRIPTED) }),
    422,
    "validation-failed",
  );
  assertError(
    await w.upload(w.theo, w.theme.id, { data: "not a picture" }),
    400,
    "invalid-request",
  );
  assertError(
    await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG), extra: 1 }),
    400,
    "invalid-request",
  );
  const rows = await w.store.read((tx) =>
    tx.query(
      "SELECT count(*)::int AS n FROM theme_artwork WHERE tenant_id=$1",
      [tenantId],
    ),
  );
  assert.equal(rows.rows[0].n, 0);
});

test("any signed-in person reads a stored picture with inert image headers; unknown is 404", async (t) => {
  const w = await artworkWorld(t);
  const { json } = await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG) });
  const got = await w.read(w.nick, json.image);
  assert.equal(got.status, 200, got.body);
  assert.equal(got.headers["content-type"], "image/svg+xml");
  assert.equal(got.headers["x-content-type-options"], "nosniff");
  assert.match(got.headers["content-security-policy"], /sandbox/);
  assert.equal(got.headers["cache-control"], "no-store");
  assert.equal(got.body, SVG.toString());
  assertError(
    await w.read(w.nick, `sha256:${"0".repeat(64)}`),
    404,
    "not-found",
  );
  assertError(await w.read(w.nick, "sha256:abc"), 400, "invalid-request");
});

test("a theme save naming a picture the tenant does not hold is refused; a stored one saves", async (t) => {
  const w = await artworkWorld(t);
  const missing = `sha256:${"e".repeat(64)}`;
  await assert.rejects(
    w.save(
      w.theo,
      w.theme.id,
      themeWith({ waves: { image: missing, format: "svg", label: "Waves" } }),
    ),
    unknownArt("waves", missing),
  );
  const { json } = await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG) });
  await w.save(
    w.theo,
    w.theme.id,
    themeWith({ waves: { image: json.image, format: "svg", label: "Waves" } }),
  );
  const retired = themeWith({ waves: null });
  await w.save(w.theo, w.theme.id, retired);
});

/** One picture as multipart/form-data, as the Design area sends it. */
function formOf(bytes, contentType) {
  const boundary = `----atlas${randomUUID()}`;
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="contentType"\r\n\r\n${contentType}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="picture"\r\nContent-Type: ${contentType}\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

test("DG-551: a theme holds 150 pieces, a 4 MiB JPEG background and a WebP among them", async (t) => {
  const w = await artworkWorld(t);
  const send = async (who, bytes, type) => {
    const form = formOf(bytes, type);
    return call(w.port, `/api/v1/documents/${w.theme.id}/theme-artwork`, {
      method: "POST",
      headers: w.headers(who, { "Content-Type": form.contentType }),
      body: form.body,
    });
  };
  const background = jpegPicture({ atLeast: 4 * 1024 * 1024 });
  const stored = await send(w.theo, background, "image/jpeg");
  assert.equal(stored.status, 200, stored.body);
  assert.deepEqual(stored.json, {
    image: `sha256:${sha(background)}`,
    format: "jpeg",
    mediaType: "image/jpeg",
    byteLength: background.length,
    created: true,
  });
  const webp = await send(w.theo, WEBP_PICTURE, "image/webp");
  assert.equal(webp.status, 200, webp.body);
  assertError(await send(w.nick, WEBP_PICTURE, "image/webp"), 404, "not-found");
  // The bytes decide the type, and a script in an SVG stays refused in this form too (B8).
  assertError(
    await send(w.theo, WEBP_PICTURE, "image/jpeg"),
    422,
    "validation-failed",
  );
  assertError(
    await send(w.theo, SCRIPTED, "image/svg+xml"),
    422,
    "validation-failed",
  );
  const pieces = {
    sky: {
      image: stored.json.image,
      format: "jpeg",
      label: "Sky",
      kind: "background",
    },
    mist: { image: webp.json.image, format: "webp", label: "Mist" },
  };
  for (let n = Object.keys(pieces).length; n < 150; n += 1) {
    const bytes = svgPicture(`piece ${n}`);
    await w.store.transaction((tx) =>
      tx.query(
        "INSERT INTO theme_artwork (tenant_id, content_hash, media_type, image_bytes, uploaded_by, request_id) VALUES ($1,$2,'image/svg+xml',$3,$4,$5)",
        [tenantId, sha(bytes), bytes, w.theo.actor.id, randomUUID()],
      ),
    );
    pieces[`piece-${n}`] = {
      image: `sha256:${sha(bytes)}`,
      format: "svg",
      label: `Piece ${n}`,
    };
  }
  await w.save(w.theo, w.theme.id, themeWith(pieces));
  // The same background as an element is over the kind's limit: the shared theme is not saved.
  await assert.rejects(
    w.save(
      w.theo,
      w.theme.id,
      themeWith({ ...pieces, sky: { ...pieces.sky, kind: "element" } }),
    ),
    (error) =>
      error.code === "invalid-content" &&
      error.diagnostics.some(
        (d) => d.code === "art-too-large" && /artwork\.sky /.test(d.message),
      ),
  );
  // Drawn under its own type and extension.
  const drawn = await call(
    w.port,
    `/api/catalog/design-art/sky/${sha(background)}.jpg`,
    { headers: w.headers(w.nick) },
  );
  assert.equal(drawn.status, 200);
  assert.equal(drawn.headers["content-type"], "image/jpeg");
  assertError(
    await call(w.port, `/api/catalog/design-art/sky/${sha(background)}.png`, {
      headers: w.headers(w.nick),
    }),
    404,
    "not-found",
  );
});

test("stored rows are immutable", async (t) => {
  const w = await artworkWorld(t);
  await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG) });
  await assert.rejects(
    w.store.transaction((tx) =>
      tx.query("DELETE FROM theme_artwork WHERE tenant_id=$1", [tenantId]),
    ),
  );
  // The triggers refuse even the database owner, whom no grant stops.
  for (const sql of [
    "UPDATE theme_artwork SET request_id='changed' WHERE tenant_id=$1",
    "DELETE FROM theme_artwork WHERE tenant_id=$1",
  ])
    await assert.rejects(w.db.query(sql, [tenantId]), {
      message: /immutable record/,
    });
  await assert.rejects(w.db.query("TRUNCATE theme_artwork"), {
    message: /immutable record/,
  });
  const rows = await w.db.query(
    "SELECT content_hash, request_id FROM theme_artwork WHERE tenant_id=$1",
    [tenantId],
  );
  assert.equal(rows.rows.length, 1);
  assert.equal(rows.rows[0].content_hash, sha(SVG));
  assert.notEqual(rows.rows[0].request_id, "changed");
});

test("the design-art path serves a stored picture under its own type only, same-origin", async (t) => {
  const w = await artworkWorld(t);
  const { json } = await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG) });
  const hash = json.image.slice("sha256:".length);
  const art = (who, file) =>
    call(w.port, `/api/catalog/design-art/waves/${file}`, {
      headers: w.headers(who),
    });
  const got = await art(w.nick, `${hash}.svg`);
  assert.equal(got.status, 200, got.body);
  assert.equal(got.body, SVG.toString());
  assert.equal(got.headers["content-type"], "image/svg+xml");
  assert.equal(got.headers["x-content-type-options"], "nosniff");
  assert.match(got.headers["content-security-policy"], /sandbox/);
  assert.equal(got.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(
    got.headers["cache-control"],
    "private, max-age=31536000, immutable",
  );
  // DG-569: the hash decides, not the slug: another slug answers the same bytes.
  const elsewhere = await call(
    w.port,
    `/api/catalog/design-art/streak-light/${hash}.svg`,
    { headers: w.headers(w.nick) },
  );
  assert.equal(elsewhere.status, 200, elsewhere.body);
  assert.equal(elsewhere.body, SVG.toString());
  // An SVG asked for as a PNG, and a hash the tenant does not hold, are not found.
  assertError(await art(w.nick, `${hash}.png`), 404, "not-found");
  assertError(await art(w.nick, `${"0".repeat(64)}.svg`), 404, "not-found");
});

test("another tenant's pictures are invisible: not read, not counted at a save, not shared on upload", async (t) => {
  const w = await artworkWorld(t);
  const otherTenant = randomUUID();
  const OTHER = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><circle r="2" fill="#654321"/></svg>',
  );
  // The other tenant holds OTHER and SVG (written as the store would, outside this tenant).
  for (const bytes of [OTHER, SVG])
    await w.store.transaction((tx) =>
      tx.themeArtwork.put({
        tenantId: otherTenant,
        mediaType: "image/svg+xml",
        bytes,
        actorId: w.theo.actor.id,
        requestId: "other-tenant",
      }),
    );
  const otherImage = `sha256:${sha(OTHER)}`;
  // Read: neither route answers another tenant's picture.
  assertError(await w.read(w.nick, otherImage), 404, "not-found");
  assertError(
    await call(w.port, `/api/catalog/design-art/waves/${sha(OTHER)}.svg`, {
      headers: w.headers(w.nick),
    }),
    404,
    "not-found",
  );
  // Save check: another tenant's hash is unknown here.
  await assert.rejects(
    w.save(
      w.theo,
      w.theme.id,
      themeWith({
        waves: { image: otherImage, format: "svg", label: "Waves" },
      }),
    ),
    unknownArt("waves", otherImage),
  );
  // Upload: bytes another tenant holds are stored anew for this tenant.
  const mine = await w.upload(w.theo, w.theme.id, { data: dataUrl(SVG) });
  assert.equal(mine.status, 200, mine.body);
  assert.equal(mine.json.created, true);
  const rows = await w.db.query(
    "SELECT tenant_id FROM theme_artwork WHERE content_hash=$1 ORDER BY tenant_id=$2",
    [sha(SVG), tenantId],
  );
  assert.deepEqual(
    rows.rows.map((row) => row.tenant_id),
    [otherTenant, tenantId],
  );
});

// DG-605: the facts a design system's Artwork part is measured from (`themeArtwork.facts`, read
// by `measurePieces`): per stored picture its type, its uploader as the author, and the bytes of
// an SVG small enough to read its colours. Only ever the tenant's own rows.
test("DG-605: artwork facts name the uploader, read only a small SVG's bytes and never another tenant's", async (t) => {
  const w = await artworkWorld(t);
  const otherTenant = randomUUID();
  // Over the 64 KiB colour limit, within the store's SVG limit: stored, its colours unread.
  const LARGE = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg"><!--${"x".repeat(MAX_COLOUR_SVG_BYTES)}--><rect width="1" height="1" fill="#abcdef"/></svg>`,
  );
  assert.ok(LARGE.length > MAX_COLOUR_SVG_BYTES);
  const OTHER = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><circle r="2" fill="#654321"/></svg>',
  );
  for (const bytes of [SVG, LARGE])
    await w.store.transaction((tx) =>
      tx.themeArtwork.put({
        tenantId,
        mediaType: "image/svg+xml",
        bytes,
        actorId: w.theo.actor.id,
        requestId: "dg-605-facts",
      }),
    );
  await w.store.transaction((tx) =>
    tx.themeArtwork.put({
      tenantId: otherTenant,
      mediaType: "image/svg+xml",
      bytes: OTHER,
      actorId: w.theo.actor.id,
      requestId: "other-tenant",
    }),
  );
  const hashes = [sha(SVG), sha(LARGE), sha(OTHER)];
  const factsOf = (tenant) =>
    w.store.transaction((tx) =>
      tx.themeArtwork.facts({
        tenantId: tenant,
        hashes,
        svgBytes: MAX_COLOUR_SVG_BYTES,
        totalBytes: MAX_COLOUR_READ_BYTES,
      }),
    );
  // Tenant A asks for all three hashes and is answered its own two.
  const facts = await factsOf(tenantId);
  assert.deepEqual(
    [...facts.keys()].sort(),
    [sha(SVG), sha(LARGE)].sort(),
    "another tenant's picture is never a fact here",
  );
  const small = facts.get(sha(SVG));
  assert.equal(small.mediaType, "image/svg+xml");
  assert.deepEqual(small.uploadedBy, { id: w.theo.actor.id, name: "Theo" });
  assert.equal(Buffer.from(small.svg).toString(), SVG.toString());
  const large = facts.get(sha(LARGE));
  assert.equal(large.mediaType, "image/svg+xml");
  assert.deepEqual(large.uploadedBy, { id: w.theo.actor.id, name: "Theo" });
  assert.equal(large.svg, null, "an SVG over 64 KiB is not read for colours");
  // Tenant B, asked the same hashes, is answered only its own picture.
  assert.deepEqual([...(await factsOf(otherTenant)).keys()], [sha(OTHER)]);
});

test("a private draft naming an unknown picture saves invalid and is never published", async (t) => {
  const w = await artworkWorld(t);
  const published = await w.approve(
    w.theo,
    await w.propose(w.theo, w.theme.id),
  );
  assert.equal(published.status, 201, published.body);
  const theme = await w.record(w.theme.id);
  const created = await w.post(w.theo, "/api/v1/design-drafts", {
    sourcePublicationId: theme.publicationId,
  });
  assert.equal(created.status, 201, created.body);
  const draftId = created.json.documentId;
  const missing = `sha256:${"d".repeat(64)}`;
  // The draft is private: the save is kept, marked invalid with the unknown-art error.
  await w.save(
    w.theo,
    draftId,
    themeWith(
      { waves: { image: missing, format: "svg", label: "Waves" } },
      "1.1.0",
    ),
  );
  const head = (
    await w.db.query(
      "SELECT d.visibility, r.valid, r.diagnostics FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [draftId],
    )
  ).rows[0];
  assert.equal(head.visibility, "private");
  assert.equal(head.valid, false);
  const found = head.diagnostics.filter((d) => d.code === "unknown-art");
  assert.equal(found.length, 1, JSON.stringify(head.diagnostics));
  assert.ok(found[0].message.includes(missing));
  // Proposed, it is never published. The submission is taken (a proposal checks no validity),
  // but the policy lets nobody approve an invalid submitted revision (policy.mjs,
  // publication.approve: `rev.valid === true`): Theo, who as the Themes owner approved the
  // theme above, sees the approval refused in the review and, like every refused decision,
  // gets not-found from the approval (service-context.mjs requireDecision).
  const draft = await w.record(draftId);
  const submitted = await w.review.submit({
    actor: w.theo.actor,
    input: {
      targetDocumentId: w.theme.id,
      submittedDocumentId: draftId,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: theme.publicationId,
      summary: "Unknown picture",
    },
    requestId: randomUUID(),
  });
  const review = await w.get(
    w.theo,
    `/api/v1/proposals/${submitted.id}/review`,
  );
  assert.equal(review.status, 200, review.body);
  assert.deepEqual(review.json.access.capabilities["publication.approve"], {
    allowed: false,
    reason: "forbidden",
  });
  assertError(await w.approve(w.theo, submitted), 404, "not-found");
  assert.equal((await w.record(w.theme.id)).publicationId, theme.publicationId);
});

/**
 * DG-569: a picture resolves through the theme chain of the design that names it first, then the
 * tenant default theme, then the release. Theme B is the design's own theme (a story design and a
 * document design name it), theme A becomes the tenant default. Theme B replaces streak-light,
 * adds b-mark and retires streak-left; theme A replaces streak-light and adds a-mark. The story
 * contract (what the story player draws from and what the story PDF's grant is built from) and a
 * document's saved diagnostics (what the editor, the paged view and the server PDF flag) follow
 * that order after the default switches from theme B to theme A.
 */
test("DG-569: content on theme B keeps theme B's pictures when the default switches to theme A", async (t) => {
  const w = await artworkWorld(t);
  const picture = (fill) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${fill}"/></svg>`,
    );
  const stored = async (bytes) => {
    const up = await w.upload(w.theo, w.theme.id, { data: dataUrl(bytes) });
    assert.equal(up.status, 200, up.body);
    return up.json.image;
  };
  const streakA = await stored(picture("#aa0000")),
    markA = await stored(picture("#aa00aa")),
    streakB = await stored(picture("#0000bb")),
    markB = await stored(picture("#00bbbb"));
  // Theo also owns Document designs, beside the administrator.
  const documentsId = w.sections["design-documents"].id;
  await w.folders.setGrants({
    actor: w.erin.actor,
    folderId: documentsId,
    input: {
      accessMode: "inherited",
      owners: [w.erin, w.theo].map(w.selection),
      grants: [w.erin, w.theo].map((who) => ({
        principal: w.selection(who),
        role: "folder-owner",
      })),
    },
    ifMatch: (
      await w.reads.folder({ actor: w.erin.actor, folderId: documentsId })
    ).etag,
    requestId: randomUUID(),
  });
  const published = async (folderId, kind, title, manifest) => {
    const doc = (
      await w.content.createDesign({
        actor: w.theo.actor,
        folderId,
        title,
        manifest,
        kind,
        requestId: randomUUID(),
      })
    ).value;
    const approved = await w.approve(w.theo, await w.propose(w.theo, doc.id));
    assert.equal(approved.status, 201, approved.body);
    return doc;
  };
  const themesId = w.sections["design-themes"].id;
  const themeText = (name, label, artwork) =>
    YAML.stringify({ ...THEME, theme: name, label, version: "1.0.0", artwork });
  await published(
    themesId,
    "theme",
    "Theme A",
    themeText("theme-a", "Theme A", {
      "streak-light": { image: streakA, format: "svg" },
      "a-mark": { image: markA, format: "svg", label: "A mark" },
    }),
  );
  await published(
    themesId,
    "theme",
    "Theme B",
    themeText("theme-b", "Theme B", {
      "streak-light": { image: streakB, format: "svg" },
      "b-mark": { image: markB, format: "svg", label: "B mark" },
      "streak-left": null,
    }),
  );
  const designB = readFileSync(
    new URL(
      "../../tests/fixtures/design/whitepaper.document-design.yaml",
      import.meta.url,
    ),
    "utf8",
  )
    .replace(/^design: .*$/m, "design: design-b")
    .replace(/^theme: .*$/m, "theme: theme-b")
    .replace(/^theme-version: .*\n/m, "");
  await published(documentsId, "document-design", "Design B", designB);
  // The story design names theme B too.
  const template = await w.createTemplate(
    w.author,
    "Story design B",
    w.manifest("1.0.0", (m) => {
      m.theme = "theme-b";
    }),
  );
  const templateApproved = await w.publish(template.id);
  assert.equal(templateApproved.status, 201, templateApproved.body);

  const defaults = createDesignDefaultServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const setDefaultTheme = (name) =>
    defaults.setDefault({
      actor: w.erin.actor,
      input: { kind: "theme", name },
      requestId: randomUUID(),
    });
  await setDefaultTheme("theme-b");
  // The tenant's design pieces now come from its default theme (the starter run's fold marker).
  const fold = await foldDesignArtwork({
    store: w.store,
    tenantId,
    administratorEvidence: w.administratorEvidence,
    actor: w.erin.actor,
  });
  assert.ok(["nothing", "folded"].includes(fold.result), fold.result);

  // A document on design B naming theme B's added piece and the piece theme B retires.
  const body = (n) =>
    `---\ntitle: Report\ndesign: design-b\n---\n\n# Report ${n}\n\n::decoration{ref=design/b-mark}\n\n::decoration{ref=design/streak-left}\n`;
  const doc = (
    await w.content.create({
      actor: w.author.actor,
      input: {
        folderId: w.brand.id,
        title: "Report",
        kind: "doc",
        yaml: body(1),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  /** The `bad-ref` decorations of the document's head revision, by the slug they name. */
  const flagged = async () => {
    const head = (
      await w.db.query(
        "SELECT r.diagnostics, convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [doc.id],
      )
    ).rows[0];
    return (head.diagnostics ?? [])
      .filter((d) => d.code === "bad-ref")
      .map((d) =>
        Array.isArray(d.range)
          ? head.text.slice(d.range[0], d.range[1])
          : JSON.stringify(d),
      );
  };
  const contractArtwork = async () => {
    const served = await w.get(
      w.author,
      `/api/v1/story-contract?template=${NAME}`,
    );
    assert.equal(served.status, 200, served.body);
    return served.json.theme.effective.artwork;
  };

  // The default switches from theme B to theme A; the document is saved again under it.
  await setDefaultTheme("theme-a");
  await w.save(w.author, doc.id, body(2));
  // Theme B's added piece is known; the piece theme B retires is flagged, though theme A has it.
  assert.deepEqual(await flagged(), ["design/streak-left"]);

  // DG-569: the check an assistant runs on a text before any save knows the same pieces: the
  // text's own design first, then the default theme. Without a design only the default counts.
  const catalog = createHostedCatalogServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    loadEngine: async () => ({}),
  });
  const slugsOf = (text) =>
    catalog.designSlugs({ actor: w.author.actor, text });
  const ownSlugs = await slugsOf(body(2));
  assert.ok(ownSlugs.includes("b-mark"), "theme B's added piece");
  assert.ok(!ownSlugs.includes("streak-left"), "theme B retires it");
  assert.ok(ownSlugs.includes("a-mark"), "default theme A's own piece");
  const plainSlugs = await slugsOf("# Report\n");
  assert.ok(!plainSlugs.includes("b-mark"), "no design, no piece of theme B");
  assert.ok(plainSlugs.includes("streak-left"), "theme A keeps it");

  // The story's pictures: theme B's first, then theme A's for what theme B does not set.
  const artwork = await contractArtwork();
  assert.equal(artwork["streak-light"]?.image, streakB, "theme B's picture");
  assert.equal(artwork["b-mark"]?.image, markB);
  assert.equal(artwork["streak-left"], null, "theme B retires it");
  assert.equal(
    artwork["a-mark"]?.image,
    markA,
    "a piece theme B lacks falls back to default theme A",
  );
  assert.ok(
    !Object.values(artwork).some((piece) => piece?.image === streakA),
    "never theme A's picture for a piece theme B sets",
  );

  // The story PDF's grant carries exactly those pictures. A stored picture no theme uses and
  // another tenant's picture stay closed, though the story's diagram writes both hashes.
  const loose = (await stored(picture("#00aa00"))).slice(7);
  const foreignBytes = picture("#654321");
  await w.store.transaction((tx) =>
    tx.themeArtwork.put({
      tenantId: randomUUID(),
      mediaType: "image/svg+xml",
      bytes: foreignBytes,
      actorId: w.theo.actor.id,
      requestId: "other-tenant",
    }),
  );
  const foreign = sha(foreignBytes);
  const written = [loose, foreign]
    .map((hash) => `sha256:${hash} /api/catalog/design-art/mark/${hash}.svg`)
    .join(" ");
  const diagram = (
    await w.content.create({
      actor: w.author.actor,
      input: {
        folderId: w.brand.id,
        title: "Hashes",
        kind: "diagram",
        yaml: YAML.stringify({
          diagram: "1",
          title: "Hashes",
          description: written,
          nodes: [{ id: "a", type: "service", label: written }],
        }),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const diagramApproved = await w.publish(diagram.id);
  assert.equal(diagramApproved.status, 201, diagramApproved.body);
  const story = await w.presentation(
    w.author,
    w.brand.id,
    "Pictures",
    `---\nkind: customer-pitch\ntemplate: ${NAME}\ntitle: Pictures\ncustomer: Example\n---\n\n--- {#s-a layout=title-content}\n# Pictures\n\n::diagram{ref="ws/${diagram.id}"}\n`,
  );
  const storyApproved = await w.publish(story.id);
  assert.equal(storyApproved.status, 201, storyApproved.body);
  // As every sign-in stores it: a grant admits only the groups its session holds.
  await w.db.query(
    "UPDATE sessions SET eligibility_checked_at=now(),eligibility_identity_version='1',eligibility_group_ids='[]' WHERE id=$1",
    [w.author.actor.sessionId],
  );
  const origin = "https://atlas.example.test";
  const renderGrants = createRenderGrants({
    keys: [{ id: "k1", key: Buffer.alloc(32, 7) }],
    tenantId,
    origin,
    store: w.store,
  });
  const answers = new Map();
  const drawn = new Error("the job's reads are checked; nothing is drawn");
  const exports = createStoryExports({
    manifests: w.dependencies.storyManifests,
    presentationContracts: w.dependencies.presentationContracts,
    renderGrants,
    records: {},
    renderService: {
      run: async ({ grant }) => {
        for (const hash of [streakB, markB, markA, streakA, loose, foreign].map(
          (image) => image.replace("sha256:", ""),
        ))
          for (const target of [
            `/api/v1/theme-artwork?image=sha256:${hash}`,
            `/api/catalog/design-art/streak-light/${hash}.svg`,
          ])
            answers.set(
              target,
              await renderGrants
                .verify({
                  grant,
                  method: "GET",
                  target,
                  host: new URL(origin).host,
                })
                .then(
                  () => 200,
                  (error) => error.status,
                ),
            );
        throw drawn;
      },
    },
  });
  await assert.rejects(
    exports.thumbnail({
      actor: w.author.actor,
      storyId: story.id,
      scene: "s-a",
      width: 480,
    }),
  );
  const statusOf = (image) =>
    [...answers]
      .filter(([target]) => target.includes(image.replace("sha256:", "")))
      .map(([, status]) => status);
  for (const [image, label] of [
    [streakB, "theme B's streak"],
    [markB, "theme B's mark"],
    [markA, "default theme A's mark"],
  ])
    assert.deepEqual(statusOf(image), [200, 200], label);
  for (const [image, label] of [
    [streakA, "theme A's streak, which theme B replaces"],
    [loose, "a stored picture only the diagram's text names"],
    [foreign, "another tenant's picture the diagram's text names"],
  ])
    assert.deepEqual(statusOf(image), [403, 403], label);
});

test("DG-569: a slide and a document page draw a folded DG-178 picture their own theme does not set", async (t) => {
  const w = await artworkWorld(t);
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const load = async (path) =>
    (
      await runnerImport(`${root}${path}`, {
        root,
        configFile: false,
        logLevel: "error",
      })
    ).module;
  const { storyArtworkUrl } = await load("src/managed/story-artwork.ts");
  const { documentThemeArtSources } = await load(
    "src/managed/document-export/theme-art-sources.ts",
  );
  const picture = (fill) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${fill}"/></svg>`,
    );
  // Rows as DG-178 wrote them: the tables are frozen (schema 82), so the triggers are off here.
  const plant = async (sql, values) => {
    await w.db.query("BEGIN");
    await w.db.query("SET LOCAL session_replication_role = replica");
    await w.db.query(sql, values);
    await w.db.query("COMMIT");
  };
  const plantArt = (
    slug,
    bytes,
    { tenant = tenantId, hash = sha(bytes) } = {},
  ) =>
    plant(
      "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,'image/svg+xml',$4,$5,NULL,$6)",
      [randomUUID(), tenant, slug, bytes, hash, w.erin.actor.id],
    );
  const published = async (name) => {
    const doc = (
      await w.content.createDesign({
        actor: w.theo.actor,
        folderId: w.sections["design-themes"].id,
        title: name,
        manifest: YAML.stringify({
          ...THEME,
          theme: name,
          label: name,
          version: "1.0.0",
          artwork: {},
        }),
        kind: "theme",
        requestId: randomUUID(),
      })
    ).value;
    const approved = await w.approve(w.theo, await w.propose(w.theo, doc.id));
    assert.equal(approved.status, 201, approved.body);
  };
  await published("theme-a");
  await published("theme-b");
  await createDesignDefaultServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  }).setDefault({
    actor: w.erin.actor,
    input: { kind: "theme", name: "theme-a" },
    requestId: randomUUID(),
  });
  const older = picture("#aa5500");
  await plantArt("streak-light", older);
  const fold = await foldDesignArtwork({
    store: w.store,
    tenantId,
    administratorEvidence: w.administratorEvidence,
    actor: w.erin.actor,
  });
  assert.equal(fold.result, "folded");
  const template = await w.createTemplate(
    w.author,
    "Story design B",
    w.manifest("1.0.0", (m) => {
      m.theme = "theme-b";
    }),
  );
  const approved = await w.publish(template.id);
  assert.equal(approved.status, 201, approved.body);

  const served = await w.get(
    w.author,
    `/api/v1/story-contract?template=${NAME}`,
  );
  assert.equal(served.status, 200, served.body);
  const theme = served.json.theme.effective;
  assert.equal(
    theme.artwork["streak-light"]?.image,
    `sha256:${sha(older)}`,
    "theme B lacks the piece, so the default theme's folded picture answers",
  );
  // The fold copied no bytes: only the frozen table holds the picture.
  const copies = await w.db.query(
    "SELECT count(*)::int AS n FROM theme_artwork WHERE content_hash=$1",
    [sha(older)],
  );
  assert.equal(copies.rows[0].n, 0);
  // The very addresses a slide and a document page ask for.
  for (const [address, label] of [
    [storyArtworkUrl("design/streak-light", theme), "slide"],
    [documentThemeArtSources(theme)["design/streak-light"], "document page"],
  ]) {
    const got = await call(w.port, address, { headers: w.headers(w.nick) });
    assert.equal(got.status, 200, `${label}: ${address} ${got.body}`);
    assert.equal(got.body, older.toString(), label);
    assert.equal(got.headers["content-type"], "image/svg+xml");
    assert.match(got.headers["content-security-policy"], /sandbox/);
  }

  // A piece DG-178 added keeps its picture in the other frozen table.
  const added = picture("#0055aa");
  await plant(
    "INSERT INTO hosted_design_pieces(id,tenant_id,slug,entry,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,'added-piece',$3::jsonb,'image/svg+xml',$4,$5,NULL,$6)",
    [
      randomUUID(),
      tenantId,
      JSON.stringify({ label: "Added piece" }),
      added,
      sha(added),
      w.erin.actor.id,
    ],
  );
  const piece = await w.read(w.nick, `sha256:${sha(added)}`);
  assert.equal(piece.status, 200, piece.body);
  assert.equal(piece.body, added.toString());

  // The hash must name the bytes, and another tenant's frozen picture stays closed.
  const claimed = sha(picture("#111111"));
  await plantArt("streak-left", picture("#222222"), { hash: claimed });
  assertError(await w.read(w.nick, `sha256:${claimed}`), 404, "not-found");
  const foreign = picture("#333333");
  await plantArt("streak-left", foreign, { tenant: randomUUID() });
  assertError(await w.read(w.nick, `sha256:${sha(foreign)}`), 404, "not-found");
});
