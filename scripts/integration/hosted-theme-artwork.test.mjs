import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";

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
  return { ...w, erin, theo, nick, theme, upload, read, save };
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
