import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  packageWorld,
  paperText,
  themeText,
} from "./design-packages-fixture.mjs";
import { mcpFacade } from "./mcp-facade-fixture.mjs";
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
 * DG-547 P6: a theme package over MCP, from the area to a person's approval.
 * DG-548: a package and a story design started empty or as a copy over MCP.
 * DG-608, the last test: a draft's impact over the route and MCP, and colours refused on a draft
 * a person approved.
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

  const { tool, design } = mcpFacade(w, settings);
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
    folders,
    reads,
    sections,
    selection,
    themes,
    theme: await w.record(theme.id),
    design,
    tool,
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

/**
 * DG-546: the design verbs work on every draft its author made, and design write covers the
 * three design kinds. Theo owns Design › Themes, Dora owns Design › Document designs; Rita and
 * Nick read. A1: a new theme draft is written, gets artwork and is proposed. A2: a new document
 * design is checked with dryRun (nothing stored), written and proposed. A3: a Themes-only owner
 * changes no document design. A4: a reader changes nothing. A6: find takes the design kinds.
 */
test("DG-546 design write works on every new draft its author made", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, rita, nick, design, tool, written } = d;
  const dora = await w.employee("Dora");
  const documents = d.sections["design-documents"].id;
  await d.folders.setGrants({
    actor: erin.actor,
    folderId: documents,
    input: {
      accessMode: "inherited",
      owners: [erin, dora].map(d.selection),
      grants: [erin, dora].map((who) => ({
        principal: d.selection(who),
        role: "folder-owner",
      })),
    },
    ifMatch: (await d.reads.folder({ actor: erin.actor, folderId: documents }))
      .etag,
    requestId: randomUUID(),
  });
  const report = (
    await w.content.createDesign({
      actor: dora.actor,
      folderId: documents,
      title: "Report design",
      manifest:
        "design: report\nversion: 1.0.0\ntheme: base\nfamily: plain\nlabel: Report\n",
      kind: "document-design",
      requestId: randomUUID(),
    })
  ).value;
  const reported = await w.approve(dora, await w.propose(dora, report.id));
  assert.equal(reported.status, 201, reported.body);
  const textOf = async (who, documentId, revisionId) =>
    (
      await w.dependencies.reads.getRevision({
        actor: who.actor,
        documentId,
        revisionId,
      })
    ).yaml;

  let themeDraft, themeHead, themeProposal;
  await t.test(
    "A1: a design owner writes a new theme draft, adds artwork and proposes it",
    async () => {
      const drafted = await design(theo, {
        verb: "draft",
        newTheme: { name: "harbour", label: "Harbour" },
      });
      assert.equal(drafted.ok, true, JSON.stringify(drafted.value));
      themeDraft = drafted.value.documentId;
      const head = (await w.record(themeDraft)).headRevisionId;
      const text =
        "theme: harbour\nversion: 1.0.0\nextends: base\nlabel: Harbour\ndescription: The harbour look.\n";
      const wrote = await design(theo, {
        verb: "write",
        documentId: themeDraft,
        expectedRevision: head,
        text,
        summary: "Describe the look",
      });
      assert.equal(wrote.ok, true, JSON.stringify(wrote.value));
      assert.equal(wrote.value.kind, "theme");
      assert.equal(wrote.value.name, "harbour");
      assert.equal(wrote.value.draft.documentId, themeDraft);
      assert.equal(wrote.value.draft.created, false);
      const afterWrite = await w.record(themeDraft);
      assert.equal(wrote.value.revision.id, afterWrite.headRevisionId);
      assert.equal(
        await textOf(theo, themeDraft, afterWrite.headRevisionId),
        text,
      );
      const added = await design(theo, {
        verb: "artwork-add",
        documentId: themeDraft,
        expectedRevision: afterWrite.headRevisionId,
        name: "Waves",
        data: SVG.toString("base64"),
        mediaType: "image/svg+xml",
      });
      assert.equal(added.ok, true, JSON.stringify(added.value));
      assert.equal(added.value.slug, "waves");
      const listed = await design(theo, {
        verb: "artwork-list",
        documentId: themeDraft,
      });
      assert.equal(listed.ok, true, JSON.stringify(listed.value));
      assert.equal(listed.value.draft, true);
      themeHead = added.value.revision.id;
      const proposed = await tool(theo, "proposal_submit", {
        targetFolderId: d.themes,
        submittedDocumentId: themeDraft,
        submittedRevisionId: themeHead,
        expectedPublicationId: null,
        summary: "Harbour",
      });
      assert.equal(proposed.ok, true, JSON.stringify(proposed.value));
      assert.equal(proposed.value.proposal.submittedRevisionId, themeHead);
      themeProposal = proposed.value.proposal.id;
      const submitted = await textOf(theo, themeDraft, themeHead);
      assert.ok(submitted.includes("description: The harbour look."));
      assert.ok(submitted.includes("waves"), submitted);
    },
  );

  await t.test(
    "A2: a document design owner checks a new draft with dryRun, writes it and proposes it",
    async () => {
      const drafted = await design(dora, {
        verb: "draft",
        newDocumentDesign: { name: "memo", label: "Memo" },
      });
      assert.equal(drafted.ok, true, JSON.stringify(drafted.value));
      const memo = drafted.value.documentId;
      const head = (await w.record(memo)).headRevisionId;
      const text =
        "design: memo\nversion: 1.0.0\ntheme: base\nfamily: whitepaper\nlabel: Memo\n";
      const before = await written();
      const checked = await design(dora, {
        verb: "write",
        documentId: memo,
        expectedRevision: head,
        text,
        dryRun: true,
      });
      assert.equal(checked.ok, true, JSON.stringify(checked.value));
      assert.equal(checked.value.dryRun, true);
      assert.equal(checked.value.valid, true);
      assert.equal(checked.value.kind, "document-design");
      const refused = await design(dora, {
        verb: "write",
        documentId: memo,
        expectedRevision: head,
        text: text.replace("whitepaper", "scroll"),
        dryRun: true,
      });
      assert.equal(refused.ok, true, JSON.stringify(refused.value));
      assert.equal(refused.value.valid, false);
      assert.ok(refused.value.diagnosticCount > 0);
      assert.ok(
        refused.value.diagnostics.some((x) => x.path.includes("family")),
        JSON.stringify(refused.value.diagnostics),
      );
      assert.deepEqual(await written(), before);
      assert.equal((await w.record(memo)).headRevisionId, head);

      const wrote = await design(dora, {
        verb: "write",
        documentId: memo,
        expectedRevision: head,
        text,
      });
      assert.equal(wrote.ok, true, JSON.stringify(wrote.value));
      assert.equal(wrote.value.kind, "document-design");
      assert.equal(wrote.value.name, "memo");
      const saved = await w.record(memo);
      assert.equal(wrote.value.revision.id, saved.headRevisionId);
      assert.equal(await textOf(dora, memo, saved.headRevisionId), text);
      // An invalid text is refused with its diagnostics and nothing is written.
      const kept = await written();
      const invalid = await design(dora, {
        verb: "write",
        documentId: memo,
        expectedRevision: saved.headRevisionId,
        text: text.replace("whitepaper", "scroll"),
      });
      assert.equal(invalid.ok, false, JSON.stringify(invalid.value));
      assert.equal(invalid.value.code, "validation-failed");
      assert.ok(invalid.value.diagnosticCount > 0);
      assert.deepEqual(await written(), kept);
      const proposed = await tool(dora, "proposal_submit", {
        targetFolderId: documents,
        submittedDocumentId: memo,
        submittedRevisionId: saved.headRevisionId,
        expectedPublicationId: null,
        summary: "Memo",
      });
      assert.equal(proposed.ok, true, JSON.stringify(proposed.value));
    },
  );

  await t.test(
    "A3: a Themes-only design owner writes no document design",
    async () => {
      const published = await w.record(report.id);
      const before = await written();
      for (const dryRun of [false, true]) {
        const refused = await design(theo, {
          verb: "write",
          documentId: report.id,
          expectedRevision: published.headRevisionId,
          text: "design: report\nversion: 1.1.0\ntheme: base\nfamily: plain\nlabel: Report\n",
          ...(dryRun ? { dryRun } : {}),
        });
        assert.equal(refused.ok, false, JSON.stringify(refused.value));
        assert.equal(refused.value.code, "not-found");
      }
      const draft = await design(theo, {
        verb: "draft",
        sourcePublicationId: published.publicationId,
      });
      assert.equal(draft.ok, false, JSON.stringify(draft.value));
      assert.equal(draft.value.code, "not-found");
      assert.deepEqual(await written(), before);
      assert.deepEqual(await w.record(report.id), published);
    },
  );

  await t.test("A4: a reader is refused every design write", async () => {
    const theme = await w.record(d.theme.id);
    const draftHead = (await w.record(themeDraft)).headRevisionId;
    const before = await written();
    for (const who of [rita, nick]) {
      const attempts = [
        {
          verb: "write",
          documentId: d.theme.id,
          expectedRevision: theme.headRevisionId,
          text: "theme: corporate\nversion: 9.0.0\nextends: base\nlabel: Corporate\n",
        },
        {
          verb: "write",
          documentId: themeDraft,
          expectedRevision: draftHead,
          text: "theme: harbour\nversion: 1.0.0\nextends: base\nlabel: Harbour\n",
        },
        {
          verb: "write",
          documentId: report.id,
          expectedRevision: (await w.record(report.id)).headRevisionId,
          text: "design: report\nversion: 1.1.0\ntheme: base\nfamily: plain\nlabel: Report\n",
          dryRun: true,
        },
        {
          verb: "artwork-add",
          documentId: themeDraft,
          expectedRevision: draftHead,
          name: "Leaf",
          data: SVG_PUBLISHED.toString("base64"),
          mediaType: "image/svg+xml",
        },
        {
          verb: "artwork-add",
          documentId: d.theme.id,
          expectedRevision: theme.headRevisionId,
          name: "Leaf",
          data: SVG_PUBLISHED.toString("base64"),
          mediaType: "image/svg+xml",
        },
        { verb: "draft", newTheme: { name: "reef", label: "Reef" } },
        {
          verb: "draft",
          newDocumentDesign: { name: "brief", label: "Brief" },
        },
        { verb: "draft", sourcePublicationId: theme.publicationId },
      ];
      for (const args of attempts) {
        const refused = await design(who, args);
        assert.equal(
          refused.ok,
          false,
          `${args.verb} ${JSON.stringify(refused.value)}`,
        );
      }
      const proposed = await tool(who, "proposal_submit", {
        targetFolderId: d.themes,
        submittedDocumentId: themeDraft,
        submittedRevisionId: draftHead,
        expectedPublicationId: null,
      });
      assert.equal(proposed.ok, false, JSON.stringify(proposed.value));
    }
    assert.deepEqual(await written(), before);
    assert.deepEqual(await w.record(d.theme.id), theme);
  });

  await t.test(
    "a new theme is never approved over MCP: not by an administrator who cannot read its draft, nor by its author",
    async () => {
      // The draft sits in Theo's Personal area: Erin reads the proposal only.
      await assert.rejects(
        async () =>
          w.dependencies.reads.getDocument({
            actor: erin.actor,
            documentId: themeDraft,
          }),
        { code: "not-found" },
      );
      const before = await written();
      for (const who of [erin, theo]) {
        const pending = await tool(who, "proposal_get", {
          proposalId: themeProposal,
        });
        assert.equal(pending.ok, true, JSON.stringify(pending.value));
        assert.equal(pending.value.proposal.kind, "theme");
        assert.equal(pending.value.proposal.targetDocumentId, null);
        const refused = await tool(who, "proposal_approve", {
          proposalId: themeProposal,
          etag: pending.value.etag,
          submittedRevisionId: themeHead,
          expectedPublicationId: null,
        });
        assert.equal(refused.ok, false, JSON.stringify(refused.value));
        assert.equal(refused.value.code, "invalid-request");
        assert.deepEqual(refused.value.issues, [
          "A person approves, rejects or withdraws a document's publication in Atlas.",
        ]);
      }
      assert.deepEqual(await written(), before);
      const still = await tool(erin, "proposal_get", {
        proposalId: themeProposal,
      });
      assert.equal(still.value.proposal.status, "submitted");
      assert.equal(still.value.proposal.createdDocumentId, null);
      // Erin still reviews it over MCP, and approves it in Atlas.
      const review = await tool(erin, "proposal_review", {
        proposalId: themeProposal,
      });
      assert.equal(review.ok, true, JSON.stringify(review.value));
      const approved = await w.approve(erin, still.value.proposal);
      assert.equal(approved.status, 201, approved.body);
    },
  );

  await t.test(
    "A6: find takes the design kinds and finds the designs its caller reads",
    async () => {
      for (const [kind, query, id] of [
        ["theme", "House", d.theme.id],
        ["document-design", "Report", report.id],
      ]) {
        const found = await tool(rita, "find", { verb: "search", kind, query });
        assert.equal(found.ok, true, JSON.stringify(found.value));
        assert.ok(
          found.value.items.some((item) => item.id === id),
          JSON.stringify(found.value),
        );
        assert.ok(found.value.items.every((item) => item.kind === kind));
        assert.ok(found.value.items.every((item) => !item.directive));
      }
      const none = await tool(rita, "find", {
        verb: "search",
        kind: "story-template",
        query: "House",
      });
      assert.equal(none.ok, true, JSON.stringify(none.value));
      assert.deepEqual(
        none.value.items.filter((item) => item.kind !== "story-template"),
        [],
      );
      // Without a kind, the designs stay out of a search, as before.
      const any = await tool(rita, "find", { verb: "search", query: "House" });
      assert.equal(any.ok, true, JSON.stringify(any.value));
      assert.ok(any.value.items.every((item) => item.id !== d.theme.id));
    },
  );
});

test("DG-547 P6: a design owner's key changes a theme package's five designs and proposes one version; a person approves it in Atlas", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, nick, ids } = d;
  const { tool, design } = mcpFacade(w, {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const ok = (answer) => {
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  await d.backfill();
  const story = await d.story("Story");
  const before = await d.versions(story);

  const [released, ...others] = ok(
    await design(paula, { verb: "area" }),
  ).packages;
  assert.deepEqual(others, []);
  assert.deepEqual([released.name, released.version], ["corporate", "1.0.0"]);
  assert.equal(released.members.length, 5);
  const packageId = released.documentId;

  // Nobody without a section opens the package.
  const untouched = await d.written();
  sameRefusal(
    await w.post(nick, "/api/v1/design-drafts", { packageId }),
    await design(nick, { verb: "draft", packageId }),
    404,
    "not-found",
    "a package draft without a section",
  );
  assert.deepEqual(await d.written(), untouched);

  const opened = ok(await design(paula, { verb: "draft", packageId }));
  assert.equal(opened.kind, "design-package");
  const changed = (m) => {
    m.description = "Clearer words.";
  };
  const texts = {
    theme: themeText("1.4.0", "#008A3F"),
    house: d.houseText("2.1.0", changed),
    notes: d.notesText("1.0.0", changed),
    whitepaper: paperText("1.2.0", { label: "Paper" }),
    brief: d.briefText("1.0.0", { label: "Short paper" }),
  };
  const drafts = {};
  for (const [key, text] of Object.entries(texts)) {
    const draft = ok(
      await design(paula, {
        verb: "draft",
        sourcePublicationId: (await w.record(ids[key])).publicationId,
      }),
    );
    assert.equal(draft.packageDraftId, opened.documentId, key);
    const args = {
      verb: "write",
      documentId: draft.documentId,
      expectedRevision: (await w.record(draft.documentId)).headRevisionId,
      text,
    };
    const kept = await d.written();
    const dry = ok(await design(paula, { ...args, dryRun: true }));
    assert.equal(dry.valid, true, JSON.stringify(dry));
    // The package's number is asked for, never the design's.
    assert.equal(dry.packageBump.ok, false);
    assert.equal(dry.packageBump.packageDraftId, opened.documentId);
    assert.equal(dry.packageBump.currentVersion, "1.0.0");
    assert.match(dry.packageBump.problems.join("\n"), /theme package/);
    assert.deepEqual(await d.written(), kept);
    const wrote = ok(await design(paula, args));
    assert.equal(wrote.draft.documentId, draft.documentId);
    drafts[key] = { id: draft.documentId, revisionId: wrote.revision.id };
  }

  // One design on its own is not proposed.
  const alone = await tool(paula, "proposal_submit", {
    targetDocumentId: ids.whitepaper,
    submittedDocumentId: drafts.whitepaper.id,
    submittedRevisionId: drafts.whitepaper.revisionId,
    expectedPublicationId: (await w.record(ids.whitepaper)).publicationId,
  });
  assert.equal(alone.ok, false, JSON.stringify(alone.value));
  assert.deepEqual(
    [alone.value.code, alone.value.rule],
    ["conflict", "design-package-member"],
  );

  const current = ok(
    await design(paula, { verb: "read", documentId: opened.documentId }),
  );
  const packageWrite = ok(
    await design(paula, {
      verb: "write",
      documentId: opened.documentId,
      expectedRevision: current.revisionId,
      text: current.text.replace(/^version: .*$/m, "version: 1.1.0"),
    }),
  );
  const bump = packageWrite.packageBump;
  assert.equal(bump.ok, true, JSON.stringify(bump));
  assert.equal(bump.proposedVersion, "1.1.0");
  assert.equal(bump.members.length, 5);
  const submission = {
    targetDocumentId: bump.packageId,
    submittedDocumentId: bump.packageDraftId,
    submittedRevisionId: packageWrite.revision.id,
    expectedPublicationId: bump.expectedPublicationId,
  };
  for (const id of Object.values(submission))
    assert.ok(packageWrite.next.includes(id), `${id} in ${packageWrite.next}`);
  const submitted = ok(await tool(paula, "proposal_submit", submission));
  const { proposal, etag } = ok(
    await tool(paula, "proposal_get", { proposalId: submitted.proposal.id }),
  );
  // The server wrote the design versions at the submit: its revision is the one proposed.
  assert.equal(
    submitted.proposal.submittedRevisionId,
    proposal.submittedRevisionId,
  );
  assert.deepEqual(
    Object.fromEntries(
      proposal.packageMembers.map((m) => [m.name, m.proposedVersion]),
    ),
    {
      corporate: "1.4.1",
      "house-brand": "2.1.1",
      "house-notes": "1.0.1",
      whitepaper: "1.2.1",
      brief: "1.0.1",
    },
  );
  const impact = ok(
    await design(paula, { verb: "impact", proposalId: proposal.id }),
  );
  assert.deepEqual(impact, {
    verb: "impact",
    ...(await d.impact(paula, proposal)),
  });
  assert.equal(impact.members.length, 5);

  // Not even an administrator's key approves.
  const waiting = await d.written();
  for (const who of [paula, erin]) {
    const refused = await tool(who, "proposal_approve", {
      proposalId: proposal.id,
      etag,
      submittedRevisionId: proposal.submittedRevisionId,
      expectedPublicationId: proposal.expectedPublicationId,
    });
    assert.equal(refused.ok, false, JSON.stringify(refused.value));
    assert.equal(refused.value.code, "invalid-request");
    assert.match(refused.value.issues.join("\n"), /A person approves/);
  }
  assert.deepEqual(await d.written(), waiting);
  assert.deepEqual(await d.versions(story), before);

  d.published(await w.approve(erin, proposal));
  assert.deepEqual(await d.packageVersions(), ["1.0.0", "1.1.0"]);
  assert.deepEqual(await d.versions(story), ["1.1.0", "2.1.1", "1.4.1"]);
  assert.equal(
    ok(await design(paula, { verb: "area" })).packages[0].version,
    "1.1.0",
  );
});

test("DG-548: a design owner's key starts packages and designs empty or as a copy, and proposes a new package", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, theo, nick, ids } = d;
  const { tool, design } = mcpFacade(w, {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const ok = (answer) => {
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  await d.backfill();
  const released = ok(await design(paula, { verb: "area" })).packages[0];
  const autumn = { name: "autumn", label: "Autumn" };
  const copied = { name: "corporate-two", label: "Corporate two" };
  const housePublication = (await w.record(ids.house)).publicationId;

  // S5: someone without every section a start needs gets the route's refusal and no draft.
  const before = await d.written();
  for (const [who, input] of [
    [nick, { newStoryDesign: autumn }],
    [nick, { newPackage: autumn }],
    [theo, { newPackage: autumn }],
    [theo, { packageId: released.documentId, asNew: copied }],
    [nick, { sourcePublicationId: housePublication, asNew: copied }],
  ])
    sameRefusal(
      await w.post(who, "/api/v1/design-drafts", input),
      await design(who, { verb: "draft", ...input }),
      404,
      "not-found",
      JSON.stringify(input),
    );
  assert.deepEqual(await d.written(), before);

  // An empty package, then one of its designs changed: `next` proposes the new package.
  const opened = ok(await design(paula, { verb: "draft", newPackage: autumn }));
  assert.equal(opened.kind, "design-package");
  assert.equal(opened.lineage, null);
  // A name in use is the route's own sentence, so the model can choose another.
  sameRefusal(
    await w.post(erin, "/api/v1/design-drafts", { newPackage: autumn }),
    await design(erin, { verb: "draft", newPackage: autumn }),
    409,
    "conflict",
    "a taken name",
  );
  const { rows } = await w.db.query(
    "SELECT m.member_draft_document_id AS id FROM design_package_draft_members m JOIN documents x ON x.id=m.member_draft_document_id WHERE m.package_draft_document_id=$1 AND x.kind='theme'",
    [opened.documentId],
  );
  const theme = ok(
    await design(paula, { verb: "read", documentId: rows[0].id }),
  );
  const wrote = ok(
    await design(paula, {
      verb: "write",
      documentId: rows[0].id,
      expectedRevision: theme.revisionId,
      text: theme.text.replace(/^label: .*$/m, "label: Autumn leaves"),
    }),
  );
  const bump = wrote.packageBump;
  assert.equal(bump.packageId, null);
  assert.equal(bump.ok, true, JSON.stringify(bump.problems));
  assert.match(wrote.next, /targetFolderId Design › Themes/);
  const submitted = ok(
    await tool(paula, "proposal_submit", {
      targetFolderId: d.sections["design-themes"].id,
      submittedDocumentId: bump.packageDraftId,
      submittedRevisionId: bump.packageDraftRevisionId,
      expectedPublicationId: null,
    }),
  );
  const { proposal } = ok(
    await tool(paula, "proposal_get", { proposalId: submitted.proposal.id }),
  );
  assert.equal(proposal.packageMembers.length, 3);
  // Nothing follows a package that was never published: there is no impact to report, as on the
  // route.
  sameRefusal(
    await w.get(paula, `/api/v1/proposals/${proposal.id}/design-impact`),
    await design(paula, { verb: "impact", proposalId: proposal.id }),
    404,
    "not-found",
    "the impact of a new package",
  );
  d.published(await w.approve(erin, proposal));
  assert.deepEqual(
    ok(await design(paula, { verb: "area" }))
      .packages.map((each) => [each.name, each.version])
      .sort(),
    [
      ["autumn", "1.0.0"],
      [released.name, released.version],
    ],
  );

  // A copy of the package, an empty story design, and a copy of one: each a draft of its own.
  for (const input of [
    { packageId: released.documentId, asNew: copied },
    { newStoryDesign: { name: "winter", label: "Winter" } },
    {
      sourcePublicationId: housePublication,
      asNew: { name: "house-two", label: "House two" },
    },
  ]) {
    const draft = ok(await design(paula, { verb: "draft", ...input }));
    assert.equal(draft.lineage, null, JSON.stringify(draft));
    const held = ok(
      await design(paula, { verb: "read", documentId: draft.documentId }),
    );
    assert.equal(held.name, (input.asNew ?? input.newStoryDesign).name);
    assert.equal(held.version, "1.0.0");
    // DG-629: the read names the publication a copy came from; a fresh design names none. (The
    // route's read of the same field is asserted in managed-design-starts.test.mjs.)
    if (input.sourcePublicationId)
      assert.equal(held.document.copiedFromPublicationId, housePublication);
    if (input.newStoryDesign)
      assert.equal("copiedFromPublicationId" in held.document, false);
  }
  // DG-629: the same copy sent twice under one idempotencyKey answers the first copy again, its
  // source among the kept pins, and records one source. The route takes no key, so a retry is
  // only this: the replay keeps the first answer's ids (mcp-retry-binding.mjs).
  const retried = {
    verb: "draft",
    sourcePublicationId: housePublication,
    asNew: { name: "house-three", label: "House three" },
    idempotencyKey: randomUUID(),
  };
  const first = ok(await design(paula, retried));
  assert.equal(first.copiedFromPublicationId, housePublication);
  const replay = ok(await design(paula, retried));
  assert.equal(replay.replayed, true, JSON.stringify(replay));
  assert.equal(replay.documentId, first.documentId);
  assert.equal(replay.copiedFromPublicationId, first.copiedFromPublicationId);
  assert.equal(
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM design_copy_sources WHERE document_id=$1",
        [first.documentId],
      )
    ).rows[0].n,
    1,
  );
  assert.equal(
    ok(await design(paula, { verb: "area" })).packages.length,
    2,
    "a copy publishes nothing",
  );
});

test("DG-550 D4: a design owner's key writes a theme's diagram look; a wrong field is refused with its path, the draft's preview draws it", async (t) => {
  const d = await designWorld(t);
  const { w, theo, design, written } = d;
  const ok = (answer) => {
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  const drafted = ok(
    await design(theo, {
      verb: "draft",
      newTheme: { name: "lookout", label: "Lookout" },
    }),
  );
  const draftId = drafted.documentId;
  const head = (await w.record(draftId)).headRevisionId;
  const plain =
    "theme: lookout\nversion: 1.0.0\nextends: base\nlabel: Lookout\n";
  const look = {
    visual: { zones: { radius: 14 }, roles: { hero: { fill: "#112233" } } },
    technical: { pills: { enabled: false } },
  };
  const withLook = `${plain}${YAML.stringify({ diagram: look })}`;

  // A value out of range and an identity field: refused with their paths, nothing stored.
  const before = await written();
  for (const [bad, path] of [
    [{ visual: { zones: { radius: 400 } } }, "/diagram/visual/zones/radius"],
    [{ technical: { profile: "mine" } }, "/diagram/technical/profile"],
  ]) {
    const text = `${plain}${YAML.stringify({ diagram: bad })}`;
    const checked = ok(
      await design(theo, {
        verb: "write",
        documentId: draftId,
        expectedRevision: head,
        text,
        dryRun: true,
      }),
    );
    assert.equal(checked.valid, false, path);
    assert.ok(
      checked.diagnostics.some((one) => one.path === path),
      `${path}: ${JSON.stringify(checked.diagnostics)}`,
    );
    const refused = await design(theo, {
      verb: "write",
      documentId: draftId,
      expectedRevision: head,
      text,
    });
    assert.equal(refused.ok, false, path);
    assert.equal(refused.value.code, "validation-failed", path);
  }
  assert.deepEqual(await written(), before, "a refused look writes nothing");

  // A valid look is stored as written.
  const wrote = ok(
    await design(theo, {
      verb: "write",
      documentId: draftId,
      expectedRevision: head,
      text: withLook,
    }),
  );
  assert.equal(wrote.diagnosticCount, 0, JSON.stringify(wrote.diagnostics));
  const read = ok(await design(theo, { verb: "read", documentId: draftId }));
  assert.equal(read.text, withLook);

  // Its preview resolves the draft with the look, inside the API contract.
  const previewed = await w.get(
    theo,
    `/api/v1/design-drafts/${draftId}/preview`,
  );
  assert.equal(previewed.status, 200, previewed.body);
  const preview = validateManagedModel("DesignDraftPreview", previewed.json);
  const drawn = preview.themes.map((one) => one.theme.effective);
  const lookout = drawn.find((one) => one.name === "lookout");
  assert.ok(lookout, JSON.stringify(drawn.map((one) => one.name)));
  assert.deepEqual(lookout.diagramLook, look);
  for (const other of drawn.filter((one) => one.name !== "lookout"))
    assert.equal(other.diagramLook, undefined, other.name);
});

test("DG-608: a draft's impact is the route's over MCP; an approved draft keeps its text", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, rita, nick, design, written } = d;
  const ok = (answer) => {
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value;
  };
  const drafted = ok(
    await design(theo, {
      verb: "draft",
      sourcePublicationId: d.theme.publicationId,
    }),
  );
  const draftId = drafted.documentId;
  ok(
    await design(theo, {
      verb: "write",
      documentId: draftId,
      expectedRevision: (await w.record(draftId)).headRevisionId,
      text: themeText("1.1.0", "#123456"),
    }),
  );

  // C7: the route and the verb give the draft's editor the same counts.
  const route = await w.get(theo, `/api/v1/design-drafts/${draftId}/impact`);
  assert.equal(route.status, 200, route.body);
  const counts = validateManagedModel("DesignDraftImpact", route.json);
  assert.equal(counts.documentId, draftId);
  assert.equal(counts.published, true);
  assert.equal(counts.valid, true);
  const { verb, ...answered } = ok(
    await design(theo, { verb: "impact", documentId: draftId }),
  );
  assert.equal(verb, "impact");
  assert.deepEqual(answered, route.json);
  // Whoever may not save the draft gets the route's not-found, and nothing is written.
  const before = await written();
  for (const who of [rita, nick])
    sameRefusal(
      await w.get(who, `/api/v1/design-drafts/${draftId}/impact`),
      await design(who, { verb: "impact", documentId: draftId }),
      404,
      "not-found",
      `impact for ${who === rita ? "rita" : "nick"}`,
    );
  assert.deepEqual(await written(), before);

  // 6a F1: the draft is proposed and a person approves it as it stands.
  const head = (await w.record(draftId)).headRevisionId;
  const proposal = await w.review.submit({
    actor: theo.actor,
    input: {
      targetDocumentId: d.theme.id,
      submittedDocumentId: draftId,
      submittedRevisionId: head,
      expectedPublicationId: d.theme.publicationId,
      summary: "Next version",
    },
    requestId: randomUUID(),
  });
  const approved = await w.approve(erin, proposal);
  assert.equal(approved.status, 201, approved.body);

  // The same call again, with the head it read. A theme outside a package has no draft to reuse:
  // the call opens a new draft from the version it names and sets the colours there, without
  // checking expectedRevision, as the verb text says (lead call 2026-12-20, option a). The
  // approved draft keeps its text and head; the K3 conflict needs an open draft answered as
  // existing (Known gaps).
  const again = await design(theo, {
    verb: "draft",
    sourcePublicationId: d.theme.publicationId,
    expectedRevision: head,
    colours: { "brand.accent": { light: "#ff6600" } },
  });
  const reopened = ok(again);
  assert.notEqual(reopened.documentId, draftId, JSON.stringify(reopened));
  assert.equal(reopened.sourceVersion, "1.0.0", JSON.stringify(reopened));
  assert.equal(reopened.currentVersion, "1.1.0", JSON.stringify(reopened));
  assert.deepEqual(
    reopened.changed.map(({ role, scheme, now }) => ({ role, scheme, now })),
    [{ role: "brand.accent", scheme: "light", now: "#FF6600" }],
  );
  assert.equal((await w.record(draftId)).headRevisionId, head);
});
