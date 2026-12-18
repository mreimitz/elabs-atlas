import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import YAML from "yaml";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  jpegPicture,
  svgPicture,
  WEBP_PICTURE,
} from "../tests/helpers/theme-pictures.mjs";
import { ttfFont, woff2Font } from "../tests/helpers/theme-fonts.mjs";
import { packageWorld, paperText, THEME } from "./design-packages-fixture.mjs";
import { mcpFacade } from "./mcp-facade-fixture.mjs";
import { call } from "./template-versions-fixture.mjs";

/**
 * DG-551 on PostgreSQL: a whole theme package in and out as one bundle, its files over links,
 * driven the way an AI session drives it: MCP calls for the decisions, plain HTTP for the files.
 *
 * - B1, B2, B7: a brand with 49 pictures arrives in one upload pass and one import call; the
 *   same again sends no picture and writes nothing. A story design and a document design name
 *   the same background picture.
 * - B3: a used, expired, unknown or wrong link is refused, and so is one whose key was revoked
 *   or whose person lost the right.
 * - B4: exported and imported into another server, the bundle comes back byte for byte.
 * - B5: who owns no Design section gets no link; who owns one changes only that one.
 * - B8 and broken bundles: refused, nothing written.
 * - DG-549 F6: a theme's font files go in and out with its pictures, byte for byte.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-design-bundles
 */
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const LINK_REFUSED =
  "This link is not valid or has expired. Ask for a new one.";
const SLUG = "harbour";

/** 49 pictures: 47 small drawings, one photo of about 2 MB and one WebP. */
function brandPictures() {
  const pictures = {
    background: {
      bytes: jpegPicture({ atLeast: 2_000_000, mark: "harbour" }),
      format: "jpeg",
      kind: "background",
    },
    photo: { bytes: WEBP_PICTURE, format: "webp", kind: "photo" },
  };
  for (let at = 1; at <= 47; at++)
    pictures[`icon-${at}`] = {
      bytes: svgPicture(`icon ${at}`),
      format: "svg",
      kind: "icon",
    };
  return pictures;
}
const themeOf = (pictures, accent = "#009845") => {
  const { logos: _logos, ...theme } = THEME;
  return YAML.stringify({
    ...theme,
    theme: SLUG,
    label: "Harbour",
    version: "1.0.0",
    brand: { ...THEME.brand, accent },
    artwork: Object.fromEntries(
      Object.entries(pictures).map(([slug, { bytes, format, kind }]) => [
        slug,
        { image: `sha256:${sha(bytes)}`, format, kind },
      ]),
    ),
  });
};
/** The bundle a brand's script writes: a theme, a story design and a document design. */
function brandBundle(d, pictures, { accent } = {}) {
  const designs = [
    { kind: "theme", name: SLUG, text: themeOf(pictures, accent) },
    {
      kind: "story-template",
      name: "harbour-deck",
      text: d.w.manifest("1.0.0", (m) => {
        m.template = "harbour-deck";
        m.theme = SLUG;
        m.artwork = {
          ...m.artwork,
          harbour: { ref: "design/background", anchor: "full", flip: false },
        };
      }),
    },
    {
      kind: "document-design",
      name: "harbour-paper",
      text: paperText("1.0.0", {
        design: "harbour-paper",
        theme: SLUG,
        zones: {
          cover: {
            content: { art: "background" },
            on: "cover",
            anchor: "right-middle",
            size: 0.75,
          },
        },
      }),
    },
  ];
  return {
    format: "atlas-design-bundle",
    version: 1,
    package: `# The harbour brand.\npackage: ${SLUG}\nlabel: Harbour\nversion: 1.0.0\ntheme: ${SLUG}\ntheme-version: 1.0.0\nstory-designs:\n  harbour-deck: 1.0.0\ndocument-designs:\n  harbour-paper: 1.0.0\n`,
    designs,
  };
}

async function bundleWorld(t) {
  const d = await packageWorld(t);
  const { w } = d;
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  };
  const mcp = mcpFacade(w, settings);
  /** `who` as their AI session: a personal API key instead of the browser session. */
  const keyOf = async (who) => {
    const id = randomUUID();
    const at = new Date();
    await w.store.transaction((tx) =>
      tx.apiKeys.create({
        id,
        tenantId,
        subjectId: who.actor.id,
        name: "Design script",
        prefix: "atlas_test01",
        secretHash: sha(Buffer.from(id)),
        createdAt: at,
        expiresAt: null,
        evidence: { checkedAt: at, identityVersion: "1", groupIds: [] },
      }),
    );
    return {
      actor: {
        ...who.actor,
        credential: "api-key",
        sessionId: id,
        sessionVersion: "1",
        verifiedAt: +at,
      },
    };
  };
  /** A verb that must succeed: its answer. Counts calls and every character of them. */
  const traffic = { calls: 0, text: "" };
  const ask = async (who, args) => {
    const answer = await mcp.design(who, args);
    traffic.calls++;
    traffic.text += JSON.stringify(args) + JSON.stringify(answer.value);
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  const refusal = async (who, args, code) => {
    const answer = await mcp.design(who, args);
    assert.equal(answer.ok, false, JSON.stringify(answer.value));
    assert.equal(answer.value.code, code, JSON.stringify(answer.value));
    return answer.value;
  };
  /** A file over a link, without any cookie or header of a person. */
  const send = (url, file, bytes) =>
    call(w.port, `${new URL(url).pathname}/${file}`, {
      method: "PUT",
      headers: { "Content-Length": Buffer.byteLength(bytes) },
      body: bytes,
    });
  const fetchFile = (url, file) =>
    call(w.port, `${new URL(url).pathname}/${file}`);
  /** What an agent's script does: the bundle, then each picture the answer lacks. */
  const upload = async (who, bundle, pictures) => {
    const link = await ask(who, { verb: "upload-links" });
    const first = await send(link.url, "bundle", JSON.stringify(bundle));
    assert.equal(first.status, 200, first.body);
    const byHash = new Map(
      Object.values(pictures).map(({ bytes }) => [sha(bytes), bytes]),
    );
    for (const hash of first.json.missing) {
      const sent = await send(link.url, hash, byHash.get(hash));
      assert.equal(sent.status, 200, sent.body);
    }
    return { ...link, missing: first.json.missing };
  };
  /** What a refused or repeated call must leave as it was. */
  const stored = async () => ({
    ...(await d.written()),
    ...(
      await w.db.query(
        "SELECT (SELECT count(*)::int FROM theme_artwork) AS artwork,(SELECT count(*)::int FROM documents) AS documents",
      )
    ).rows[0],
  });
  /** `who`'s package draft proposed as a new package and approved by the administrator. */
  const release = async (who, draftId) => {
    const draft = await w.record(draftId);
    const submitted = await w.post(who, "/api/v1/proposals", {
      targetFolderId: d.sections["design-themes"].id,
      submittedDocumentId: draftId,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: null,
      summary: "The harbour brand",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const approved = await w.approve(d.erin, submitted.json);
    assert.equal(approved.status, 201, approved.body);
  };
  const harbour = async () =>
    (
      await w.db.query(
        "SELECT id FROM documents WHERE kind='design-package' AND publication_id IS NOT NULL AND title='Harbour'",
      )
    ).rows[0].id;
  return {
    ...d,
    keyOf,
    traffic,
    ask,
    refusal,
    send,
    fetchFile,
    upload,
    stored,
    release,
    harbour,
  };
}

test("B1, B2, B7: 49 pictures and three designs arrive in one pass, once", async (t) => {
  const d = await bundleWorld(t);
  const { w, paula, ask, traffic } = d;
  const agent = await d.keyOf(paula);
  const pictures = brandPictures();
  assert.equal(Object.keys(pictures).length, 49);
  const bundle = brandBundle(d, pictures);

  const sent = await d.upload(agent, bundle, pictures);
  assert.equal(sent.missing.length, 49);
  assert.match(
    sent.url,
    /^https:\/\/[^/]+\/api\/v1\/design-transfers\/[\w-]{43}$/,
  );
  assert.ok(Date.parse(sent.expiresAt) - Date.now() <= 15 * 60_000);
  const made = await ask(agent, {
    verb: "bundle-import",
    uploadId: sent.uploadId,
  });
  assert.deepEqual(
    [made.created, made.changed, made.pictures, made.leftOut],
    [true, true, 49, []],
  );
  assert.deepEqual(
    made.designs.map((x) => [x.kind, x.name, x.change]),
    bundle.designs.map((x) => [x.kind, x.name, "new"]),
  );

  // Two calls, and nothing of a picture or a design's text in either.
  assert.equal(traffic.calls, 2);
  assert.ok(traffic.text.length < 6000, `${traffic.text.length} characters`);
  assert.equal(traffic.text.includes("<svg"), false);

  // The draft holds every file and every text as sent.
  const draft = await w.record(made.package.documentId);
  assert.equal(draft.ownerId, paula.actor.id);
  assert.equal(draft.publicationId, null);
  assert.equal(await d.revisionText(draft.headRevisionId), bundle.package);
  for (const [at, design] of made.designs.entries())
    assert.equal(
      await d.revisionText((await w.record(design.documentId)).headRevisionId),
      bundle.designs[at].text,
      design.name,
    );
  for (const { bytes } of Object.values(pictures)) {
    const { rows } = await w.db.query(
      "SELECT image_bytes,uploaded_by FROM theme_artwork WHERE content_hash=$1",
      [sha(bytes)],
    );
    assert.equal(rows.length, 1);
    assert.ok(rows[0].image_bytes.equals(bytes));
    assert.equal(rows[0].uploaded_by, paula.actor.id);
  }

  // B2: the same brand again sends no picture and writes nothing.
  const before = await d.stored();
  const again = await d.upload(agent, bundle, pictures);
  assert.deepEqual(again.missing, []);
  const same = await ask(agent, {
    verb: "bundle-import",
    uploadId: again.uploadId,
  });
  assert.deepEqual([same.created, same.changed], [false, false]);
  assert.equal(same.package.documentId, made.package.documentId);
  assert.ok(same.designs.every((x) => x.change === "unchanged"));
  assert.deepEqual(await d.stored(), before);

  // One design changed: only its draft gets a revision.
  const warmer = await ask(agent, {
    verb: "bundle-import",
    bundle: brandBundle(d, pictures, { accent: "#0a7f5c" }),
  });
  assert.deepEqual(
    warmer.designs.map((x) => x.change),
    ["new", "unchanged", "unchanged"],
  );
  assert.equal((await d.stored()).revisions, before.revisions + 1);

  // Approved, the published package is the bundle: importing it opens no draft.
  await d.release(paula, made.package.documentId);
  const after = await d.stored();
  const published = await ask(agent, {
    verb: "bundle-import",
    bundle: brandBundle(d, pictures, { accent: "#0a7f5c" }),
  });
  assert.deepEqual(
    [published.created, published.changed, published.package.documentId],
    [false, false, null],
  );
  assert.equal(published.package.publishedDocumentId, await d.harbour());
  assert.deepEqual(await d.stored(), after);

  // The next version: the person's draft of it, with the one design that differs.
  const next = await ask(agent, {
    verb: "bundle-import",
    bundle: brandBundle(d, pictures, { accent: "#0b6e8f" }),
  });
  assert.deepEqual(
    [next.created, next.designs.map((x) => x.change)],
    [true, ["changed", "unchanged", "unchanged"]],
  );
  assert.equal(next.package.publishedDocumentId, await d.harbour());
});

test("B4: exported and imported into another server, a package is the same byte for byte", async (t) => {
  const from = await bundleWorld(t);
  const to = await bundleWorld(t);
  const pictures = brandPictures();
  const agent = await from.keyOf(from.paula);
  const sent = await from.upload(agent, brandBundle(from, pictures), pictures);
  const made = await from.ask(agent, {
    verb: "bundle-import",
    uploadId: sent.uploadId,
  });

  /** The bundle and the pictures an export gives, as a script fetches them. */
  const download = async (d, who, documentId) => {
    const link = await d.ask(who, { verb: "bundle-export", documentId });
    const text = await d.fetchFile(link.url, "bundle");
    assert.equal(text.status, 200, text.body);
    assert.equal(text.headers["content-type"], "application/json");
    const files = {};
    for (const { hash, mediaType, bytes } of text.json.files) {
      const file = await d.fetchFile(link.url, hash);
      assert.equal(file.status, 200, file.body);
      assert.equal(file.headers["content-type"], mediaType);
      assert.equal(file.headers["x-content-type-options"], "nosniff");
      assert.equal(file.headers["content-disposition"], "attachment");
      assert.equal(file.bytes.length, bytes);
      assert.equal(sha(file.bytes), hash);
      files[hash] = { bytes: file.bytes };
    }
    assert.equal(link.pictureCount, 49);
    assert.equal(Object.keys(files).length, 49);
    return { link, text: text.bytes, bundle: text.json, files };
  };

  // From the person's own draft, and from the published package.
  const drafted = await download(from, agent, made.package.documentId);
  assert.deepEqual(
    drafted.bundle.designs,
    brandBundle(from, pictures).designs,
    "the texts as they were sent",
  );
  await from.release(from.paula, made.package.documentId);
  const published = await download(from, agent, await from.harbour());
  // Anyone signed in reads a published package, so anyone's key exports it.
  const reader = await from.keyOf(from.nick);
  assert.ok(
    (await download(from, reader, await from.harbour())).text.equals(
      published.text,
    ),
  );
  // A draft is its owner's alone.
  const own = await from.ask(agent, {
    verb: "draft",
    packageId: await from.harbour(),
  });
  await from.refusal(
    reader,
    { verb: "bundle-export", documentId: own.documentId },
    "not-found",
  );
  // A package that names a design nobody has is not half exported, and the refusal says so.
  const ownText = (
    await from.ask(agent, { verb: "read", documentId: own.documentId })
  ).text;
  await from.saveDraft(
    from.paula,
    own.documentId,
    ownText.replace("harbour-deck: ", "harbour-lost: 1.0.0\n  harbour-deck: "),
  );
  const lost = await from.refusal(
    agent,
    { verb: "bundle-export", documentId: own.documentId },
    "validation-failed",
  );
  assert.equal(
    lost.error,
    "This theme package was not exported. It names the story design harbour-lost, which does not exist. Take it out of the package, or add a draft of it.",
  );

  // The other server never saw this brand.
  const other = await to.keyOf(to.paula);
  const moved = await to.upload(other, published.bundle, published.files);
  assert.equal(moved.missing.length, 49);
  const arrived = await to.ask(other, {
    verb: "bundle-import",
    uploadId: moved.uploadId,
  });
  const back = await download(to, other, arrived.package.documentId);
  assert.ok(back.text.equals(published.text), "the draft there");
  await to.release(to.paula, arrived.package.documentId);
  const there = await download(to, other, await to.harbour());
  assert.ok(there.text.equals(published.text), "the published package there");

  // Each file of a download once.
  for (const file of ["bundle", sha(pictures.photo.bytes)]) {
    const twice = await to.fetchFile(there.link.url, file);
    assert.equal(twice.status, 409, twice.body);
  }
  // A download link takes nothing.
  const put = await to.send(there.link.url, "bundle", "{}");
  assert.equal(put.status, 404, put.body);
  assert.equal(put.json.error, LINK_REFUSED);
});

test("B3, B5: a link is worth no more than its key, its person, its files and its minutes", async (t) => {
  const d = await bundleWorld(t);
  const { w, paula, theo, dora, nick, ask, refusal, send } = d;
  const drawing = svgPicture("one");
  const hash = sha(drawing);
  const refused = (response, status = 404, message = LINK_REFUSED) => {
    assert.equal(response.status, status, response.body);
    if (message) assert.equal(response.json.error, message);
  };

  // B5: no Design section, no link; a browser session has the ordinary routes instead.
  for (const who of [nick, dora])
    await refusal(await d.keyOf(who), { verb: "upload-links" }, "not-found");
  await refusal(paula, { verb: "upload-links" }, "not-found");

  const agent = await d.keyOf(theo);
  const first = await ask(agent, { verb: "upload-links", files: [hash] });
  assert.deepEqual(first.missing, [hash]);
  const { rows } = await w.db.query(
    "SELECT token_hash,actor FROM design_transfers WHERE id=$1",
    [first.uploadId],
  );
  const token = first.url.split("/").at(-1);
  assert.equal(rows[0].token_hash, sha(Buffer.from(token)));
  assert.equal(JSON.stringify(rows).includes(token), false);

  // Wrong bytes, a file the link does not name, an unknown token: refused, nothing used up.
  const wrong = await send(first.url, hash, svgPicture("two"));
  refused(wrong, 422, null);
  refused(await send(first.url, sha(svgPicture("two")), svgPicture("two")));
  refused(await send(first.url.replace(token, "A".repeat(43)), hash, drawing));
  refused(await d.fetchFile(first.url, hash));
  const sent = await send(first.url, hash, drawing);
  assert.deepEqual(
    [sent.status, sent.json],
    [200, { file: hash, created: true }],
  );

  // B3: used once.
  const twice = await send(first.url, hash, drawing);
  refused(twice, 409, null);
  assert.equal(twice.json.code, "conflict");

  // B3: expired. The bundle it brought stays for the key's next call, for 15 minutes.
  const bundle = JSON.stringify(brandBundle(d, {}));
  const brought = await ask(agent, { verb: "upload-links" });
  assert.equal((await send(brought.url, "bundle", bundle)).status, 200);
  const late = await ask(agent, { verb: "upload-links" });
  const age = (id, minutes) =>
    w.db.query(
      "UPDATE design_transfers SET created_at=now()-make_interval(mins=>$2),expires_at=now()-make_interval(mins=>$2)+interval '1 minute' WHERE id=$1",
      [id, minutes],
    );
  await age(late.uploadId, 2);
  refused(await send(late.url, "bundle", bundle));
  await age(brought.uploadId, 2);
  const stranger = await d.keyOf(paula);
  const importIt = { verb: "bundle-import", uploadId: brought.uploadId };
  assert.match(
    (await refusal(stranger, importIt, "validation-failed")).error,
    /does not exist/,
  );
  // Theo owns Themes alone: the bundle's story design is not theirs to make.
  const before = await d.stored();
  await refusal(agent, importIt, "not-found");
  assert.deepEqual(await d.stored(), before);
  await age(brought.uploadId, 16);
  assert.match(
    (await refusal(agent, importIt, "validation-failed")).error,
    /more than 15 minutes old/,
  );
  // The next link sweeps it away.
  await ask(agent, { verb: "upload-links" });
  assert.equal(
    (
      await w.db.query("SELECT 1 FROM design_transfers WHERE id=$1", [
        brought.uploadId,
      ])
    ).rowCount,
    0,
  );

  // The right withdrawn while the link is open.
  const other = svgPicture("three");
  const withdrawn = await ask(agent, {
    verb: "upload-links",
    files: [sha(other)],
  });
  const folderId = d.sections["design-themes"].id;
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const people = [d.erin, paula];
  await d.folders.setGrants({
    actor: d.erin.actor,
    folderId,
    input: {
      accessMode: "inherited",
      owners: people.map(selection),
      grants: people.map((who) => ({
        principal: selection(who),
        role: "folder-owner",
      })),
    },
    ifMatch: (await d.reads.folder({ actor: d.erin.actor, folderId })).etag,
    requestId: randomUUID(),
  });
  refused(await send(withdrawn.url, sha(other), other));

  // The key revoked while the link is open.
  const revoked = await d.keyOf(paula);
  const open = await ask(revoked, {
    verb: "upload-links",
    files: [sha(other)],
  });
  await w.store.transaction(
    (tx) =>
      tx.apiKeys.revoke({
        tenantId,
        subjectId: paula.actor.id,
        id: revoked.actor.sessionId,
        now: new Date(),
      }),
    { policyMutation: true },
  );
  refused(await send(open.url, sha(other), other));
  assert.equal(
    (
      await w.db.query("SELECT 1 FROM theme_artwork WHERE content_hash=$1", [
        sha(other),
      ])
    ).rowCount,
    0,
  );
});

test("B8: a picture with a script and a bundle that does not fit are refused, nothing written", async (t) => {
  const d = await bundleWorld(t);
  const { paula, ask, refusal, send } = d;
  const agent = await d.keyOf(paula);
  const scripted = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  const before = await d.stored();
  const { url } = await ask(agent, {
    verb: "upload-links",
    files: [sha(scripted)],
  });
  const picture = await send(url, sha(scripted), scripted);
  assert.equal(picture.status, 422, picture.body);

  const good = brandBundle(d, {});
  for (const [what, bundle, words] of [
    ["not JSON", "{", /not valid JSON/],
    ["another format", { ...good, format: "zip" }, /format is/],
    [
      "a design the package does not name",
      {
        ...good,
        designs: [...good.designs, { ...good.designs[1], name: "other" }],
      },
      /does not name it/,
    ],
  ]) {
    const response = await send(
      url,
      "bundle",
      typeof bundle === "string" ? bundle : JSON.stringify(bundle),
    );
    assert.equal(response.status, 422, `${what}: ${response.body}`);
    assert.match(response.json.error, words, what);
  }

  // A picture nobody sent: the import names it and makes nothing.
  const unsent = brandBundle(d, { photo: brandPictures().photo });
  const lacking = await refusal(
    agent,
    { verb: "bundle-import", bundle: unsent },
    "validation-failed",
  );
  assert.match(lacking.error, /not in Atlas yet, so nothing was imported/);
  // A design with errors and a design that is nowhere: the reasons, nothing made.
  const broken = structuredClone(good);
  broken.designs[2].text = broken.designs[2].text.replace(
    /^family: .*$/m,
    "family: no-such-family",
  );
  for (const [bundle, words] of [
    [broken, /The document design harbour-paper has errors: family must be/],
    [{ ...good, designs: good.designs.slice(0, 2) }, /harbour-paper/],
  ]) {
    const answer = await d.refusal(
      agent,
      { verb: "bundle-import", bundle },
      "validation-failed",
    );
    assert.match(answer.error, /^Nothing was imported\. /);
    assert.match(answer.error, words);
  }
  assert.deepEqual(await d.stored(), before);

  // What only the save finds, a picture too large for its piece, is named the same way: for a
  // design that does not exist yet, and for one the person already has a draft of.
  const pictures = { background: brandPictures().background };
  const heavy = brandBundle(d, {
    background: { ...pictures.background, kind: "icon" },
  });
  await d.upload(agent, heavy, pictures);
  for (const state of ["new", "open draft"]) {
    if (state === "open draft")
      await ask(agent, {
        verb: "bundle-import",
        bundle: brandBundle(d, pictures),
      });
    const held = await d.stored();
    const { error } = await refusal(
      agent,
      { verb: "bundle-import", bundle: heavy },
      "validation-failed",
    );
    assert.match(
      error,
      /^Nothing was imported\. The theme harbour has errors: artwork\.background is /,
      state,
    );
    assert.deepEqual(await d.stored(), held, state);
  }
});

test("DG-549 F6: a theme's font files travel with its bundle, byte for byte", async (t) => {
  const from = await bundleWorld(t);
  const to = await bundleWorld(t);
  const pictures = brandPictures();
  const fonts = {
    "font-regular": { bytes: woff2Font("harbour"), mediaType: "font/woff2" },
    "font-bold": { bytes: ttfFont("harbour-bold"), mediaType: "font/ttf" },
  };
  const bundle = brandBundle(from, pictures);
  const theme = YAML.parse(bundle.designs[0].text);
  theme.fonts = { ...theme.fonts, display: "Harbour Sans" };
  // No licence: the owner's decision of 2026-12-18 asks for none.
  theme.typefaces = {
    "Harbour Sans": {
      source: "The harbour foundry",
      files: [
        {
          file: `sha256:${sha(fonts["font-regular"].bytes)}`,
          weight: 400,
          style: "normal",
        },
        {
          file: `sha256:${sha(fonts["font-bold"].bytes)}`,
          weight: 700,
          style: "normal",
        },
      ],
    },
  };
  bundle.designs[0].text = YAML.stringify(theme);
  const files = { ...pictures, ...fonts };

  // In: the fonts are asked for like the pictures and stored in the font store.
  const agent = await from.keyOf(from.paula);
  const sent = await from.upload(agent, bundle, files);
  assert.equal(sent.missing.length, 51);
  const made = await from.ask(agent, {
    verb: "bundle-import",
    uploadId: sent.uploadId,
  });
  assert.equal(made.created, true);
  for (const { bytes, mediaType } of Object.values(fonts)) {
    const { rows } = await from.w.db.query(
      "SELECT font_bytes,media_type,uploaded_by FROM theme_fonts WHERE content_hash=$1",
      [sha(bytes)],
    );
    assert.equal(rows.length, 1);
    assert.ok(rows[0].font_bytes.equals(bytes));
    assert.equal(rows[0].media_type, mediaType);
    assert.equal(rows[0].uploaded_by, from.paula.actor.id);
  }
  const themeDraft = made.designs.find((x) => x.kind === "theme").documentId;
  const head = (
    await from.w.db.query(
      "SELECT r.valid,r.diagnostics FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [themeDraft],
    )
  ).rows[0];
  assert.equal(head.valid, true);
  assert.deepEqual(
    (head.diagnostics ?? []).filter((x) => x.code.startsWith("font-")),
    [],
  );

  /** An export as a script fetches it: the bundle's text and every file by its hash. */
  const download = async (d, who, documentId) => {
    const link = await d.ask(who, { verb: "bundle-export", documentId });
    const text = await d.fetchFile(link.url, "bundle");
    assert.equal(text.status, 200, text.body);
    const got = {};
    for (const { hash, mediaType, bytes } of text.json.files) {
      const file = await d.fetchFile(link.url, hash);
      assert.equal(file.status, 200, file.body);
      assert.equal(file.headers["content-type"], mediaType);
      assert.equal(file.bytes.length, bytes);
      assert.equal(sha(file.bytes), hash);
      got[hash] = { bytes: file.bytes, mediaType };
    }
    return { text: text.bytes, bundle: text.json, files: got };
  };
  const out = await download(from, agent, made.package.documentId);
  assert.equal(Object.keys(out.files).length, 51);
  for (const { bytes, mediaType } of Object.values(fonts)) {
    const file = out.files[sha(bytes)];
    assert.ok(file, "the font is listed");
    assert.ok(file.bytes.equals(bytes), "byte for byte");
    assert.equal(file.mediaType, mediaType);
  }

  // Into a server that never saw the brand, and out again: the same bundle.
  const other = await to.keyOf(to.paula);
  const moved = await to.upload(other, out.bundle, out.files);
  assert.equal(moved.missing.length, 51);
  const arrived = await to.ask(other, {
    verb: "bundle-import",
    uploadId: moved.uploadId,
  });
  const back = await download(to, other, arrived.package.documentId);
  assert.ok(back.text.equals(out.text), "the bundle there");
  for (const { bytes } of Object.values(fonts))
    assert.ok(back.files[sha(bytes)].bytes.equals(bytes));
});
