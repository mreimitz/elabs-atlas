import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * A document's references on PostgreSQL (DG-137 step 3): the server derives
 * one pin per distinct ws/ reference on every create and save. A published
 * diagram is pinned through its publication, the saver's own unpublished
 * diagram at its head, another document as a `doc` pin; unknown and
 * unreadable targets are the same ref-missing; wrong directive kinds,
 * self references, client-named pins and private drafts in shared documents
 * are refused; fragment mismatches are warnings; past 99 targets one is
 * out-of-range; a restore and an import (each history revision included)
 * derive pins the same way; a save keeps the parent pin of a trashed target; the
 * exact-source trigger checks a `doc` pin's hash and kind.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const rejectsWith = async (promise, codes) => {
  let caught;
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    caught = error;
    return true;
  });
  return caught;
};
/**
 * A whole diagnostic without only its range: every other field must read the same for every
 * unreadable target (a target at the same place in the text compares whole, range included).
 */
const plain = (diagnostic) =>
  Object.fromEntries(Object.entries(diagnostic).filter(([k]) => k !== "range"));
/**
 * DG-331: a refusal as `referenceRefusal` writes it: the use (directive index, name and the
 * reference as written), the message, and the `find` kind that lists what the use may name.
 */
const said = (index, name, reference, message, kind) =>
  `Directive ${index} (::${name} ref=${JSON.stringify(reference)}): ${message} To find one you may use, use find with kind=${kind}.`;
/** A diagnostic with the author-written target id and directive index masked (DG-331). */
const masked = (diagnostic, id) => ({
  ...plain(diagnostic),
  message: diagnostic.message
    .replaceAll(id, "<id>")
    .replace(/^Directive \d+ /, "Directive <n> "),
});
const enc = (text) => new Uint8Array(Buffer.from(text, "utf8"));

test("a document's references on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_refs_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await t.test("a fresh database includes schema version 25", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      FRESH_MIGRATION,
    );
    // Later migrations (DG-138's 026, DG-143's 027, DG-139's 028) build on 025.
    assert.ok(FRESH_MIGRATION.version >= 25);
  });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  assert.equal(
    (await db.query("SELECT max(version)::int AS v FROM schema_migrations"))
      .rows[0].v,
    FRESH_MIGRATION.version,
  );

  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    erin = await employee("Erin", [adminGroup]);
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const review = createReviewServices({ ...settings, administratorEvidence });

  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const personalOf = async (actor) =>
    Object.fromEntries(
      Object.entries(
        (await personalFolders(folders, { actor, requestId: randomUUID() }))
          .children,
      ).map(([slot, f]) => [slot, f.id]),
    );
  const alicePersonal = await personalOf(alice),
    bobPersonal = await personalOf(bob);
  /** A top-level restricted folder Alice owns, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [alice.id],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [[alice, "folder-owner"], ...people])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  const team = await folder("Team", [[bob, "contributor"]]),
    secret = await folder("Secret", []);

  const row = async (id) =>
    (
      await db.query(
        "SELECT kind,folder_id,visibility,head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const revisionRow = async (id) =>
    (
      await db.query(
        "SELECT valid,diagnostics,content_hash FROM revisions WHERE id=$1",
        [id],
      )
    ).rows[0];
  /** DG-317: a revision's stored text, the one its diagnostics are positioned in. */
  const storedText = async (id) =>
    (
      await db.query(
        "SELECT convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [id],
      )
    ).rows[0].text;
  /** DG-317: `stored` is `sent` with one generated `{#s-…}` id added to each heading. */
  const assertStoredOf = (stored, sent) => {
    const ids = [
      ...stored.matchAll(/^#{1,6} .* \{#(s-[a-z0-9]{3,8})\}$/gm),
    ].map((m) => m[1]);
    assert.equal(ids.length, sent.match(/^#{1,6} /gm).length, stored);
    assert.equal(
      ids.reduce((out, id) => out.replace(` {#${id}}`, ""), stored),
      sent,
    );
  };
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const create = (actor, folderId, title, kind, yaml, extra = {}) =>
    content.create({
      actor,
      input: {
        folderId,
        title,
        kind,
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
        ...extra,
      },
      requestId: randomUUID(),
    });
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const save = async (actor, id, yaml, extra = {}) =>
    content.save({
      actor,
      documentId: id,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Save",
        ...extra,
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  /** A folder proposal of `documentId`'s head into Public/Diagrams, approved by Erin. */
  async function publish(actor, documentId, summary) {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await review.submit({
      actor,
      input: {
        targetFolderId: pub["public-assets"],
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary,
      },
      requestId: randomUUID(),
    });
    const current = await review.proposal({
      actor: erin,
      proposalId: proposal.id,
    });
    await review.approve({
      actor: erin,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: current.etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (
      await db.query(
        "SELECT id,document_id,revision_document_id,revision_id FROM publications WHERE proposal_id=$1",
        [proposal.id],
      )
    ).rows[0];
  }
  const diagramText = (title, story = "") =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n${story}`;
  const steps =
    "story:\n  steps:\n    - id: st-abc\n      title: One\n      targets: [a]\n    - title: Two\n      targets: [b]\n";

  // Fixtures: a published diagram, Alice's own diagram in Team (one step id-less), a diagram
  // in a folder only Alice reads, and a second document with a heading id.
  const source = (
    await create(
      alice,
      alicePersonal["personal-diagrams"],
      "Published",
      "diagram",
      diagramText("Published"),
    )
  ).value;
  const published = await publish(alice, source.id, "Share the diagram.");
  assert.ok(published);
  const own = (
    await create(alice, team.id, "Own", "diagram", diagramText("Own", steps))
  ).value;
  const hidden = (
    await create(alice, secret.id, "Hidden", "diagram", diagramText("Hidden"))
  ).value;
  const guide = (
    await create(alice, team.id, "Guide", "doc", "# Guide {#s-one}\n\nBody.\n")
  ).value;

  let overview;
  await t.test(
    "published, own and document targets get publication, head and doc pins",
    async () => {
      const text = [
        "# Overview",
        "",
        `::diagram{ref=ws/${published.document_id}}`,
        "",
        `::story{ref=ws/${own.id} step=st-abc}`,
        "",
        `::element{ref=ws/${own.id} node=a}`,
        "",
        `::include{ref=ws/${guide.id} section=s-one}`,
        "",
        "::catalog{ref=catalog/aws/s3}",
        "",
      ].join("\n");
      overview = (await create(alice, team.id, "Overview", "doc", text)).value;
      const head = (await row(overview.id)).head_revision_id;
      const rev = await revisionRow(head);
      assert.equal(rev.valid, true);
      assert.deepEqual(
        rev.diagnostics.filter((d) => d.stage === "dependency"),
        [],
      );
      const hashOf = async (id) => (await revisionRow(id)).content_hash;
      assert.deepEqual(
        await pinsOf(head),
        [
          {
            reference: `ws/${published.document_id}`,
            kind: "diagram",
            document_id: published.revision_document_id,
            dependency_revision_id: published.revision_id,
            content_hash: await hashOf(published.revision_id),
            hash_meaning: "yaml-bytes",
            source_publication_id: published.id,
            source_target_document_id: published.document_id,
          },
          {
            reference: `ws/${own.id}`,
            kind: "diagram",
            document_id: own.id,
            dependency_revision_id: own.headRevisionId,
            content_hash: await hashOf(own.headRevisionId),
            hash_meaning: "yaml-bytes",
            source_publication_id: null,
            source_target_document_id: null,
          },
          {
            reference: `ws/${guide.id}`,
            kind: "doc",
            document_id: guide.id,
            dependency_revision_id: guide.headRevisionId,
            content_hash: await hashOf(guide.headRevisionId),
            hash_meaning: "yaml-bytes",
            source_publication_id: null,
            source_target_document_id: null,
          },
        ].sort((x, y) => (x.reference < y.reference ? -1 : 1)),
      );
      // A save derives them again: the own diagram's new head is pinned.
      await save(alice, own.id, diagramText("Own v2", steps));
      await save(alice, overview.id, `${text}\nMore.\n`);
      const again = await pinsOf((await row(overview.id)).head_revision_id);
      assert.equal(
        again.find((p) => p.reference === `ws/${own.id}`)
          .dependency_revision_id,
        (await row(own.id)).head_revision_id,
      );
      assert.equal(again.length, 3);
    },
  );

  await t.test(
    "client-named pins and linked assets stay invalid-input",
    async () => {
      const selection = {
        kind: "diagram",
        reference: `ws/${own.id}`,
        source: {
          type: "revision",
          documentId: own.id,
          revisionId: (await row(own.id)).head_revision_id,
        },
      };
      const before = (
        await db.query("SELECT count(*)::int AS n FROM revisions")
      ).rows[0].n;
      await rejectsWith(
        create(alice, team.id, "Deps", "doc", "# x\n", {
          dependencySelections: [selection],
        }),
        ["invalid-input"],
      );
      for (const extra of [
        { dependencySelections: [selection] },
        { addedDependencySelections: [selection] },
        { assetIds: [randomUUID()] },
      ])
        await rejectsWith(save(alice, overview.id, "# x\n", extra), [
          "invalid-input",
        ]);
      assert.equal(
        (await db.query("SELECT count(*)::int AS n FROM revisions")).rows[0].n,
        before,
      );
    },
  );

  await t.test(
    "DG-146: a part include of a document without that part is a ref-missing warning",
    async () => {
      const bundle = (
        await create(
          alice,
          team.id,
          "Bundle",
          "doc",
          [
            "---",
            "kind: research",
            "type: Research Topic",
            "title: Bundle",
            "description: One line",
            "tags: [okf]",
            "status: active",
            "---",
            "# Topic",
            "",
            '::part{path="notes/a"}',
            "---",
            "type: Research Note",
            "title: A",
            "description: One note.",
            "tags: [a]",
            "status: draft",
            "---",
            "# A",
            "",
            "A text.",
            "",
            "# Citations",
            "",
          ].join("\n"),
        )
      ).value;
      const text = [
        `::include{ref=ws/${bundle.id} part=notes/gone}`,
        "",
        `::include{ref=ws/${bundle.id} part=notes/a}`,
        "",
        `::include{ref=ws/${guide.id} part=notes/a}`,
        "",
      ].join("\n");
      const warned = (await create(alice, team.id, "Parts", "doc", text)).value;
      const rev = await revisionRow((await row(warned.id)).head_revision_id);
      assert.equal(rev.valid, true);
      const warnings = rev.diagnostics.filter((d) => d.stage === "dependency");
      // The missing part and the document that is no bundle warn; the existing part does not.
      assert.deepEqual(
        warnings.map((d) => [d.severity, d.code, d.message]),
        [
          ["warning", "ref-missing", REFERENCE_MESSAGES.partMissing],
          ["warning", "ref-missing", REFERENCE_MESSAGES.partMissing],
        ],
      );
      assert.deepEqual(
        warnings.map((d) => [d.range[0], text.slice(d.range[0], d.range[1])]),
        [
          [text.indexOf("notes/gone"), "notes/gone"],
          [text.lastIndexOf("notes/a"), "notes/a"],
        ],
      );
    },
  );

  await t.test(
    "DG-146: outside a research document a ::part line saves with its one warning, and a diagram after it is pinned",
    async () => {
      const diagram = `::diagram{ref=ws/${own.id}}`;
      const variants = [
        `::part{path="notes/a"}\nText.\n\n${diagram}\n`,
        `::part{path="chapter1"}\n---\n${diagram}\n---\nAfter.\n`,
        `::part{path="notes/a"}\n---\n${diagram}\ntitle: x\n`,
        `- ::part{path="notes/a"}\n\n${diagram}\n`,
        `> ::part{path="notes/a"}\n\n${diagram}\n`,
      ];
      const doc = (
        await create(alice, team.id, "Not a bundle", "doc", "# Notes\n")
      ).value;
      assert.equal((await row(doc.id)).visibility, "shared");
      for (const front of [
        "",
        "---\nkind: solution-design\ntitle: A\ncustomer: B\naudience: customer\n---\n",
      ])
        for (const body of variants) {
          const text = `${front}# Notes\n\n${body}`;
          // A shared save: refused with invalid-content if any error were found.
          await save(alice, doc.id, text);
          const head = (await row(doc.id)).head_revision_id;
          const rev = await revisionRow(head);
          assert.equal(rev.valid, true, text);
          assert.deepEqual(
            rev.diagnostics.map((d) => [d.stage, d.code, d.severity]),
            [["dialect", "wrong-type", "warning"]],
            text,
          );
          assert.match(
            (await storedText(head)).slice(...rev.diagnostics[0].range),
            /^::part/,
          );
          assert.deepEqual(
            (await pinsOf(head)).map((p) => [p.reference, p.document_id]),
            [[`ws/${own.id}`, own.id]],
            text,
          );
        }
    },
  );

  await t.test(
    "fragment mismatches are warnings, with the id-less step fix-it",
    async () => {
      const text = [
        `::story{ref=ws/${own.id} step=st-zzz}`,
        "",
        `::element{ref=ws/${own.id} node=zz}`,
        "",
        `::element{ref=ws/${own.id} node=a.inner}`,
        "",
        `::include{ref=ws/${guide.id} section=s-two}`,
        "",
      ].join("\n");
      const warned = (await create(alice, team.id, "Warned", "doc", text))
        .value;
      const head = (await row(warned.id)).head_revision_id;
      const rev = await revisionRow(head);
      assert.equal(rev.valid, true);
      const warnings = rev.diagnostics.filter((d) => d.stage === "dependency");
      assert.deepEqual(
        warnings.map((d) => [d.severity, d.code, d.message]),
        [
          ["warning", "ref-missing", REFERENCE_MESSAGES.stepIdless],
          ["warning", "ref-missing", REFERENCE_MESSAGES.nodeMissing],
          ["warning", "ref-missing", REFERENCE_MESSAGES.nodeNotQualified],
          ["warning", "ref-missing", REFERENCE_MESSAGES.sectionMissing],
        ],
      );
      // Each warning points at the fragment value in the saved text.
      assert.deepEqual(
        warnings.map((d) => text.slice(d.range[0], d.range[1])),
        ["st-zzz", "zz", "a.inner", "s-two"],
      );
      assert.deepEqual(
        (await pinsOf(head)).map((p) => [p.reference, p.kind]),
        [
          [`ws/${own.id}`, "diagram"],
          [`ws/${guide.id}`, "doc"],
        ].sort(),
      );
    },
  );

  // Bob's own private document: a private copy of a published document.
  const base = (
    await create(
      alice,
      alicePersonal["personal-diagrams"],
      "Base",
      "doc",
      "# Base\n",
    )
  ).value;
  const basePublication = await publish(alice, base.id, "Share the base.");
  const copied = await content.copy({
    actor: bob,
    input: {
      sourcePublicationId: basePublication.id,
      destinationFolderId: bobPersonal["personal-diagrams"],
    },
    destinationFolderId: bobPersonal["personal-diagrams"],
    requestId: randomUUID(),
  });
  const draft = copied.value.documentId;
  assert.equal((await row(draft)).visibility, "private");

  await t.test(
    "a private document keeps the pins that resolved; unknown and unreadable read the same",
    async () => {
      const unknown = randomUUID();
      const text = [
        `::diagram{ref=ws/${unknown}}`,
        "",
        `::diagram{ref=ws/${hidden.id}}`,
        "",
        `::diagram{ref=ws/${guide.id}}`,
        "",
        `::include{ref=ws/${draft}}`,
        "",
        `::diagram{ref=ws/${own.id}}`,
        "",
      ].join("\n");
      await save(bob, draft, text);
      const head = (await row(draft)).head_revision_id;
      const rev = await revisionRow(head);
      assert.equal(rev.valid, false);
      const errors = rev.diagnostics.filter((d) => d.stage === "dependency");
      assert.deepEqual(
        errors.map((d) => [d.code, text.slice(d.range[0], d.range[1])]),
        [
          ["ref-missing", `::diagram{ref=ws/${unknown}}`],
          ["ref-missing", `::diagram{ref=ws/${hidden.id}}`],
          ["ref-invalid", `::diagram{ref=ws/${guide.id}}`],
          ["ref-cycle", `::include{ref=ws/${draft}}`],
        ],
      );
      // Unknown and unreadable: byte-identical apart from where they stand and the reference
      // as the author wrote it (DG-331: the message names the directive and its reference).
      assert.deepEqual(
        masked(errors[0], unknown),
        masked(errors[1], hidden.id),
      );
      assert.equal(
        errors[0].message,
        said(
          0,
          "diagram",
          `ws/${unknown}`,
          REFERENCE_MESSAGES.missing,
          "diagram",
        ),
      );
      assert.equal(
        errors[1].message,
        said(
          1,
          "diagram",
          `ws/${hidden.id}`,
          REFERENCE_MESSAGES.missing,
          "diagram",
        ),
      );
      assert.equal(
        errors[2].message,
        said(
          2,
          "diagram",
          `ws/${guide.id}`,
          REFERENCE_MESSAGES.wrongKind.diagram,
          "diagram",
        ),
      );
      assert.equal(errors[3].message, REFERENCE_MESSAGES.self);
      assert.deepEqual(
        (await pinsOf(head)).map((p) => [p.reference, p.kind]),
        [[`ws/${own.id}`, "diagram"]],
      );
    },
  );

  await t.test(
    "a shared document referencing a private draft is refused with the diagnostic",
    async () => {
      const text = `# Notes\n\n::include{ref=ws/${draft}}\n`;
      const refused = await rejectsWith(
        create(bob, team.id, "Notes", "doc", text),
        ["invalid-content"],
      );
      assert.deepEqual(
        refused.diagnostics.map((d) => [
          d.code,
          d.message,
          text.slice(d.range[0], d.range[1]),
        ]),
        [
          [
            "ref-invalid",
            said(
              0,
              "include",
              `ws/${draft}`,
              REFERENCE_MESSAGES.publishFirst,
              "include",
            ),
            `::include{ref=ws/${draft}}`,
          ],
        ],
      );
      // The same document is shared in Bob's Personal/Diagrams too.
      await rejectsWith(
        create(bob, bobPersonal["personal-diagrams"], "Notes", "doc", text),
        ["invalid-content"],
      );
    },
  );

  // A co-author keeping a parent pin they cannot read is DG-137 step 4's suite: until then the
  // policy walks a document's pins as a closure, so Bob cannot load such a document at all.

  /** Another private copy of the published base: an unpublished private draft of Bob's. */
  const privateCopy = async () =>
    (
      await content.copy({
        actor: bob,
        input: {
          sourcePublicationId: basePublication.id,
          destinationFolderId: bobPersonal["personal-diagrams"],
        },
        destinationFolderId: bobPersonal["personal-diagrams"],
        requestId: randomUUID(),
      })
    ).value.documentId;
  const dependencyErrors = (diagnostics) =>
    diagnostics.filter((d) => d.stage === "dependency");
  /** Bob saves `text` into his private draft `id`: the stored head's diagnostics and pins. */
  const draftSave = async (id, text) => {
    await save(bob, id, text);
    const head = (await row(id)).head_revision_id;
    return {
      head,
      errors: dependencyErrors((await revisionRow(head)).diagnostics),
      pins: await pinsOf(head),
      text: await storedText(head),
    };
  };
  const one = (id) => `# Ref\n\n::diagram{ref=ws/${id}}\n`;

  await t.test(
    "trashed, unknown and unreadable targets give whole identical diagnostics but for the reference",
    async () => {
      const deletion = createDeletionServices({
        ...settings,
        administratorEvidence,
      });
      const doomed = (
        await create(alice, team.id, "Doomed", "diagram", diagramText("Doomed"))
      ).value;
      const mine = await privateCopy();
      // Bob reads it before the trash: it is pinned. A save without it drops that pin, so no
      // parent pin is kept below.
      const before = await draftSave(mine, one(doomed.id));
      assert.deepEqual(before.errors, []);
      assert.deepEqual(
        before.pins.map((p) => p.document_id),
        [doomed.id],
      );
      await draftSave(mine, "# Between\n");
      await deletion.deleteDocument({
        actor: alice,
        documentId: doomed.id,
        ifMatch: await etagOf(doomed.id),
        requestId: randomUUID(),
      });
      const stored = [],
        storedTexts = [],
        refused = [];
      const ids = [doomed.id, randomUUID(), hidden.id];
      for (const id of ids) {
        const saved = await draftSave(mine, one(id));
        assert.deepEqual(saved.pins, []);
        stored.push(saved.errors);
        storedTexts.push(saved.text);
        const error = await rejectsWith(
          create(bob, team.id, "Ref", "doc", one(id)),
          ["invalid-content"],
        );
        refused.push(dependencyErrors(error.diagnostics));
      }
      // Every target stands at the same place: whole objects, range included, once the
      // reference the author wrote is masked (DG-331: the message quotes it). Doomed was never
      // published, so its Trash stays unsaid (managed-document-resolution: a published one).
      const same = (list, i) =>
        JSON.stringify(list[i]).replaceAll(ids[i], "<id>");
      for (const list of [stored, refused]) {
        assert.equal(list[0].length, 1);
        assert.equal(same(list, 1), same(list, 0));
        assert.equal(same(list, 2), same(list, 0));
      }
      const [d] = stored[0];
      assert.equal(d.code, "ref-missing");
      assert.equal(
        d.message,
        said(
          0,
          "diagram",
          `ws/${doomed.id}`,
          REFERENCE_MESSAGES.missing,
          "diagram",
        ),
      );
      // DG-317: a stored revision's range is in its stored text (with the heading id the
      // server added), a refused write's in the text the caller sent.
      assertStoredOf(storedTexts[0], one(doomed.id));
      assert.equal(
        storedTexts[0].slice(d.range[0], d.range[1]),
        `::diagram{ref=ws/${doomed.id}}`,
      );
      const [r] = refused[0];
      assert.equal(
        one(doomed.id).slice(r.range[0], r.range[1]),
        `::diagram{ref=ws/${doomed.id}}`,
      );
    },
  );

  await t.test(
    "a refused save of an id-less heading positions its diagnostic in the text the caller sent",
    async () => {
      // DG-408: a shared document whose text has no heading; the save sends an id-less one
      // and an unknown target, so the server checks a text with an id the caller never sent.
      const doc = (
        await create(alice, team.id, "Refused save", "doc", "Body only.\n")
      ).value;
      assert.equal(await storedText(doc.headRevisionId), "Body only.\n");
      const unknown = randomUUID(),
        sent = `# Refused\n\n::diagram{ref=ws/${unknown}}\n`;
      const before = await row(doc.id);
      const error = await rejectsWith(save(alice, doc.id, sent), [
        "invalid-content",
      ]);
      const [d, ...rest] = dependencyErrors(error.diagnostics);
      assert.deepEqual(rest, []);
      assert.equal(d.code, "ref-missing");
      assert.equal(
        sent.slice(d.range[0], d.range[1]),
        `::diagram{ref=ws/${unknown}}`,
      );
      assert.deepEqual(await row(doc.id), before);
    },
  );

  await t.test(
    "the private-draft rule on save: refused for a shared document, allowed in a private one",
    async () => {
      const target = await privateCopy(),
        mine = await privateCopy();
      const text = `# Notes\n\n::include{ref=ws/${target}}\n`;
      const guideHead = (await row(guide.id)).head_revision_id;
      const refused = await rejectsWith(save(bob, guide.id, text), [
        "invalid-content",
      ]);
      assert.deepEqual(
        dependencyErrors(refused.diagnostics).map((d) => [
          d.code,
          d.message,
          text.slice(d.range[0], d.range[1]),
        ]),
        [
          [
            "ref-invalid",
            said(
              0,
              "include",
              `ws/${target}`,
              REFERENCE_MESSAGES.publishFirst,
              "include",
            ),
            `::include{ref=ws/${target}}`,
          ],
        ],
      );
      assert.equal((await row(guide.id)).head_revision_id, guideHead);
      const saved = await draftSave(mine, text);
      assert.equal((await revisionRow(saved.head)).valid, true);
      assert.deepEqual(saved.errors, []);
      assert.deepEqual(
        saved.pins.map((p) => [
          p.reference,
          p.kind,
          p.dependency_revision_id,
          p.source_publication_id,
        ]),
        [[`ws/${target}`, "doc", (await row(target)).head_revision_id, null]],
      );
    },
  );

  await t.test(
    "DG-331: a ::catalog line naming no entry of the saver's catalog saves with a warning at its ref",
    async () => {
      const asked = [];
      const catalogContent = createContentServices({
        ...settings,
        administratorEvidence,
        contentCompatibility: createContentCompatibility(),
        catalogCompatibility: createCatalogCompatibility(),
        // The saver's catalog as the composition reads it ("mine"): one AWS entry.
        catalogEntries: async ({ actor }) => {
          asked.push(actor.id);
          return [{ name: "aws/s3", vendor: "aws", slug: "s3" }];
        },
      });
      const text =
        "# Parts\n\n::catalog{ref=catalog/aws/s3}\n\n::catalog{ref=catalog/aws/nothing-here}\n";
      // A shared document: a warning does not refuse the save.
      const doc = (
        await catalogContent.create({
          actor: alice,
          input: {
            folderId: team.id,
            title: "Parts",
            kind: "doc",
            yaml: text,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      assert.deepEqual(asked, [alice.id]);
      const stored = await revisionRow(doc.headRevisionId);
      // DG-317: the stored text, with the heading id the server added, holds the range.
      const storedSource = await storedText(doc.headRevisionId);
      assertStoredOf(storedSource, text);
      assert.equal(stored.valid, true);
      assert.deepEqual(
        dependencyErrors(stored.diagnostics).map((d) => [
          d.severity,
          d.code,
          d.message,
          storedSource.slice(d.range[0], d.range[1]),
        ]),
        [
          [
            "warning",
            "ref-missing",
            said(
              1,
              "catalog",
              "catalog/aws/nothing-here",
              REFERENCE_MESSAGES.catalogMissing,
              "catalog",
            ),
            "catalog/aws/nothing-here",
          ],
        ],
      );
      // A text without a ::catalog line does not read the catalog.
      await catalogContent.save({
        actor: alice,
        documentId: doc.id,
        input: {
          expectedRevisionId: (await row(doc.id)).head_revision_id,
          yaml: "# Parts\n\nNone.\n",
          schemaVersion: "1",
          summary: "Save",
        },
        ifMatch: await etagOf(doc.id),
        requestId: randomUUID(),
      });
      assert.deepEqual(asked, [alice.id]);
    },
  );

  const restore = async (actor, id, revisionId) =>
    content.restoreRevision({
      actor,
      documentId: id,
      input: {
        revisionId,
        expectedRevisionId: (await row(id)).head_revision_id,
        summary: "Restore",
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });

  await t.test(
    "a restore derives the restored text's pins again, as the restorer",
    async () => {
      const text = `# Restored\n\n::diagram{ref=ws/${own.id}}\n`;
      const doc = (await create(alice, team.id, "Restored", "doc", text)).value;
      const v1 = doc.headRevisionId,
        v1Pins = await pinsOf(v1);
      assert.equal(
        v1Pins[0].dependency_revision_id,
        (await row(own.id)).head_revision_id,
      );
      await save(alice, own.id, diagramText("Own v3", steps));
      await save(alice, doc.id, "# Restored\n\nNo references.\n");
      await restore(bob, doc.id, v1);
      const head = (await row(doc.id)).head_revision_id;
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,restored_from_revision_id,valid FROM revisions WHERE id=$1",
            [head],
          )
        ).rows[0],
        { actor_id: bob.id, restored_from_revision_id: v1, valid: true },
      );
      const ownHead = (await row(own.id)).head_revision_id;
      assert.notEqual(ownHead, v1Pins[0].dependency_revision_id);
      assert.deepEqual(await pinsOf(head), [
        {
          ...v1Pins[0],
          dependency_revision_id: ownHead,
          content_hash: (await revisionRow(ownHead)).content_hash,
        },
      ]);
    },
  );

  await t.test(
    "a shared document's restore of text naming a private draft is refused",
    async () => {
      const target = await privateCopy();
      const doc = (await create(alice, team.id, "Legacy", "doc", "# Legacy\n"))
        .value;
      // A revision stored before pins were derived: valid, no pins, naming Bob's draft.
      const old = `# Legacy\n\n::include{ref=ws/${target}}\n`;
      const legacy = await store.transaction(async (tx) => {
        const d = await tx.documents.get(doc.id);
        return (
          await tx.documents.append({
            documentId: doc.id,
            expectedHeadRevisionId: d.headRevisionId,
            expectedVersion: d.version,
            revision: {
              sourceBytes: Buffer.from(old, "utf8"),
              actorId: alice.id,
              schemaVersion: "1",
              rendererVersion: CONTENT_RENDERER,
              summary: "Legacy",
              valid: true,
              diagnostics: [],
              dependencies: [],
              assetIds: [],
            },
            audit: {
              actorId: alice.id,
              action: "document.write",
              requestId: randomUUID(),
            },
          })
        ).headRevisionId;
      });
      await save(alice, doc.id, "# Legacy\n\nLater.\n");
      const head = (await row(doc.id)).head_revision_id;
      const refused = await rejectsWith(restore(bob, doc.id, legacy), [
        "invalid-content",
      ]);
      assert.deepEqual(
        dependencyErrors(refused.diagnostics).map((d) => [
          d.code,
          d.message,
          old.slice(d.range[0], d.range[1]),
        ]),
        [
          [
            "ref-invalid",
            said(
              0,
              "include",
              `ws/${target}`,
              REFERENCE_MESSAGES.publishFirst,
              "include",
            ),
            `::include{ref=ws/${target}}`,
          ],
        ],
      );
      assert.equal((await row(doc.id)).head_revision_id, head);
    },
  );

  await t.test(
    "past 99 targets: exactly one out-of-range and at most 99 pins",
    async () => {
      const many = await store.transaction(async (tx) => {
        const ids = [];
        for (let i = 0; i < 101; i++)
          ids.push(
            (
              await tx.documents.createWithRevision({
                folderId: team.id,
                ownerId: alice.id,
                title: `Many ${i}`,
                kind: "diagram",
                visibility: "shared",
                revision: {
                  sourceBytes: Buffer.from(diagramText(`Many ${i}`), "utf8"),
                  actorId: alice.id,
                  schemaVersion: "1",
                  rendererVersion: CONTENT_RENDERER,
                  summary: "",
                  valid: true,
                  diagnostics: [],
                  reviewBasePublicationId: null,
                  dependencies: [],
                  assetIds: [],
                },
                audit: {
                  actorId: alice.id,
                  action: "document.create",
                  requestId: randomUUID(),
                },
              })
            ).id,
          );
        return ids;
      });
      const text = `${many.map((id) => `::diagram{ref=ws/${id}}`).join("\n\n")}\n`;
      const expected = [
        [
          "out-of-range",
          REFERENCE_MESSAGES.tooMany,
          `::diagram{ref=ws/${many[99]}}`,
        ],
      ];
      const shown = (d) => [
        d.code,
        d.message,
        text.slice(d.range[0], d.range[1]),
      ];
      const refused = await rejectsWith(
        create(bob, team.id, "Many", "doc", text),
        ["invalid-content"],
      );
      assert.deepEqual(
        dependencyErrors(refused.diagnostics).map(shown),
        expected,
      );
      const saved = await draftSave(await privateCopy(), text);
      assert.deepEqual(saved.errors.map(shown), expected);
      assert.deepEqual(
        saved.pins.map((p) => p.document_id).sort(),
        many.slice(0, 99).sort(),
      );
    },
  );

  const imports = createImportServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
    contentServices: content,
  });

  await t.test(
    "an imported document derives its pins as the importer, as a save does",
    async () => {
      // Bob reads Own (Team) and not Hidden (Secret).
      const text = `# Imported\n\n::diagram{ref=ws/${own.id}}\n\n::diagram{ref=ws/${hidden.id}}\n`;
      const request = () => ({
        actor: bob,
        folderId: team.id,
        items: [{ path: "documents/imported.md", bytes: enc(text) }],
        requestId: randomUUID(),
      });
      const saved = await rejectsWith(
        create(bob, team.id, "Imported", "doc", text),
        ["invalid-content"],
      );
      const expected = dependencyErrors(saved.diagnostics);
      assert.deepEqual(
        expected.map((d) => [d.code, text.slice(d.range[0], d.range[1])]),
        [["ref-missing", `::diagram{ref=ws/${hidden.id}}`]],
      );
      const preview = await imports.preview(request());
      const [p] = preview.items;
      assert.deepEqual(
        [p.kind, p.valid, p.action, p.disposition],
        ["doc", false, "create", "private-draft"],
      );
      assert.deepEqual(dependencyErrors(p.diagnostics), expected);
      const applied = await imports.apply({
        ...request(),
        expectedPlanDigest: preview.planDigest,
      });
      const [made] = applied.items;
      assert.equal(made.result, "created");
      const d = await row(made.documentId);
      assert.equal(d.visibility, "private");
      // DG-408: the private draft is the file with its heading's id, its diagnostics
      // positioned in that text: the refused create's moved past the id.
      const storedSource = await storedText(d.head_revision_id);
      assertStoredOf(storedSource, text);
      const shift = storedSource.length - text.length;
      const draftErrors = dependencyErrors(
        (await revisionRow(d.head_revision_id)).diagnostics,
      );
      assert.deepEqual(
        draftErrors,
        expected.map((x) => ({
          ...x,
          range: [x.range[0] + shift, x.range[1] + shift],
        })),
      );
      assert.deepEqual(
        draftErrors.map((x) => storedSource.slice(x.range[0], x.range[1])),
        [`::diagram{ref=ws/${hidden.id}}`],
      );
      assert.deepEqual(
        (await pinsOf(d.head_revision_id)).map((x) => [
          x.reference,
          x.kind,
          x.dependency_revision_id,
        ]),
        [[`ws/${own.id}`, "diagram", (await row(own.id)).head_revision_id]],
      );
    },
  );

  await t.test(
    "a shared import stores every heading with its id; the receipt keeps the file's hash",
    async () => {
      // DG-408: a valid Markdown file imported without history (applyShared).
      const text = `# Shared import\n\n## Part\n\n::diagram{ref=ws/${own.id}}\n`;
      const request = () => ({
        actor: bob,
        folderId: team.id,
        items: [{ path: "documents/shared-import.md", bytes: enc(text) }],
        requestId: randomUUID(),
      });
      const preview = await imports.preview(request());
      assert.deepEqual(
        [preview.items[0].action, preview.items[0].disposition],
        ["create", "shared"],
      );
      const applied = await imports.apply({
        ...request(),
        expectedPlanDigest: preview.planDigest,
      });
      const [made] = applied.items;
      assert.equal(made.result, "created");
      const d = await row(made.documentId);
      assert.equal(d.visibility, "shared");
      assertStoredOf(await storedText(d.head_revision_id), text);
      assert.deepEqual(
        dependencyErrors((await revisionRow(d.head_revision_id)).diagnostics),
        [],
      );
      // The receipt records the file as sent; importing it again is skipped as identical.
      const receipt = (
        await db.query(
          "SELECT details FROM audit WHERE resource_id=$1 AND action='import.receipt'",
          [made.documentId],
        )
      ).rows.map((x) => x.details);
      assert.equal(receipt.length, 1);
      assert.equal(
        receipt[0].sourceContentHash,
        `sha256:${sha(Buffer.from(text, "utf8"))}`,
      );
      assert.equal(receipt[0].byteLength, Buffer.byteLength(text));
      const again = await imports.apply(request());
      assert.equal(again.items[0].action, "skip-identical");
    },
  );

  await t.test(
    "every revision of an imported document's history derives its pins",
    async () => {
      const version = (n, text) => ({
        provenance: {
          source: "git",
          commit: n.toString(16).padStart(40, "c"),
          authorName: `Author ${n}`,
          authorEmail: `a${n}@example.com`,
          authoredAt: `2026-01-0${n}T10:00:00Z`,
          committedAt: `2026-01-0${n}T10:00:00Z`,
          originalPath: "documents/history.md",
        },
        bytes: enc(text),
      });
      const v1 = `# History\n\n::diagram{ref=ws/${own.id}}\n`,
        v2 = `# History\n\n::diagram{ref=ws/${hidden.id}}\n`,
        current = `# History\n\n::diagram{ref=ws/${own.id}}\n\n::include{ref=ws/${guide.id}}\n`;
      const request = () => ({
        actor: bob,
        folderId: team.id,
        includeHistory: true,
        items: [
          {
            path: "documents/history.md",
            bytes: enc(current),
            history: {
              source: "git",
              status: "read",
              versions: [version(1, v1), version(2, v2)],
            },
          },
        ],
        requestId: randomUUID(),
      });
      const preview = await imports.preview(request());
      const [p] = preview.items;
      assert.equal(p.disposition, "shared");
      assert.deepEqual(
        p.history.versions.map((v) => [v.action, v.reason ?? null]),
        [
          ["import", null],
          ["skip", "invalid-for-shared-document"],
          ["import", null],
        ],
      );
      const applied = await imports.apply({
        ...request(),
        expectedPlanDigest: preview.planDigest,
      });
      const [made] = applied.items;
      assert.equal(made.result, "created");
      assert.equal(made.revisionCount, 2);
      const revisions = (
        await db.query(
          "SELECT id,parent_revision_id FROM revisions WHERE document_id=$1",
          [made.documentId],
        )
      ).rows;
      const first = revisions.find((r) => r.parent_revision_id === null),
        second = revisions.find((r) => r.parent_revision_id === first.id);
      assert.equal(second.id, (await row(made.documentId)).head_revision_id);
      const ownPin = [
        `ws/${own.id}`,
        "diagram",
        (await row(own.id)).head_revision_id,
      ];
      const shown = async (id) =>
        (await pinsOf(id)).map((x) => [
          x.reference,
          x.kind,
          x.dependency_revision_id,
        ]);
      assert.deepEqual(await shown(first.id), [ownPin]);
      assert.deepEqual(
        await shown(second.id),
        [
          ownPin,
          [`ws/${guide.id}`, "doc", (await row(guide.id)).head_revision_id],
        ].sort((x, y) => (x[0] < y[0] ? -1 : 1)),
      );
      // DG-408: each revision is its version with the heading's id; the later one keeps the
      // id the earlier one got.
      const firstText = await storedText(first.id),
        secondText = await storedText(second.id);
      assertStoredOf(firstText, v1);
      assertStoredOf(secondText, current);
      assert.equal(firstText.split("\n")[0], secondText.split("\n")[0]);
    },
  );

  await t.test(
    "a save keeps the parent pin of a target trashed since the parent was saved",
    async () => {
      // A kept parent pin is not locked: the foreign key keeps its revision, revisions are never
      // updated or deleted, and the exact-source trigger re-proves its hash and kind; a trash
      // only marks the target document deleted. The window between a save's derivation and its
      // write transaction cannot be staged without a hook (a trash is a policy mutation and
      // cannot commit inside a write transaction), so this stages the nearest real case: the
      // target is trashed first, then an ordinary save derives its pins, finds the target
      // unreadable and keeps the parent's pin of the same reference unchanged.
      const deletion = createDeletionServices({
        ...settings,
        administratorEvidence,
      });
      const target = (
        await create(alice, team.id, "Kept", "diagram", diagramText("Kept"))
      ).value;
      const text = `# Keeper\n\n::diagram{ref=ws/${target.id}}\n`;
      const keeper = (await create(alice, team.id, "Keeper", "doc", text))
        .value;
      const parent = await pinsOf(keeper.headRevisionId);
      assert.equal(parent.length, 1);
      await deletion.deleteDocument({
        actor: alice,
        documentId: target.id,
        ifMatch: await etagOf(target.id),
        requestId: randomUUID(),
      });
      assert.notEqual(
        (
          await db.query("SELECT deleted_at FROM documents WHERE id=$1", [
            target.id,
          ])
        ).rows[0].deleted_at,
        null,
      );
      const saved = await save(alice, keeper.id, `${text}\nMore.\n`);
      const head = (await row(keeper.id)).head_revision_id;
      assert.notEqual(head, keeper.headRevisionId);
      assert.equal(
        (await revisionRow(head)).diagnostics.some(
          (d) => d.code === "ref-missing",
        ),
        false,
        JSON.stringify(saved),
      );
      assert.deepEqual(await pinsOf(head), parent);
      assert.equal(
        (await revisionRow(parent[0].dependency_revision_id)).content_hash,
        parent[0].content_hash,
      );
    },
  );

  await t.test(
    "a document publication carries its pins, and a private copy takes them",
    async () => {
      // Erin approves into Public, so every pin is one she can read: a
      // published diagram and a published document, both publication pins.
      const text = `# Carrier\n\n::diagram{ref=ws/${published.document_id}}\n\n::include{ref=ws/${basePublication.document_id}}\n`;
      const carrier = (
        await create(
          alice,
          alicePersonal["personal-diagrams"],
          "Carrier",
          "doc",
          text,
        )
      ).value;
      const head = (await row(carrier.id)).head_revision_id;
      assert.deepEqual(
        (await pinsOf(head)).map((p) => [
          p.reference,
          p.kind,
          p.source_publication_id,
        ]),
        [
          [`ws/${published.document_id}`, "diagram", published.id],
          [`ws/${basePublication.document_id}`, "doc", basePublication.id],
        ].sort((x, y) => (x[0] < y[0] ? -1 : 1)),
      );
      const made = await publish(alice, carrier.id, "Share the carrier.");
      const carried = (
        await db.query(
          "SELECT reference,kind,document_id,revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id FROM publication_dependencies WHERE publication_id=$1 ORDER BY reference",
          [made.id],
        )
      ).rows;
      assert.deepEqual(
        carried.map(({ revision_id, ...rest }) => ({
          ...rest,
          dependency_revision_id: revision_id,
        })),
        await pinsOf(head),
      );
      const copy = await content.copy({
        actor: bob,
        input: {
          sourcePublicationId: made.id,
          destinationFolderId: bobPersonal["personal-diagrams"],
        },
        destinationFolderId: bobPersonal["personal-diagrams"],
        requestId: randomUUID(),
      });
      assert.deepEqual(
        await pinsOf((await row(copy.value.documentId)).head_revision_id),
        await pinsOf(head),
      );
    },
  );

  await t.test(
    "the exact-source trigger checks a doc pin's hash and kind",
    async () => {
      const into = (await row(overview.id)).head_revision_id;
      const guideHash = (await revisionRow(guide.headRevisionId)).content_hash;
      const ownHead = (await row(own.id)).head_revision_id;
      const ownHash = (await revisionRow(ownHead)).content_hash;
      const insert = async (kind, documentId, revisionId, hash) => {
        await db.query("BEGIN");
        try {
          await db.query(
            "INSERT INTO revision_dependencies(revision_id,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning) VALUES($1,$2,$3,$4,$5,$6,'yaml-bytes')",
            [into, `ws/${randomUUID()}`, kind, documentId, revisionId, hash],
          );
          return null;
        } catch (error) {
          return error.message;
        } finally {
          await db.query("ROLLBACK");
        }
      };
      const mismatch = "dependency exact source mismatch";
      assert.equal(
        await insert(
          "doc",
          guide.id,
          guide.headRevisionId,
          `sha256:${"0".repeat(64)}`,
        ),
        mismatch,
      );
      // A doc pin names a document of kind doc; a diagram pin never names one.
      assert.equal(await insert("doc", own.id, ownHead, ownHash), mismatch);
      assert.equal(
        await insert("diagram", guide.id, guide.headRevisionId, guideHash),
        mismatch,
      );
      // An exact doc pin passes this check; the sealed revision refuses it next.
      const exact = await insert(
        "doc",
        guide.id,
        guide.headRevisionId,
        guideHash,
      );
      assert.ok(exact && exact !== mismatch, String(exact));
    },
  );

  // DG-137 (D4b): kept pins once a document's pins are followed references (step 3b).
  const history = createHistoryServices({
    ...settings,
    administratorEvidence,
    contentServices: content,
  });
  /** `actor` reads `id`'s head revision through history: its exact text. */
  const headText = async (actor, id) =>
    (
      await history.revision({
        actor,
        documentId: id,
        revisionId: (await row(id)).head_revision_id,
      })
    ).yaml;

  await t.test(
    "a co-author's restore keeps the pin of a part they cannot read",
    async () => {
      const text = `# Restore kept\n\n::diagram{ref=ws/${hidden.id}}\n`;
      const doc = (await create(alice, team.id, "Restore kept", "doc", text))
        .value;
      const v1 = doc.headRevisionId,
        v1Pins = await pinsOf(v1);
      assert.deepEqual(
        v1Pins.map((x) => [x.reference, x.document_id]),
        [[`ws/${hidden.id}`, hidden.id]],
      );
      // The part moves on: a derivation by its author would pin the new head.
      await save(alice, hidden.id, diagramText("Hidden restored"));
      assert.notEqual(
        (await row(hidden.id)).head_revision_id,
        v1Pins[0].dependency_revision_id,
      );
      await save(alice, doc.id, "# Restore kept\n\nNo references.\n");
      await restore(bob, doc.id, v1);
      const head = (await row(doc.id)).head_revision_id;
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,restored_from_revision_id,valid FROM revisions WHERE id=$1",
            [head],
          )
        ).rows[0],
        { actor_id: bob.id, restored_from_revision_id: v1, valid: true },
      );
      // Same revision, authority and hash; no diagnostic for the part.
      assert.deepEqual(await pinsOf(head), v1Pins);
      assert.deepEqual(
        (await revisionRow(head)).diagnostics,
        (await revisionRow(v1)).diagnostics,
      );
      assert.deepEqual(
        dependencyErrors((await revisionRow(head)).diagnostics),
        [],
      );
      // The restore brings back v1's stored text exactly (DG-317: the sent text plus the
      // heading id the server added).
      const v1Text = await storedText(v1);
      assertStoredOf(v1Text, text);
      assert.equal(await headText(bob, doc.id), v1Text);
    },
  );

  await t.test(
    "a co-author's save keeps the pin of a part they cannot read; another reader still reads",
    async () => {
      const frank = await employee("Frank");
      const shared = await folder("Kept refs", [
        [bob, "contributor"],
        [frank, "contributor"],
      ]);
      // Bob reads Own (Team) and not Hidden (Secret); Frank reads neither.
      const text = `# Two parts\n\n::diagram{ref=ws/${own.id}}\n\n::diagram{ref=ws/${hidden.id}}\n`;
      const doc = (await create(alice, shared.id, "Two parts", "doc", text))
        .value;
      const before = await pinsOf(doc.headRevisionId);
      assert.equal(before.length, 2);
      const hiddenPin = before.find((x) => x.document_id === hidden.id);
      await save(alice, hidden.id, diagramText("Hidden saved"));
      assert.notEqual(
        (await row(hidden.id)).head_revision_id,
        hiddenPin.dependency_revision_id,
      );
      const edited = text.replace("# Two parts\n", "# Two parts\n\nBob.\n");
      await save(bob, doc.id, edited);
      const head = (await row(doc.id)).head_revision_id;
      assert.notEqual(head, doc.headRevisionId);
      const after = await pinsOf(head);
      assert.equal(after.length, 2);
      assert.deepEqual(
        after.find((x) => x.document_id === hidden.id),
        hiddenPin,
      );
      assert.equal((await revisionRow(head)).valid, true);
      assert.deepEqual(
        dependencyErrors((await revisionRow(head)).diagnostics),
        [],
      );
      // DG-317: Bob's text as stored, with the heading ids the server added.
      const editedText = await storedText(head);
      assertStoredOf(editedText, edited);
      for (const reader of [bob, frank])
        assert.equal(await headText(reader, doc.id), editedText);
    },
  );

  await t.test(
    "a private-draft history import writes an unreadable target as ref-missing, unpinned",
    async () => {
      const version = (n, text) => ({
        provenance: {
          source: "git",
          commit: n.toString(16).padStart(40, "d"),
          authorName: `Author ${n}`,
          authorEmail: `a${n}@example.com`,
          authoredAt: `2026-02-0${n}T10:00:00Z`,
          committedAt: `2026-02-0${n}T10:00:00Z`,
          originalPath: "documents/draft-history.md",
        },
        bytes: enc(text),
      });
      // Bob reads Own and not Hidden. The current file is invalid, so the
      // import is a private draft and keeps every version, the invalid ones
      // included: Hidden sits in a written, appended revision.
      const directive = `::diagram{ref=ws/${hidden.id}}`;
      const v1 = `# Draft history\n\n::diagram{ref=ws/${own.id}}\n`,
        v2 = `${v1}\n${directive}\n`,
        current = `# Draft history\n\n${directive}\n\nNow.\n`;
      const request = () => ({
        actor: bob,
        folderId: team.id,
        includeHistory: true,
        items: [
          {
            path: "documents/draft-history.md",
            bytes: enc(current),
            history: {
              source: "git",
              status: "read",
              versions: [version(1, v1), version(2, v2)],
            },
          },
        ],
        requestId: randomUUID(),
      });
      const preview = await imports.preview(request());
      const [p] = preview.items;
      assert.equal(p.disposition, "private-draft");
      assert.deepEqual(
        p.history.versions.map((v) => [v.action, v.reason ?? null]),
        [
          ["import", null],
          ["import", null],
          ["import", null],
        ],
      );
      const applied = await imports.apply({
        ...request(),
        expectedPlanDigest: preview.planDigest,
      });
      const [made] = applied.items;
      assert.equal(made.result, "created");
      assert.equal(made.revisionCount, 3);
      const d = await row(made.documentId);
      assert.equal(d.visibility, "private");
      const rows = (
        await db.query(
          "SELECT id,parent_revision_id FROM revisions WHERE document_id=$1",
          [made.documentId],
        )
      ).rows;
      const chain = [];
      for (
        let parent = null, next;
        (next = rows.find((r) => r.parent_revision_id === parent));
        parent = next.id
      )
        chain.push(next.id);
      assert.equal(chain.length, 3);
      assert.equal(chain[2], d.head_revision_id);
      const ownPin = [
        `ws/${own.id}`,
        "diagram",
        (await row(own.id)).head_revision_id,
      ];
      const shown = async (id) =>
        (await pinsOf(id)).map((x) => [
          x.reference,
          x.kind,
          x.dependency_revision_id,
        ]);
      // DG-408: each revision is its version with the heading's id, its diagnostics
      // positioned in that stored text.
      const missing = async (id, sent) => {
        const text = await storedText(id);
        assertStoredOf(text, sent);
        return dependencyErrors((await revisionRow(id)).diagnostics).map(
          (x) => [x.code, text.slice(x.range[0], x.range[1])],
        );
      };
      assert.deepEqual(await shown(chain[0]), [ownPin]);
      assert.deepEqual(await missing(chain[0], v1), []);
      assert.deepEqual(await shown(chain[1]), [ownPin]);
      assert.deepEqual(await missing(chain[1], v2), [
        ["ref-missing", directive],
      ]);
      assert.equal((await revisionRow(chain[1])).valid, false);
      assert.deepEqual(await shown(chain[2]), []);
      assert.deepEqual(await missing(chain[2], current), [
        ["ref-missing", directive],
      ]);
    },
  );
});
