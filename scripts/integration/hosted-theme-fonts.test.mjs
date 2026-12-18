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
  fontData,
  otfFont,
  ttfFont,
  woff2Font,
} from "../tests/helpers/theme-fonts.mjs";
import { mcpFacade } from "./mcp-facade-fixture.mjs";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";

/**
 * DG-549 part 1: the theme font store (migration 147) over the real routes, services and MCP
 * verbs and a real database. Erin administers; Theo is the named design owner of Themes; Nick
 * is signed in and owns nothing in the Design area.
 *
 * - F1: a WOFF2, TrueType or OpenType file uploads to a theme, is stored once by hash, and a
 *   save naming it is clean.
 * - Owner decision 2026-12-18 (F3 a deviation): a typeface without source or licence saves
 *   clean and is proposed and published like any theme.
 * - Negatives: someone who may not edit the theme is refused; another tenant's font is never
 *   read, and counts as not held at a save.
 * - The MCP verbs font-add, font-list and font-retire on a theme draft.
 *
 * F6 (bundles carry fonts byte for byte) is in managed-design-bundles, which has the bundle
 * world.
 *
 * Run: node scripts/test-managed-db.mjs --suite hosted-theme-fonts
 */
// The fixture's artwork names pictures this tenant does not hold (a save would refuse
// unknown-art), so the theme here has none, as in hosted-theme-artwork.
const THEME = {
  ...YAML.parse(
    readFileSync(
      new URL(
        "../../tests/fixtures/design/corporate.theme.yaml",
        import.meta.url,
      ),
      "utf8",
    ),
  ),
  artwork: {},
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const themeWith = (typefaces, version = "1.0.0") =>
  YAML.stringify({
    ...THEME,
    version,
    fonts: { ...THEME.fonts, display: "House Sans" },
    typefaces,
  });
const FONT_CODES = new Set(["font-unknown", "font-broken"]);

async function fontWorld(t) {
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
      manifest: YAML.stringify({ ...THEME, version: "1.0.0" }),
      kind: "theme",
      requestId: randomUUID(),
    })
  ).value;
  const { headers } = w;
  const upload = (who, documentId, body) =>
    call(w.port, `/api/v1/documents/${documentId}/theme-fonts`, {
      method: "POST",
      headers: headers(who, { "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
  const uploadForm = (who, documentId, bytes) => {
    const boundary = `----atlas${randomUUID()}`;
    return call(w.port, `/api/v1/documents/${documentId}/theme-fonts`, {
      method: "POST",
      headers: headers(who, {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
      }),
      body: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="font"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  };
  const read = (who, font) =>
    call(w.port, `/api/v1/theme-fonts?font=${encodeURIComponent(font)}`, {
      headers: headers(who),
    });
  const drawn = (who, hash, ext) =>
    call(w.port, `/api/catalog/design-font/${hash}.${ext}`, {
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
        summary: "Fonts",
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
  /** The head revision of `documentId`: whether it is valid, and its font diagnostics. */
  const head = async (documentId) => {
    const row = (
      await w.db.query(
        "SELECT r.valid, r.diagnostics FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows[0];
    return {
      valid: row.valid,
      fonts: (row.diagnostics ?? []).filter((d) => FONT_CODES.has(d.code)),
    };
  };
  const rows = async (hash) =>
    (
      await w.db.query(
        "SELECT tenant_id, media_type, font_bytes, uploaded_by FROM theme_fonts WHERE content_hash=$1 ORDER BY tenant_id=$2",
        [hash, tenantId],
      )
    ).rows;
  return {
    ...w,
    settings,
    erin,
    theo,
    nick,
    theme,
    upload,
    uploadForm,
    read,
    drawn,
    save,
    head,
    rows,
  };
}

test("F1: the theme's editor uploads WOFF2, TrueType and OpenType once each; a save naming them is clean", async (t) => {
  const w = await fontWorld(t);
  const regular = woff2Font("regular");
  const first = await w.upload(w.theo, w.theme.id, {
    data: fontData(regular),
  });
  assert.equal(first.status, 200, first.body);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.deepEqual(first.json, {
    font: `sha256:${sha(regular)}`,
    format: "woff2",
    mediaType: "font/woff2",
    byteLength: regular.length,
    created: true,
  });
  // The same bytes again: the same hash, nothing new, no second audit record.
  const audits = async () =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM audit WHERE action='theme-font.upload'",
      )
    ).rows[0].n;
  assert.equal(await audits(), 1);
  const again = await w.upload(w.theo, w.theme.id, {
    data: regular.toString("base64"),
  });
  assert.equal(again.status, 200, again.body);
  assert.equal(again.json.font, first.json.font);
  assert.equal(again.json.created, false);
  assert.equal(await audits(), 1);
  const stored = await w.rows(sha(regular));
  assert.equal(stored.length, 1);
  assert.ok(stored[0].font_bytes.equals(regular));
  assert.equal(stored[0].media_type, "font/woff2");
  assert.equal(stored[0].uploaded_by, w.theo.actor.id);

  // A TrueType file as JSON, an OpenType file as a multipart form; the type is read from the bytes.
  const bold = ttfFont("bold");
  const italic = otfFont("italic");
  const ttf = await w.upload(w.theo, w.theme.id, {
    data: fontData(bold, "font/ttf"),
  });
  assert.equal(ttf.status, 200, ttf.body);
  assert.equal(ttf.json.format, "ttf");
  const otf = await w.uploadForm(w.theo, w.theme.id, italic);
  assert.equal(otf.status, 200, otf.body);
  assert.deepEqual([otf.json.format, otf.json.created], ["otf", true]);

  await w.save(
    w.theo,
    w.theme.id,
    themeWith({
      "House Sans": {
        source: "The house foundry",
        licence: "SIL Open Font License 1.1",
        files: [
          { file: first.json.font, weight: 400, style: "normal" },
          { file: ttf.json.font, weight: 700, style: "normal" },
          { file: otf.json.font, weight: 400, style: "italic" },
        ],
      },
    }),
  );
  assert.deepEqual(await w.head(w.theme.id), { valid: true, fonts: [] });

  // Anyone signed in reads it, with inert headers; the drawing path is immutable and typed.
  const got = await w.read(w.nick, first.json.font);
  assert.equal(got.status, 200, got.body);
  assert.ok(got.bytes.equals(regular));
  assert.equal(got.headers["content-type"], "font/woff2");
  assert.equal(got.headers["cache-control"], "no-store");
  assert.equal(got.headers["x-content-type-options"], "nosniff");
  assert.equal(got.headers["cross-origin-resource-policy"], "same-origin");
  const path = await w.drawn(w.nick, sha(regular), "woff2");
  assert.equal(path.status, 200, path.body);
  assert.ok(path.bytes.equals(regular));
  assert.match(path.headers["cache-control"], /immutable/);
  assertError(await w.drawn(w.nick, sha(regular), "ttf"), 404, "not-found");
  assertError(
    await w.read(w.nick, `sha256:${"e".repeat(64)}`),
    404,
    "not-found",
  );

  // A file that is not a font, or a damaged one, is refused with a sentence and never stored.
  const before = (
    await w.db.query("SELECT count(*)::int AS n FROM theme_fonts")
  ).rows[0].n;
  const notFont = await w.upload(w.theo, w.theme.id, {
    data: Buffer.from("plain text, not a font").toString("base64"),
  });
  assert.equal(notFont.status, 422, notFont.body);
  assert.match(notFont.json.error, /not a font/);
  const cut = woff2Font("cut").subarray(0, 50);
  const damaged = await w.upload(w.theo, w.theme.id, { data: fontData(cut) });
  assert.equal(damaged.status, 422, damaged.body);
  assert.equal(
    (await w.db.query("SELECT count(*)::int AS n FROM theme_fonts")).rows[0].n,
    before,
  );

  // Rows are immutable.
  await assert.rejects(
    w.db.query(
      "UPDATE theme_fonts SET media_type='font/ttf' WHERE content_hash=$1",
      [sha(regular)],
    ),
  );
  await assert.rejects(
    w.db.query("DELETE FROM theme_fonts WHERE content_hash=$1", [sha(regular)]),
  );
});

test("owner decision 2026-12-18: a typeface without source or licence saves clean and is proposed and published", async (t) => {
  const w = await fontWorld(t);
  const plain = woff2Font("plain");
  const sent = await w.upload(w.theo, w.theme.id, { data: fontData(plain) });
  assert.equal(sent.status, 200, sent.body);
  await w.save(
    w.theo,
    w.theme.id,
    themeWith({
      "House Sans": {
        files: [{ file: sent.json.font, weight: 400, style: "normal" }],
      },
    }),
  );
  const saved = await w.head(w.theme.id);
  assert.deepEqual(saved, { valid: true, fonts: [] });
  const all = (
    await w.db.query(
      "SELECT r.diagnostics FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [w.theme.id],
    )
  ).rows[0].diagnostics;
  assert.equal(
    (all ?? []).some((d) => /licen/i.test(`${d.code} ${d.message}`)),
    false,
    JSON.stringify(all),
  );
  const proposal = await w.propose(w.theo, w.theme.id);
  const published = await w.approve(w.theo, proposal);
  assert.equal(published.status, 201, published.body);
  assert.ok((await w.record(w.theme.id)).publicationId);
});

test("someone who may not edit the theme, an unknown document and a document of another kind get 404", async (t) => {
  const w = await fontWorld(t);
  const data = fontData(woff2Font("refused"));
  assertError(await w.upload(w.nick, w.theme.id, { data }), 404, "not-found");
  assertError(
    await w.uploadForm(w.nick, w.theme.id, woff2Font("refused")),
    404,
    "not-found",
  );
  assertError(await w.upload(w.theo, randomUUID(), { data }), 404, "not-found");
  // The owner of a Markdown document may write it, but it is no theme.
  const doc = (
    await w.content.create({
      actor: w.owner.actor,
      input: {
        folderId: w.brand.id,
        title: "Not a theme",
        kind: "doc",
        yaml: "---\ntitle: Not a theme\n---\n\n# Not a theme\n",
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  assertError(await w.upload(w.owner, doc.id, { data }), 404, "not-found");
  assert.equal(
    (await w.db.query("SELECT count(*)::int AS n FROM theme_fonts")).rows[0].n,
    0,
  );
});

test("another tenant's fonts are invisible: not read, not held at a save, not shared on upload", async (t) => {
  const w = await fontWorld(t);
  const otherTenant = randomUUID();
  const other = woff2Font("other");
  const shared = woff2Font("shared");
  for (const bytes of [other, shared])
    await w.store.transaction((tx) =>
      tx.themeFonts.put({
        tenantId: otherTenant,
        mediaType: "font/woff2",
        bytes,
        actorId: w.theo.actor.id,
        requestId: "other-tenant",
      }),
    );
  const otherFont = `sha256:${sha(other)}`;
  assertError(await w.read(w.nick, otherFont), 404, "not-found");
  assertError(await w.drawn(w.nick, sha(other), "woff2"), 404, "not-found");
  // A save naming it warns that the tenant does not hold it; the family falls back.
  await w.save(
    w.theo,
    w.theme.id,
    themeWith({
      "House Sans": {
        files: [{ file: otherFont, weight: 400, style: "normal" }],
      },
    }),
  );
  const saved = await w.head(w.theme.id);
  assert.equal(saved.valid, true);
  assert.deepEqual(
    saved.fonts.map((d) => [d.code, d.severity]),
    [["font-unknown", "warning"]],
  );
  assert.ok(saved.fonts[0].message.includes(sha(other)));
  // Bytes another tenant holds are stored anew for this tenant.
  const mine = await w.upload(w.theo, w.theme.id, { data: fontData(shared) });
  assert.equal(mine.status, 200, mine.body);
  assert.equal(mine.json.created, true);
  assert.deepEqual(
    (await w.rows(sha(shared))).map((row) => row.tenant_id),
    [otherTenant, tenantId],
  );
});

test("MCP: font-add, font-list and font-retire change only the person's own theme draft", async (t) => {
  const w = await fontWorld(t);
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
  const { design } = mcpFacade(w, w.settings);
  const ok = (answer) => {
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  const listed = ok(
    await design(w.theo, { verb: "font-list", documentId: draftId }),
  );
  assert.deepEqual([listed.draft, listed.typefaces], [true, []]);

  // Someone else is refused before anything is stored.
  const regular = woff2Font("mcp-regular");
  const refused = await design(w.nick, {
    verb: "font-add",
    documentId: draftId,
    expectedRevision: listed.revisionId,
    family: "House Sans",
    data: regular.toString("base64"),
  });
  assert.equal(refused.ok, false, JSON.stringify(refused.value));
  assert.equal((await w.rows(sha(regular))).length, 0);

  // A new family with no source or licence: stored and written.
  const added = ok(
    await design(w.theo, {
      verb: "font-add",
      documentId: draftId,
      expectedRevision: listed.revisionId,
      family: "House Sans",
      data: regular.toString("base64"),
    }),
  );
  assert.deepEqual(
    [added.family, added.font, added.format, added.changed],
    ["House Sans", `sha256:${sha(regular)}`, "woff2", true],
  );
  assert.equal((await w.rows(sha(regular))).length, 1);

  // A second weight by the hash of a file Atlas already holds.
  const bold = ttfFont("mcp-bold");
  const sent = await w.upload(w.theo, draftId, {
    data: fontData(bold, "font/ttf"),
  });
  assert.equal(sent.status, 200, sent.body);
  const again = ok(
    await design(w.theo, { verb: "font-list", documentId: draftId }),
  );
  ok(
    await design(w.theo, {
      verb: "font-add",
      documentId: draftId,
      expectedRevision: again.revisionId,
      family: "House Sans",
      font: sent.json.font,
      weight: 700,
      licence: "SIL Open Font License 1.1",
    }),
  );
  const both = ok(
    await design(w.theo, { verb: "font-list", documentId: draftId }),
  );
  assert.equal(both.typefaces.length, 1);
  assert.equal(both.typefaces[0].licence, "SIL Open Font License 1.1");
  assert.equal(both.typefaces[0].source, undefined);
  assert.deepEqual(
    both.typefaces[0].files.map((f) => [f.file, f.weight, f.stored, f.usable]),
    [
      [`sha256:${sha(regular)}`, 400, true, true],
      [sent.json.font, 700, true, true],
    ],
  );
  assert.deepEqual(await w.head(draftId), { valid: true, fonts: [] });

  // A hash Atlas does not hold is refused; the draft does not move.
  const missing = await design(w.theo, {
    verb: "font-add",
    documentId: draftId,
    expectedRevision: both.revisionId,
    family: "House Sans",
    font: `sha256:${"f".repeat(64)}`,
    weight: 300,
  });
  assert.equal(missing.ok, false, JSON.stringify(missing.value));
  assert.equal((await w.record(draftId)).headRevisionId, both.revisionId);

  // Retired: the family is null in the draft's text.
  const retired = ok(
    await design(w.theo, {
      verb: "font-retire",
      documentId: draftId,
      expectedRevision: both.revisionId,
      family: "House Sans",
    }),
  );
  assert.equal(retired.changed, true);
  const after = ok(
    await design(w.theo, { verb: "font-list", documentId: draftId }),
  );
  assert.deepEqual(
    after.typefaces.map((f) => [f.family, f.retired, f.files.length]),
    [["House Sans", true, 0]],
  );
  // The published theme was never touched.
  assert.equal(
    (await w.record(w.theme.id)).headRevisionId,
    theme.headRevisionId,
  );
});
