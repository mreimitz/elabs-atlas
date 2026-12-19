import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKUP_MANIFEST_NAME } from "../../server/managed/backup-export-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { withRestoreWorld } from "./helpers/restore-world.mjs";

const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;

// DG-572: what only one person could read before a restore, only that person can read after it.
test("a restore never widens who can read a private draft or a Personal area", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      store,
      settings,
      members,
      administrators,
      person,
      userGrant,
      fixture,
      folder,
      personalRoot,
      yaml,
      create,
      edit,
      remove,
      exportBackup,
      cli,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      carol = await person("Carol"),
      bob = await person("Bob"),
      erin = await person("Erin"),
      dave = await person("Dave"),
      people = { operator, carol, bob, erin, dave };
    const reads = createManagedReadServices(settings);
    const readers = async (documentId) => {
      const out = [];
      for (const [name, actor] of Object.entries(people))
        try {
          await reads.authoringDocument({ actor, documentId });
          out.push(name);
        } catch (error) {
          if (!["not-found", "forbidden"].includes(error?.code)) throw error;
        }
      return out;
    };
    const platform = await folder("Platform", carol, {
      grants: [
        userGrant(operator, "contributor"),
        userGrant(bob, "contributor"),
      ],
    });
    const carolPersonal = await personalRoot(carol);
    await personalRoot(operator);
    // Dave has a Personal area and reads no team folder.
    const davePersonal = await personalRoot(dave);
    const notes = await folder("Notes", carol, { parentId: carolPersonal.id });
    const draft = { visibility: "private" };
    const docs = {
      own: await create(carol, carolPersonal, "Own", yaml("Own"), draft),
      deep: await create(carol, notes, "Deep", yaml("Deep"), draft),
      team: await create(bob, platform, "Team", yaml("Team"), draft),
      guest: await create(bob, platform, "Guest", yaml("Guest"), {
        ...draft,
        owner: carol,
      }),
      note: await create(carol, notes, "Note", yaml("Note")),
      // Live on the server, its saved text older than the backup's.
      open: await create(carol, platform, "Open", yaml("Open")),
      // Shared text of a team folder: the one that everybody may read.
      public: await create(bob, platform, "Public", yaml("Public")),
    };
    const only = { own: "carol", deep: "carol", team: "bob", guest: "bob" };
    for (const [key, name] of Object.entries({ ...only, note: "carol" }))
      assert.deepEqual(await readers(docs[key].id), [name], `${key} before`);
    assert.deepEqual(await readers(docs.public.id), [
      "operator",
      "carol",
      "bob",
    ]);

    const backup = await exportBackup("backup");
    const manifest = JSON.parse(
      await readFile(join(backup, BACKUP_MANIFEST_NAME), "utf8"),
    );
    const itemOf = (d) =>
      manifest.items.find((i) => i.documentId === d.id) ??
      assert.fail(`${d.id} is not in the backup`);
    const areaOf = (who) =>
      manifest.areas.find((a) => a.owner?.id === who.id)?.path;
    // Items a backup of another state would hold.
    const extra = async (name, text, fields) => {
      const bytes = Buffer.from(text, "utf8"),
        path = `${fields.area}/diagram/${name}.yaml`,
        author = { id: carol.id, displayName: "Carol" };
      await mkdir(join(backup, fields.area, "diagram"), { recursive: true });
      await writeFile(join(backup, ...path.split("/")), bytes);
      const item = {
        path,
        documentId: randomUUID(),
        revisionId: randomUUID(),
        contentHash: sha(bytes),
        byteLength: bytes.byteLength,
        kind: "diagram",
        visibility: "private",
        title: name,
        owner: author,
        author,
        folderId: platform.id,
        folderPath: "Platform",
        catalogSource: null,
        ...fields,
      };
      manifest.items.push(item);
      return item;
    };
    const leaver = { id: randomUUID(), displayName: "Left" };
    // Its author is no person of this server.
    const orphan = await extra("orphan", yaml("Orphan"), {
      area: "team",
      author: leaver,
    });
    // Shared, but the text does not check: it becomes the owner's draft.
    const broken = await extra("broken", 'diagram: "1"\nnodes: [\n', {
      area: "team",
      visibility: "shared",
      author: { id: bob.id, displayName: "Bob" },
    });
    // DG-572 C5: shared, does not check, and its own folder is gone, so it would become its
    // owner's private draft in the fallback folder, which its owner cannot read.
    const unchecked = (name, owner) =>
      extra(name, 'diagram: "1"\nnodes: [\n', {
        area: "team",
        visibility: "shared",
        owner: { id: owner.id, displayName: owner.displayName },
        author: { id: bob.id, displayName: "Bob" },
        folderId: randomUUID(),
        folderPath: "Gone",
      });
    const rehomed = await unchecked("rehomed", dave),
      stranded = await unchecked("stranded", erin);
    // From the Personal area of a person who has none on this server.
    manifest.areas.push({
      path: "personal/erin",
      kind: "personal",
      rootFolderId: randomUUID(),
      owner: { id: erin.id, displayName: "Erin" },
      documentCount: 1,
    });
    const homeless = await extra("homeless", yaml("Homeless"), {
      area: "personal/erin",
      visibility: "shared",
      owner: { id: erin.id, displayName: "Erin" },
      author: { id: erin.id, displayName: "Erin" },
      folderId: randomUUID(),
    });
    // The backup saw `open` as a private draft, at a version this server does not have
    // (its database was set back to an earlier time).
    const secret = yaml("Open", "\n  - id: secret");
    await writeFile(join(backup, ...itemOf(docs.open).path.split("/")), secret);
    Object.assign(itemOf(docs.open), {
      visibility: "private",
      revisionId: randomUUID(),
      contentHash: sha(Buffer.from(secret)),
      byteLength: Buffer.byteLength(secret),
    });
    await writeFile(
      join(backup, BACKUP_MANIFEST_NAME),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    assert.equal(itemOf(docs.note).area, areaOf(carol));

    for (const key of ["own", "deep", "team", "guest", "note", "public"])
      await remove(docs[key], key === "public" ? bob : carol);
    await store.transaction(
      (tx) =>
        tx.folders.trash({
          rootId: notes.id,
          ids: [notes.id],
          actorId: carol.id,
          audit: { ...fixture(carol), action: "folder.delete" },
        }),
      { policyMutation: true },
    );

    // A team fallback folder the operator and Bob can read.
    const argv = ["--all", "--fallback-folder", platform.id];
    const total = async () =>
      (await client.query("SELECT count(*)::int AS n FROM documents")).rows[0]
        .n;
    const before = await total();
    const preview = await cli(operator, argv, backup);
    assert.equal(await total(), before);
    const applied = await cli(
      operator,
      [...argv, "--apply", "--expect-plan", preview.planDigest],
      backup,
    );
    const rowOf = (report, entry) =>
      report.items.find((i) => i.sourceDocumentId === entry.documentId);
    const result = (entry) => rowOf(applied, entry);
    assert.deepEqual(
      applied.items.filter((i) => i.result === "failed"),
      [],
    );
    const found = {};
    for (const key of ["own", "deep", "team", "guest", "note", "public"])
      found[key] = await readers(result(itemOf(docs[key])).documentId);
    found.broken = await readers(result(broken).documentId);
    found.rehomed = await readers(result(rehomed).documentId);
    // Fault 1 (drafts) and fault 2 (the note of a Personal area), in one comparison.
    assert.deepEqual(found, {
      own: ["carol"],
      deep: ["carol"],
      team: ["bob"],
      guest: ["bob"],
      note: ["carol"],
      public: ["operator", "carol", "bob"],
      broken: ["carol"],
      rehomed: ["dave"],
    });
    // Dave's draft lies at the top of his own Personal area, not in the team's fallback folder.
    assert.deepEqual(
      [
        result(rehomed).folderId,
        result(rehomed).folderSource,
        result(rehomed).disposition,
      ],
      [davePersonal.id, "personal-area", "private-draft"],
    );

    // The rejections, each in the preview already, with its own reason.
    for (const [entry, reason] of [
      [orphan, "author-missing"],
      [homeless, "personal-area-missing"],
      [itemOf(docs.open), "audience-wider-now"],
      // Erin has no Personal area and reads no part of the fallback folder.
      [stranded, "fallback-unreadable-by-owner"],
    ])
      for (const report of [preview, applied])
        assert.deepEqual(
          [rowOf(report, entry).action, rowOf(report, entry).reason],
          ["rejected", reason],
        );
    for (const key of ["deep", "note"])
      assert.deepEqual(
        [
          result(itemOf(docs[key])).folderId,
          result(itemOf(docs[key])).folderSource,
        ],
        [carolPersonal.id, "personal-area"],
      );

    // The first version names the original author; the audit row names the operator.
    const stored = async (documentId) =>
      (
        await client.query(
          `SELECT r.actor_id AS author, r.summary, a.actor_id AS auditor
           FROM revisions r JOIN audit a ON a.resource_id=r.document_id AND a.action='operator.restore.create'
           WHERE r.document_id=$1 AND r.parent_revision_id IS NULL`,
          [documentId],
        )
      ).rows;
    for (const [entry, author] of [
      [itemOf(docs.own), carol],
      [itemOf(docs.guest), bob],
      [itemOf(docs.public), bob],
      [broken, carol],
    ])
      assert.deepEqual(await stored(result(entry).documentId), [
        {
          author: author.id,
          summary: "Restored from a backup",
          auditor: operator.id,
        },
      ]);

    // A second run finds what the first restored.
    const again = await cli(operator, argv, backup);
    assert.deepEqual([...new Set(again.items.map((i) => i.action))].sort(), [
      "rejected",
      "skip-identical",
    ]);

    // A draft an earlier release restored under the operator's name is not taken for a
    // good copy: the next run gives the author a copy of their own.
    const own = result(itemOf(docs.own)).documentId;
    await client.query("SET session_replication_role = replica");
    await client.query(
      "UPDATE revisions SET actor_id=$2 WHERE document_id=$1",
      [own, operator.id],
    );
    await client.query("SET session_replication_role = origin");
    assert.deepEqual(await readers(own), []);
    // The runbook's query finds that draft, and Personal content that left its area.
    const query =
      /After a restore with an earlier release[\s\S]*?```sql\n([\s\S]*?)```/.exec(
        await readFile(
          new URL("../../docs/managed-runbooks.md", import.meta.url),
          "utf8",
        ),
      )[1];
    const faults = async () =>
      (await client.query(query)).rows.map((r) => r.document_id);
    assert.deepEqual(await faults(), [own]);
    const noteCopy = result(itemOf(docs.note)).documentId;
    await client.query("SET session_replication_role = replica");
    await client.query("UPDATE documents SET folder_id=$2 WHERE id=$1", [
      noteCopy,
      platform.id,
    ]);
    await client.query("SET session_replication_role = origin");
    assert.deepEqual((await faults()).sort(), [own, noteCopy].sort());
    const repairArgv = ["--document", docs.own.id];
    const repair = await cli(operator, repairArgv, backup);
    assert.equal(repair.items[0].action, "create");
    const repaired = await cli(
      operator,
      [...repairArgv, "--apply", "--expect-plan", repair.planDigest],
      backup,
    );
    assert.notEqual(repaired.items[0].documentId, own);
    assert.deepEqual(await readers(repaired.items[0].documentId), ["carol"]);
    // And the one after that finds the good copy.
    assert.equal(
      (await cli(operator, repairArgv, backup)).items[0].reason,
      "restored-earlier",
    );
    // An edit by its author is followed by a new version, not by another copy.
    await edit(
      { id: repaired.items[0].documentId },
      carol,
      yaml("Own", "\n  - id: later"),
    );
    assert.equal(
      (await cli(operator, repairArgv, backup)).items[0].action,
      "append",
    );
  }));
