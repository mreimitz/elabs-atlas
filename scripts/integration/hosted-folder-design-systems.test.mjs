// DG-611 phase A: a folder names a design system for everything below it, on PostgreSQL
// (migration 168, server/managed/folder-design-system-services.mjs, the nearest-folder step of
// server/managed/design-resolution.mjs). The HTTP shapes are checked by the contract test; this
// suite drives the composed write adapter the routes call.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import YAML from "yaml";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  clearDesignResolutionCache,
  resolvePublications,
} from "../../server/managed/design-resolution.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  IMPORT_EXTRACTORS,
  MAX_IMPORT_FILE_BYTES,
} from "../../server/managed/design-import.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { parseDesignMd } from "../../server/managed/design-md.mjs";
import { SLIDE_STEPS } from "../../server/managed/design-system-colours-type.mjs";
import { packageChecks } from "../../server/managed/design-packages.mjs";
import { createDesignDefaultServices } from "../../server/managed/design-default-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { NOTES, packageWorld } from "./design-packages-fixture.mjs";
import { call } from "./template-versions-fixture.mjs";
import { mcpFacade } from "./mcp-facade-fixture.mjs";
import { deck } from "../tests/helpers/presentation-deck.mjs";
import { request } from "node:http";
import { deflateRawSync } from "node:zlib";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";

test("DG-611 folder design systems on PostgreSQL", async (t) => {
  const d = await packageWorld(t);
  const { w, nick } = d;
  await d.backfill();
  const writes = w.dependencies.writes;
  const packageId = (await d.packageRecord()).id;
  const set = (who, folderId, input) =>
    writes.setFolderDesignSystem({
      actor: who.actor,
      folderId,
      input,
      requestId: randomUUID(),
    });
  const clear = (who, folderId) =>
    writes.clearFolderDesignSystem({
      actor: who.actor,
      folderId,
      requestId: randomUUID(),
    });
  const get = (who, folderId) =>
    writes.getFolderDesignSystem({ actor: who.actor, folderId });
  // DG-611-c (F-a2): the counts only on request.
  const getCounts = (who, folderId) =>
    writes.getFolderDesignSystem({
      actor: who.actor,
      folderId,
      include: ["counts"],
    });
  const refused = async (promise, code) =>
    assert.rejects(promise, (error) => {
      assert.equal(error?.code, code, String(error));
      return true;
    });
  const audits = (action) =>
    w.store.read(async (tx) =>
      (
        await tx.query(
          "SELECT resource_id, details FROM audit WHERE action=$1 ORDER BY created_at",
          [action],
        )
      ).rows.map((r) => ({ resourceId: r.resource_id, details: r.details })),
    );
  // The audit rows of `action` on any of `resourceIds`, whatever their details.
  const auditsOn = (action, resourceIds) =>
    w.store.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT resource_id FROM audit WHERE action=$1 AND resource_id = ANY($2::uuid[])",
            [action, resourceIds],
          )
        ).rows,
    );
  // A fixture folder made by the Owner, who holds the folder-owner grant every owner of record
  // needs (folderPrincipals), as the folder service gives it and as the fixture's `restricted`.
  const ownedByOwner = async (tx, folder) => {
    await tx.grants.add({
      folderId: folder.id,
      tenantId,
      principalType: "user",
      objectId: w.owner.actor.objectId,
      role: "folder-owner",
    });
    return folder;
  };
  // Child, an inherited folder inside Brand (the Owner's restricted folder). Its owner holds
  // the folder-owner grant every owner of record needs, as in the fixture's `restricted`.
  const child = await w.store.transaction(
    async (tx) => {
      const folder = await tx.folders.create({
        audit: {
          actorId: w.owner.actor.id,
          action: "folder-design-systems.fixture",
          requestId: randomUUID(),
        },
        parentId: w.brand.id,
        name: "Child",
        ownerIds: [w.owner.actor.id],
      });
      await tx.grants.add({
        folderId: folder.id,
        tenantId,
        principalType: "user",
        objectId: w.owner.actor.objectId,
        role: "folder-owner",
      });
      return folder;
    },
    { policyMutation: true },
  );

  await t.test(
    "only a current owner sets it; others get not-found",
    async () => {
      await refused(set(w.author, w.brand.id, { packageId }), "not-found");
      await refused(set(nick, w.brand.id, { packageId }), "not-found");
      await refused(get(nick, w.brand.id), "not-found");
      await refused(set(w.owner, w.brand.id, {}), "invalid-input");
      await refused(
        set(w.owner, w.brand.id, { packageId, extra: 1 }),
        "invalid-input",
      );
    },
  );

  await t.test(
    "an unknown or other-kind document is the same invalid-input",
    async () => {
      await refused(
        set(w.owner, w.brand.id, { packageId: randomUUID() }),
        "invalid-input",
      );
      await refused(
        set(w.owner, w.brand.id, { packageId: w.brand.id }),
        "invalid-input",
      );
      const story = await d.story("Not a design system");
      await refused(
        set(w.owner, w.brand.id, { packageId: story }),
        "invalid-input",
      );
    },
  );

  await t.test(
    "set, read from below, clear; every change audited",
    async () => {
      const value = await set(w.owner, w.brand.id, { packageId });
      assert.equal(value.folderId, w.brand.id);
      assert.equal(value.own.packageId, packageId);
      assert.equal(value.own.setBy, w.owner.actor.id);
      assert.deepEqual(value.nearest, {
        packageId,
        folderId: w.brand.id,
        inherited: false,
      });
      // A contributor reads the folder and its child: the child inherits.
      const below = await get(w.author, child.id);
      assert.equal(below.own, null);
      assert.deepEqual(below.nearest, {
        packageId,
        folderId: w.brand.id,
        inherited: true,
      });
      const setRows = await audits("folder.design-system.set");
      assert.equal(setRows.length, 1);
      assert.equal(setRows[0].resourceId, w.brand.id);
      assert.deepEqual(setRows[0].details, { packageId, was: null });

      const cleared = await clear(w.owner, w.brand.id);
      assert.equal(cleared.own, null);
      assert.equal(cleared.nearest, null);
      // Clearing again changes nothing and writes no audit row.
      await clear(w.owner, w.brand.id);
      const clearRows = await audits("folder.design-system.clear");
      assert.equal(clearRows.length, 1);
      assert.deepEqual(clearRows[0].details, { was: packageId });
    },
  );

  await t.test(
    "content that follows resolves through the nearest folder",
    async () => {
      await set(w.owner, w.brand.id, { packageId });
      const own = await d.story("Own choice");
      const follows = await d.story("Follows", { template: "follow" });
      const publicationOf = async (documentId) =>
        w.store.read(
          async (tx) =>
            (
              await tx.query(
                "SELECT id FROM publications WHERE document_id=$1 ORDER BY created_at DESC LIMIT 1",
                [documentId],
              )
            ).rows[0].id,
        );
      const [ownPub, followPub] = [
        await publicationOf(own),
        await publicationOf(follows),
      ];
      clearDesignResolutionCache();
      const resolved = await w.store.read((tx) =>
        resolvePublications(tx, {
          publicationIds: [ownPub, followPub],
          readable: async () => true,
          tenantId,
        }),
      );
      assert.equal(resolved.get(ownPub).source.step, "own");
      const r = resolved.get(followPub);
      assert.equal(r.source.step, "folder");
      assert.equal(r.source.folderId, w.brand.id);
      assert.equal(r.source.packageId, packageId);
      assert.equal(r.package?.folderId, w.brand.id);
      await clear(w.owner, w.brand.id);
    },
  );

  await t.test("a child folder names its own design system", async () => {
    await set(w.owner, child.id, { packageId });
    const rows = await w.store.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT folder_id FROM folder_design_systems WHERE folder_id=$1",
            [child.id],
          )
        ).rows,
    );
    assert.equal(rows.length, 1);
  });

  // DG-611 phase A, piece 1: a design system is started in a folder (createDesignDraft newPackage
  // with folderId), by whoever may create there, without owning a Design section.
  // Ordered in full (kind, title, id): rows of one kind come back in no fixed order otherwise,
  // so two reads of an unchanged folder could differ.
  const inFolder = (folderId) =>
    w.store.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT kind, title FROM documents WHERE folder_id=$1 AND deleted_at IS NULL AND kind IN ('design-package','theme','story-template','document-design') ORDER BY kind, title, id",
            [folderId],
          )
        ).rows,
    );

  await t.test(
    "a contributor starts a design system in a team folder; every part is made there",
    async () => {
      const draft = await d.draftOf(w.author, {
        newPackage: { name: "fabrika", label: "Fabrika" },
        folderId: w.brand.id,
      });
      assert.equal(draft.kind, "design-package");
      assert.equal((await w.record(draft.documentId)).folderId, w.brand.id);
      assert.deepEqual(
        (await inFolder(w.brand.id)).map((r) => r.kind),
        ["design-package", "document-design", "story-template", "theme"],
      );
    },
  );

  await t.test(
    "Public, the Design area, unknown and unreadable folders are refused; nothing is written",
    async () => {
      const { children } = await d.folders.ensurePublicArea({
        actor: d.erin.actor,
        requestId: randomUUID(),
      });
      const publicFolder = children["public-assets"].id;
      const before = await inFolder(publicFolder);
      const publicTry = await w.post(d.erin, "/api/v1/design-drafts", {
        newPackage: { name: "publicsys", label: "Public system" },
        folderId: publicFolder,
      });
      assert.equal(publicTry.status, 400, publicTry.body);
      assert.equal(publicTry.json.rule, "folder-design-system-public");
      assert.deepEqual(await inFolder(publicFolder), before);
      const designTry = await w.post(d.erin, "/api/v1/design-drafts", {
        newPackage: { name: "designsys", label: "Design system" },
        folderId: d.sections["design-themes"].id,
      });
      assert.equal(designTry.status, 400, designTry.body);
      assert.equal(designTry.json.rule, undefined);
      for (const folderId of [w.brand.id, randomUUID()]) {
        const hidden = await w.post(nick, "/api/v1/design-drafts", {
          newPackage: { name: "hiddensys", label: "Hidden system" },
          folderId,
        });
        assert.equal(hidden.status, 404, hidden.body);
      }
    },
  );

  await t.test(
    "follow is no design system's name; nothing is written",
    async () => {
      const before = await inFolder(w.brand.id);
      const named = await w.post(w.author, "/api/v1/design-drafts", {
        newPackage: { name: "follow", label: "Follow" },
        folderId: w.brand.id,
      });
      assert.equal(named.status, 409, named.body);
      assert.match(named.body, /follow is a reserved word/);
      assert.deepEqual(await inFolder(w.brand.id), before);
    },
  );

  // DG-611 phase A, piece 2 (owner decision 2026-12-19, RS-50 line 31): a design system in a
  // folder publishes its versions without review: review-services.mjs `publishFolderSystem`,
  // submit and approval in one transaction, everything published where it lies.
  const idsIn = async (folderId) =>
    w.store.read(async (tx) =>
      (
        await tx.query(
          "SELECT id FROM documents WHERE folder_id=$1 AND deleted_at IS NULL ORDER BY id",
          [folderId],
        )
      ).rows.map((r) => r.id),
    );
  const designSectionIds = async () =>
    (
      await Promise.all(
        ["design-themes", "design-stories", "design-documents"].map((slot) =>
          idsIn(d.sections[slot].id),
        ),
      )
    ).flat();
  const proposalsOf = async (documentIds) =>
    w.store.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT id, status, submitted_document_id, target_document_id FROM proposals WHERE submitted_document_id = ANY($1::uuid[]) ORDER BY id",
            [documentIds],
          )
        ).rows,
    );
  const publishIn = (
    who,
    documentId,
    headRevisionId,
    key = randomUUID(),
    base = null,
  ) =>
    w.review.publishFolderSystem({
      actor: who.actor,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: headRevisionId,
        expectedPublicationId: base,
        summary: base === null ? "First version" : "Next version",
      },
      idempotencyKey: key,
      requestId: randomUUID(),
    });
  const before = await idsIn(w.brand.id);
  const system = await d.draftOf(w.author, {
    newPackage: { name: "kopra", label: "Kopra" },
    folderId: w.brand.id,
  });
  const parts = (await idsIn(w.brand.id)).filter((id) => !before.includes(id));
  const sectionsBefore = await designSectionIds();

  await t.test(
    "someone who cannot edit the folder is refused; nothing is written",
    async () => {
      const { headRevisionId } = await w.record(system.documentId);
      await refused(
        publishIn(nick, system.documentId, headRevisionId),
        "not-found",
      );
      assert.deepEqual(await proposalsOf(parts), []);
      assert.equal((await w.record(system.documentId)).publicationId, null);
    },
  );

  // DG-611 review: a folder naming a design system not yet published is passed over, as one in
  // the Trash; its content follows the next folder up.
  await t.test(
    "a folder naming an unpublished design system follows the next folder up",
    async () => {
      await set(w.owner, w.brand.id, { packageId });
      const named = await set(w.owner, child.id, {
        packageId: system.documentId,
      });
      assert.equal(named.own.packageId, system.documentId);
      assert.deepEqual(named.nearest, {
        packageId,
        folderId: w.brand.id,
        inherited: true,
      });
      const nearest = await w.store.read((tx) =>
        tx.folderDesignSystems.nearest([child.id]),
      );
      assert.equal(nearest.get(child.id).packageId, packageId);
      assert.equal(nearest.get(child.id).folderId, w.brand.id);
      assert.equal(nearest.get(child.id).depth, 1);
      await set(w.owner, child.id, { packageId });
      await clear(w.owner, w.brand.id);
    },
  );

  await t.test(
    "a contributor publishes a folder design system in place, without review",
    async () => {
      assert.equal(parts.length, 4, "the package and its three parts");
      assert.ok(parts.includes(system.documentId));
      const { headRevisionId } = await w.record(system.documentId);
      const key = randomUUID();
      const published = await publishIn(
        w.author,
        system.documentId,
        headRevisionId,
        key,
      );
      assert.equal(published.value.documentId, system.documentId);
      // The package and every part now have a publication, in Brand.
      for (const id of parts) {
        const record = await w.record(id);
        assert.equal(record.folderId, w.brand.id, id);
        assert.notEqual(record.publicationId, null, id);
      }
      // Nothing was filed into a Design section.
      assert.deepEqual(await designSectionIds(), sectionsBefore);
      // One approved proposal per document, none left open.
      const proposals = await proposalsOf(parts);
      assert.equal(proposals.length, parts.length);
      assert.ok(proposals.every((p) => p.status === "approved"));
      assert.deepEqual(
        proposals.map((p) => p.target_document_id).sort(),
        proposals.map((p) => p.submitted_document_id).sort(),
        "each published in place",
      );
      // The parts' approvals are audited as the package's.
      const packageProposal = proposals.find(
        (p) => p.submitted_document_id === system.documentId,
      );
      const rows = (await audits("publication.approve")).filter(
        (row) => row.details?.packageDocumentId === system.documentId,
      );
      assert.ok(rows.length >= parts.length - 1, JSON.stringify(rows));
      // Review fix round 1: exactly the approval's audit rows of the parts' proposals,
      // publications and documents carry the package's details, every one of them and no other.
      const memberIds = [
        ...proposals
          .filter((p) => p.submitted_document_id !== system.documentId)
          .map((p) => p.id),
        ...parts.filter((id) => id !== system.documentId),
        ...(await Promise.all(
          parts
            .filter((id) => id !== system.documentId)
            .map(async (id) => (await w.record(id)).publicationId),
        )),
      ];
      const onMembers = await auditsOn("publication.approve", memberIds);
      assert.equal(rows.length, onMembers.length, JSON.stringify(rows));
      assert.deepEqual(
        rows.map((row) => row.resourceId).sort(),
        onMembers.map((row) => row.resource_id).sort(),
      );
      // Review round 2: four rows per part: its proposal twice (created, then approved, as a
      // design section's package approval audits it), its document and its publication.
      assert.equal(rows.length, 4 * (parts.length - 1), JSON.stringify(rows));
      for (const row of rows) {
        assert.equal(row.details.reason, "design-package");
        assert.equal(row.details.packageProposalId, packageProposal.id);
      }
      // The same key and request answer the same publication; nothing more is written.
      const again = await publishIn(
        w.author,
        system.documentId,
        headRevisionId,
        key,
      );
      assert.equal(again.value.id, published.value.id);
      assert.equal((await proposalsOf(parts)).length, parts.length);
    },
  );

  await t.test(
    "the folder names the published system; a following story in it resolves through it",
    async () => {
      await set(w.owner, w.brand.id, { packageId: system.documentId });
      const follows = await d.story("Follows Kopra", { template: "follow" });
      const followPub = await w.store.read(
        async (tx) =>
          (
            await tx.query(
              "SELECT id FROM publications WHERE document_id=$1 ORDER BY created_at DESC LIMIT 1",
              [follows],
            )
          ).rows[0].id,
      );
      clearDesignResolutionCache();
      const resolved = await w.store.read((tx) =>
        resolvePublications(tx, {
          publicationIds: [followPub],
          readable: async () => true,
          tenantId,
        }),
      );
      const r = resolved.get(followPub);
      assert.equal(r.source.step, "folder");
      assert.equal(r.source.folderId, w.brand.id);
      assert.equal(r.source.packageId, system.documentId);
      await clear(w.owner, w.brand.id);
    },
  );

  // DG-611 review (RS-50 output 2026-12-19 §2): a reader of a folder reads what its content
  // resolves to, not the design system itself; it is named only to a reader of it.
  await t.test(
    "a reader of the folder who may not read its design system is not told which it is",
    async () => {
      const vera = await w.employee("Vera");
      const open = await w.restricted("Open", w.owner, [[vera, "reader"]]);
      const value = await set(w.owner, open.id, {
        packageId: system.documentId,
      });
      assert.equal(value.own.packageId, system.documentId);
      assert.equal(value.nearest.packageId, system.documentId);
      const seen = await get(vera, open.id);
      assert.equal(seen.own.packageId, null);
      assert.equal(seen.own.setBy, w.owner.actor.id);
      assert.deepEqual(seen.nearest, {
        packageId: null,
        folderId: open.id,
        inherited: false,
      });
      // The official design system, which everyone reads, stays named.
      await set(w.owner, open.id, { packageId });
      const official = await get(vera, open.id);
      assert.equal(official.own.packageId, packageId);
      assert.equal(official.nearest.packageId, packageId);
      await clear(w.owner, open.id);
    },
  );

  await t.test(
    "a published folder design system has no private draft: refused up front with its rule; nothing is written",
    async () => {
      const documents = () =>
        w.store.read(async (tx) => {
          const { rows } = await tx.query(
            "SELECT count(*)::int AS n FROM documents",
          );
          return rows[0].n;
        });
      const count = await documents();
      const member = parts.find((id) => id !== system.documentId);
      const memberPublicationId = (await w.record(member)).publicationId;
      assert.notEqual(memberPublicationId, null);
      for (const who of [w.author, w.owner])
        for (const input of [
          // The whole package's next version.
          { packageId: system.documentId },
          // One of its designs, which would open inside a package draft.
          { sourcePublicationId: memberPublicationId },
        ]) {
          const response = await w.post(who, "/api/v1/design-drafts", input);
          assert.equal(response.status, 400, response.body);
          assert.equal(response.json.code, "invalid-request");
          assert.equal(
            response.json.rule,
            "folder-design-system-in-place",
            response.body,
          );
        }
      // Someone who may not read it learns nothing: the same 404 as an unknown ID.
      const hidden = await w.post(nick, "/api/v1/design-drafts", {
        packageId: system.documentId,
      });
      assert.equal(hidden.status, 404, hidden.body);
      assert.equal(hidden.json.rule, undefined);
      assert.equal(await documents(), count);
    },
  );

  // Review fix round 1 (owner decision 2026-12-19; lead decision 2026-12-20): every editor of the
  // folder publishes a folder design system, not only its owner of record or the folder's owner.
  // Carl contributes to Brand; the Owner owns Brand and the Author started the systems.
  const carl = await w.employee("Carl");
  await w.grant(w.brand, carl, "contributor");
  const publishOver = (who, systemId, body, key = randomUUID()) =>
    call(w.port, `/api/v1/design-systems/${systemId}/publish`, {
      method: "POST",
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      }),
      body: JSON.stringify(body),
    });
  // A save of `documentId` as `who` that changes its label only.
  const relabel = async (who, documentId, label) => {
    const { headRevisionId } = await w.record(documentId);
    const text = YAML.parseDocument(await d.revisionText(headRevisionId));
    text.set("label", label);
    await d.saveDraft(who, documentId, text.toString());
  };
  // The next version of published system `systemId`, saved as `who`: its label, and its version
  // one patch up, because the person sets a package's version and it must be greater than the
  // published one (package-plan.mjs; the server sets only the member versions).
  const stepVersion = (text) => {
    const [major, minor, patch] = String(text.get("version")).split(".");
    text.set("version", `${major}.${minor}.${Number(patch) + 1}`);
  };
  const nextVersion = async (who, systemId, label) => {
    const { headRevisionId } = await w.record(systemId);
    const text = YAML.parseDocument(await d.revisionText(headRevisionId));
    stepVersion(text);
    text.set("label", label);
    await d.saveDraft(who, systemId, text.toString());
  };
  const kindOf = (id) =>
    w.store.read(
      async (tx) =>
        (await tx.query("SELECT kind FROM documents WHERE id=$1", [id])).rows[0]
          .kind,
    );
  const publicationOf = (id) =>
    w.store.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT author_id, approver_id FROM publications WHERE id=$1",
            [id],
          )
        ).rows[0],
    );

  await t.test(
    "an editor who owns neither the folder nor the system publishes its next version, a changed design included: 201",
    async () => {
      const theme = (
        await Promise.all(parts.map(async (id) => [id, await kindOf(id)]))
      ).find(([, kind]) => kind === "theme")[0];
      const [packageBefore, themeBefore] = [
        await w.record(system.documentId),
        await w.record(theme),
      ];
      await relabel(carl, theme, "Kopra theme, second");
      await nextVersion(carl, system.documentId, "Kopra, second");
      const { headRevisionId } = await w.record(system.documentId);
      const response = await publishOver(carl, system.documentId, {
        submittedRevisionId: headRevisionId,
        expectedPublicationId: packageBefore.publicationId,
        summary: "Second version",
      });
      assert.equal(response.status, 201, response.body);
      assert.equal(response.json.documentId, system.documentId);
      const [packageAfter, themeAfter] = [
        await w.record(system.documentId),
        await w.record(theme),
      ];
      assert.notEqual(packageAfter.publicationId, packageBefore.publicationId);
      assert.notEqual(themeAfter.publicationId, themeBefore.publicationId);
      assert.equal(themeAfter.folderId, w.brand.id);
      assert.equal(
        (await publicationOf(themeAfter.publicationId)).approver_id,
        carl.actor.id,
      );
      assert.deepEqual(await designSectionIds(), sectionsBefore);
    },
  );

  await t.test(
    "an editor publishes the first version of a system a colleague started, its new designs included: 201",
    async () => {
      const earlier = await idsIn(w.brand.id);
      const lumen = await d.draftOf(w.author, {
        newPackage: { name: "lumen", label: "Lumen" },
        folderId: w.brand.id,
      });
      const fresh = (await idsIn(w.brand.id)).filter(
        (id) => !earlier.includes(id),
      );
      assert.equal(fresh.length, 4, "the package and its three parts");
      // A person proposes a revision they wrote: Carl saves the package's head first.
      await relabel(carl, lumen.documentId, "Lumen, by an editor");
      const { headRevisionId } = await w.record(lumen.documentId);
      const response = await publishOver(carl, lumen.documentId, {
        submittedRevisionId: headRevisionId,
        expectedPublicationId: null,
        summary: "First version",
      });
      assert.equal(response.status, 201, response.body);
      for (const id of fresh) {
        const record = await w.record(id);
        assert.equal(record.folderId, w.brand.id, id);
        assert.notEqual(record.publicationId, null, id);
        const pub = await publicationOf(record.publicationId);
        assert.equal(pub.approver_id, carl.actor.id, id);
        // A design keeps the author who wrote it; the package's head is Carl's.
        assert.equal(
          pub.author_id,
          id === lumen.documentId ? carl.actor.id : w.author.actor.id,
          id,
        );
      }
      assert.deepEqual(await designSectionIds(), sectionsBefore);
    },
  );

  await t.test(
    "someone who reads the folder and may edit only the system itself is refused: not-found; nothing is written",
    async () => {
      // Rita reads Brand and contributes to the package through its own grant (DG-301), so she
      // can write its head; publishing needs edit rights on the folder.
      const rita = await w.employee("Rita");
      await w.grant(w.brand, rita, "reader");
      await w.db.query(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'user',$4,'contributor')",
        [randomUUID(), system.documentId, tenantId, rita.actor.objectId],
      );
      await nextVersion(rita, system.documentId, "Kopra, by a reader");
      const record = await w.record(system.documentId);
      const proposalsBefore = await proposalsOf(parts);
      await refused(
        publishIn(
          rita,
          system.documentId,
          record.headRevisionId,
          randomUUID(),
          record.publicationId,
        ),
        // A service answers every policy refusal `not-found` (service-context.mjs
        // `requireDecision`), so a refusal never tells what exists.
        "not-found",
      );
      assert.equal(
        (await w.record(system.documentId)).publicationId,
        record.publicationId,
      );
      assert.deepEqual(await proposalsOf(parts), proposalsBefore);
    },
  );

  // Review round 2 (lead decision 2026-12-20): approving a changed member of a folder design
  // system needs edit rights on that member's folder; being the package's owner of record does
  // not stand in for it, even when the member lies in the package's own folder.
  const kopraTheme = async () =>
    (await Promise.all(parts.map(async (id) => [id, await kindOf(id)]))).find(
      ([, kind]) => kind === "theme",
    )[0];
  // A fixture edit, so the protective triggers are skipped for it.
  const makeOwnerOfRecord = async (who, documentId) => {
    await w.db.query("BEGIN");
    await w.db.query("SET LOCAL session_replication_role = replica");
    await w.db.query("UPDATE documents SET owner_id=$2 WHERE id=$1", [
      documentId,
      who.actor.id,
    ]);
    await w.db.query("COMMIT");
  };

  await t.test(
    "an owner of record who only reads the folder publishes a version that changes no design, and is refused once a design in the folder changed: forbidden; nothing is written",
    async () => {
      // Rosa reads Brand, contributes to the package through its own grant (DG-301) and is made
      // its owner of record.
      const rosa = await w.employee("Rosa");
      await w.grant(w.brand, rosa, "reader");
      await w.db.query(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'user',$4,'contributor')",
        [randomUUID(), system.documentId, tenantId, rosa.actor.objectId],
      );
      await makeOwnerOfRecord(rosa, system.documentId);
      // The package alone: the owner of record approves it for its own folder.
      await nextVersion(
        rosa,
        system.documentId,
        "Kopra, by its owner of record",
      );
      const alone = await w.record(system.documentId);
      const published = await publishIn(
        rosa,
        system.documentId,
        alone.headRevisionId,
        randomUUID(),
        alone.publicationId,
      );
      assert.equal(published.value.documentId, system.documentId);
      assert.notEqual(
        (await w.record(system.documentId)).publicationId,
        alone.publicationId,
      );
      // A design of it in Brand changes: approving that design needs edit rights on Brand.
      const theme = await kopraTheme();
      await relabel(carl, theme, "Kopra theme, third");
      await nextVersion(
        rosa,
        system.documentId,
        "Kopra, with a changed design",
      );
      const [record, themeRecord] = [
        await w.record(system.documentId),
        await w.record(theme),
      ];
      const proposalsBefore = await proposalsOf(parts);
      await refused(
        publishIn(
          rosa,
          system.documentId,
          record.headRevisionId,
          randomUUID(),
          record.publicationId,
        ),
        // A service answers every policy refusal `not-found` (service-context.mjs
        // `requireDecision`), so a refusal never tells what exists.
        "not-found",
      );
      assert.equal(
        (await w.record(system.documentId)).publicationId,
        record.publicationId,
      );
      assert.equal(
        (await w.record(theme)).publicationId,
        themeRecord.publicationId,
      );
      assert.deepEqual(await proposalsOf(parts), proposalsBefore);
    },
  );

  // Review round 2: a changed design that is already published keeps the author who wrote its
  // revision, not the person who owns it nor the one who publishes the system.
  await t.test(
    "a changed published design's proposal and publication name the writer of its revision",
    async () => {
      const theme = await kopraTheme();
      const ownerOf = async (id) =>
        (await w.db.query("SELECT owner_id FROM documents WHERE id=$1", [id]))
          .rows[0].owner_id;
      // The theme is the Author's; Carl wrote its head (the case above); the Owner publishes.
      assert.equal(await ownerOf(theme), w.author.actor.id);
      const themeBefore = await w.record(theme);
      const head = await w.store.read(
        async (tx) =>
          (
            await tx.query("SELECT actor_id FROM revisions WHERE id=$1", [
              themeBefore.headRevisionId,
            ])
          ).rows[0].actor_id,
      );
      assert.equal(head, carl.actor.id);
      await nextVersion(
        w.owner,
        system.documentId,
        "Kopra, published by the Owner",
      );
      const record = await w.record(system.documentId);
      await publishIn(
        w.owner,
        system.documentId,
        record.headRevisionId,
        randomUUID(),
        record.publicationId,
      );
      const themeAfter = await w.record(theme);
      assert.notEqual(themeAfter.publicationId, themeBefore.publicationId);
      const pub = await publicationOf(themeAfter.publicationId);
      assert.equal(pub.author_id, carl.actor.id);
      assert.equal(pub.approver_id, w.owner.actor.id);
      const proposalAuthor = await w.store.read(
        async (tx) =>
          (
            await tx.query(
              "SELECT pr.author_id FROM publications pu JOIN proposals pr ON pr.id=pu.proposal_id WHERE pu.id=$1",
              [themeAfter.publicationId],
            )
          ).rows[0].author_id,
      );
      assert.equal(proposalAuthor, carl.actor.id);
      assert.deepEqual(await designSectionIds(), sectionsBefore);
    },
  );

  await t.test(
    "an official package never publishes this way, not even for a Design owner; nothing is written",
    async () => {
      const draft = await d.packageDraft(d.paula, {}, "9.9.9");
      const { headRevisionId, version } = await w.record(draft.draftId);
      const official = await w.record(packageId);
      const proposalsBefore = await proposalsOf([draft.draftId, packageId]);
      await refused(
        w.review.publishFolderSystem({
          actor: d.paula.actor,
          input: {
            targetDocumentId: draft.draftId,
            submittedDocumentId: draft.draftId,
            submittedRevisionId: headRevisionId,
            expectedPublicationId: null,
            summary: "Next version",
          },
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
        "invalid-input",
      );
      // Its ordinary form, the draft proposed to the official package, is refused here too.
      await refused(
        w.review.publishFolderSystem({
          actor: d.paula.actor,
          input: {
            targetDocumentId: packageId,
            submittedDocumentId: packageId,
            submittedRevisionId: official.headRevisionId,
            expectedPublicationId: official.publicationId,
            summary: "Next version",
          },
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
        "invalid-input",
      );
      assert.equal((await w.record(draft.draftId)).version, version);
      assert.equal(
        (await w.record(packageId)).publicationId,
        official.publicationId,
      );
      assert.deepEqual(
        await proposalsOf([draft.draftId, packageId]),
        proposalsBefore,
      );
    },
  );

  // Review round 2 (lead decision 2026-12-20): a system's description falls back to its
  // theme's only for a reader who may read the theme; it is authored text of that theme.
  await t.test(
    "a system without a description shows its theme's only to a reader of the theme",
    async () => {
      const theme = await kopraTheme();
      const rewrite = async (documentId, change) => {
        const { headRevisionId } = await w.record(documentId);
        const text = YAML.parseDocument(await d.revisionText(headRevisionId));
        change(text);
        await d.saveDraft(w.owner, documentId, text.toString());
      };
      const words = "Kopra theme words, for its readers";
      await rewrite(theme, (text) => text.set("description", words));
      // The person sets the package's next version (DG-547), as `nextVersion` does.
      await rewrite(system.documentId, (text) => {
        text.delete("description");
        stepVersion(text);
      });
      const record = await w.record(system.documentId);
      await publishIn(
        w.owner,
        system.documentId,
        record.headRevisionId,
        randomUUID(),
        record.publicationId,
      );
      // Nick may not read Brand; the package's own grant lets him read the package alone.
      await w.db.query(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'user',$4,'reader')",
        [randomUUID(), system.documentId, tenantId, nick.actor.objectId],
      );
      const read = async (who) => {
        const response = await w.get(
          who,
          `/api/v1/design-systems/${system.documentId}`,
        );
        assert.equal(response.status, 200, response.body);
        return response.json;
      };
      const hidden = await read(nick);
      assert.equal(
        hidden.members.some((m) => m.documentId === theme),
        false,
        "the theme is hidden from Nick",
      );
      assert.equal(hidden.description, null);
      // Carl contributes to Brand, so he reads the theme and its words.
      const shown = await read(carl);
      assert.ok(shown.members.some((m) => m.documentId === theme));
      assert.equal(shown.description, words);
    },
  );

  // DG-611-c (f): a design system in a folder needs the folder's create right (document.create),
  // not folder ownership and not the Design themes right; setting the folder's design system
  // keeps 611-a's owner-only rule.
  await t.test(
    "DG-611-c: a reader of the folder may not start a design system there; nothing is written",
    async () => {
      const ruth = await w.employee("Ruth");
      await w.grant(w.brand, ruth, "reader");
      const before = await inFolder(w.brand.id);
      const tried = await w.post(ruth, "/api/v1/design-drafts", {
        newPackage: { name: "readersys", label: "Reader system" },
        folderId: w.brand.id,
      });
      assert.ok([403, 404].includes(tried.status), tried.body);
      assert.deepEqual(await inFolder(w.brand.id), before);
      // The contributor (an editor of Brand, no design owner) is allowed: the earlier
      // "a contributor starts a design system in a team folder" case. And a non-owner may not
      // set the folder's design system: "only a current owner sets it".
      await refused(set(ruth, w.brand.id, { packageId }), "not-found");
    },
  );

  // DG-611-c (e): Start from an official design system, and copy one into a folder.
  const headText = async (documentId) =>
    d.revisionText((await w.record(documentId)).headRevisionId);
  const themeIn = async (folderId, name) =>
    (
      await w.db.query(
        "SELECT d.id FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.folder_id=$1 AND d.kind='theme' AND d.deleted_at IS NULL AND convert_from(r.source_bytes,'UTF8') LIKE $2",
        [folderId, `theme: ${name}\n%`],
      )
    ).rows.map((r) => r.id);

  await t.test(
    "DG-611-c: Start from: a new folder design system's theme extends the official system's theme",
    async () => {
      const official = YAML.parse(
        await d.revisionText(
          (
            await w.db.query(
              "SELECT p.revision_id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
              [packageId],
            )
          ).rows[0].revision_id,
        ),
      );
      const draft = await d.draftOf(w.author, {
        newPackage: { name: "anchor", label: "Anchor" },
        folderId: w.brand.id,
        basedOn: packageId,
      });
      assert.equal((await w.record(draft.documentId)).folderId, w.brand.id);
      const [theme] = await themeIn(w.brand.id, "anchor");
      assert.ok(theme, "the new theme is in the folder");
      const extended = YAML.parse(await headText(theme)).extends;
      assert.notEqual(extended, "base");
      assert.ok(
        JSON.stringify(official).includes(`"${extended}"`),
        `the official package names theme ${extended}`,
      );
      // Without basedOn the theme still starts from base (611-a behaviour).
      await d.draftOf(w.author, {
        newPackage: { name: "plainsys", label: "Plain" },
        folderId: w.brand.id,
      });
      const [plain] = await themeIn(w.brand.id, "plainsys");
      assert.equal(YAML.parse(await headText(plain)).extends, "base");
    },
  );

  await t.test(
    "DG-611-c: Start from refuses an unknown, unreadable or unpublished package and a missing folder; nothing is written",
    async () => {
      const before = await inFolder(w.brand.id);
      const unpublished = await d.draftOf(w.author, {
        newPackage: { name: "unpub", label: "Unpublished" },
        folderId: w.brand.id,
      });
      const afterUnpublished = await inFolder(w.brand.id);
      for (const [basedOn, status] of [
        [randomUUID(), 404],
        [unpublished.documentId, 404],
      ]) {
        const tried = await w.post(w.author, "/api/v1/design-drafts", {
          newPackage: { name: "refusedsys", label: "Refused" },
          folderId: w.brand.id,
          basedOn,
        });
        assert.equal(tried.status, status, tried.body);
      }
      const noFolder = await w.post(w.author, "/api/v1/design-drafts", {
        newPackage: { name: "nofolder", label: "No folder" },
        basedOn: packageId,
      });
      assert.equal(noFolder.status, 400, noFolder.body);
      assert.equal(before.length + 4, afterUnpublished.length);
      assert.deepEqual(await inFolder(w.brand.id), afterUnpublished);
    },
  );

  await t.test(
    "DG-611-c: a contributor copies a theme package into a folder as a design system there, without a Design section",
    async () => {
      const copy = await d.draftOf(w.author, {
        packageId,
        asNew: { name: "copia", label: "Copia" },
        folderId: w.brand.id,
      });
      assert.equal(copy.kind, "design-package");
      assert.equal((await w.record(copy.documentId)).folderId, w.brand.id);
      assert.equal((await themeIn(w.brand.id, "copia")).length, 1);
      // Without folderId the same contributor needs a Design section: refused.
      const personal = await w.post(w.author, "/api/v1/design-drafts", {
        packageId,
        asNew: { name: "copiab", label: "Copia B" },
      });
      assert.equal(personal.status, 404, personal.body);
      // A reader of the folder may not copy into it.
      const reba = await w.employee("Reba");
      await w.grant(w.brand, reba, "reader");
      const before = await inFolder(w.brand.id);
      const tried = await w.post(reba, "/api/v1/design-drafts", {
        packageId,
        asNew: { name: "copiac", label: "Copia C" },
        folderId: w.brand.id,
      });
      assert.ok([403, 404].includes(tried.status), tried.body);
      assert.deepEqual(await inFolder(w.brand.id), before);
    },
  );

  // DG-611-c revert proof for the copy into a folder: that path skips designSectionsAllowed and
  // leans on startPackage's document.create in the folder. Cora holds nothing but a contributor
  // grant on Copies, so only that rule admits her; Rory reads Copies and Sven has no grant there,
  // and neither writes anything.
  await t.test(
    "DG-611-c: a folder contributor with no Design section copies a theme package into that folder; a reader or an outsider writes nothing",
    async () => {
      // A restricted team folder of its own (as Brand is made), so no grant on Brand reaches it.
      const copies = await w.store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            audit: {
              actorId: w.owner.actor.id,
              action: "folder-design-systems.fixture",
              requestId: randomUUID(),
            },
            name: "Copies",
            ownerIds: [w.owner.actor.id],
            accessMode: "restricted",
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: w.owner.actor.objectId,
            role: "folder-owner",
          });
          return f;
        },
        { policyMutation: true },
      );
      const cora = await w.employee("Cora");
      const rory = await w.employee("Rory");
      const sven = await w.employee("Sven");
      await w.grant(copies, cora, "contributor");
      await w.grant(copies, rory, "reader");
      const ownedDesigns = async (who) =>
        (
          await w.db.query(
            "SELECT id FROM documents WHERE owner_id=$1 AND kind IN ('design-package','theme','story-template','document-design') ORDER BY id",
            [who.actor.id],
          )
        ).rows.map((r) => r.id);
      // Without folderId Cora needs a Design section, which she does not hold.
      const personal = await w.post(cora, "/api/v1/design-drafts", {
        packageId,
        asNew: { name: "coraown", label: "Cora own" },
      });
      assert.equal(personal.status, 404, personal.body);
      assert.deepEqual(await ownedDesigns(cora), []);
      const copy = await d.draftOf(cora, {
        packageId,
        asNew: { name: "coracopy", label: "Cora copy" },
        folderId: copies.id,
      });
      assert.equal(copy.kind, "design-package");
      assert.equal((await w.record(copy.documentId)).folderId, copies.id);
      assert.equal((await themeIn(copies.id, "coracopy")).length, 1);
      const before = await inFolder(copies.id);
      for (const [who, name] of [
        [rory, "rorycopy"],
        [sven, "svencopy"],
      ]) {
        const tried = await w.post(who, "/api/v1/design-drafts", {
          packageId,
          asNew: { name, label: name },
          folderId: copies.id,
        });
        assert.ok([403, 404].includes(tried.status), `${name}: ${tried.body}`);
        assert.deepEqual(await ownedDesigns(who), [], `${name} wrote nothing`);
      }
      assert.deepEqual(await inFolder(copies.id), before);
    },
  );

  // DG-611-c (a): the folder's counts, only what the caller may read.
  await t.test(
    "DG-611-c: folder counts split following and choosing content and leave out what the caller may not read",
    async () => {
      const counted = await w.store.transaction(
        async (tx) =>
          ownedByOwner(
            tx,
            await tx.folders.create({
              audit: {
                actorId: w.owner.actor.id,
                action: "folder-design-systems.fixture",
                requestId: randomUUID(),
              },
              parentId: w.brand.id,
              name: "Counted",
              ownerIds: [w.owner.actor.id],
            }),
          ),
        { policyMutation: true },
      );
      const doc = (title, front) =>
        w.content.create({
          actor: w.owner.actor,
          input: {
            folderId: counted.id,
            title,
            kind: "doc",
            yaml: `---\ntitle: ${title}\n${front}---\n\n# ${title}\n`,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        });
      await doc("Follows", "");
      await doc("Follows too", "design: follow\n");
      await doc("Chooses", "design: whitepaper\n");
      const shown = await getCounts(w.owner, counted.id);
      assert.deepEqual(shown.counts, { follow: 2, own: 1, complete: true });
      // Brand's counts reach the folder below it too.
      const brand = await getCounts(w.owner, w.brand.id);
      assert.ok(brand.counts.follow >= 2 && brand.counts.own >= 1);
      // A reader of the folder reads none of these unpublished drafts: none counted.
      const rhea = await w.employee("Rhea");
      await w.grant(w.brand, rhea, "reader");
      assert.deepEqual((await getCounts(rhea, counted.id)).counts, {
        follow: 0,
        own: 0,
        complete: true,
      });
    },
  );

  // DG-611-c (F-a2, supervisor Q3): the counts walk the folder's content, so only a read that
  // asks for them (?include=counts) answers them.
  await t.test(
    "DG-611-c: folder counts are opt-in: absent on a plain read and on set and clear, present with include=counts",
    async () => {
      const plain = await get(w.owner, w.brand.id);
      assert.equal(Object.hasOwn(plain, "counts"), false);
      const asked = await getCounts(w.owner, w.brand.id);
      assert.equal(typeof asked.counts?.complete, "boolean");
      const optIn = await w.store.transaction(
        async (tx) =>
          ownedByOwner(
            tx,
            await tx.folders.create({
              audit: {
                actorId: w.owner.actor.id,
                action: "folder-design-systems.fixture",
                requestId: randomUUID(),
              },
              parentId: w.brand.id,
              name: "Opt in",
              ownerIds: [w.owner.actor.id],
            }),
          ),
        { policyMutation: true },
      );
      const setAnswer = await set(w.owner, optIn.id, { packageId });
      assert.equal(Object.hasOwn(setAnswer, "counts"), false);
      const clearAnswer = await clear(w.owner, optIn.id);
      assert.equal(Object.hasOwn(clearAnswer, "counts"), false);
      // Over HTTP: the query parameter, and nothing else, asks for them.
      const path = `/api/v1/folders/${w.brand.id}/design-system`;
      const bare = await w.get(w.owner, path);
      assert.equal(bare.status, 200, bare.body);
      assert.equal(Object.hasOwn(bare.json, "counts"), false);
      const counted = await w.get(w.owner, `${path}?include=counts`);
      assert.equal(counted.status, 200, counted.body);
      assert.deepEqual(counted.json.counts, asked.counts);
      for (const bad of ["usage", "counts,counts"]) {
        const refused = await w.get(w.owner, `${path}?include=${bad}`);
        assert.equal(refused.status, 400, `${bad}: ${refused.body}`);
      }
    },
  );

  // DG-611-c helpers for the cases below: a folder made by the Owner, a document in it by
  // `who`, a published design system in a folder, and the Trash over HTTP.
  const folderUnder = (parentId, name) =>
    w.store.transaction(
      async (tx) =>
        ownedByOwner(
          tx,
          await tx.folders.create({
            audit: {
              actorId: w.owner.actor.id,
              action: "folder-design-systems.fixture",
              requestId: randomUUID(),
            },
            parentId,
            name,
            ownerIds: [w.owner.actor.id],
          }),
        ),
      { policyMutation: true },
    );
  const docIn = async (who, folderId, title, front = "") =>
    (
      await w.content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "doc",
          yaml: `---\ntitle: ${title}\n${front}---\n\n# ${title}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const publishedSystem = async (name, folderId) => {
    const made = await d.draftOf(w.author, {
      newPackage: { name, label: name },
      folderId,
    });
    const { headRevisionId } = await w.record(made.documentId);
    await publishIn(w.author, made.documentId, headRevisionId);
    assert.ok((await w.record(made.documentId)).publicationId, name);
    return made.documentId;
  };
  const trashDocument = async (who, documentId) => {
    const record = await w.record(documentId);
    const answer = await call(w.port, `/api/v1/documents/${documentId}`, {
      method: "DELETE",
      headers: w.headers(who, {
        "If-Match": aggregateEtag({
          tenantId,
          kind: "document",
          id: documentId,
          version: record.version,
        }),
      }),
    });
    assert.ok([200, 204].includes(answer.status), answer.body);
    const { rows } = await w.db.query(
      "SELECT deleted_at FROM documents WHERE id=$1",
      [documentId],
    );
    assert.ok(rows[0].deleted_at, "in the Trash");
  };

  // DG-611-c F-a1: a folder's counts take only what its own choice governs. The walk stops at a
  // folder below that holds its own live setting (that folder's content follows it); a setting
  // whose design system is in the Trash does not stop it, since resolution passes over it.
  await t.test(
    "DG-611-c: folder counts leave out a folder below that names its own design system, and what lies under it",
    async () => {
      const governs = await folderUnder(w.brand.id, "Governs");
      const plain = await folderUnder(governs.id, "Plain");
      const nested = await folderUnder(governs.id, "Nested");
      const deeper = await folderUnder(nested.id, "Deeper");
      await docIn(w.owner, governs.id, "Top follows");
      await docIn(w.owner, plain.id, "Plain follows");
      await docIn(w.owner, nested.id, "Nested follows");
      await docIn(w.owner, nested.id, "Nested chooses", "design: whitepaper\n");
      await docIn(w.owner, deeper.id, "Deeper follows");
      await set(w.owner, nested.id, { packageId });
      // Nested's two assets and Deeper's one are governed by Nested's choice, not Governs'.
      assert.deepEqual((await getCounts(w.owner, governs.id)).counts, {
        follow: 2,
        own: 0,
        complete: true,
      });
      // The start folder's own setting never stops its own walk.
      assert.deepEqual((await getCounts(w.owner, nested.id)).counts, {
        follow: 2,
        own: 1,
        complete: true,
      });
      // A setting naming a design system in the Trash is passed over by resolution, so the
      // content under it is Governs' again and counts there.
      const doomed = await publishedSystem("bounded", w.brand.id);
      await set(w.owner, plain.id, { packageId: doomed });
      assert.deepEqual((await getCounts(w.owner, governs.id)).counts, {
        follow: 1,
        own: 0,
        complete: true,
      });
      await trashDocument(w.owner, doomed);
      assert.deepEqual((await getCounts(w.owner, governs.id)).counts, {
        follow: 2,
        own: 0,
        complete: true,
      });
    },
  );

  // DG-611-c (b) and (a): usage.chosen and the folder's counts take only what the caller may
  // read, decided by the SQL candidates and the permission filter together (a unit double
  // cannot show this). Mira reads Brand: the published chooser, never the Author's drafts.
  await t.test(
    "DG-611-c: usage.chosen and folder counts leave out an asset the reader may not read",
    async () => {
      const mira = await w.employee("Mira");
      await w.grant(w.brand, mira, "reader");
      const chosenFor = async (who) => {
        const listed = await w.get(who, "/api/v1/design-systems");
        assert.equal(listed.status, 200, listed.body);
        const system = listed.json.systems.find((x) => x.id === packageId);
        assert.ok(system, "the reader lists the official system");
        return system.usage.chosen;
      };
      const before = {
        author: await chosenFor(w.author),
        mira: await chosenFor(mira),
      };
      const mixed = await folderUnder(w.brand.id, "Mixed");
      const shared = await docIn(
        w.author,
        mixed.id,
        "Shared chooser",
        "design: whitepaper\n",
      );
      d.published(
        await w.approve(w.owner, await w.propose(w.author, shared.id)),
      );
      await docIn(
        w.author,
        mixed.id,
        "Private chooser",
        "design: whitepaper\n",
      );
      await docIn(w.author, mixed.id, "Private follower");
      // The Author reads all three; Mira only the published one.
      assert.equal((await chosenFor(w.author)) - before.author, 2);
      assert.equal((await chosenFor(mira)) - before.mira, 1);
      assert.deepEqual((await getCounts(w.author, mixed.id)).counts, {
        follow: 1,
        own: 2,
        complete: true,
      });
      assert.deepEqual((await getCounts(mira, mixed.id)).counts, {
        follow: 0,
        own: 1,
        complete: true,
      });
    },
  );

  // DG-611 milestone 5 (DG-611-c): the Design home's trashed-choice health item counts the
  // folders whose own setting names a design system in the Trash and the assets whose own
  // choice names a design only such a system holds, each only for a reader of it; the folder
  // read says the setting is trashed.
  await t.test(
    "DG-611-c: the Design home counts what still chooses a trashed design system, for its readers only",
    async () => {
      const stranger = await w.employee("Outsider");
      const nadia = await w.employee("Nadia");
      await w.grant(w.brand, nadia, "reader");
      const trashedChoice = async (who) => {
        const listed = await w.get(who, "/api/v1/design-systems");
        assert.equal(listed.status, 200, listed.body);
        const item = listed.json.health?.find((h) => h.id === "trashed-choice");
        assert.ok(item, "the Design home answers the trashed-choice check");
        const counted = /^(?:At least )?(\d+) /.exec(item.text);
        return { item, count: counted ? Number(counted[1]) : 0 };
      };
      const before = {
        owner: (await trashedChoice(w.owner)).count,
        nadia: (await trashedChoice(nadia)).count,
      };
      const picks = await folderUnder(w.brand.id, "Picks");
      const doomed = await publishedSystem("trashpick", w.brand.id);
      await set(w.owner, picks.id, { packageId: doomed });
      // The Owner's own draft chooses the system's document design; Nadia may not read it.
      await docIn(w.owner, picks.id, "Picks trashpick", "design: trashpick\n");
      assert.equal((await get(w.owner, picks.id)).own.trashed, false);
      assert.equal((await trashedChoice(w.owner)).count, before.owner);
      await trashDocument(w.owner, doomed);
      const owner = await trashedChoice(w.owner);
      assert.equal(owner.count - before.owner, 2, owner.item.text);
      assert.equal(owner.item.status, "warning");
      assert.deepEqual(owner.item.action, { kind: "open", page: "trash" });
      assert.match(
        owner.item.text,
        /^\d+ folders or assets still choose a trashed design system\.$/,
      );
      // Nadia reads the folder, never the Owner's draft.
      assert.equal((await trashedChoice(nadia)).count - before.nadia, 1);
      // A person with no right on Brand sees none of it.
      const outside = await trashedChoice(stranger);
      assert.equal(outside.count, 0, outside.item.text);
      assert.equal(outside.item.status, "ok");
      // The folder read says its setting names a trashed system, whose id it no longer shows.
      const own = (await get(w.owner, picks.id)).own;
      assert.equal(own.trashed, true);
      assert.equal(own.packageId, null);
      const http = await w.get(
        w.owner,
        `/api/v1/folders/${picks.id}/design-system`,
      );
      assert.equal(http.status, 200, http.body);
      assert.equal(http.json.own.trashed, true);
      // Lead call 2026-12-20: a reader of the folder who cannot read the
      // system (nobody reads one in the Trash) learns that the choice is
      // trashed, never which system it named.
      const nadiaOwn = (await get(nadia, picks.id)).own;
      assert.equal(nadiaOwn.trashed, true);
      assert.equal(nadiaOwn.packageId, null);
      const nadiaHttp = await w.get(
        nadia,
        `/api/v1/folders/${picks.id}/design-system`,
      );
      assert.equal(nadiaHttp.status, 200, nadiaHttp.body);
      assert.equal(nadiaHttp.json.own.trashed, true);
      assert.equal(nadiaHttp.json.own.packageId, null);
    },
  );

  // DG-609: a design system started from a file, its "check this" marks and their confirm.
  const IMPORTS = "/api/v1/design-systems/imports";
  const importedText = async (documentId) =>
    d.revisionText((await w.record(documentId)).headRevisionId);
  // The deck reader of deliverable D2 is not there yet: a stand-in that marks two values, over
  // the real import service with spies for the reader and the picture store.
  const asked = [];
  const marking = createContentServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
    importExtractors: {
      ...IMPORT_EXTRACTORS,
      pptx: async () => {
        asked.push("extract");
        return {
          data: { colours: [{ role: "accent", light: "#123456" }] },
          checks: [
            { part: "colours", key: "accent", from: "slide 1" },
            { part: "type", key: "body", from: "slide 2" },
          ],
        };
      },
    },
    storeImportedPictures: async ({ pictures }) => {
      asked.push("pictures");
      return pictures.length ? assert.fail("no pictures were read") : [];
    },
  });
  const importDeck = (who, name, folderId) =>
    marking.importDesignSystem({
      actor: who.actor,
      input: { format: "pptx", name, label: name, folderId, file: "AAAA" },
      requestId: randomUUID(),
    });

  await t.test(
    "DG-609 a DESIGN.md import into a folder keeps colours, type and scale",
    async () => {
      const exported = await w.get(
        w.author,
        "/api/v1/design-systems/base/export?format=design-md",
      );
      assert.equal(exported.status, 200, exported.body);
      const response = await w.post(w.author, IMPORTS, {
        format: "design-md",
        name: "echo",
        label: "Echo",
        folderId: w.brand.id,
        text: exported.body,
      });
      assert.equal(response.status, 201, response.body);
      const documentId = response.json.system.documentId;
      assert.equal((await w.record(documentId)).folderId, w.brand.id);
      assert.equal(response.json.report.checks, 0);
      assert.deepEqual(packageChecks(await importedText(documentId)), []);
      // No mark, so it publishes; its DESIGN.md then reads as the file it came from.
      await publishIn(
        w.author,
        documentId,
        (await w.record(documentId)).headRevisionId,
      );
      const again = await w.get(
        w.author,
        `/api/v1/design-systems/${documentId}/export?format=design-md`,
      );
      assert.equal(again.status, 200, again.body);
      const [was, now] = [
        parseDesignMd(exported.body),
        parseDesignMd(again.body),
      ];
      const colours = (data) =>
        data.colours.map(({ role, light, dark }) => ({ role, light, dark }));
      assert.deepEqual(colours(now), colours(was));
      const families = (data) =>
        data.type.map(({ use, family }) => ({ use, family }));
      assert.deepEqual(families(now), families(was));
      const scale = (data) =>
        data.scale.map(({ label, size, unit }) => ({ label, size, unit }));
      // The built-in base has no story design, so its file names no slide step; every new
      // design system starts with one (DG-548), whose slide steps then come out as started.
      const named = new Set(scale(was).map((s) => s.label));
      assert.deepEqual(
        scale(now).filter((s) => named.has(s.label)),
        scale(was),
      );
      assert.deepEqual(
        scale(now)
          .filter((s) => !named.has(s.label))
          .map((s) => s.label),
        SLIDE_STEPS.map(([, label]) => label),
      );
    },
  );

  // DG-628: the CSS, tokens and brand pack exports hold the design read's rights. A reader of
  // the folder gets each format; a person who cannot read the folder gets the refusal the
  // design system's own read gives, over HTTP and over MCP; an unknown format is 400.
  await t.test(
    "DG-628 the CSS, tokens and brand pack exports answer readers only",
    async () => {
      const { design } = mcpFacade(w, {
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      });
      const tokens = await w.get(
        w.author,
        "/api/v1/design-systems/base/export?format=tokens-json",
      );
      assert.equal(tokens.status, 200, tokens.body);
      const started = await w.post(w.author, IMPORTS, {
        format: "tokens-json",
        name: "foxtrot",
        label: "Foxtrot",
        folderId: w.brand.id,
        text: tokens.body,
      });
      assert.equal(started.status, 201, started.body);
      const documentId = started.json.system.documentId;
      assert.equal(started.json.report.checks, 0);
      await publishIn(
        w.author,
        documentId,
        (await w.record(documentId)).headRevisionId,
      );
      const exportOf = (who, format) =>
        w.get(
          who,
          `/api/v1/design-systems/${documentId}/export?format=${format}`,
        );
      const rhea = await w.employee("Rhea");
      await w.grant(w.brand, rhea, "reader");
      const otto = await w.employee("Otto");
      for (const who of [w.author, rhea]) {
        const css = await exportOf(who, "css");
        assert.equal(css.status, 200, css.body);
        assert.equal(css.headers["content-type"], "text/css; charset=utf-8");
        assert.match(css.body, /--color-/);
        const json = await exportOf(who, "tokens-json");
        assert.equal(json.status, 200, json.body);
        assert.equal(
          json.headers["content-type"],
          "application/json; charset=utf-8",
        );
        assert.equal(typeof JSON.parse(json.body), "object");
        const pack = await exportOf(who, "brand-pack");
        assert.equal(pack.status, 200, pack.body);
        assert.equal(pack.headers["content-type"], "application/zip");
        assert.equal(pack.bytes.subarray(0, 2).toString("latin1"), "PK");
        assert.equal(Number(pack.headers["content-length"]), pack.bytes.length);
        const mcp = await design(who, {
          verb: "read",
          part: "brand-pack",
          documentId,
        });
        assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
        assert.equal(
          mcp.value.download.path,
          `/api/v1/design-systems/${documentId}/export?format=brand-pack`,
        );
        assert.equal(mcp.value.bytes, pack.bytes.length);
      }
      // Otto reads nothing in Brand: the design system's own read refuses him, and every
      // export answers exactly that refusal, never a file.
      const refusal = await w.get(otto, `/api/v1/design-systems/${documentId}`);
      assert.ok([403, 404].includes(refusal.status), refusal.body);
      for (const format of ["design-md", "css", "tokens-json", "brand-pack"]) {
        const tried = await exportOf(otto, format);
        assert.equal(tried.status, refusal.status, `${format}: ${tried.body}`);
        assert.equal(tried.json?.code, refusal.json?.code, format);
      }
      const overview = await design(otto, {
        verb: "read",
        part: "overview",
        documentId,
      });
      assert.equal(overview.ok, false, JSON.stringify(overview.value));
      for (const part of ["css", "tokens-json", "brand-pack"]) {
        const tried = await design(otto, { verb: "read", part, documentId });
        assert.equal(
          tried.ok,
          false,
          `${part}: ${JSON.stringify(tried.value)}`,
        );
        assert.equal(tried.value.code, overview.value.code, part);
      }
      // An unknown format is 400 for a reader.
      const unknown = await exportOf(rhea, "pdf");
      assert.equal(unknown.status, 400, unknown.body);
      assert.equal(unknown.json?.code, "invalid-request");
    },
  );

  // DG-609 D5: the pictures of an import, through the real picture step (no spy): stored in the
  // theme artwork store and placed in the theme, inside the start's own transaction, so a start
  // refused after the pictures were put leaves none behind. Each case draws its own logo, so
  // the content-addressed store never already holds it.
  const logoOf = (width) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 500"><rect width="${width}" height="500" fill="currentColor"/></svg>`,
    );
  const picturing = (store, logo) =>
    createContentServices({
      store,
      tenantId,
      clock: Date.now,
      administratorEvidence: w.administratorEvidence,
      contentCompatibility: createContentCompatibility(),
      catalogCompatibility: createCatalogCompatibility(),
      importExtractors: {
        ...IMPORT_EXTRACTORS,
        pptx: async () => ({
          data: {
            logos: {
              light: null,
              dark: { slug: "logo-dark", label: "Logo", format: "svg" },
              others: [],
            },
          },
          checks: [{ part: "logos", key: "dark", from: "slide master" }],
          pictures: [
            {
              slug: "logo-dark",
              name: "Logo",
              mediaType: "image/svg+xml",
              bytes: logo,
              use: "logo-dark",
            },
          ],
        }),
      },
    });
  const storedPicture = (hex) =>
    w.store.read((tx) => tx.themeArtwork.get({ tenantId, hash: hex }));
  const hexOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const pictureDeck = (services, name) =>
    services.importDesignSystem({
      actor: w.author.actor,
      input: {
        format: "pptx",
        name,
        label: name,
        folderId: w.brand.id,
        file: "AAAA",
      },
      requestId: randomUUID(),
    });

  await t.test(
    "DG-609 D5: an imported logo is stored as theme artwork and placed in the theme",
    async () => {
      const logo = logoOf(901);
      const hex = hexOf(logo);
      assert.equal(await storedPicture(hex), null, "not stored before");
      const started = await pictureDeck(picturing(w.store, logo), "pictured");
      assert.equal(started.value.report.brought.logos, 1);
      // DG-652: this stand-in reader answers no slides, so no layout is counted.
      assert.equal(started.value.report.brought.layouts, 0);
      const held = await storedPicture(hex);
      assert.ok(held, "the logo is in the theme artwork store");
      assert.equal(held.mediaType, "image/svg+xml");
      const systemId = started.value.system.documentId;
      const members = await w.store.read(async (tx) =>
        (
          await tx.query(
            "SELECT member_document_id FROM design_package_draft_members WHERE package_draft_document_id=$1",
            [systemId],
          )
        ).rows.map((r) => r.member_document_id),
      );
      const texts = await Promise.all(members.map((id) => importedText(id)));
      const theme = texts.find((text) => text.includes(`sha256:${hex}`));
      assert.ok(theme, "the theme names the stored picture");
      assert.match(theme, /inverse: logo/);
      const uploads = (await audits("theme-artwork.upload")).filter(
        (row) => row.details?.image === `sha256:${hex}`,
      );
      assert.equal(uploads.length, 1, "the new picture is audited once");
      assert.ok(members.includes(uploads[0].resourceId), "on the theme");
    },
  );

  await t.test(
    "DG-609 D5: a start refused after its pictures were put leaves no picture behind",
    async () => {
      const logo = logoOf(902);
      const hex = hexOf(logo);
      // The same store, but its start transaction fails at its last step (linking the package's
      // members), after the pictures and the documents were written.
      const late = Object.create(w.store);
      late.transaction = (run, ...rest) =>
        w.store.transaction(
          (tx, ...more) =>
            run(
              new Proxy(tx, {
                get(target, key) {
                  const value = Reflect.get(target, key, target);
                  if (key !== "designRecords")
                    return typeof value === "function"
                      ? value.bind(target)
                      : value;
                  return new Proxy(value, {
                    get(records, name) {
                      if (name === "insertPackageDraftMember")
                        return async () => {
                          throw new StoreError("invalid-input");
                        };
                      const own = Reflect.get(records, name, records);
                      return typeof own === "function"
                        ? own.bind(records)
                        : own;
                    },
                  });
                },
              }),
              ...more,
            ),
          ...rest,
        );
      await refused(
        pictureDeck(picturing(late, logo), "orphaned"),
        "invalid-input",
      );
      assert.equal(await storedPicture(hex), null, "no orphan picture");
      assert.deepEqual(
        (await audits("theme-artwork.upload")).filter(
          (row) => row.details?.image === `sha256:${hex}`,
        ),
        [],
      );
      // An import refused before the start (a name in use) stores none either.
      const taken = logoOf(903);
      await assert.rejects(
        pictureDeck(picturing(w.store, taken), "pictured"),
        (error) => error instanceof StoreError,
      );
      assert.equal(await storedPicture(hexOf(taken)), null);
    },
  );

  await t.test(
    "DG-609 open marks block publishing until a person confirms them; a save keeps them",
    async () => {
      const started = await importDeck(w.author, "marked", w.brand.id);
      const documentId = started.value.system.documentId;
      assert.equal(started.value.report.checks, 2);
      assert.deepEqual(asked, ["extract", "pictures"]);
      assert.equal(
        (await w.record(documentId)).folderId,
        w.brand.id,
        "made in the folder",
      );
      assert.equal(packageChecks(await importedText(documentId)).length, 2);
      // Publishing with an open mark is refused by rule, and nothing is published.
      await assert.rejects(
        publishIn(
          w.author,
          documentId,
          (await w.record(documentId)).headRevisionId,
        ),
        (error) => {
          assert.equal(error?.code, "conflict", String(error));
          assert.equal(error.rule, "import-unconfirmed");
          return true;
        },
      );
      assert.equal((await w.record(documentId)).publicationId, null);
      // A save that drops a mark is refused; the head keeps both.
      const dropped = YAML.parseDocument(await importedText(documentId));
      dropped.deleteIn(["checks", 0]);
      await assert.rejects(
        d.saveDraft(w.author, documentId, dropped.toString()),
        (error) => {
          assert.equal(error?.code, "invalid-input", String(error));
          assert.equal(error.rule, "import-checks-confirm-only");
          return true;
        },
      );
      assert.equal(packageChecks(await importedText(documentId)).length, 2);
      // Confirming one mark removes that one only, audited with it.
      const confirmPath = `/api/v1/design-drafts/${documentId}/checks/confirm`;
      const one = await w.post(w.author, confirmPath, {
        keys: [{ part: "colours", key: "accent" }],
      });
      assert.equal(one.status, 200, one.body);
      assert.deepEqual(packageChecks(await importedText(documentId)), [
        { part: "type", key: "body", from: "slide 2" },
      ]);
      const rows = (await audits("design.checks.confirm")).filter(
        (row) => row.resourceId === documentId,
      );
      assert.equal(rows.length, 1);
      // Someone who may not edit it is not-found; the mark stays.
      const hidden = await w.post(nick, confirmPath, { keys: "all" });
      assert.equal(hidden.status, 404, hidden.body);
      assert.equal(packageChecks(await importedText(documentId)).length, 1);
      // Confirm the rest; now it publishes.
      const rest = await w.post(w.author, confirmPath, { keys: "all" });
      assert.equal(rest.status, 200, rest.body);
      assert.deepEqual(packageChecks(await importedText(documentId)), []);
      const published = await publishIn(
        w.author,
        documentId,
        (await w.record(documentId)).headRevisionId,
      );
      assert.equal(published.value.documentId, documentId);
    },
  );

  await t.test(
    "DG-609 an import into a folder the person may not use reads and stores nothing",
    async () => {
      asked.length = 0;
      const before = await inFolder(w.brand.id);
      await refused(importDeck(nick, "refused", w.brand.id), "not-found");
      assert.deepEqual(asked, [], "no reader and no picture store was asked");
      assert.deepEqual(await inFolder(w.brand.id), before);
    },
  );

  // DG-611 retirement, milestone "share, history and comments": a design system in a folder is a
  // shared document of that folder with no parent, so the generic asset routes serve it (sharing
  // through folder-services.mjs `assetSharer`, history-services.mjs, comment-services.mjs); none
  // of them has a rule for the design-package kind. A region comment needs no element, so it is
  // placeable on a package's YAML.
  await t.test(
    "DG-611: a design system in a folder is shared, has a history and takes comments like any asset",
    async () => {
      const sigrid = await w.employee("Sigrid");
      const { documentId } = await d.draftOf(w.author, {
        newPackage: { name: "tessera", label: "Tessera" },
        folderId: w.brand.id,
      });
      // Share: the folder's owner gives Sigrid Reader on the system alone.
      const accessPath = `/api/v1/documents/${documentId}/access`;
      const access = await w.get(w.owner, accessPath);
      assert.equal(access.status, 200, access.body);
      const shared = await call(w.port, accessPath, {
        method: "PUT",
        headers: w.headers(w.owner, {
          "Content-Type": "application/json",
          "If-Match": access.headers.etag,
        }),
        body: JSON.stringify({
          grants: [
            {
              principal: {
                type: "user",
                tenantId,
                objectId: sigrid.actor.objectId,
              },
              role: "reader",
            },
          ],
        }),
      });
      assert.equal(shared.status, 200, shared.body);
      assert.deepEqual(
        shared.json.items.map((g) => [g.principal.objectId, g.role]),
        [[sigrid.actor.objectId, "reader"]],
      );
      // History: the start and a later save are both listed.
      const started = (await w.record(documentId)).headRevisionId;
      await relabel(w.author, documentId, "Tessera Two");
      const saved = (await w.record(documentId)).headRevisionId;
      assert.notEqual(saved, started);
      const history = await w.get(
        w.author,
        `/api/v1/documents/${documentId}/history`,
      );
      assert.equal(history.status, 200, history.body);
      const revisions = history.json.items.map((item) => item.id);
      assert.ok(
        revisions.includes(started) && revisions.includes(saved),
        history.body,
      );
      // Comments: a region comment on the draft, listed for the folder's owner.
      const commentsPath = `/api/v1/documents/${documentId}/comments`;
      const created = await w.post(w.author, commentsPath, {
        anchor: { kind: "rect", x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
        body: "Is the accent right?",
      });
      assert.equal(created.status, 201, created.body);
      assert.equal(created.json.thread.documentId, documentId);
      const listed = await w.get(w.owner, commentsPath);
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(
        listed.json.threads.map((thread) => thread.id),
        [created.json.thread.id],
      );
    },
  );

  // DG-611 retirement, milestone "the contract", part move: a design system is moved like any
  // document (move-services.mjs, policy.mjs "resource.move": owner of the source folder,
  // contributor of the destination). A folder setting names the system by id, so it follows the
  // system wherever it lies; a destination takes it up only when its owner sets it.
  await t.test(
    "DG-611: a design system moves between folders; its card moves, the folders' choices stay",
    async (t) => {
      const from = await folderUnder(w.brand.id, "Move from");
      const to = await folderUnder(w.brand.id, "Move to");
      for (const folder of [from, to, w.brand])
        t.after(() => clear(w.owner, folder.id));
      const moved = await publishedSystem("wanderer", from.id);
      await set(w.owner, w.brand.id, { packageId });
      await set(w.owner, from.id, { packageId: moved });
      const follower = async (folderId, title) => {
        const doc = await w.presentation(
          w.author,
          folderId,
          title,
          d.storyText(title, { template: "follow" }),
        );
        d.published(
          await w.approve(w.owner, await w.propose(w.author, doc.id)),
        );
        const { rows } = await w.db.query(
          "SELECT id FROM publications WHERE document_id=$1 ORDER BY created_at DESC LIMIT 1",
          [doc.id],
        );
        return rows[0].id;
      };
      const oldPub = await follower(from.id, "Follows the old folder");
      const newPub = await follower(to.id, "Follows the new folder");
      const sources = async () => {
        clearDesignResolutionCache();
        const resolved = await w.store.read((tx) =>
          resolvePublications(tx, {
            publicationIds: [oldPub, newPub],
            readable: async () => true,
            tenantId,
          }),
        );
        return [oldPub, newPub].map((id) => {
          const { step, folderId, packageId } = resolved.get(id).source;
          return { step, folderId, packageId };
        });
      };
      const viaFrom = { step: "folder", folderId: from.id, packageId: moved };
      const viaBrand = { step: "folder", folderId: w.brand.id, packageId };
      assert.deepEqual(await sources(), [viaFrom, viaBrand]);
      // The cards of a folder: what the two list views of the Explorer answer for it.
      const cards = async (folderId) => {
        const ids = [];
        for (const view of ["mine", "shared-drafts"]) {
          const listed = await w.get(
            w.author,
            `/api/v1/documents?view=${view}&folderId=${folderId}&limit=100`,
          );
          assert.equal(listed.status, 200, listed.body);
          ids.push(...listed.json.items.map((item) => item.id));
        }
        return ids;
      };
      assert.ok((await cards(from.id)).includes(moved));
      assert.ok(!(await cards(to.id)).includes(moved));

      const preview = (who, destinationFolderId) =>
        w.post(who, `/api/v1/documents/${moved}/move-preview`, {
          destinationFolderId,
        });
      // A contributor of both folders, a stranger, and a source owner without any right on the
      // destination each get the one 404; the system stays where it was.
      for (const [who, destination] of [
        [w.author, to.id],
        [nick, to.id],
        [w.owner, w.hidden.id],
      ]) {
        const tried = await preview(who, destination);
        assert.equal(tried.status, 404, tried.body);
      }
      assert.equal((await w.record(moved)).folderId, from.id);

      const source = await w.get(w.owner, `/api/v1/documents/${moved}`);
      assert.equal(source.status, 200, source.body);
      const planned = await preview(w.owner, to.id);
      assert.equal(planned.status, 200, planned.body);
      // Both folders inherit from Brand, so the move gives nobody anything.
      assert.equal(planned.json.broadensAccess, false);
      const done = await call(w.port, `/api/v1/documents/${moved}/move`, {
        method: "POST",
        headers: w.headers(w.owner, {
          "Content-Type": "application/json",
          "If-Match": source.headers.etag,
        }),
        body: JSON.stringify({
          previewId: planned.json.id,
          destinationFolderId: to.id,
          expectedDestinationEtag: planned.json.destinationEtag,
          acknowledgeExposure: false,
        }),
      });
      assert.ok([200, 204].includes(done.status), done.body);
      assert.equal((await w.record(moved)).folderId, to.id);
      assert.ok(!(await cards(from.id)).includes(moved));
      assert.ok((await cards(to.id)).includes(moved));

      // Neither folder's choice changed: the old one still names the system that left it, the
      // new one still inherits from above.
      assert.deepEqual((await get(w.owner, from.id)).nearest, {
        packageId: moved,
        folderId: from.id,
        inherited: false,
      });
      assert.equal((await get(w.owner, to.id)).own, null);
      assert.deepEqual(await sources(), [viaFrom, viaBrand]);
      // Set on the new folder, its followers take the moved system.
      await set(w.owner, to.id, { packageId: moved });
      assert.deepEqual(await sources(), [
        viaFrom,
        { step: "folder", folderId: to.id, packageId: moved },
      ]);
    },
  );

  await t.test(
    "DG-611: whoever edits a folder without managing it can neither set nor clear",
    async (t) => {
      // w.author is a contributor of Brand, so of every folder inheriting from it.
      const folder = await folderUnder(w.brand.id, "Not managed");
      t.after(() => clear(w.owner, folder.id));
      await set(w.owner, folder.id, { packageId });
      const state = async () => ({
        setting: await get(w.owner, folder.id),
        set: await auditsOn("folder.design-system.set", [folder.id]),
        clear: await auditsOn("folder.design-system.clear", [folder.id]),
      });
      const before = await state();
      await docIn(w.author, folder.id, "Written by the contributor");
      await refused(set(w.author, folder.id, { packageId }), "not-found");
      await refused(clear(w.author, folder.id), "not-found");
      assert.deepEqual(await state(), before);
    },
  );

  await t.test(
    "DG-611: an administrator who does not own an ordinary Public folder sets and clears its system",
    async (t) => {
      const { children } = await d.folders.ensurePublicArea({
        actor: d.erin.actor,
        requestId: randomUUID(),
      });
      const folder = await folderUnder(
        children["public-assets"].id,
        "Run by an administrator",
      );
      t.after(() => clear(d.erin, folder.id));
      assert.ok(!folder.ownerIds.includes(d.erin.actor.id));
      const rows = async () =>
        (
          await w.db.query(
            "SELECT package_id FROM folder_design_systems WHERE folder_id=$1",
            [folder.id],
          )
        ).rows;
      const written = async () => ({
        rows: await rows(),
        set: await auditsOn("folder.design-system.set", [folder.id]),
        clear: await auditsOn("folder.design-system.clear", [folder.id]),
      });
      // Signed in, neither administrator nor co-owner: not-found, nothing written.
      const untouched = await written();
      await refused(set(w.author, folder.id, { packageId }), "not-found");
      await refused(clear(w.author, folder.id), "not-found");
      assert.deepEqual(await written(), untouched);

      const value = await set(d.erin, folder.id, { packageId });
      assert.equal(value.own.setBy, d.erin.actor.id);
      assert.deepEqual(await rows(), [{ package_id: packageId }]);
      assert.equal((await written()).set.length, 1);
      assert.equal((await clear(d.erin, folder.id)).own, null);
      assert.deepEqual(await rows(), []);
      assert.equal((await written()).clear.length, 1);
    },
  );

  // DG-610: the workspace's brand settings, as an administrator saved them; both off is the
  // default, and every case below leaves them so, a failed one too (`t.after`).
  const allowSystems = (folderSystemsPublic) =>
    w.db.query(
      "INSERT INTO brand_settings(tenant_id,folder_systems_public,updated_by) VALUES($1,$2,$3) ON CONFLICT (tenant_id) DO UPDATE SET folder_systems_public=$2,updated_by=$3,version=brand_settings.version+1,updated_at=clock_timestamp()",
      [tenantId, folderSystemsPublic, d.erin.actor.id],
    );
  const publicAssets = (
    await d.folders.ensurePublicArea({
      actor: d.erin.actor,
      requestId: randomUUID(),
    })
  ).children["public-assets"].id;
  const systemRefused = async (promise) => {
    let caught;
    await assert.rejects(promise, (error) => {
      assert.equal(error?.code, "invalid-input", String(error));
      assert.equal(error.rule, "folder-design-system-public");
      caught = error;
      return true;
    });
    return caught;
  };

  await t.test(
    "DG-610: an approver who may not read the folder's design system is refused without its name",
    async (t) => {
      t.after(() => allowSystems(false));
      t.after(() => clear(d.erin, publicAssets));
      t.after(() => clear(w.owner, w.brand.id));
      // The story follows Brand's system, another one than Public's: the refusal names Public's.
      assert.notEqual(packageId, system.documentId);
      await set(w.owner, w.brand.id, { packageId });
      // A setting made earlier, by someone who could read the system.
      await w.store.transaction((tx) =>
        tx.folderDesignSystems.set({
          folderId: publicAssets,
          packageId: system.documentId,
          audit: {
            actorId: w.owner.actor.id,
            action: "folder-design-systems.fixture",
            requestId: randomUUID(),
          },
        }),
      );
      const story = await w.presentation(
        w.author,
        w.brand.id,
        "Follows into Public",
        d.storyText("Follows into Public", { template: "follow" }),
      );
      const { headRevisionId } = await w.record(story.id);
      // The author, who reads the system, is told which it is. Asked first: once a proposal of
      // this revision is open, another is refused for that. The refused one leaves none open.
      const own = await systemRefused(
        w.review.submit({
          actor: w.author.actor,
          input: {
            targetFolderId: publicAssets,
            submittedDocumentId: story.id,
            submittedRevisionId: headRevisionId,
            expectedPublicationId: null,
            summary: "Share it.",
          },
          requestId: randomUUID(),
        }),
      );
      assert.equal(own.brandRefusal.designSystem.id, system.documentId);
      await allowSystems(true);
      const proposal = await w.review.submit({
        actor: w.author.actor,
        input: {
          targetFolderId: publicAssets,
          submittedDocumentId: story.id,
          submittedRevisionId: headRevisionId,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await allowSystems(false);
      const read = await w.review.proposal({
        actor: d.erin.actor,
        proposalId: proposal.id,
      });
      const error = await systemRefused(
        w.review.approve({
          actor: d.erin.actor,
          proposalId: proposal.id,
          input: {
            expectedPublicationId: null,
            submittedRevisionId: proposal.submittedRevisionId,
            comment: "Approved.",
          },
          ifMatch: read.etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
      );
      assert.equal(error.brandRefusal.documentId, story.id);
      assert.equal(error.brandRefusal.designSystem, null);
      assert.equal(error.brandRefusal.setting, "folderSystemsPublic");
      assert.equal((await w.record(story.id)).publicationId, null);
    },
  );

  // DG-610: an asset that names a folder's design system by its own choice, on every way into
  // Public. "kopra" is the system in Brand, which the Author and the Owner read and Erin does not
  // yet. Red without `chosenSystem` in brand-public.mjs: nothing of it is refused.
  const ownChoice = (title, options = { template: "kopra" }) =>
    d.storyText(title, options);
  const intoPublic = async (documentId) => ({
    actor: w.author.actor,
    input: {
      targetFolderId: publicAssets,
      submittedDocumentId: documentId,
      submittedRevisionId: (await w.record(documentId)).headRevisionId,
      expectedPublicationId: null,
      summary: "Share it.",
    },
    requestId: randomUUID(),
  });
  // Erin reads the proposal, then approves it.
  const approvedByErin = async (proposal) => {
    const read = await w.review.proposal({
      actor: d.erin.actor,
      proposalId: proposal.id,
    });
    return w.review.approve({
      actor: d.erin.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      },
      ifMatch: read.etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  };

  await t.test(
    "DG-610: a story that names a folder's design system goes to Public only while the workspace allows it; one that names a design of the Design area always goes",
    async (t) => {
      t.after(() => allowSystems(false));
      await allowSystems(false);
      const story = await w.presentation(
        w.author,
        w.brand.id,
        "Names it into Public",
        ownChoice("Names it into Public"),
      );
      const own = await systemRefused(
        w.review.submit(await intoPublic(story.id)),
      );
      assert.equal(own.brandRefusal.designSystem.id, system.documentId);
      assert.equal(own.brandRefusal.documentId, story.id);

      // Allowed when it was proposed, switched off before it was approved.
      await allowSystems(true);
      const proposal = await w.review.submit(await intoPublic(story.id));
      await allowSystems(false);
      const error = await systemRefused(approvedByErin(proposal));
      assert.equal(error.brandRefusal.documentId, story.id);
      assert.equal(error.brandRefusal.designSystem, null);
      assert.equal((await w.record(story.id)).publicationId, null);
      // On again: the same proposal is approved.
      await allowSystems(true);
      await approvedByErin(proposal);
      await allowSystems(false);

      const official = await w.presentation(
        w.author,
        w.brand.id,
        "Names the workspace's own",
        ownChoice("Names the workspace's own", {}),
      );
      await approvedByErin(
        await w.review.submit(await intoPublic(official.id)),
      );
    },
  );

  await t.test(
    "DG-610: a save in Public that names a folder's design system stays a draft until the workspace allows it",
    async (t) => {
      t.after(() => allowSystems(false));
      await allowSystems(false);
      const place = await folderUnder(publicAssets, "Saved in Public");
      const story = await w.presentation(
        w.owner,
        place.id,
        "Saved in Public",
        ownChoice("Saved in Public", {}),
      );
      // The route's save: an owner's save in Public is published at once.
      const save = async (yaml) => {
        const now = await w.record(story.id);
        const answer = await call(
          w.port,
          `/api/v1/documents/${story.id}/revisions`,
          {
            method: "POST",
            headers: w.headers(w.owner, {
              "Content-Type": "application/json",
              "If-Match": aggregateEtag({
                tenantId,
                kind: "document",
                id: story.id,
                version: now.version,
              }),
            }),
            body: JSON.stringify({
              expectedRevisionId: now.headRevisionId,
              yaml,
              schemaVersion: "1",
              summary: "Save",
              reviewBasePublicationId: now.publicationId,
            }),
          },
        );
        assert.equal(answer.status, 201, answer.body);
        const after = await w.record(story.id);
        assert.equal(after.headRevisionId, answer.json.id);
        return after;
      };
      const before = await save(ownChoice("Saved in Public, two", {}));
      assert.ok(
        before.publicationId,
        "the workspace's own design is published",
      );
      const named = await save(ownChoice("Saved in Public, three"));
      assert.equal(named.publicationId, before.publicationId);
      await allowSystems(true);
      const allowed = await save(ownChoice("Saved in Public, four"));
      assert.notEqual(allowed.publicationId, before.publicationId);
    },
  );

  await t.test(
    "DG-610: a folder publication leaves out a story that names a folder's design system, and its approval asks again",
    async (t) => {
      t.after(() => allowSystems(false));
      await allowSystems(false);
      const place = await folderUnder(publicAssets, "Folder publications");
      const personal = (
        await d.folders.ensurePersonalArea({
          actor: w.author.actor,
          requestId: randomUUID(),
        })
      ).value.id;
      const source = (
        await d.folders.create({
          actor: w.author.actor,
          input: {
            parentId: personal,
            name: "To publish",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const named = await w.presentation(
        w.author,
        source.id,
        "Names a folder's system",
        ownChoice("Names a folder's system"),
      );
      const official = await w.presentation(
        w.author,
        source.id,
        "Names an official design",
        ownChoice("Names an official design", {}),
      );
      const plan = async () => {
        const answer = await w.post(
          w.author,
          `/api/v1/folders/${source.id}/publish-preview`,
          { destinationFolderId: place.id },
        );
        assert.equal(answer.status, 200, answer.body);
        return answer.json.blockers.filter(
          (b) => b.code === "folder-design-system-public",
        );
      };
      const blocked = await plan();
      assert.deepEqual(
        blocked.map((b) => b.documentId),
        [named.id],
      );
      assert.equal(blocked[0].brandRefusal.designSystem.id, system.documentId);

      await allowSystems(true);
      assert.deepEqual(await plan(), []);
      const created = await w.post(w.author, "/api/v1/folder-publications", {
        sourceFolderId: source.id,
        destinationFolderId: place.id,
      });
      assert.equal(created.status, 201, created.body);
      const approve = () =>
        call(w.port, `/api/v1/folder-publications/${created.json.id}/approve`, {
          method: "POST",
          headers: w.headers(w.owner, {
            "Content-Type": "application/json",
            "If-Match": created.headers.etag,
            "Idempotency-Key": randomUUID(),
          }),
          body: JSON.stringify({ comment: "Approved." }),
        });
      // Switched off between the request and the approval: nothing of it is published.
      await allowSystems(false);
      const refused = await approve();
      assert.equal(refused.status, 400, refused.body);
      assert.equal(refused.json.rule, "folder-design-system-public");
      for (const { id } of [named, official]) {
        const now = await w.record(id);
        assert.equal(now.publicationId ?? now.publishedAs ?? null, null);
      }
      await allowSystems(true);
      const approved = await approve();
      assert.equal(approved.status, 201, approved.body);
    },
  );

  await t.test(
    "DG-610: a published story that names a folder's design system moves into Public only while the workspace allows it, by itself and in a folder",
    async (t) => {
      t.after(() => allowSystems(false));
      await allowSystems(false);
      const place = await folderUnder(publicAssets, "Moved here"),
        box = await folderUnder(w.brand.id, "Box that moves");
      const publishedStory = async (title, folderId, options) => {
        const made = await w.presentation(
          w.author,
          folderId,
          title,
          ownChoice(title, options),
        );
        d.published(
          await w.approve(w.owner, await w.propose(w.author, made.id)),
        );
        return made.id;
      };
      const alone = await publishedStory("Moves alone", w.brand.id);
      await publishedStory("Moves in its folder", box.id);
      const moves = (kind, resourceId) => {
        const move = { actor: w.owner.actor, kind, resourceId };
        return {
          preview: () =>
            w.dependencies.moves.previewMove({
              ...move,
              input: { destinationFolderId: place.id },
              requestId: randomUUID(),
            }),
          commit: (p) =>
            w.dependencies.moves.commitMove({
              ...move,
              input: {
                previewId: p.id,
                destinationFolderId: p.destinationFolderId,
                expectedDestinationEtag: p.destinationEtag,
                acknowledgeExposure: true,
              },
              ifMatch: p.sourceEtag,
              requestId: randomUUID(),
            }),
        };
      };
      for (const [kind, id] of [
        ["document", alone],
        ["folder", box.id],
      ]) {
        const { preview, commit } = moves(kind, id);
        await allowSystems(false);
        const error = await systemRefused(preview());
        assert.equal(error.brandRefusal.designSystem.id, system.documentId);
        // Previewed while it was allowed, committed after it was switched off.
        await allowSystems(true);
        const previewed = await preview();
        await allowSystems(false);
        await systemRefused(commit(previewed));
        await allowSystems(true);
        await commit(await preview());
      }
      await allowSystems(false);
      const official = await publishedStory(
        "Moves in an official design",
        w.brand.id,
        {},
      );
      const { preview, commit } = moves("document", official);
      await commit(await preview());
      assert.equal((await w.record(official)).folderId, place.id);
    },
  );

  await t.test(
    "DG-610: a folder's design system is not set on a Public folder until the workspace allows it; removing it always works",
    async (t) => {
      t.after(() => allowSystems(false));
      t.after(() => clear(d.erin, publicAssets));
      await w.grant(w.brand, d.erin, "reader");
      const before = await audits("folder.design-system.set");
      await systemRefused(
        set(d.erin, publicAssets, { packageId: system.documentId }),
      );
      assert.equal((await get(d.erin, publicAssets)).own, null);
      assert.deepEqual(await audits("folder.design-system.set"), before);
      // The workspace's own design systems stay allowed.
      const official = await set(d.erin, publicAssets, { packageId });
      assert.equal(official.own.packageId, packageId);
      await allowSystems(true);
      const allowed = await set(d.erin, publicAssets, {
        packageId: system.documentId,
      });
      assert.equal(allowed.own.packageId, system.documentId);
      // Switched off again: the setting stays, and may be removed.
      await allowSystems(false);
      assert.equal(
        (await get(d.erin, publicAssets)).own.packageId,
        system.documentId,
      );
      assert.equal((await clear(d.erin, publicAssets)).own, null);
    },
  );

  // Red without `ownPackages` answering the package per folder, or without the Trash part of
  // `requireMoveIntoPublic` (brand-public.mjs): the first preview is not refused by its rule.
  await t.test(
    "DG-610: a folder does not move into Public while a folder in it names a folder's design system, in the Trash or not",
    async (t) => {
      t.after(() => allowSystems(false));
      const audit = () => ({
        actorId: d.erin.actor.id,
        action: "folder-design-systems.fixture",
        requestId: randomUUID(),
      });
      // Erin's own folders, outside Public; only this case reads them.
      const [team, box, kept, binned] = await w.store.transaction(
        async (tx) => {
          const made = [];
          for (const [name, parent] of [
            ["Move team", null],
            ["Move box", 0],
            ["Kept", 1],
            ["Binned", 1],
          ]) {
            const folder = await tx.folders.create({
              audit: audit(),
              name,
              ownerIds: [d.erin.actor.id],
              ...(parent === null
                ? { accessMode: "restricted" }
                : { parentId: made[parent] }),
            });
            await tx.grants.add({
              folderId: folder.id,
              tenantId,
              principalType: "user",
              objectId: d.erin.actor.objectId,
              role: "folder-owner",
            });
            made.push(folder.id);
          }
          return made;
        },
        { policyMutation: true },
      );
      const names = (folderId, named) =>
        w.store.transaction((tx) =>
          tx.folderDesignSystems.set({
            folderId,
            packageId: named,
            audit: audit(),
          }),
        );
      // The living folder names one of the workspace's own, which Public allows.
      await names(kept, packageId);
      await names(binned, system.documentId);
      const folder = await w.get(d.erin, `/api/v1/folders/${binned}`);
      assert.equal(folder.status, 200, folder.body);
      const deleted = await call(w.port, `/api/v1/folders/${binned}`, {
        method: "DELETE",
        headers: w.headers(d.erin, { "If-Match": folder.headers.etag }),
      });
      assert.equal(deleted.status, 204, deleted.body);

      const places = async () =>
        (
          await w.db.query(
            "SELECT id,parent_id,version,deleted_at IS NOT NULL AS trashed FROM folders WHERE id=ANY($1::uuid[]) ORDER BY id",
            [[team, box, kept, binned]],
          )
        ).rows;
      const before = await places();
      assert.deepEqual(
        before.filter((row) => row.trashed).map((row) => row.id),
        [binned],
      );
      // The adapter the routes call: the refusal itself, which HTTP answers without its parts.
      const move = { actor: d.erin.actor, kind: "folder", resourceId: box };
      const preview = () =>
        w.dependencies.moves.previewMove({
          ...move,
          input: { destinationFolderId: publicAssets },
          requestId: randomUUID(),
        });
      const commit = (p) =>
        w.dependencies.moves.commitMove({
          ...move,
          input: {
            previewId: p.id,
            destinationFolderId: p.destinationFolderId,
            expectedDestinationEtag: p.destinationEtag,
            acknowledgeExposure: true,
          },
          ifMatch: p.sourceEtag,
          requestId: randomUUID(),
        });
      const refusedBy = (promise, rule) =>
        assert.rejects(promise, (error) => {
          assert.equal(error?.code, "invalid-input", String(error));
          assert.equal(error.rule, rule);
          // About a folder, so about no asset.
          assert.equal(error.brandRefusal, undefined);
          return true;
        });
      await allowSystems(false);
      await refusedBy(preview(), "public-move-trashed");
      // Previewed while the workspace allowed it, moved after it was switched off.
      await allowSystems(true);
      const previewed = await preview();
      await allowSystems(false);
      await refusedBy(commit(previewed), "public-move-trashed");
      // A living folder that names one is told first.
      await names(kept, system.documentId);
      await refusedBy(preview(), "folder-design-system-public");
      assert.deepEqual(await places(), before);
    },
  );

  // DG-611 milestone 6: one document read says where the design comes from, on request.
  await t.test(
    "DG-611 milestone 6: a document read names the design's source: own, the folder, or the default",
    async (t) => {
      // Nothing above the fresh folder names a design system (clearing twice changes nothing).
      await clear(w.owner, w.brand.id);
      const place = await folderUnder(w.brand.id, "Single read source");
      t.after(() => clear(w.owner, place.id));
      const follows = await docIn(w.author, place.id, "Single read follows");
      const chooses = await docIn(
        w.author,
        place.id,
        "Single read chooses",
        "design: whitepaper\n",
      );
      const read = async (who, id) => {
        const answer = await w.get(
          who,
          `/api/v1/documents/${id}?include=design`,
        );
        assert.equal(answer.status, 200, answer.body);
        assert.equal(answer.headers.etag, undefined);
        return answer.json.design;
      };

      const byDefault = await read(w.author, follows.id);
      assert.equal(byDefault.chosen, false);
      assert.deepEqual(byDefault.source, { step: "default", folder: null });

      const own = await read(w.author, chooses.id);
      assert.equal(own.chosen, true);
      assert.deepEqual(own.source, { step: "own", folder: null });

      await set(w.owner, place.id, { packageId });
      const fromFolder = await read(w.author, follows.id);
      assert.equal(fromFolder.chosen, false);
      assert.deepEqual(fromFolder.source, {
        step: "folder",
        folder: { id: place.id, name: "Single read source" },
      });
      // Its own choice still wins over the folder's.
      assert.equal((await read(w.author, chooses.id)).source.step, "own");

      // The list answer of the same document stays without a source.
      const listed = await w.get(
        w.author,
        `/api/v1/documents?view=shared-drafts&folderId=${place.id}`,
      );
      assert.equal(listed.status, 200, listed.body);
      const item = listed.json.items.find((entry) => entry.id === follows.id);
      assert.deepEqual(item.design, {
        name: fromFolder.name,
        chosen: false,
      });
    },
  );

  await t.test(
    "DG-611 milestone 6: someone given one document directly learns only that a folder decides",
    async () => {
      const place = await folderUnder(w.brand.id, "Single read hidden");
      const follows = await docIn(w.author, place.id, "Single read shared");
      await set(w.owner, place.id, { packageId });
      const dora = await w.employee("Dora");
      // A contributor of the document alone: she reads its draft and not its folder.
      await w.db.query(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'user',$4,'contributor')",
        [randomUUID(), follows.id, tenantId, dora.actor.objectId],
      );
      const folder = await w.get(dora, `/api/v1/folders/${place.id}`);
      assert.ok([403, 404].includes(folder.status), folder.body);
      const answer = await w.get(
        dora,
        `/api/v1/documents/${follows.id}?include=design`,
      );
      assert.equal(answer.status, 200, answer.body);
      assert.equal(answer.json.design.chosen, false);
      assert.deepEqual(answer.json.design.source, {
        step: "folder",
        folder: null,
      });
      assert.equal(
        JSON.stringify(answer.json.design).includes(place.id),
        false,
      );
      assert.equal(
        JSON.stringify(answer.json.design).includes("Single read hidden"),
        false,
      );
    },
  );

  await t.test(
    "DG-611 milestone 6: the folder's design changes while the document does not: 200 with the new design",
    async () => {
      const place = await folderUnder(w.brand.id, "Single read changes");
      const follows = await docIn(w.author, place.id, "Single read unchanged");
      const path = `/api/v1/documents/${follows.id}`;
      const other = await publishedSystem("singleread", w.brand.id);
      await set(w.owner, place.id, { packageId });
      const plain = await w.get(w.author, path);
      assert.equal(plain.status, 200, plain.body);
      assert.ok(plain.headers.etag);
      assert.equal(Object.hasOwn(plain.json, "design"), false);
      const conditional = () =>
        call(w.port, `${path}?include=design`, {
          headers: w.headers(w.author, { "If-None-Match": plain.headers.etag }),
        });
      const first = await conditional();
      assert.equal(first.status, 200, first.body);
      await set(w.owner, place.id, { packageId: other });
      const second = await conditional();
      assert.equal(second.status, 200, second.body);
      assert.equal(second.json.headRevisionId, first.json.headRevisionId);
      assert.equal(second.json.design.name, "singleread");
      assert.notEqual(second.json.design.name, first.json.design.name);
      // The document itself did not move: its plain read carries the same tag.
      assert.equal(
        (await w.get(w.author, path)).headers.etag,
        plain.headers.etag,
      );
    },
  );
  // DG-610: what an approval with a redraw stores, for the kinds and rules that need published
  // story designs and a folder's design system. The defaults set here stay: these cases are the
  // last of this test.
  const officialDefault = (kind, name) =>
    createDesignDefaultServices({
      store: w.store,
      tenantId,
      clock: Date.now,
      administratorEvidence: w.administratorEvidence,
    }).setDefault({
      actor: d.erin.actor,
      input: { kind, name },
      requestId: randomUUID(),
    });
  const authorArea = (
    await d.folders.ensurePersonalArea({
      actor: w.author.actor,
      requestId: randomUUID(),
    })
  ).value.id;
  /** The author's head of `id` sent to Public with a redraw to `design`. */
  const sendRedraw = async (id, target, design) => {
    const input = {
      ...target,
      submittedDocumentId: id,
      submittedRevisionId: (await w.record(id)).headRevisionId,
      summary: "Share it.",
      redraw: true,
    };
    const sent = await w.post(w.author, "/api/v1/proposals", input);
    assert.equal(sent.status, 201, sent.body);
    const { rows } = await w.db.query(
      "SELECT redraw_design FROM proposals WHERE id=$1",
      [sent.json.id],
    );
    assert.deepEqual(rows, [{ redraw_design: design }]);
    return sent.json;
  };
  /** Erin's approval of the text the merge read shows her, which is `expected`. */
  const approveShown = async (proposal, expected) => {
    const path = `/api/v1/proposals/${proposal.id}`;
    const read = await w.get(d.erin, path);
    assert.equal(read.status, 200, read.body);
    const merge = await w.get(d.erin, `${path}/merge`);
    assert.equal(merge.status, 200, merge.body);
    assert.equal(merge.json.redraw.yaml, expected);
    assert.equal(
      merge.json.publishedTextDigest,
      createHash("sha256").update(expected, "utf8").digest("hex"),
    );
    const approved = await call(w.port, `${path}/approve`, {
      method: "POST",
      headers: w.headers(d.erin, {
        "Content-Type": "application/json",
        "If-Match": read.headers.etag,
        "Idempotency-Key": randomUUID(),
      }),
      body: JSON.stringify({
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
        publishedTextDigest: merge.json.publishedTextDigest,
      }),
    });
    const { documentId } = d.published(approved);
    const now = await w.record(documentId);
    assert.equal(now.publicationId, approved.json.id);
    assert.equal(approved.json.revisionId, now.headRevisionId);
    return documentId;
  };
  const intoAssets = {
    targetFolderId: publicAssets,
    expectedPublicationId: null,
  };
  const offBrandStory = async (title) =>
    d.storyText(title, {
      pin: `template-version: ${await d.currentVersion(d.ids.house)}\npackage-version: ${await d.currentVersion(packageId)}\nbrand: off # for the pitch\n`,
    });
  // The other design: its choice, no pins of the first one, the comment kept.
  const redrawnStory = (title) =>
    d.storyText(title, { template: NOTES, pin: "# for the pitch\n" });

  await t.test(
    "DG-610: a story is redrawn into Public and updated from its Personal original, without the version pins of the design it leaves",
    async () => {
      await officialDefault("story-template", NOTES);
      const off = await offBrandStory("Redrawn pitch");
      const own = await w.presentation(
        w.author,
        authorArea,
        "Redrawn pitch",
        off,
      );
      const first = await sendRedraw(own.id, intoAssets, NOTES);
      const created = await approveShown(first, redrawnStory("Redrawn pitch"));
      assert.notEqual(created, own.id);
      assert.equal(await headText(created), redrawnStory("Redrawn pitch"));
      assert.equal(await headText(own.id), off);

      const next = await offBrandStory("Redrawn pitch two");
      await w.save(w.author, own.id, next);
      const update = await sendRedraw(
        own.id,
        {
          targetDocumentId: created,
          expectedPublicationId: (await w.record(created)).publicationId,
        },
        NOTES,
      );
      assert.equal(
        await approveShown(update, redrawnStory("Redrawn pitch two")),
        created,
      );
      assert.equal(await headText(created), redrawnStory("Redrawn pitch two"));
      assert.equal(await headText(own.id), next);
    },
  );

  await t.test(
    "DG-610: a redrawn story takes its Personal part and its own chart along, named by their Public ids",
    async () => {
      const part = (
        await w.content.create({
          actor: w.author.actor,
          input: {
            folderId: authorArea,
            title: "Redrawn part",
            kind: "diagram",
            yaml: 'diagram: "1"\ntitle: Redrawn part\nkind: architecture\nnodes:\n  - id: a\n',
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const front = await offBrandStory("Redrawn parts");
      const own = await w.presentation(
        w.author,
        authorArea,
        "Redrawn parts",
        front,
      );
      const parent = await w.record(own.id);
      const chart = await w.store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: parent.folderId,
          ownerId: parent.ownerId,
          title: "Redrawn chart",
          kind: "chart",
          visibility: parent.visibility,
          parentDocumentId: own.id,
          revision: {
            sourceBytes: Buffer.from(CHART_STARTERS["chart-only"]),
            actorId: w.author.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: w.author.actor.id,
            action: "folder-design-systems.fixture",
            requestId: randomUUID(),
          },
        }),
      );
      const slides = (partId, chartId) =>
        `\n--- {#s-part layout=title-content}\n# The part\n\n::diagram{ref=ws/${partId}}\n\n--- {#s-chart layout=title-content}\n# The chart\n\n::chart-asset{ref=ws/${chartId}}\n`;
      const off = front + slides(part.id, chart.id);
      await w.save(w.author, own.id, off);
      const proposal = await sendRedraw(own.id, intoAssets, NOTES);
      const created = await approveShown(
        proposal,
        redrawnStory("Redrawn parts") + slides(part.id, chart.id),
      );
      const copies = [];
      for (const { id } of [part, chart]) {
        const { publishedAs } = await w.record(id);
        assert.ok(publishedAs && publishedAs !== id, id);
        assert.ok((await w.record(publishedAs)).publicationId, id);
        copies.push(publishedAs);
      }
      assert.equal(
        await headText(created),
        redrawnStory("Redrawn parts") + slides(...copies),
      );
      assert.equal(await headText(own.id), off);
    },
  );

  await t.test(
    "DG-610: a document without front matter gets it around the design, its other bytes unchanged",
    async (t) => {
      t.after(() => clear(d.erin, publicAssets));
      await officialDefault("document-design", "whitepaper");
      // It follows the folder's own design system, which Public does not allow: the one rule
      // that refuses a document that cannot say `brand: off`.
      await allowSystems(false);
      await w.store.transaction((tx) =>
        tx.folderDesignSystems.set({
          folderId: publicAssets,
          packageId: system.documentId,
          audit: {
            actorId: d.erin.actor.id,
            action: "folder-design-systems.fixture",
            requestId: randomUUID(),
          },
        }),
      );
      const body = "# Bare {#bare}\n\nNo front matter.\n";
      const crlf = body.replaceAll("\n", "\r\n");
      for (const [title, text, expected] of [
        ["Bare LF", body, `---\ndesign: whitepaper\n---\n${body}`],
        [
          "Bare CRLF with a mark",
          `\uFEFF${crlf}`,
          `\uFEFF---\r\ndesign: whitepaper\r\n---\r\n${crlf}`,
        ],
      ]) {
        const own = (
          await w.content.create({
            actor: w.author.actor,
            input: {
              folderId: authorArea,
              title,
              kind: "doc",
              yaml: text,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        assert.equal(await headText(own.id), text, title);
        const proposal = await sendRedraw(own.id, intoAssets, "whitepaper");
        const created = await approveShown(proposal, expected);
        assert.equal(await headText(created), expected, title);
        assert.equal(await headText(own.id), text, title);
      }
    },
  );
});

// DG-628 (review N2 of reviewer 17): the brand pack's early stop inside the read. The composed
// read services carry a 32 KiB `brandPackLimit`; the design system's logo is stored at more than
// that, but deflates to a small part of it. So the stored bytes alone pass the bound and the read
// stops before it builds the pack: the export route answers 413 `request-too-large` and MCP read
// part brand-pack the same refusal. Fail-first note: without the early stop (`keep` in
// read-services.mjs `designSystemExport` always holding the file), the pack is built from the
// deflated entries, stays under the bound, and both answer the pack (200, ok), so both
// assertions fail.
test("DG-628 a brand pack whose stored files pass the bound stops in the read: 413 over HTTP and MCP", async (t) => {
  const LIMIT = 32 * 1024;
  const d = await packageWorld(t, {
    seams: {
      createReadServices: (config) =>
        createManagedReadServices({ ...config, brandPackLimit: LIMIT }),
    },
  });
  const { w } = d;
  await d.backfill();
  // About 120 KB of one repeated shape: far past the bound as stored, a few hundred bytes deflated.
  const logo = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 500">${'<rect width="9" height="5" fill="currentColor"/>'.repeat(2500)}</svg>`,
  );
  assert.ok(logo.length > 3 * LIMIT, "stored past the bound");
  assert.ok(
    deflateRawSync(logo, { level: 9 }).length < LIMIT / 8,
    "deflated far under the bound, so only the early stop refuses it",
  );
  const importing = createContentServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
    importExtractors: {
      ...IMPORT_EXTRACTORS,
      pptx: async () => ({
        data: {
          logos: {
            light: null,
            dark: { slug: "logo-dark", label: "Logo", format: "svg" },
            others: [],
          },
        },
        checks: [{ part: "logos", key: "dark", from: "slide master" }],
        pictures: [
          {
            slug: "logo-dark",
            name: "Logo",
            mediaType: "image/svg+xml",
            bytes: logo,
            use: "logo-dark",
          },
        ],
      }),
    },
  });
  const started = await importing.importDesignSystem({
    actor: w.author.actor,
    input: {
      format: "pptx",
      name: "golf",
      label: "Golf",
      folderId: w.brand.id,
      file: "AAAA",
    },
    requestId: randomUUID(),
  });
  assert.equal(started.value.report.brought.logos, 1);
  const documentId = started.value.system.documentId;
  // DG-609: an imported value marked "check this" is never published; the person confirms the
  // logo first, as the design draft's checks do.
  await importing.confirmDesignChecks({
    actor: w.author.actor,
    documentId,
    input: { keys: "all" },
    requestId: randomUUID(),
  });
  await w.review.publishFolderSystem({
    actor: w.author.actor,
    input: {
      targetDocumentId: documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: (await w.record(documentId)).headRevisionId,
      expectedPublicationId: null,
      summary: "First version",
    },
    idempotencyKey: randomUUID(),
    requestId: randomUUID(),
  });
  const exportOf = (format) =>
    w.get(
      w.author,
      `/api/v1/design-systems/${documentId}/export?format=${format}`,
    );
  // The bound is the brand pack's alone: the text exports still answer.
  const css = await exportOf("css");
  assert.equal(css.status, 200, css.body);
  const pack = await exportOf("brand-pack");
  assert.equal(pack.status, 413, pack.body);
  assert.equal(pack.json?.code, "request-too-large");
  const { design } = mcpFacade(w, {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const read = await design(w.author, {
    verb: "read",
    part: "brand-pack",
    documentId,
  });
  assert.equal(read.ok, false, JSON.stringify(read.value));
  assert.equal(read.value.code, "request-too-large");
});

// DG-652: a PowerPoint through the real reader (no stand-in), the composed services and routes.
// `gate` holds the reader of one import, so a test can act while the server works on it.
test("DG-652 a PowerPoint import brings its slide layouts, or leaves nothing behind", async (t) => {
  let gate = null;
  const d = await packageWorld(t, {
    seams: {
      createContentServices: (config) =>
        createContentServices({
          ...config,
          contentCompatibility: createContentCompatibility(),
          catalogCompatibility: createCatalogCompatibility(),
          importExtractors: {
            ...IMPORT_EXTRACTORS,
            pptx: async (bytes, context) => {
              gate?.started.resolve();
              await gate?.open.promise;
              return IMPORT_EXTRACTORS.pptx(bytes, context);
            },
          },
        }),
    },
  });
  const { w, nick } = d;
  await d.backfill();
  const IMPORTS = "/api/v1/design-systems/imports";
  const file = deck().toString("base64");
  const input = (name, over = {}) => ({
    format: "pptx",
    name,
    label: name,
    folderId: w.brand.id,
    file,
    ...over,
  });
  const rows = (sql, values = []) =>
    w.store.read(async (tx) => (await tx.query(sql, values)).rows);
  /** Everything an import writes, counted over the whole workspace. */
  const written = async () =>
    (
      await rows(
        `SELECT (SELECT count(*)::int FROM documents) AS documents,
                (SELECT count(*)::int FROM revisions) AS revisions,
                (SELECT count(*)::int FROM design_package_draft_members) AS members,
                (SELECT count(*)::int FROM theme_artwork) AS pictures,
                (SELECT count(*)::int FROM audit WHERE action IN ('copy.create','document.create','theme-artwork.upload')) AS audits`,
      )
    )[0];
  /** The parts of design system `documentId` as saved: its marks, and its designs by kind. */
  const partsOf = async (documentId) => {
    const members = await rows(
      `SELECT d.id, d.kind, d.folder_id FROM design_package_draft_members m
         JOIN documents d ON d.id = m.member_document_id
        WHERE m.package_draft_document_id = $1 ORDER BY d.kind`,
      [documentId],
    );
    const textOf = async (id) =>
      d.revisionText((await w.record(id)).headRevisionId);
    const texts = {};
    for (const member of members) {
      assert.equal(member.folder_id, w.brand.id, member.kind);
      texts[member.kind] = await textOf(member.id);
    }
    return { marks: packageChecks(await textOf(documentId)), texts };
  };
  /** Asserts the deck's layouts stand in the system's story design; answers what it draws with. */
  const assertBrought = async (documentId) => {
    const { marks, texts } = await partsOf(documentId);
    assert.deepEqual(Object.keys(texts), [
      "document-design",
      "story-template",
      "theme",
    ]);
    const { manifest, diagnostics } = parseTemplate(texts["story-template"]);
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(manifest.layouts["title-content"].regions.content.at, {
      x: 71,
      y: 289,
      w: 1778,
      h: 661,
    });
    assert.deepEqual(
      marks.filter((mark) => mark.part === "layouts").map((mark) => mark.key),
      ["title-content", "quote"],
    );
    // The logo the layouts draw is a piece of the theme, and its picture is stored.
    const slug = manifest.artwork["logo-inverse"].ref.replace("design/", "");
    const image = YAML.parse(texts.theme).artwork[slug].image;
    assert.match(image, /^sha256:[a-f0-9]{64}$/);
    assert.ok(
      await w.store.read((tx) =>
        tx.themeArtwork.get({ tenantId, hash: image.slice(7) }),
      ),
      "the logo is stored",
    );
    return { layouts: manifest.layouts, fixed: manifest.fixed };
  };

  // First, while the workspace holds no picture of the deck.
  await t.test(
    "missing rights, a file past the bound and an unreadable file leave nothing behind",
    async () => {
      const before = await written();
      const hidden = await w.post(nick, IMPORTS, input("no-rights"));
      assert.equal(hidden.status, 404, hidden.body);
      assert.deepEqual(await written(), before, "missing rights");
      const large = await w.post(
        w.author,
        IMPORTS,
        input("too-large", {
          file: "A".repeat(Math.ceil(MAX_IMPORT_FILE_BYTES / 3) * 4 + 4),
        }),
      );
      assert.equal(large.status, 413, large.body);
      assert.equal(large.json.code, "request-too-large");
      assert.deepEqual(await written(), before, "past the bound");
      const broken = await w.post(
        w.author,
        IMPORTS,
        input("unreadable", {
          file: Buffer.from("no deck").toString("base64"),
        }),
      );
      assert.equal(broken.status, 422, broken.body);
      assert.deepEqual(await written(), before, "unreadable");
    },
  );

  let overHttp;
  await t.test(
    "the layouts are in the draft's story design and counted in the report",
    async () => {
      const response = await w.post(w.author, IMPORTS, input("layered"));
      assert.equal(response.status, 201, response.body);
      assert.equal(response.json.report.brought.layouts, 2);
      overHttp = {
        drawn: await assertBrought(response.json.system.documentId),
        report: response.json.report,
      };
    },
  );

  await t.test("the MCP design import gives the same result", async () => {
    assert.ok(overHttp, "the import over HTTP passed");
    const { design } = mcpFacade(w, {
      store: w.store,
      tenantId,
      clock: Date.now,
      administratorEvidence: w.administratorEvidence,
    });
    const answer = await design(w.author, {
      verb: "import",
      newPackage: { name: "layered-mcp", label: "layered-mcp" },
      folderId: w.brand.id,
      file: { format: "pptx", data: file },
    });
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    assert.deepEqual(answer.value.report, overHttp.report);
    assert.deepEqual(
      await assertBrought(answer.value.system.documentId),
      overHttp.drawn,
    );
  });

  await t.test(
    "an import that reached the server finishes as a whole after the window closes",
    async () => {
      const signal = AbortSignal.timeout(60_000);
      gate = {
        started: Promise.withResolvers(),
        open: Promise.withResolvers(),
      };
      const before = await written();
      const body = JSON.stringify(input("closed-window"));
      const client = request({
        host: "127.0.0.1",
        port: w.port,
        path: IMPORTS,
        method: "POST",
        agent: false,
        headers: w.headers(w.author, {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        }),
      });
      client.on("error", () => {}); // The test destroys it: "socket hang up".
      client.on("response", () => assert.fail("answered while it was held"));
      signal.addEventListener("abort", () => {
        client.destroy();
        gate?.started.reject(signal.reason);
      });
      try {
        client.end(body);
        await gate.started.promise;
        // The client's own close: that the server sees it while it still works is proven in
        // managed-copy-routes.test.mjs. Here the import must finish whichever comes first.
        // Not `once` of node:events: it rejects on the "error" that destroying the client sends.
        const closed = new Promise((resolve) => client.once("close", resolve));
        client.destroy();
        await closed;
        assert.deepEqual(await written(), before, "nothing is written yet");
      } finally {
        gate.open.resolve();
        gate = null;
      }
      const found = () =>
        rows(
          "SELECT id FROM documents WHERE folder_id=$1 AND kind='design-package' AND title='closed-window' AND deleted_at IS NULL",
          [w.brand.id],
        );
      let drafts = await found();
      while (!drafts.length) {
        signal.throwIfAborted();
        await new Promise((resolve) => setTimeout(resolve, 100));
        drafts = await found();
      }
      assert.equal(drafts.length, 1);
      assert.deepEqual(await assertBrought(drafts[0].id), overHttp?.drawn);
    },
  );
});
