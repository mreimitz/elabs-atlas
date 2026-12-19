// DG-611 phase A: a folder names a design system for everything below it, on PostgreSQL
// (migration 163, server/managed/folder-design-system-services.mjs, the nearest-folder step of
// server/managed/design-resolution.mjs). The HTTP shapes are checked by the contract test; this
// suite drives the composed write adapter the routes call.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  clearDesignResolutionCache,
  resolvePublications,
} from "../../server/managed/design-resolution.mjs";
import { packageWorld } from "./design-packages-fixture.mjs";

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
  const refused = async (promise, code) =>
    assert.rejects(promise, (error) => {
      assert.equal(error?.code, code, String(error));
      return true;
    });
  const audits = (action) =>
    w.store.read(async (tx) =>
      (
        await tx.query(
          "SELECT resource_id, details FROM audit_events WHERE action=$1 ORDER BY created_at",
          [action],
        )
      ).rows.map((r) => ({ resourceId: r.resource_id, details: r.details })),
    );
  // Child, an inherited folder inside Brand (the Owner's restricted folder).
  const child = await w.store.transaction(
    (tx) =>
      tx.folders.create({
        audit: {
          actorId: w.owner.actor.id,
          action: "folder-design-systems.fixture",
          requestId: randomUUID(),
        },
        parentId: w.brand.id,
        name: "Child",
        ownerIds: [w.owner.actor.id],
      }),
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
  const inFolder = (folderId) =>
    w.store.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT kind, title FROM documents WHERE folder_id=$1 AND deleted_at IS NULL AND kind IN ('design-package','theme','story-template','document-design') ORDER BY kind",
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
});
