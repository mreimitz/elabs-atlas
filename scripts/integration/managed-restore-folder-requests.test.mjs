import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import "../register-css-test-loader.mjs";
import { BACKUP_MANIFEST_NAME } from "../../server/managed/backup-export-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { withRestoreWorld } from "./helpers/restore-world.mjs";

/**
 * DG-572 C3c-1b on PostgreSQL: a folder publication request comes back with its decision, as the
 * production role writes it, when everything it names is here and it was open to everyone. The
 * suite builds approved, rejected, withdrawn, stopped and open requests through the real services,
 * in request and direct mode, takes the nightly backup, loses every document and every request,
 * restores with the CLI and compares the stored rows. A second backup, altered, gives each reason
 * a request is left out.
 */

const sha = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
/** Which transaction wrote a row, and how many writes it took, are the restore's own. */
const OWN = new Set(["creation_xid", "version"]);
const TABLES = [
  "folder_publications",
  "folder_publication_folders",
  "folder_publication_items",
];
const plain = (rows) =>
  rows
    .map((row) =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries(row)
            .filter(([key]) => !OWN.has(key))
            .sort(([a], [b]) => a.localeCompare(b)),
        ),
      ),
    )
    .sort();
/** A reason no request had is not named. */
const BUSY = Object.freeze({ "publishing-in-progress": 1 });

test("folder requests come back with their decisions, and each one left out is counted", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      settings,
      tenantId,
      members,
      administrators,
      person,
      exportBackup,
      cli,
      lose,
      temp,
    } = world;
    // The content engine the world built, for the Public copies' references.
    const engine = await import(
      pathToFileURL(join(temp, "engine", "content-engine.mjs")).href
    );
    const loadEngine = () => engine;
    const operator = await person("Operator", [members, administrators]),
      alice = await person("Alice"),
      dana = await person("Dana");
    const byObject = new Map(
      [operator, alice, dana].map((p) => [p.objectId, p]),
    );
    const directory = {
      operationTimeoutMs: 1000,
      async inspect(objectId) {
        return byObject.get(objectId);
      },
      async inspectGroup() {
        return undefined;
      },
    };
    const folders = createFolderServices({ ...settings, directory });
    const content = createContentServices(settings);
    const review = createReviewServices({ ...settings, loadEngine });
    const services = (batch) =>
      createFolderPublicationServices({
        ...settings,
        loadEngine,
        reviewServices: review,
        people: folders.people,
        ...(batch ? { folderPublicationBatch: batch } : {}),
      });
    const publications = services(),
      // One unit a call: the folders first, so a request stays publishing.
      slow = services({ units: 1, callBatches: 1 });
    const selection = (who) => ({
      type: "user",
      tenantId,
      objectId: who.objectId,
    });
    const newFolder = async (who, parentId, name, owner = who) =>
      (
        await folders.create({
          actor: who,
          input: {
            parentId,
            name,
            accessMode: "inherited",
            owners: [selection(owner)],
            grants: [{ principal: selection(owner), role: "folder-owner" }],
          },
          requestId: randomUUID(),
        })
      ).value;
    const diagram = (title) =>
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
    const document = async (who, folderId, title) =>
      (
        await content.create({
          actor: who,
          input: {
            folderId,
            title,
            kind: "diagram",
            yaml: diagram(title),
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
    /** A folder of `who`'s Personal area with `count` diagrams. */
    const source = async (who, name, count = 1) => {
      const root = (
        await folders.ensurePersonalArea({
          actor: who,
          requestId: randomUUID(),
        })
      ).value.id;
      const made = await newFolder(who, root, name);
      for (let i = 0; i < count; i += 1)
        await document(who, made.id, `${name} ${i}`);
      return made;
    };
    const publicArea = await folders.ensurePublicArea({
      actor: operator,
      requestId: randomUUID(),
    });
    const team = await newFolder(
      operator,
      publicArea.children["public-assets"].id,
      "Team",
      dana,
    );
    const ask = (service, who, folder) =>
      service.create({
        actor: who,
        input: {
          sourceFolderId: folder.id,
          destinationFolderId: team.id,
          summary: `Publish ${folder.name}`,
        },
        requestId: randomUUID(),
      });
    const decide = (service, who, made, decision) =>
      service.decide({
        actor: who,
        folderPublicationId: made.value.id,
        input:
          decision === "stop" ? { decision } : { decision, comment: "No." },
        ifMatch: made.etag,
        requestId: randomUUID(),
      });
    const approve = (who, made) =>
      publications.approve({
        actor: who,
        folderPublicationId: made.value.id,
        input: { comment: "Approved." },
        ifMatch: made.etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });

    // Alice asks; Dana owns the destination and publishes her own folders directly.
    const approved = await ask(
      publications,
      alice,
      await source(alice, "Approved"),
    );
    assert.equal((await approve(dana, approved)).value.status, "approved");
    const rejected = await ask(
      publications,
      alice,
      await source(alice, "Rejected"),
    );
    await decide(publications, dana, rejected, "reject");
    const withdrawn = await ask(
      publications,
      alice,
      await source(alice, "Withdrawn"),
    );
    await decide(publications, alice, withdrawn, "withdraw");
    const openFolder = await source(alice, "Open");
    const open = await ask(publications, alice, openFolder);
    assert.equal(open.value.status, "submitted");
    const direct = await ask(publications, dana, await source(dana, "Direct"));
    assert.deepEqual(
      [direct.value.mode, direct.value.status],
      ["direct", "approved"],
    );
    const halted = await ask(slow, dana, await source(dana, "Halted", 2));
    assert.equal(halted.value.status, "publishing");
    assert.equal(
      (await decide(slow, dana, halted, "stop")).value.status,
      "stopped",
    );
    const busy = await ask(slow, dana, await source(dana, "Busy", 2));
    assert.equal(busy.value.status, "publishing");
    const ids = {
      approved: approved.value.id,
      rejected: rejected.value.id,
      withdrawn: withdrawn.value.id,
      open: open.value.id,
      direct: direct.value.id,
      halted: halted.value.id,
      busy: busy.value.id,
    };
    const back = Object.entries(ids)
      .filter(([key]) => key !== "busy")
      .map(([, id]) => id);

    const stored = async (only = null) => {
      const out = {};
      for (const table of TABLES) {
        const id =
          table === "folder_publications" ? "id" : "folder_publication_id";
        out[table] = plain(
          (
            await client.query(
              `SELECT * FROM ${table} WHERE $1::uuid[] IS NULL OR ${id}=ANY($1::uuid[])`,
              [only],
            )
          ).rows,
        );
      }
      return out;
    };
    const requestIds = async () =>
      (await client.query("SELECT id FROM folder_publications")).rows.map(
        (r) => r.id,
      );
    const documents = async () =>
      (await client.query("SELECT id FROM documents")).rows.map(({ id }) => ({
        id,
      }));
    const loseAll = async () => {
      await lose(await documents(), { requestIds: await requestIds() });
      assert.deepEqual(await requestIds(), [], "every request is lost");
    };
    const restore = async (backup) => {
      const preview = await cli(operator, ["--all"], backup);
      const applied = await cli(
        operator,
        ["--all", "--apply", "--expect-plan", preview.planDigest],
        backup,
      );
      return { preview, applied };
    };

    const before = await stored(back);
    const backup = await exportBackup("backup");
    await loseAll();
    const { preview, applied } = await restore(backup);
    assert.deepEqual(preview.folderRequests, {
      restore: back.length,
      alreadyHere: 0,
      leftOut: BUSY,
    });
    assert.deepEqual(applied.folderRequests, {
      restored: back.length,
      alreadyHere: 0,
      leftOut: BUSY,
      failed: 0,
    });
    assert.deepEqual(
      (await requestIds()).sort(),
      [...back].sort(),
      "the request that was publishing stays out",
    );
    const after = await stored(back);
    for (const table of TABLES)
      assert.deepEqual(after[table], before[table], table);
    assert.deepEqual(
      (
        await client.query(
          "SELECT count(*)::int AS n FROM folder_publications WHERE reader_ids IS NOT NULL",
        )
      ).rows[0].n,
      0,
      "a restored request names no readers",
    );
    // Each one written as a restore, with the receipt of this run.
    const audited = (
      await client.query(
        "SELECT DISTINCT resource_id FROM audit WHERE action='operator.restore.history' AND details->>'planDigest'=$1 AND details ? 'folderPublicationId'",
        [preview.planDigest],
      )
    ).rows.map((a) => a.resource_id);
    assert.deepEqual(audited.sort(), [...back].sort());
    // The open request is open: Dana decides it now.
    const reopened = await publications.get({
      actor: dana,
      folderPublicationId: ids.open,
    });
    assert.equal(reopened.value.status, "submitted");
    assert.equal((await approve(dana, reopened)).value.status, "approved");
    const again = await cli(operator, ["--all"], backup);
    assert.deepEqual(again.folderRequests, {
      restore: 0,
      alreadyHere: back.length,
      leftOut: BUSY,
    });

    // A backup where each request but the stopped one has a reason to stay out.
    const altered = `${backup}-altered`;
    await cp(backup, altered, { recursive: true });
    const manifestPath = join(altered, BACKUP_MANIFEST_NAME),
      manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const change = async (id, edit) => {
      const entry = manifest.reviewHistory.files.find(
          (f) => f.kind === "folder-request" && f.path.endsWith(`/${id}.json`),
        ),
        path = join(altered, ...entry.path.split("/")),
        value = JSON.parse(await readFile(path, "utf8"));
      edit(value);
      const bytes = Buffer.from(JSON.stringify(value));
      await writeFile(path, bytes);
      manifest.totalBytes += bytes.byteLength - entry.byteLength;
      Object.assign(entry, {
        contentHash: sha(bytes),
        byteLength: bytes.byteLength,
      });
    };
    await change(ids.rejected, (r) => {
      r.namedAudience = true;
    });
    await change(ids.direct, (r) => {
      r.sourceFolderId = randomUUID();
      r.publicFolderId = randomUUID();
    });
    await change(ids.withdrawn, (r) => {
      r.requesterId = randomUUID();
      r.decision.actorId = r.requesterId;
    });
    await change(ids.approved, (r) => {
      r.items[0].sourceRevisionId = randomUUID();
    });
    await writeFile(manifestPath, JSON.stringify(manifest));
    await loseAll();
    // Alice asks again for the open request's folder before the restore.
    await document(alice, openFolder.id, "Open again");
    const asked = await ask(publications, alice, openFolder);
    const second = await restore(altered);
    const reasons = {
      "readers-not-in-backup": 1,
      "publishing-in-progress": 1,
      "folders-missing": 1,
      "person-missing": 1,
      "item-source-missing": 1,
      "open-request-exists": 1,
    };
    assert.deepEqual(second.preview.folderRequests, {
      restore: 1,
      alreadyHere: 0,
      leftOut: reasons,
    });
    assert.deepEqual(second.applied.folderRequests, {
      restored: 1,
      alreadyHere: 0,
      leftOut: reasons,
      failed: 0,
    });
    assert.deepEqual(
      (await requestIds()).sort(),
      [ids.halted, asked.value.id].sort(),
    );
    assert.deepEqual(
      (await stored([ids.halted])).folder_publications,
      before.folder_publications.filter((row) =>
        row.includes(`"id":"${ids.halted}"`),
      ),
    );
  }));
