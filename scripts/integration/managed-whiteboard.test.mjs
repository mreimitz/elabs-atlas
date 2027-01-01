import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  SHARED_READ_IDLE_MS,
  createPostgresStore,
} from "../../server/managed/postgres.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import {
  proposalMergeMode,
  reconcileMerge,
} from "../../server/managed/proposal-merge.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { WHITEBOARD_STARTERS } from "../../src/spec/whiteboard-starters.mjs";
import { WHITEBOARD_LIMITS } from "../../src/spec/whiteboard-source.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createWhiteboardScopes } from "../../server/managed/whiteboard-scope.mjs";
import { createWhiteboardExports } from "../../server/managed/whiteboard-exports.mjs";
import { createExportRecords } from "../../server/managed/export-records.mjs";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import {
  backfillSearchText,
  useSearchTextEngine as setSearchEngine,
} from "../../server/managed/search-text.mjs";

const WB_SMALL = readFileSync(
  new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

/**
 * DG-533: the hosted whiteboard kind, end to end against a disposable PostgreSQL: capacity
 * refusals store nothing (K3), the generic create makes a blank board and one from each starter
 * for an author and refuses a reader and an outsider (K4), a stale etag is refused with one
 * revision kept and the HTTP answer a bare 412 (K5), a permission revoked between prepare and
 * commit refuses the commit (K7), an ID an earlier revision used is never reused (invariant 2,
 * retired IDs: on a save, private boards included, in a copy from its source's chain, and at an
 * approval), and a board's proposal, approval, trash, restore and history answer as a
 * diagram's in the same folder (K10). D3: search finds a board's authored text (sticky, shape
 * label, frame title, step caption) for its readers with part links naming the scope; every
 * scope (board, frame, object, layout, step, area, rect) resolves to the stored geometry for a
 * reader, a scope naming nothing is the typed `target-missing` answer (K9); and an outsider gets
 * not-found, carrying no title, text or geometry, from the read, the search, the folder listing
 * and every scope (K8).
 */
const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");
test("DG-533: the whiteboard kind is created, saved and refused as its rules say", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_wb_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, store2, temp;
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    assert.deepEqual(
      await migrateManaged({ connectionString: connection.href, ssl: false }),
      FRESH_MIGRATION,
    );
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    store2 = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    temp = await mkdtemp(join(tmpdir(), "atlas-wb-"));
    await buildManagedEngine({ outDir: temp });
    const engine = await import(
      pathToFileURL(join(temp, "content-engine.mjs")).href
    );
    async function actor(name) {
      const s = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: name,
          }),
        ),
        session = await store.transaction((tx) =>
          tx.sessions.create({
            subjectId: s.id,
            tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
            csrfHash: "b".repeat(64),
            absoluteExpiresAt: new Date(now + 3600000),
            idleExpiresAt: new Date(now + 3600000),
          }),
        );
      return {
        ...s,
        eligible: true,
        complete: true,
        groupIds: [group],
        verifiedAt: now - 1,
        expiresAt: now + 600000,
        writableUntil: now + 600000,
        identityVersion: "1",
        sessionId: session.id,
        sessionVersion: session.version,
      };
    }
    const alice = await actor("Alice"),
      bob = await actor("Bob"),
      rita = await actor("Rita"),
      oscar = await actor("Oscar");
    async function folder(name) {
      return store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            name,
            ownerIds: [alice.id],
            accessMode: "restricted",
            audit: {
              actorId: alice.id,
              action: "fixture",
              requestId: randomUUID(),
            },
          });
          for (const [who, role] of [
            [alice, "folder-owner"],
            [bob, "contributor"],
            [rita, "reader"],
          ])
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: who.objectId,
              role,
            });
          return f;
        },
        { policyMutation: true },
      );
    }
    const root = await folder("Root");
    const settings = {
        store,
        tenantId,
        clock: () => now,
        contentCompatibility: createContentCompatibility({
          loadEngine: () => engine,
        }),
        catalogCompatibility: createCatalogCompatibility({
          loadEngine: () => engine,
        }),
      },
      content = createContentServices(settings),
      content2 = createContentServices({ ...settings, store: store2 });
    const capacityNamed = (e) =>
      e.code === "invalid-content" &&
      (e.storyProblems ?? []).some((p) =>
        p.message.includes("the limit is 2,000 objects"),
      );
    const board = (n, title = "Board") =>
      `title: ${title}\nwhiteboard: 1\nobjects:\n` +
      Array.from(
        { length: n },
        (_, i) =>
          `  - { id: n${i}, type: sticky, box: { x: ${(i % 50) * 200}, y: ${Math.floor(i / 50) * 200}, w: 160, h: 160 }, text: Note ${i} }\n`,
      ).join("");
    const create = (who, yaml, title = "Board", services = content) =>
      services.create({
        actor: who,
        input: {
          folderId: root.id,
          title,
          kind: "whiteboard",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      });
    const etag = (d) =>
      aggregateEtag({
        tenantId,
        kind: "document",
        id: d.id,
        version: String(d.version),
      });
    const save = (who, d, yaml, services = content, named = undefined) =>
      services.save({
        actor: who,
        documentId: d.id,
        input: {
          expectedRevisionId: d.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "",
          ...(named ? { returnedFromRevisionIds: named } : {}),
        },
        ifMatch: etag(d),
        requestId: randomUUID(),
      });
    const counts = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*)::int FROM documents) AS docs,(SELECT count(*)::int FROM revisions) AS revs",
        )
      ).rows[0];
    // A save answers with the new revision; the next save needs the document's head and version.
    const doc = async (id) =>
      (
        await client.query(
          'SELECT id,head_revision_id AS "headRevisionId",version FROM documents WHERE id=$1',
          [id],
        )
      ).rows[0];
    const headOf = async (id) =>
      (
        await client.query(
          "SELECT d.head_revision_id,d.version,convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
          [id],
        )
      ).rows[0];

    await t.test(
      "K4: an author creates a blank board and one from each starter; a reader and an outsider are refused and nothing is created",
      async () => {
        const before = await counts();
        for (const [name, yaml] of Object.entries(WHITEBOARD_STARTERS)) {
          const made = await create(bob, yaml, `Starter ${name}`);
          assert.equal(made.value.kind, "whiteboard", name);
        }
        const listed = (
          await client.query(
            "SELECT title FROM documents WHERE folder_id=$1 AND kind='whiteboard' ORDER BY title",
            [root.id],
          )
        ).rows.map((r) => r.title);
        assert.deepEqual(listed, [
          "Starter architecture-review",
          "Starter blank",
          "Starter decision-board",
        ]);
        const made = await counts();
        assert.equal(made.docs, before.docs + 3);
        for (const who of [rita, oscar])
          await assert.rejects(create(who, WHITEBOARD_STARTERS.blank), (e) =>
            ["forbidden", "not-found"].includes(e.code),
          );
        assert.deepEqual(await counts(), made);
      },
    );

    await t.test(
      "K3: a board at the object limit saves; one object over is refused with the capacity diagnostic naming the limit, and nothing is stored",
      async () => {
        const d = (await create(bob, board(1, "Capacity"), "Capacity")).value;
        const saved = (await save(bob, d, board(WHITEBOARD_LIMITS.objects)))
          .value;
        const before = await counts(),
          head = await headOf(d.id);
        assert.equal(head.head_revision_id, saved.id);
        await assert.rejects(
          save(bob, await doc(d.id), board(WHITEBOARD_LIMITS.objects + 1)),
          capacityNamed,
        );
        await assert.rejects(
          create(bob, board(WHITEBOARD_LIMITS.objects + 1), "Too big"),
          capacityNamed,
        );
        assert.deepEqual(await counts(), before);
        assert.deepEqual(await headOf(d.id), head);
      },
    );

    await t.test(
      "DG-538 L6: 20 layouts of 48 cells save and are stored as written; a 49th cell or a 21st layout is refused with the capacity diagnostic, and nothing is stored",
      async () => {
        const layouts = (count, columns) =>
          "title: Layouts\nwhiteboard: 1\nobjects:\n" +
          Array.from(
            { length: count },
            (_, i) =>
              `  - id: l${i}\n    type: layout\n    layout: grid\n    box: { x: ${i * 8000}, y: 0, w: 7000, h: 800 }\n` +
              `    columns: [${Array(columns).fill(1)}]\n    rows: [1]\n    gap: 16\n    cells:\n` +
              Array.from(
                { length: columns },
                (__, c) =>
                  `      - { id: l${i}c${c}, column: ${c + 1}, row: 1, members: [] }\n`,
              ).join(""),
          ).join("");
        const { layouts: most, cells } = WHITEBOARD_LIMITS;
        const full = layouts(most, cells);
        const d = (await create(bob, layouts(1, 1), "Layouts")).value;
        const saved = (await save(bob, d, full)).value;
        const stored = await client.query(
          "SELECT convert_from(source_bytes,'UTF8') AS yaml FROM revisions WHERE id=$1",
          [saved.id],
        );
        assert.equal(stored.rows[0].yaml, full);
        const before = await counts(),
          head = await headOf(d.id);
        for (const [text, words] of [
          [layouts(most + 1, 1), `the limit is ${most} layouts`],
          [layouts(1, cells + 1), `the limit is ${cells} cells per layout`],
        ]) {
          const refused = (e) =>
            e.code === "invalid-content" &&
            (e.storyProblems ?? []).some((p) => p.message.includes(words));
          await assert.rejects(save(bob, await doc(d.id), text), refused);
          await assert.rejects(create(bob, text, "Too big"), refused);
        }
        assert.deepEqual(await counts(), before);
        assert.deepEqual(await headOf(d.id), head);
      },
    );

    await t.test(
      "retired IDs: an ID an earlier revision used and the head no longer does is refused; a kept ID is not",
      async () => {
        let d = (await create(bob, board(3, "Ids"), "Ids")).value;
        const firstRevision = d.headRevisionId;
        await save(bob, d, board(2, "Ids")); // n2 is retired here
        d = await doc(d.id);
        await save(bob, d, `${board(2, "Ids")}# kept\n`);
        d = await doc(d.id);
        // DG-534: getRevision answers each revision's highest retired IDs, for the editor and MCP.
        const history = createHistoryServices({
          ...settings,
          contentServices: content,
        });
        const read = (revisionId) =>
          history.revisionWithAuthor({
            actor: bob,
            documentId: d.id,
            revisionId,
          });
        assert.deepEqual((await read(d.headRevisionId)).highestRetiredIds, [
          "n2",
        ]);
        assert.deepEqual((await read(firstRevision)).highestRetiredIds, []);
        assert.equal(
          (
            await history.revision({
              actor: bob,
              documentId: d.id,
              revisionId: d.headRevisionId,
            })
          ).highestRetiredIds,
          undefined,
        );
        const before = await counts();
        await assert.rejects(
          save(bob, d, board(3, "Ids")),
          (e) =>
            e.code === "invalid-content" &&
            (e.storyProblems ?? []).some(
              (p) =>
                p.message.includes('"n2"') &&
                p.message.includes("deleted earlier"),
            ),
        );
        assert.deepEqual(await counts(), before);
      },
    );

    const reusedId = (id) => (e) =>
      e.code === "invalid-content" &&
      (e.storyProblems ?? []).length === 1 &&
      e.storyProblems[0].code === "reused-id" &&
      e.storyProblems[0].message.includes(`"${id}"`);
    await t.test(
      "DG-534 A, C: a deleted thing comes back under its ID when the save names a revision that declares it for the same thing; anything else is refused and nothing is stored",
      async () => {
        const made = (await create(bob, board(4, "Back"), "Back")).value;
        const named = (ids, yaml) => async () =>
          save(bob, await doc(made.id), yaml, content, ids);
        const r0 = made.headRevisionId;
        // Two deletes in separate saves; each save answers how high the retired IDs go.
        const r1 = (await named(undefined, board(3, "Back"))()).value;
        assert.deepEqual(r1.highestRetiredIds, ["n3"]);
        const r2 = (await named(undefined, board(2, "Back"))()).value;
        assert.deepEqual(r2.highestRetiredIds, ["n3"]);
        const before = [await counts(), await headOf(made.id)];
        const other = board(4, "Back")
          .replace("id: n3, type: sticky", "id: n3, type: shape, shape: rect")
          .replace("text: Note 3", "label: Note 3");
        const area = `${board(3, "Back")}areas:\n  - { id: n3, title: Other, box: { x: 0, y: 0, w: 9, h: 9 } }\n`;
        for (const [attempt, problem] of [
          [named(undefined, board(3, "Back")), "n2"],
          [named([r2.id], board(3, "Back")), "n2"],
          [named([r1.id], board(4, "Back")), "n3"],
          [named([r0], other), "n3"],
          [named([r0], area), "n3"],
        ])
          await assert.rejects(attempt(), (e) => {
            assert.equal(e.code, "invalid-content", problem);
            return (e.storyProblems ?? []).some((p) =>
              p.message.includes(`"${problem}"`),
            );
          });
        await assert.rejects(
          named([r1.id], board(4, "Back"))(),
          reusedId("n3"),
        );
        assert.deepEqual([await counts(), await headOf(made.id)], before);
        // Undone together: one revision declares both. Then redo, and undo again.
        const back = (await named([r0], board(4, "Back"))()).value;
        assert.deepEqual(back.highestRetiredIds, []);
        assert.equal((await headOf(made.id)).yaml, board(4, "Back"));
        await named(undefined, board(2, "Back"))();
        const again = (await named([r1.id, back.id], board(4, "Back"))()).value;
        assert.deepEqual(again.highestRetiredIds, []);
        // The stored ever-seen set is what it was: nothing left it, nothing doubled.
        assert.deepEqual(
          (
            await client.query(
              "SELECT whiteboard_ids FROM revisions WHERE id=$1",
              [again.id],
            )
          ).rows[0].whiteboard_ids,
          ["n0", "n1", "n2", "n3"],
        );
      },
    );

    await t.test(
      "DG-534 D: an unknown revision, another document's, another kind, a duplicate, nine and no UUID are refused alike, and nothing is stored; a reader names nothing",
      async () => {
        const made = (await create(bob, board(2, "Args"), "Args")).value;
        const foreign = (await create(bob, board(2, "Foreign"), "Foreign"))
          .value;
        await save(bob, made, board(1, "Args"));
        const diagram = (
          await content.create({
            actor: bob,
            input: {
              folderId: root.id,
              title: "Not a board",
              kind: "diagram",
              yaml: 'diagram: "1"\nnodes:\n  - id: root\nedges: []\n',
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        const before = [
          await counts(),
          await headOf(made.id),
          await headOf(diagram.id),
        ];
        const own = made.headRevisionId;
        const answers = [];
        const refusedAs = async (d, yaml, ids) => {
          await assert.rejects(
            async () => save(bob, await doc(d.id), yaml, content, ids),
            (e) => {
              const { status, code, message } = publicError(writeError(e));
              answers.push({ status, code, message });
              return true;
            },
          );
        };
        // The text brings n1 back, then nothing: the answer is the same.
        for (const yaml of [board(2, "Args"), board(1, "Args")]) {
          await refusedAs(made, yaml, [foreign.headRevisionId]);
          await refusedAs(made, yaml, [randomUUID()]);
          await refusedAs(made, yaml, [own, foreign.headRevisionId]);
          await refusedAs(made, yaml, [own, own]);
          await refusedAs(made, yaml, ["n1"]);
          await refusedAs(
            made,
            yaml,
            Array.from({ length: 9 }, () => randomUUID()),
          );
        }
        await refusedAs(
          diagram,
          'diagram: "1"\nnodes:\n  - id: other\nedges: []\n',
          [diagram.headRevisionId],
        );
        assert.equal(answers.length, 13);
        for (const answer of answers) assert.deepEqual(answer, answers[0]);
        assert.equal(answers[0].status, 400);
        assert.equal(answers[0].code, "invalid-request");
        for (const who of [rita, oscar])
          for (const ids of [[own], [foreign.headRevisionId]])
            await assert.rejects(
              async () =>
                save(who, await doc(made.id), board(2, "Args"), content, ids),
              (e) => ["forbidden", "not-found"].includes(e.code),
            );
        assert.deepEqual(
          [await counts(), await headOf(made.id), await headOf(diagram.id)],
          before,
        );
      },
    );

    await t.test(
      "DG-534 H: a save that brings nothing back reads no earlier revision, named or not",
      async () => {
        const made = (await create(bob, board(3, "Cost"), "Cost")).value;
        const sent = [];
        const query = pg.Client.prototype.query;
        const measured = async (yaml, named) => {
          const d = await doc(made.id);
          sent.length = 0;
          pg.Client.prototype.query = function (config, ...rest) {
            sent.push({
              text: typeof config === "string" ? config : config?.text,
              values: JSON.stringify(
                (typeof config === "string" ? rest[0] : config?.values) ?? [],
              ),
            });
            return query.call(this, config, ...rest);
          };
          try {
            await save(bob, d, yaml, content, named);
          } finally {
            pg.Client.prototype.query = query;
          }
          return [...sent];
        };
        const first = made.headRevisionId;
        await measured(board(2, "Cost"));
        const plain = await measured(`${board(2, "Cost")}# 1\n`);
        const membership = (q) =>
          /document_id=\$1 AND id=ANY\(\$2::uuid\[\]\)/.test(q.text);
        assert.ok(plain.length > 0, "the queries were seen");
        assert.equal(plain.filter(membership).length, 0);
        assert.ok(!plain.some((q) => q.values.includes(first)));
        const unneeded = await measured(`${board(2, "Cost")}# 2\n`, [first]);
        assert.equal(unneeded.filter(membership).length, 1);
        assert.deepEqual(
          unneeded.filter((q) => !membership(q)).map((q) => q.text),
          plain.map((q) => q.text),
        );
        assert.ok(
          !unneeded.some((q) => !membership(q) && q.values.includes(first)),
          "the named text is not read",
        );
        const needed = await measured(board(3, "Cost"), [first]);
        assert.ok(
          needed.some((q) => !membership(q) && q.values.includes(first)),
        );
      },
    );

    // Shared by the private-board, copy inheritance and approval guard tests below.
    const review = createReviewServices(settings);
    const record = (id) =>
      store.read((tx) =>
        tx.readModels.documents.getProjectionRecord({ tenantId, id }),
      );
    const revisionsOf = async (id) =>
      (
        await client.query(
          "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
          [id],
        )
      ).rows[0].n;
    // `base`, when given, is the publication the save is reviewed against (a rebase);
    // `named`, when given, the earlier revisions its returning objects come from.
    const saveDraft = async (id, yaml, base, named) => {
      const r = await record(id);
      await content.save({
        actor: bob,
        documentId: id,
        input: {
          expectedRevisionId: r.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "",
          ...(base === undefined ? {} : { reviewBasePublicationId: base }),
          ...(named === undefined ? {} : { returnedFromRevisionIds: named }),
        },
        ifMatch: etag(r),
        requestId: randomUUID(),
      });
      return record(id);
    };
    const propose = async (target, submitted, expectedPublicationId) => {
      const proposal = await review.submit({
        actor: bob,
        input: {
          targetDocumentId: target.id,
          submittedDocumentId: submitted.id,
          submittedRevisionId: submitted.headRevisionId,
          expectedPublicationId,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      return () =>
        review
          .proposal({ actor: alice, proposalId: proposal.id })
          .then((read) =>
            review.approve({
              actor: alice,
              proposalId: proposal.id,
              input: {
                expectedPublicationId,
                submittedRevisionId: submitted.headRevisionId,
                comment: "Approved.",
              },
              ifMatch: read.etag,
              idempotencyKey: randomUUID(),
              requestId: randomUUID(),
            }),
          );
    };

    await t.test(
      "private-board save guard: a Personal draft reusing a retired ID is refused, and a restore keeps the stored ever-seen set",
      async () => {
        // A private board is a copy of a publication (content-services `copy`, visibility
        // private): publish one with n0, n1 and n2, then copy it into Bob's Personal area.
        const published = (
          await content.create({
            actor: bob,
            input: {
              folderId: (await folder("Private source")).id,
              title: "Private source",
              kind: "whiteboard",
              yaml: board(3, "Private ids"),
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        const source = await saveDraft(
          published.id,
          `${board(3, "Private ids")}# reviewed\n`,
        );
        await (
          await propose(source, source, null)
        )();
        const copied = await content.copy({
          actor: bob,
          input: {
            sourcePublicationId: (await record(published.id)).publicationId,
            title: "Private ids",
          },
          requestId: randomUUID(),
        });
        let d = await doc(copied.value.documentId);
        assert.equal(
          (
            await client.query("SELECT visibility FROM documents WHERE id=$1", [
              d.id,
            ])
          ).rows[0].visibility,
          "private",
        );
        const first = d.headRevisionId;
        const seen = async (revisionId) =>
          (
            await client.query(
              "SELECT whiteboard_ids FROM revisions WHERE id=$1",
              [revisionId],
            )
          ).rows[0].whiteboard_ids;
        assert.deepEqual(await seen(first), ["n0", "n1", "n2"]);
        await save(bob, d, board(2, "Private ids")); // n2 is retired here
        d = await doc(d.id);
        assert.deepEqual(await seen(d.headRevisionId), ["n0", "n1", "n2"]);
        const before = await counts();
        await assert.rejects(
          save(bob, d, board(3, "Private ids")),
          (e) =>
            e.code === "invalid-content" &&
            (e.storyProblems ?? []).some(
              (p) =>
                p.message.includes('"n2"') &&
                p.message.includes("deleted earlier"),
            ),
        );
        assert.deepEqual(await counts(), before);
        // A restore brings revision 1 back as it was (n2 live again); the set does not shrink.
        await content.restoreRevision({
          actor: bob,
          documentId: d.id,
          input: {
            revisionId: first,
            expectedRevisionId: d.headRevisionId,
            summary: "Restore",
          },
          ifMatch: etag(d),
          requestId: randomUUID(),
        });
        d = await doc(d.id);
        assert.equal(
          (await headOf(d.id)).yaml,
          `${board(3, "Private ids")}# reviewed\n`,
        );
        assert.deepEqual(await seen(d.headRevisionId), ["n0", "n1", "n2"]);
        await save(bob, d, board(1, "Private ids")); // n1 and n2 are retired here
        d = await doc(d.id);
        assert.deepEqual(await seen(d.headRevisionId), ["n0", "n1", "n2"]);
        await assert.rejects(
          save(bob, d, board(2, "Private ids")),
          (e) =>
            e.code === "invalid-content" &&
            (e.storyProblems ?? []).some((p) => p.message.includes('"n1"')),
        );
      },
    );

    await t.test(
      "K5: a second session saves, then the first saves with the old etag: refused, head unchanged, one new revision",
      async () => {
        const start = WB_SMALL;
        const d = (await create(bob, start, "wb-small")).value;
        const before = await counts();
        const second = (
          await save(alice, d, `${start}# second session\n`, content2)
        ).value;
        const head = await headOf(d.id);
        assert.equal(head.head_revision_id, second.id);
        let refusal;
        await assert.rejects(save(bob, d, `${start}# first session\n`), (e) => {
          refusal = e;
          return e.code === "precondition-failed";
        });
        // The save route's mapping (routes/documents.mjs, mapError: writeError) and the app's
        // public answer: 412 with a message and code only, so the body is {error, code, requestId}.
        assert.deepEqual(publicError(writeError(refusal)), {
          status: 412,
          code: "precondition-failed",
          message: "Precondition failed.",
        });
        assert.deepEqual(await headOf(d.id), head);
        assert.equal((await counts()).revs, before.revs + 1);
      },
    );

    await t.test(
      "K7: edit revoked between prepare and commit is refused as a reader's save is, and no revision is written",
      async () => {
        const d = (await create(bob, board(2, "Revoke"), "Revoke")).value;
        let readerRefusal;
        await assert.rejects(save(rita, d, board(2, "Reader")), (e) => {
          readerRefusal = e.code;
          return typeof e.code === "string";
        });
        const handle = await content.preparedCommands.prepareSave({
          actor: bob,
          documentId: d.id,
          input: {
            expectedRevisionId: d.headRevisionId,
            yaml: board(2, "Revoked"),
            schemaVersion: "1",
            summary: "",
            dependencySelections: [],
          },
          ifMatch: etag(d),
          requestId: randomUUID(),
        });
        const before = await counts();
        // The test seam: an administrator removes Bob's grant after the prepare.
        await client.query(
          "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
          [root.id, bob.objectId],
        );
        await assert.rejects(
          store.transaction((tx) =>
            content.preparedCommands.execute(tx, {
              actor: bob,
              prepared: handle,
            }),
          ),
          (e) => e.code === readerRefusal,
        );
        assert.deepEqual(await counts(), before);
      },
    );
    await t.test(
      "K10: a board's proposal, approval, a proposal on the wrong base, trash, restore and history answer as a diagram's in the same folder",
      async () => {
        // A folder of its own with Root's policy: K7 took Bob's grant on Root away.
        const parity = await folder("Parity");
        const review = createReviewServices(settings),
          deletion = createDeletionServices(settings),
          history = createHistoryServices({
            ...settings,
            contentServices: content,
          });
        const record = (id) =>
          store.read((tx) =>
            tx.readModels.documents.getProjectionRecord({ tenantId, id }),
          );
        const outcome = async (step) => {
          try {
            return { ok: await step() };
          } catch (e) {
            return { code: e.code ?? String(e) };
          }
        };
        const saveHead = async (id, yaml, summary) => {
          const r = await record(id);
          await content.save({
            actor: bob,
            documentId: id,
            input: {
              expectedRevisionId: r.headRevisionId,
              yaml,
              schemaVersion: "1",
              summary,
              reviewBasePublicationId: r.publicationId ?? null,
            },
            ifMatch: etag(r),
            requestId: randomUUID(),
          });
          return record(id);
        };
        const submit = (id, r, expectedPublicationId) =>
          review.submit({
            actor: bob,
            input: {
              targetDocumentId: id,
              submittedDocumentId: id,
              submittedRevisionId: r.headRevisionId,
              expectedPublicationId,
              summary: "Share it.",
            },
            requestId: randomUUID(),
          });
        /** The same steps, by the same people, for one document of `kind` in Parity. */
        async function lifecycle(kind, yaml) {
          const made = (
            await content.create({
              actor: bob,
              input: {
                folderId: parity.id,
                title: `Parity ${kind}`,
                kind,
                yaml,
                schemaVersion: "1",
                dependencySelections: [],
              },
              requestId: randomUUID(),
            })
          ).value;
          let r = await saveHead(made.id, `${yaml}# reviewed\n`, "Ready");
          const proposal = await submit(made.id, r, r.publicationId ?? null);
          const approved = await outcome(async () =>
            review.approve({
              actor: alice,
              proposalId: proposal.id,
              input: {
                expectedPublicationId: r.publicationId ?? null,
                submittedRevisionId: r.headRevisionId,
                comment: "Approved.",
              },
              ifMatch: (
                await review.proposal({ actor: alice, proposalId: proposal.id })
              ).etag,
              idempotencyKey: randomUUID(),
              requestId: randomUUID(),
            }),
          );
          const decided = (
            await review.proposal({ actor: bob, proposalId: proposal.id })
          ).value;
          const published = await record(made.id);
          // Saved again after the approval (its base is that publication), then proposed as if
          // based on no publication: refused before anything is written.
          r = await saveHead(made.id, `${yaml}# after\n`, "After");
          const wrongBase = await outcome(() => submit(made.id, r, null));
          const trashed = await outcome(() =>
            deletion.deleteDocument({
              actor: bob,
              documentId: made.id,
              ifMatch: etag(r),
              requestId: randomUUID(),
            }),
          );
          const inTrash = await deletion.deletedDocument({
            actor: bob,
            documentId: made.id,
          });
          const listed = await deletion.scanDeleted({
            actor: bob,
            filters: { folderId: parity.id },
            limit: 100,
          });
          const restored = await outcome(() =>
            deletion.restoreDeleted({
              actor: bob,
              documentId: made.id,
              input: {},
              ifMatch: inTrash.etag,
              requestId: randomUUID(),
            }),
          );
          const live = await record(made.id);
          const page = await history.scan({
            actor: bob,
            documentId: made.id,
            limit: 50,
          });
          const stored = (
            await client.query(
              "SELECT id FROM revisions WHERE document_id=$1 ORDER BY id",
              [made.id],
            )
          ).rows.map((row) => row.id);
          assert.deepEqual(
            page.items.map((i) => i.id).sort(),
            stored.sort(),
            `${kind}: the history lists every stored revision`,
          );
          return {
            kind: made.kind,
            submitted: proposal.status,
            approved: approved.code ?? "ok",
            decided: decided.status,
            published: typeof published.publicationId === "string",
            wrongBase: wrongBase.code ?? "ok",
            trashed: trashed.code ?? "ok",
            trashKind: inTrash.value.kind,
            trashRestore: inTrash.value.restore,
            listedInTrash: listed.items.some((i) => i.id === made.id),
            restored: restored.code ?? "ok",
            restoredFolder: restored.ok?.value.folderId,
            live: live ? "live" : "missing",
            history: page.items.map((i) => ({
              summary: i.summary,
              restoredFrom: i.restoredFromRevisionId ?? null,
              valid: i.valid,
            })),
            historyExhausted: page.exhausted,
          };
        }
        const diagram = await lifecycle(
          "diagram",
          'diagram: "1"\nnodes:\n  - id: root\nedges: []\n',
        );
        const whiteboard = await lifecycle("whiteboard", WB_SMALL);
        // The diagram's answers are the expected ones; the board's must equal them step by step.
        assert.deepEqual(
          { ...diagram, kind: undefined },
          {
            kind: undefined,
            submitted: "submitted",
            approved: "ok",
            decided: "approved",
            published: true,
            wrongBase: "invalid-input",
            trashed: "ok",
            trashKind: "diagram",
            trashRestore: { allowed: true, reason: "allowed" },
            listedInTrash: true,
            restored: "ok",
            restoredFolder: parity.id,
            live: "live",
            history: diagram.history,
            historyExhausted: true,
          },
        );
        for (const summary of ["Ready", "After"])
          assert.ok(
            diagram.history.some((h) => h.summary === summary),
            summary,
          );
        assert.equal(whiteboard.kind, "whiteboard");
        assert.deepEqual(
          { ...whiteboard, kind: undefined, trashKind: undefined },
          { ...diagram, kind: undefined, trashKind: undefined },
        );
        assert.equal(whiteboard.trashKind, "whiteboard");
        // The one difference by design of the merge table (not reachable in a restricted
        // folder, where no kind merges): a stale suggestion to a Public original is merged for
        // a diagram and refused for a board, exactly as for a story template, the existing kind
        // with neither an approval merge nor a reconcile merge.
        // Owner decision 2026-12-05: a stale whiteboard proposal in Public stays refused.
        assert.equal(proposalMergeMode("diagram"), "yaml");
        assert.deepEqual(
          [proposalMergeMode("whiteboard"), reconcileMerge("whiteboard")],
          [
            proposalMergeMode("story-template"),
            reconcileMerge("story-template"),
          ],
        );
        assert.deepEqual(
          [proposalMergeMode("whiteboard"), reconcileMerge("whiteboard")],
          [null, null],
        );
        // Every board revision this suite wrote (creates, saves, restores, the approval's
        // publication) stores its ever-seen set; no other kind's revision does.
        assert.deepEqual(
          (
            await client.query(
              "SELECT d.kind='whiteboard' AS board,r.whiteboard_ids IS NULL AS unset,count(*)::int AS n FROM revisions r JOIN documents d ON d.id=r.document_id GROUP BY 1,2 ORDER BY 1,2",
            )
          ).rows.map((r) => [r.board, r.unset]),
          [
            [false, true],
            [true, false],
          ],
        );
      },
    );

    await t.test(
      "copy inheritance guard: a copy starts from its source revision's ever-seen IDs, so the copy's save reusing an ID the source chain retired is refused",
      async () => {
        const inherit = await folder("Inherit");
        // The original declares n0, n1 and n2, then deletes n2 (retired in its chain) and is
        // published without it. A draft in between also held an ID of the author's own words.
        const made = (
          await content.create({
            actor: bob,
            input: {
              folderId: inherit.id,
              title: "Inherited original",
              kind: "whiteboard",
              yaml: board(3, "Inherited"),
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        await saveDraft(
          made.id,
          `${board(3, "Inherited")}  - { id: project-heron, type: sticky, box: { x: 0, y: 400, w: 160, h: 160 } }\n`,
        );
        const original = await saveDraft(made.id, board(2, "Inherited"));
        await (
          await propose(original, original, null)
        )();
        const copied = await content.copy({
          actor: bob,
          input: {
            sourcePublicationId: (await record(made.id)).publicationId,
            title: "Inherited copy",
          },
          requestId: randomUUID(),
        });
        const copyId = copied.value.documentId,
          before = await revisionsOf(copyId);
        // The copy's text declares n0 and n1 only, but n2 is retired for it too.
        await assert.rejects(
          saveDraft(copyId, board(3, "Inherited")),
          (e) =>
            e.code === "invalid-content" &&
            (e.storyProblems ?? []).some(
              (p) =>
                p.message.includes('"n2"') &&
                p.message.includes("deleted earlier"),
            ),
        );
        assert.equal(await revisionsOf(copyId), before);
        // The copy's first (and head) revision stores its source's set, n2 included.
        assert.deepEqual(
          (
            await client.query(
              "SELECT r.whiteboard_ids FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
              [copyId],
            )
          ).rows[0].whiteboard_ids,
          ["n0", "n1", "n2", "project-heron"],
        );
        // DG-534: a reader of the copy learns how high the source's numbering went, never the
        // IDs of its drafts.
        const answered = await createHistoryServices({
          ...settings,
          contentServices: content,
        }).revisionWithAuthor({
          actor: bob,
          documentId: copyId,
          revisionId: (await record(copyId)).headRevisionId,
        });
        assert.deepEqual(answered.highestRetiredIds, ["n2"]);
        assert.doesNotMatch(JSON.stringify(answered), /project-heron/);
      },
    );

    await t.test(
      "DG-534: a board whose save brought an object back is proposed and approved as any other",
      async () => {
        const place = await folder("Returned");
        const made = (
          await content.create({
            actor: bob,
            input: {
              folderId: place.id,
              title: "Returned",
              kind: "whiteboard",
              yaml: board(3, "Returned"),
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        const shown = await saveDraft(made.id, board(2, "Returned"));
        await (
          await propose(shown, shown, null)
        )();
        const published = (await record(made.id)).publicationId;
        assert.ok(published);
        const back = await saveDraft(made.id, board(3, "Returned"), published, [
          made.headRevisionId,
        ]);
        await (
          await propose(back, back, published)
        )();
        assert.notEqual((await record(made.id)).publicationId, published);
        assert.equal((await headOf(made.id)).yaml, board(3, "Returned"));
      },
    );

    await t.test(
      "approval guard: a copy rebased onto a publication that retired an ID the copy still uses is refused at approval, and the original's revisions, head and publication stay unchanged",
      async () => {
        const reuse = await folder("Reuse");
        // The original is published first with n0, n1 and n2.
        const made = (
          await content.create({
            actor: bob,
            input: {
              folderId: reuse.id,
              title: "Reused original",
              kind: "whiteboard",
              yaml: board(3, "Reused"),
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        let original = await saveDraft(
          made.id,
          `${board(3, "Reused")}# first\n`,
        );
        await (
          await propose(original, original, null)
        )();
        const first = (await record(made.id)).publicationId;
        assert.ok(first);
        // A copy of that first publication keeps n2 live in its own chain.
        const copied = await content.copy({
          actor: bob,
          input: { sourcePublicationId: first, title: "Reused copy" },
          requestId: randomUUID(),
        });
        // The original then deletes n2 (retired in its chain) and publishes that.
        original = await saveDraft(made.id, board(2, "Reused"), first);
        await (
          await propose(original, original, first)
        )();
        original = await record(made.id);
        assert.ok(original.publicationId && original.publicationId !== first);
        // The copy rebases onto the current publication, still carrying n2. Its own chain never
        // retired n2, so the save is accepted, and the proposal is current (not stale, so the
        // stale refusal of K10 does not apply): only the approval guard stands in the way.
        const copy = await saveDraft(
          copied.value.documentId,
          `${board(3, "Reused")}# rebased\n`,
          original.publicationId,
        );
        const state = async () => {
          const r = await record(original.id);
          return {
            revisions: await revisionsOf(original.id),
            head: r.headRevisionId,
            publication: r.publicationId,
          };
        };
        const before = await state();
        const approve = await propose(original, copy, original.publicationId);
        await assert.rejects(
          approve(),
          (e) =>
            e.code === "invalid-content" &&
            (e.storyProblems ?? []).some(
              (p) =>
                p.message.includes('"n2"') &&
                p.message.includes("deleted earlier"),
            ),
        );
        assert.deepEqual(await state(), before);
      },
    );
    await t.test(
      "approval guard: approving the board's own older revision after a later save deleted one of its objects is approved, as for a diagram",
      async () => {
        const own = await folder("Own");
        // Propose revision N, save N+1 deleting one object, then approve N: N is already in the
        // document's own chain, so publishing it reuses no ID.
        async function approveOlder(kind, full, fewer) {
          const made = (
            await content.create({
              actor: bob,
              input: {
                folderId: own.id,
                title: `Own ${kind}`,
                kind,
                yaml: full,
                schemaVersion: "1",
                dependencySelections: [],
              },
              requestId: randomUUID(),
            })
          ).value;
          const proposed = await saveDraft(made.id, `${full}# proposed\n`);
          const approve = await propose(proposed, proposed, null);
          await saveDraft(made.id, fewer);
          let approved;
          try {
            await approve();
            approved = "ok";
          } catch (e) {
            approved = e.code ?? String(e);
          }
          return {
            approved,
            published:
              (
                await client.query(
                  "SELECT p.revision_id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
                  [made.id],
                )
              ).rows[0]?.revision_id === proposed.headRevisionId,
          };
        }
        const diagram = await approveOlder(
          "diagram",
          'diagram: "1"\nnodes:\n  - id: a\n  - id: b\nedges: []\n',
          'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
        );
        assert.deepEqual(diagram, { approved: "ok", published: true });
        const whiteboard = await approveOlder(
          "whiteboard",
          board(3, "Own"),
          board(2, "Own"),
        );
        assert.deepEqual(whiteboard, diagram);
      },
    );
    await t.test(
      "K8 and K9: a reader finds the board's text and resolves every scope to its stored geometry; an outsider gets not-found on every surface",
      async (sub) => {
        setSearchEngine(() => engine);
        // The seam is process-wide: put the default loader back afterwards.
        sub.after(() =>
          setSearchEngine(() => import("../../.managed/content-engine.mjs")),
        );
        const scoped = await folder("Scopes");
        // wb-small has no layout: append one (and a step showing it) for the layout scope.
        const yaml = WB_SMALL.replace(
          "areas:\n",
          `  - id: l-grid
    type: layout
    layout: grid
    title: Review grid
    box: { x: -200, y: 600, w: 800, h: 400 }
    cells:
      - { id: cell-a, box: { x: 0, y: 0, w: 400, h: 400 }, members: [] }
      - { id: cell-b, box: { x: 400, y: 0, w: 400, h: 400 }, members: [] }
areas:\n`,
        ).concat(
          "  - id: st-4\n    caption: The review grid.\n    view: { layout: l-grid }\n",
        );
        const made = (
          await content.create({
            actor: bob,
            input: {
              folderId: scoped.id,
              title: "Scoped board",
              kind: "whiteboard",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        const draft = await record(made.id);
        await (
          await propose(draft, draft, null)
        )();
        const published = await record(made.id);
        assert.ok(published.publicationId, "Rita reads the publication");
        // The start-up step builds every part row (the ranked search waits for it).
        await backfillSearchText(store);
        const reads = createManagedReadServices({
          store,
          tenantId,
          clock: () => now,
          loadEngine: () => engine,
        });
        const scopes = createWhiteboardScopes({
          store,
          tenantId,
          clock: () => now,
        });
        const find = (who, query, ranked = true) =>
          reads.search({
            actor: who,
            query,
            ...(ranked ? { ranked: true } : {}),
            withoutComments: true,
            position: null,
            limit: 50,
          });
        const hit = async (who, query) =>
          (await find(who, query)).items.find((h) => h.id === made.id);
        const doc = `#m/doc/${made.id}`;

        // Search (positive control for K8): the authored text is indexed and the part link
        // names the scope; a placement's asset is not.
        assert.equal((await find(rita, "Latency budget")).indexed, true);
        for (const [query, link] of [
          ["Latency budget", `${doc}&object=n1`],
          ["Ingest path", `${doc}&object=f-ingest`],
          ["Storage keeps events", `${doc}&step=st-3`],
          ["Event store", `${doc}&object=s-db`],
        ]) {
          const found = await hit(rita, query);
          assert.ok(found, query);
          assert.equal(found.kind, "whiteboard", query);
          assert.ok(
            (found.parts ?? []).some((part) => part.link === link),
            `${query}: ${JSON.stringify(found.parts)}`,
          );
        }
        assert.ok(await hit(rita, "Scoped board"), "by title");
        assert.ok(await hit(bob, "Retention"), "the author finds the head");
        assert.equal(await hit(rita, "doc-7f3a91"), undefined, "no asset ID");

        // K9: each scope resolves, for a reader, to the stored geometry of the publication.
        const resolve = (who, scope) =>
          scopes.resolve({ actor: who, documentId: made.id, scope });
        const box = async (who, scope) => {
          const answer = await resolve(who, scope);
          assert.equal(answer.ok, true, JSON.stringify(answer));
          assert.equal(answer.documentId, made.id);
          return answer;
        };
        const read = await box(rita, { type: "frame", id: "f-ingest" });
        assert.equal(read.source, "publication");
        assert.deepEqual(read.box, { x: -200, y: -100, w: 760, h: 520 });
        assert.equal(
          (await box(bob, { type: "frame", id: "f-ingest" })).source,
          "head",
        );
        assert.deepEqual(
          (await box(rita, { type: "frame", id: "f-store" })).box,
          { x: 640, y: -100, w: 520, h: 520 },
        );
        const layout = await box(rita, { type: "layout", id: "l-grid" });
        assert.deepEqual(layout.box, { x: -200, y: 600, w: 800, h: 400 });
        assert.deepEqual(
          layout.cells.map((cell) => [cell.id, cell.box]),
          [
            ["cell-a", { x: 0, y: 0, w: 400, h: 400 }],
            ["cell-b", { x: 400, y: 0, w: 400, h: 400 }],
          ],
        );
        const step = await box(rita, { type: "step", id: "st-1" });
        assert.deepEqual(step.view, { frame: "f-ingest" });
        assert.deepEqual(step.box, { x: -200, y: -100, w: 760, h: 520 });
        assert.deepEqual((await box(rita, { type: "step", id: "st-3" })).box, {
          x: 700,
          y: 20,
          w: 380,
          h: 160,
        });
        const area = await box(rita, { type: "area", name: "Hot path" });
        assert.deepEqual(
          [area.id, area.box],
          ["a-hot", { x: -200, y: -100, w: 1360, h: 300 }],
        );
        const rect = { x: 10.5, y: -20, w: 300, h: 200 };
        assert.deepEqual((await box(rita, { type: "rect", rect })).box, rect);
        assert.deepEqual((await box(rita, { type: "object", id: "n1" })).box, {
          x: -160,
          y: -40,
          w: 160,
          h: 160,
        });
        assert.deepEqual((await box(rita, { type: "board" })).bounds, {
          x: -200,
          y: -100,
          w: 1360,
          h: 1100,
        });
        for (const [scope, ref] of [
          [{ type: "frame", id: "f-gone" }, "f-gone"],
          [{ type: "layout", id: "f-ingest" }, "f-ingest"],
          [{ type: "step", id: "st-9" }, "st-9"],
          [{ type: "area", name: "Cold path" }, "Cold path"],
        ]) {
          const answer = await resolve(rita, scope);
          assert.deepEqual(
            {
              ok: answer.ok,
              code: answer.code,
              scope: answer.scope,
              ref: answer.ref,
            },
            { ok: false, code: "target-missing", scope: scope.type, ref },
          );
          assert.equal(answer.box, undefined);
        }

        // K8: Oscar holds no grant on the folder. Every surface answers not-found, and the
        // refusal carries nothing of the board: no title, no text, no geometry.
        const secrets = [
          "Scoped board",
          "Ingest review",
          "Latency",
          "f-ingest",
          "760",
          "-200",
        ];
        const refusedBare = (e) => {
          assert.equal(e.code, "not-found", String(e));
          const shown = JSON.stringify({
            ...e,
            message: e.message,
            public: publicError(e),
          });
          for (const secret of secrets)
            assert.equal(
              shown.includes(secret),
              false,
              `${secret} in ${shown}`,
            );
          return true;
        };
        // Read by ID.
        await assert.rejects(
          reads.authoringDocument({ actor: oscar, documentId: made.id }),
          refusedBare,
        );
        // Search its sticky text (and its title): no hit, on the ranked and the old path.
        for (const query of ["Latency budget", "Scoped board", "Hot path"])
          for (const ranked of [true, false]) {
            const page = await find(oscar, query, ranked);
            assert.equal(
              page.items.some((h) => h.id === made.id),
              false,
              `${query} ranked=${ranked}`,
            );
            const shown = JSON.stringify(page);
            for (const secret of secrets.slice(0, 3))
              assert.equal(shown.includes(secret), false, secret);
          }
        // List the folder.
        await assert.rejects(
          reads.folder({ actor: oscar, folderId: scoped.id }),
          refusedBare,
        );
        await assert.rejects(
          reads.scan({
            actor: oscar,
            collection: "documents",
            filters: { folderId: scoped.id },
            position: null,
            limit: 50,
          }),
          refusedBare,
        );
        // Resolve each scope link, the missing one included (no target-missing leak).
        for (const scope of [
          { type: "board" },
          { type: "frame", id: "f-ingest" },
          { type: "object", id: "n1" },
          { type: "layout", id: "l-grid" },
          { type: "step", id: "st-1" },
          { type: "area", name: "Hot path" },
          { type: "rect", rect },
          { type: "frame", id: "f-gone" },
        ])
          await assert.rejects(resolve(oscar, scope), refusedBare);
        // An unknown document answers the same.
        await assert.rejects(
          scopes.resolve({
            actor: oscar,
            documentId: randomUUID(),
            scope: { type: "board" },
          }),
          (e) => e.code === "not-found",
        );
      },
    );
    await t.test(
      "DG-542 C9 to C12: a whiteboard export pins the version its person reads, records it after the draw, serves its link only while that version is still theirs, and refuses an outsider or a grant lost mid-draw with nothing written",
      async () => {
        const shelf = await folder("Exports");
        const made = (
          await content.create({
            actor: bob,
            input: {
              folderId: shelf.id,
              title: "Export board",
              kind: "whiteboard",
              yaml: WB_SMALL,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        await (
          await propose(await record(made.id), await record(made.id), null)
        )();
        const published = await record(made.id);
        assert.ok(published.publicationId, "Rita reads the publication");
        // Bob's head moves past the publication: he reads (and exports) the head.
        const head = await saveDraft(
          made.id,
          `${WB_SMALL}# head\n`,
          published.publicationId,
        );
        assert.notEqual(head.headRevisionId, published.headRevisionId);

        const readServices = createManagedReadServices({
          store,
          tenantId,
          clock: () => now,
          loadEngine: () => engine,
        });
        const history = createHistoryServices({
          ...settings,
          contentServices: content,
        });
        const logged = [];
        const jobs = [];
        // The seam C11 uses: runs while the page is being drawn.
        let duringDraw = async () => {};
        const service = createWhiteboardExports({
          exports: {
            configured: true,
            async whiteboard(job) {
              jobs.push(job);
              await duringDraw();
              if (job.kind === "pdf")
                return {
                  pdf: Buffer.from("%PDF-1.7"),
                  pageCount: job.pageUrl.split("pdf=")[1].split(",").length,
                };
              const [width, height] = job.pageUrl
                .split("size=")[1]
                .split("x")
                .map(Number);
              return { png: Buffer.from("PNG"), width, height };
            },
          },
          scopes: createWhiteboardScopes({
            store,
            tenantId,
            clock: () => now,
          }),
          records: createExportRecords(settings),
          reads: {
            getDocument: async ({ actor, documentId }) => ({
              value: await readServices.authoringDocument({
                actor,
                documentId,
              }),
            }),
            getRevision: ({ actor, documentId, revisionId }) =>
              history.revisionWithAuthor({ actor, documentId, revisionId }),
          },
          proposals: {
            getPublishedDocument: ({ actor, documentId }) =>
              readServices.publishedDocument({ actor, documentId }),
          },
          keys: parseCursorKeyring(
            `k1:${Buffer.alloc(32, 7).toString("base64url")}`,
          ),
          tenantId,
          origin: "https://atlas.test",
          logger: (entry) => logged.push(entry),
          clock: () => now,
        });
        const exportRows = async () =>
          (
            await client.query(
              "SELECT subject_id,format,source_kind,parts_view,revision_id,publication_id FROM exports WHERE document_id=$1 AND format IS NOT NULL ORDER BY created_at",
              [made.id],
            )
          ).rows;
        const auditRows = async () =>
          (
            await client.query(
              "SELECT count(*)::int AS n FROM audit WHERE action='export.record' AND details->>'documentId'=$1::text",
              [made.id],
            )
          ).rows[0].n;
        const tokenOf = (url) => new URL(url).searchParams.get("token");
        const serve = (actor, url) =>
          service.serve({ actor, documentId: made.id, token: tokenOf(url) });
        // A link refusal is the route's 404; the export's own read refuses as the store does.
        const notFound = (e) => e.code === "not-found" && e.status === 404;
        const unreadable = (e) => e.code === "not-found";

        // C9: Bob's PNG pins his head revision; Rita's PDF pins the publication. Each is recorded
        // after its draw, with one export.record audit row.
        const png = await service.link({
          actor: bob,
          documentId: made.id,
          format: "png",
          theme: "light",
          scope: { type: "frame", id: "f-ingest" },
          scale: 2,
          requestId: randomUUID(),
        });
        assert.equal(png.revisionId, head.headRevisionId);
        assert.equal(png.publicationId, null);
        assert.match(
          jobs[0].pageUrl,
          new RegExp(`revision=${head.headRevisionId}`),
        );
        const pdf = await service.link({
          actor: rita,
          documentId: made.id,
          format: "pdf",
          theme: "dark",
          pages: [{ step: "st-1" }, { frame: "f-ingest" }],
          requestId: randomUUID(),
        });
        assert.equal(pdf.publicationId, published.publicationId);
        assert.equal(pdf.pageCount, 2);
        assert.match(jobs[1].pageUrl, /&pdf=s\d+,f\d+$/);
        assert.deepEqual(await exportRows(), [
          {
            subject_id: bob.id,
            format: "png",
            source_kind: "revision",
            parts_view: "pinned",
            revision_id: head.headRevisionId,
            publication_id: null,
          },
          {
            subject_id: rita.id,
            format: "pdf",
            source_kind: "publication",
            parts_view: "approved",
            revision_id: published.headRevisionId,
            publication_id: published.publicationId,
          },
        ]);
        assert.equal(await auditRows(), 2);

        // C10: each link serves its own person only, and an outsider gets the same not-found.
        assert.equal(String((await serve(bob, png.url)).file), "PNG");
        assert.equal(String((await serve(rita, pdf.url)).file), "%PDF-1.7");
        await assert.rejects(serve(bob, pdf.url), notFound);
        await assert.rejects(serve(oscar, pdf.url), notFound);
        // A second publication replaces the one Rita's PDF was drawn from: her link closes.
        const next = await saveDraft(
          made.id,
          `${WB_SMALL}# second\n`,
          published.publicationId,
        );
        await (
          await propose(next, next, published.publicationId)
        )();
        assert.notEqual(
          (await record(made.id)).publicationId,
          published.publicationId,
        );
        logged.length = 0;
        await assert.rejects(serve(rita, pdf.url), notFound);
        assert.deepEqual(
          logged.map((entry) => entry.reason),
          ["other-publication"],
        );

        // C12: an outsider's export is not-found before any job or record.
        const jobsBefore = jobs.length;
        await assert.rejects(
          service.link({
            actor: oscar,
            documentId: made.id,
            format: "png",
            theme: "light",
            scope: { type: "board" },
            scale: 1,
            requestId: randomUUID(),
          }),
          unreadable,
        );
        assert.equal(jobs.length, jobsBefore);

        // C11: Rita's grant is removed while her page is drawn. The record's transaction decides
        // again: export-access-changed, and no record, audit row or link.
        duringDraw = () =>
          client.query(
            "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
            [shelf.id, rita.objectId],
          );
        await assert.rejects(
          service.link({
            actor: rita,
            documentId: made.id,
            format: "pdf",
            theme: "light",
            pages: [{ frame: "f-ingest" }],
            requestId: randomUUID(),
          }),
          (e) => e.code === "export-access-changed",
        );
        assert.equal(jobs.length, jobsBefore + 1, "the page was drawn");
        assert.equal((await exportRows()).length, 2);
        assert.equal(await auditRows(), 2);

        // DG-591: the same through the whiteboard tool. Its verbs are reads, so the call's reads
        // share one transaction (call-scope.mjs): it is over while the page is being drawn, and
        // the record is still written.
        const protocol = createMcpProtocol({
          tools: createManagedTools({
            reads: {},
            writes: {},
            whiteboardExports: service,
          }),
        });
        const assistant = async (args) => {
          const response = await protocol.request(
            {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "whiteboard", arguments: args },
            },
            {
              actor: bob,
              bodyBytes: 1024,
              requestId: randomUUID(),
              logger: () => {},
            },
          );
          assert.ok(response.result, JSON.stringify(response));
          const [{ text }] = response.result.content;
          assert.notEqual(response.result.isError, true, text);
          return JSON.parse(text);
        };
        const openDuringDraw = [];
        duringDraw = async () => {
          await new Promise((resolve) =>
            setTimeout(resolve, SHARED_READ_IDLE_MS + 1000),
          );
          const { rows } = await client.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' AND xact_start IS NOT NULL",
          );
          openDuringDraw.push(rows[0].n);
        };
        const drawn = await assistant({
          verb: "render",
          documentId: made.id,
          scope: { type: "frame", id: "f-ingest" },
        });
        const paged = await assistant({
          verb: "export",
          documentId: made.id,
          pages: [{ frame: "f-ingest" }, { step: "st-1" }],
        });
        assert.deepEqual(openDuringDraw, [0, 0]);
        assert.equal(paged.pageCount, 2);
        assert.equal(String((await serve(bob, drawn.url)).file), "PNG");
        assert.equal(String((await serve(bob, paged.url)).file), "%PDF-1.7");
        const { rows: toolRecords } = await client.query(
          "SELECT id,subject_id,format FROM exports WHERE id=ANY($1::uuid[]) ORDER BY format",
          [[drawn.recordId, paged.recordId]],
        );
        assert.deepEqual(toolRecords, [
          { id: paged.recordId, subject_id: bob.id, format: "pdf" },
          { id: drawn.recordId, subject_id: bob.id, format: "png" },
        ]);
        assert.equal((await exportRows()).length, 4);
        assert.equal(await auditRows(), 4);
      },
    );
  } finally {
    await store?.close?.();
    await store2?.close?.();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
