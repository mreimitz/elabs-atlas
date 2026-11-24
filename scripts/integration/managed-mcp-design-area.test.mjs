import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-335 deliverable D: the MCP design facade (server/managed/mcp/design-area-tools.mjs) against
 * the Design routes on PostgreSQL, through the composed adapters. Erin administers; Theo is the
 * named design owner of Design > Themes; Rita reads Themes (as everyone signed in does) and is
 * the reader the area verb compares; Nick is signed in and holds nothing there. Rita and Nick
 * are the same access class (a curated area takes no reader grants); both are kept so each
 * refusal is checked for two people. Each allowed
 * verb gives what the route gives the same person; each refusal is the
 * route's status code and sentence, and nothing is written.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-mcp-design-area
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
const SVG_REPLACED = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#654321"/></svg>',
);
const SVG_PUBLISHED = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#0a7f5c"/></svg>',
);
const SCRIPTED = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
const dataUrl = (bytes) =>
  `data:image/svg+xml;base64,${bytes.toString("base64")}`;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function designWorld(t) {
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
    rita = await w.employee("Rita"),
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
  const themes = sections["design-themes"].id;
  await folders.setGrants({
    actor: erin.actor,
    folderId: themes,
    input: {
      accessMode: "inherited",
      owners: [erin, theo].map(selection),
      // Co-owner grants only: inside the Design area an inherited folder takes no reader
      // grant (policy.mjs curatedFolderAccess); Rita reads through the area root's
      // everyone-signed-in grant.
      grants: [erin, theo].map((who) => ({
        principal: selection(who),
        role: "folder-owner",
      })),
    },
    ifMatch: (await reads.folder({ actor: erin.actor, folderId: themes })).etag,
    requestId: randomUUID(),
  });
  const theme = (
    await w.content.createDesign({
      actor: theo.actor,
      folderId: themes,
      title: "House theme",
      manifest: YAML.stringify({ ...THEME, version: "1.0.0", artwork: {} }),
      kind: "theme",
      requestId: randomUUID(),
    })
  ).value;
  const published = await w.approve(theo, await w.propose(theo, theme.id));
  assert.equal(published.status, 201, published.body);

  // The facade as /mcp builds it (routes/mcp.mjs and composition.mjs): the composed adapters,
  // every revision an MCP verb writes stored with kind "mcp", the composed design adapter,
  // and (DG-343 D4c) the generic retry key's store with the reads its replay checks.
  const retries = createMcpRetries(settings);
  const deps = w.dependencies;
  assert.equal(typeof deps.personal?.designArea, "function");
  assert.equal(typeof deps.presentationContracts?.designImpact, "function");
  assert.equal(typeof deps.themeArtwork?.upload, "function");
  // The design adapter as composition.mjs builds it once for /mcp.
  assert.equal(typeof deps.design?.impact, "function");
  assert.equal(typeof deps.design?.uploadArtwork, "function");
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: {
        ...deps.writes,
        saveRevision: (args) =>
          deps.writes.saveRevision({ ...args, revisionKind: "mcp" }),
      },
      copies: deps.copies,
      proposals: deps.proposals,
      personal: deps.personal,
      design: deps.design,
    }),
    retries: {
      find: (args) => retries.find(args),
      record: (args) => retries.record(args),
      readDocument: (args) => deps.reads.getDocument(args),
      readFolder: (args) => deps.reads.getFolder(args),
    },
  });
  const design = async (who, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "design", arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: Buffer.byteLength(JSON.stringify(args)) + 256,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  const upload = (who, documentId, bytes) =>
    call(w.port, `/api/v1/documents/${documentId}/theme-artwork`, {
      method: "POST",
      headers: w.headers(who, { "Content-Type": "application/json" }),
      body: JSON.stringify({ data: dataUrl(bytes) }),
    });
  /** What a refused call must leave untouched. */
  const written = async () =>
    (
      await w.db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM theme_artwork) AS artwork,(SELECT count(*)::int FROM publications) AS publications",
      )
    ).rows[0];
  return {
    w,
    erin,
    theo,
    rita,
    nick,
    themes,
    theme: await w.record(theme.id),
    design,
    upload,
    written,
  };
}

/** The route's refusal and the verb's are the same status code and sentence. */
function sameRefusal(route, mcp, status, code, label) {
  assert.equal(route.status, status, `${label}: route ${route.body}`);
  assert.equal(route.json.code, code, label);
  assert.equal(mcp.ok, false, `${label}: ${JSON.stringify(mcp.value)}`);
  assert.equal(mcp.value.code, code, label);
  assert.equal(mcp.value.error, route.json.error, label);
}

test("DG-335 design facade matches the Design routes", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, rita, nick, design, upload, written } = d;

  await t.test(
    "area: each reader of Themes sees what GET /api/v1/design-area gives them",
    async () => {
      for (const who of [erin, theo, rita]) {
        const route = await w.get(who, "/api/v1/design-area");
        assert.equal(route.status, 200, route.body);
        const mcp = await design(who, { verb: "area", limit: 50 });
        assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
        assert.deepEqual(mcp.value.viewer, route.json.viewer);
        assert.ok(JSON.stringify(route.json).includes(d.themes));
        assert.ok(JSON.stringify(mcp.value.children).includes(d.themes));
      }
    },
  );

  let draftId;
  await t.test(
    "draft: a design owner drafts the published theme as POST /api/v1/design-drafts does; others get its not-found",
    async () => {
      const route = await w.post(theo, "/api/v1/design-drafts", {
        sourcePublicationId: d.theme.publicationId,
      });
      assert.equal(route.status, 201, route.body);
      const mcp = await design(theo, {
        verb: "draft",
        sourcePublicationId: d.theme.publicationId,
      });
      assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
      // A facade result is {verb, ...the route's DesignDraft} (facades.mjs).
      // DG-343: a write also answers the retry key it ran under (the route has none).
      const { verb, idempotencyKey, ...drafted } = mcp.value;
      assert.equal(verb, "draft");
      assert.match(idempotencyKey, /^[0-9a-f-]{36}$/);
      assert.deepEqual(
        Object.keys(drafted).sort(),
        Object.keys(route.json).sort(),
      );
      assert.notEqual(mcp.value.documentId, route.json.documentId);
      assert.equal(mcp.value.basePublicationId, route.json.basePublicationId);
      assert.equal(mcp.value.sourceVersion, route.json.sourceVersion);
      draftId = mcp.value.documentId;

      const before = await written();
      for (const who of [rita, nick]) {
        for (const input of [
          { sourcePublicationId: d.theme.publicationId },
          { newTheme: { name: "acme", label: "Acme" } },
        ])
          sameRefusal(
            await w.post(who, "/api/v1/design-drafts", input),
            await design(who, { verb: "draft", ...input }),
            404,
            "not-found",
            `${who === rita ? "rita" : "nick"} (signed in, no Themes role) ${Object.keys(input)[0]}`,
          );
      }
      assert.deepEqual(await written(), before);
    },
  );

  await t.test(
    "artwork-add into the published theme: the facade's own-draft rule refuses a design owner the upload would let in",
    async () => {
      const published = await w.record(d.theme.id);
      assert.equal(published.publicationId, d.theme.publicationId);
      const before = await written();
      const refused = await design(theo, {
        verb: "artwork-add",
        documentId: d.theme.id,
        expectedRevision: published.headRevisionId,
        name: "Leaf",
        data: SVG_PUBLISHED.toString("base64"),
        mediaType: "image/svg+xml",
      });
      assert.equal(refused.ok, false, JSON.stringify(refused.value));
      assert.equal(refused.value.code, "invalid-request");
      assert.ok(
        JSON.stringify(refused.value).includes(d.theme.publicationId),
        JSON.stringify(refused.value),
      );
      // Nothing stored, saved or published: the picture, the theme's text, its publication.
      assert.deepEqual(await written(), before);
      assert.deepEqual(await w.record(d.theme.id), published);
      // The upload service alone would have stored the picture for Theo on the published
      // theme, so the facade's own-draft rule is what refused him above.
      const direct = await upload(theo, d.theme.id, SVG_PUBLISHED);
      assert.equal(direct.status, 200, direct.body);
      assert.equal(direct.json.image, `sha256:${sha(SVG_PUBLISHED)}`);
      assert.equal(direct.json.created, true);
      assert.deepEqual(await written(), {
        ...before,
        artwork: before.artwork + 1,
      });
    },
  );

  await t.test(
    "artwork-add stores the picture the upload route stores, on the owner's draft only",
    async () => {
      const head = (await w.record(draftId)).headRevisionId;
      const before = await written();
      // Someone who may not change the draft, and a picture the image rules refuse: the
      // route's code and sentence, and nothing stored or saved.
      sameRefusal(
        await upload(nick, draftId, SVG),
        await design(nick, {
          verb: "artwork-add",
          documentId: draftId,
          expectedRevision: head,
          name: "Waves",
          data: SVG.toString("base64"),
          mediaType: "image/svg+xml",
        }),
        404,
        "not-found",
        "outsider",
      );
      const scripted = await upload(theo, draftId, SCRIPTED);
      assert.equal(scripted.status, 422, scripted.body);
      sameRefusal(
        scripted,
        await design(theo, {
          verb: "artwork-add",
          documentId: draftId,
          expectedRevision: head,
          name: "Waves",
          data: SCRIPTED.toString("base64"),
          mediaType: "image/svg+xml",
        }),
        422,
        scripted.json.code,
        "refused picture",
      );
      assert.deepEqual(await written(), before);

      const added = await design(theo, {
        verb: "artwork-add",
        documentId: draftId,
        expectedRevision: head,
        name: "Waves",
        data: SVG.toString("base64"),
        mediaType: "image/svg+xml",
      });
      assert.equal(added.ok, true, JSON.stringify(added.value));
      assert.equal(added.value.slug, "waves");
      assert.equal(added.value.changed, true);
      const after = await w.record(draftId);
      assert.equal(added.value.revision.id, after.headRevisionId);
      assert.notEqual(after.headRevisionId, head);
      // The route finds the very picture the verb stored.
      const again = await upload(theo, draftId, SVG);
      assert.equal(again.status, 200, again.body);
      assert.equal(again.json.image, `sha256:${sha(SVG)}`);
      assert.equal(again.json.created, false);

      const listed = await design(theo, {
        verb: "artwork-list",
        documentId: draftId,
      });
      assert.equal(listed.ok, true, JSON.stringify(listed.value));
      assert.equal(listed.value.draft, true);
      assert.deepEqual(
        listed.value.pieces.map((piece) => [piece.slug, piece.retired]),
        [["waves", false]],
      );
      sameRefusal(
        await w.get(nick, `/api/v1/documents/${draftId}`),
        await design(nick, { verb: "artwork-list", documentId: draftId }),
        404,
        "not-found",
        "outsider list",
      );
    },
  );

  await t.test(
    "artwork-replace swaps the piece's picture in the owner's draft, as the upload route stores it",
    async () => {
      const head = (await w.record(draftId)).headRevisionId;
      const before = await written();
      const refused = await design(nick, {
        verb: "artwork-replace",
        documentId: draftId,
        expectedRevision: head,
        slug: "waves",
        data: SVG_REPLACED.toString("base64"),
        mediaType: "image/svg+xml",
      });
      assert.equal(refused.ok, false);
      assert.equal(refused.value.code, "not-found");
      assert.deepEqual(await written(), before);
      const replaced = await design(theo, {
        verb: "artwork-replace",
        documentId: draftId,
        expectedRevision: head,
        slug: "waves",
        data: SVG_REPLACED.toString("base64"),
        mediaType: "image/svg+xml",
      });
      assert.equal(replaced.ok, true, JSON.stringify(replaced.value));
      assert.equal(replaced.value.slug, "waves");
      assert.equal(replaced.value.changed, true);
      assert.equal(replaced.value.image, `sha256:${sha(SVG_REPLACED)}`);
      const after = await w.record(draftId);
      assert.notEqual(after.headRevisionId, head);
      assert.equal(replaced.value.revision.id, after.headRevisionId);
      assert.deepEqual(await written(), {
        ...before,
        revisions: before.revisions + 1,
        artwork: before.artwork + 1,
      });
      const listed = await design(theo, {
        verb: "artwork-list",
        documentId: draftId,
      });
      assert.equal(listed.ok, true, JSON.stringify(listed.value));
      assert.equal(listed.value.revisionId, after.headRevisionId);
      assert.deepEqual(
        listed.value.pieces.map((piece) => [
          piece.slug,
          piece.retired,
          piece.image,
        ]),
        [["waves", false, `sha256:${sha(SVG_REPLACED)}`]],
      );
      // The route finds the very picture the verb stored.
      const again = await upload(theo, draftId, SVG_REPLACED);
      assert.equal(again.status, 200, again.body);
      assert.equal(again.json.image, `sha256:${sha(SVG_REPLACED)}`);
      assert.equal(again.json.created, false);
    },
  );

  await t.test(
    "artwork-retire changes the owner's draft only; an outsider's retire writes nothing",
    async () => {
      const head = (await w.record(draftId)).headRevisionId;
      const before = await written();
      const refused = await design(nick, {
        verb: "artwork-retire",
        documentId: draftId,
        expectedRevision: head,
        slug: "waves",
      });
      assert.equal(refused.ok, false);
      assert.equal(refused.value.code, "not-found");
      assert.deepEqual(await written(), before);
      const retired = await design(theo, {
        verb: "artwork-retire",
        documentId: draftId,
        expectedRevision: head,
        slug: "waves",
      });
      assert.equal(retired.ok, true, JSON.stringify(retired.value));
      assert.equal(retired.value.changed, true);
      assert.equal(
        retired.value.revision.id,
        (await w.record(draftId)).headRevisionId,
      );
    },
  );

  await t.test(
    "impact: the proposal's reader gets GET /proposals/{id}/design-impact; others its not-found",
    async () => {
      const draft = await w.record(draftId);
      const proposal = await w.review.submit({
        actor: theo.actor,
        input: {
          targetDocumentId: d.theme.id,
          submittedDocumentId: draftId,
          submittedRevisionId: draft.headRevisionId,
          expectedPublicationId: d.theme.publicationId,
          summary: "Waves",
        },
        requestId: randomUUID(),
      });
      const path = `/api/v1/proposals/${proposal.id}/design-impact`;
      for (const who of [erin, theo]) {
        const route = await w.get(who, path);
        assert.equal(route.status, 200, route.body);
        const mcp = await design(who, {
          verb: "impact",
          proposalId: proposal.id,
        });
        assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
        assert.deepEqual(mcp.value, { verb: "impact", ...route.json });
      }
      sameRefusal(
        await w.get(nick, path),
        await design(nick, { verb: "impact", proposalId: proposal.id }),
        404,
        "not-found",
        "outsider impact",
      );
      const unknown = randomUUID();
      sameRefusal(
        await w.get(theo, `/api/v1/proposals/${unknown}/design-impact`),
        await design(theo, { verb: "impact", proposalId: unknown }),
        404,
        "not-found",
        "unknown proposal",
      );
    },
  );
});
