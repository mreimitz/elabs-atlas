import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  packageWorld,
  releaseStored,
  themeText,
} from "./design-packages-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { NAME } from "./template-versions-fixture.mjs";

/**
 * DG-573 on PostgreSQL through the real managed server: a design can be released any number of
 * times. Each release is a private copy of the release before it; reading one used to go down one
 * level per release, so the thirty-third release in a row was refused (429).
 *
 * - A theme passes 100 releases, each a draft, a save, a proposal and an approval (L1). A story
 *   design and a document design pass their hundredth the same way (L2); those before it are
 *   written directly, for speed. `managed-design-package-releases` does the same for a package.
 * - Reading, proposing and approving take as many statements at the hundredth release as at the
 *   third (L4), and the search row's closure is as deep.
 * - Someone's copy of the hundredth release is refused when their access to the design is
 *   withdrawn, exactly as their copy of a design released three times is; and both are refused
 *   when a copy between them and the first release is deleted (L3).
 * - One passed-over release that breaks any single condition of the proof stops the shortcut, in
 *   the policy's facts and in the closure search stores alike.
 */
const RELEASES = 100;

/** The statements `fn` sent to PostgreSQL, and what it returned. */
async function counted(fn) {
  const original = pg.Client.prototype.query;
  let statements = 0;
  pg.Client.prototype.query = function (...args) {
    statements++;
    return original.apply(this, args);
  };
  try {
    return { result: await fn(), statements };
  } finally {
    pg.Client.prototype.query = original;
  }
}

/** One release as the Design area makes it: draft, save, proposal, approval. */
async function release(d, who, approver, documentId, source) {
  const from = (await d.w.record(documentId)).publicationId;
  const draft = await d.draftOf(who, { sourcePublicationId: from });
  await d.saveDraft(who, draft.documentId, source);
  const submit = await counted(() =>
    d.submit(who, documentId, draft.documentId),
  );
  assert.equal(submit.result.status, 201, submit.result.body);
  const approve = await counted(() =>
    d.w.approve(approver, submit.result.json),
  );
  assert.equal(approve.result.status, 201, approve.result.body);
  const { publicationId } = await d.w.record(documentId);
  assert.notEqual(publicationId, from);
  return {
    draftId: draft.documentId,
    submit: submit.statements,
    approve: approve.statements,
  };
}

/** The statements of a second identical read, when what may be kept is kept. */
async function readCost(d, who, path) {
  const first = await d.w.get(who, path);
  assert.equal(first.status, 200, `${path}: ${first.body}`);
  const { result, statements } = await counted(() => d.w.get(who, path));
  assert.equal(result.status, 200, `${path}: ${result.body}`);
  return statements;
}

/** What search stores for the design's published version. */
const closure = async (d, documentId) =>
  (
    await d.w.db.query(
      "SELECT closure_denied AS denied,closure_depth AS depth,closure_nodes AS nodes,cardinality(closure_targets) AS targets,cardinality(closure_sources) AS sources FROM document_search_text WHERE document_id=$1 AND source='publication'",
      [documentId],
    )
  ).rows[0];

test("a theme is released a hundred times in a row", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, nick, ids } = d;
  const costs = new Map();
  const began = performance.now();
  for (let n = 2; n <= RELEASES; n++) {
    const color = `#0080${(16 + n).toString(16)}`;
    const cost = await release(
      d,
      paula,
      erin,
      ids.theme,
      themeText(`1.${n + 3}.0`, color),
    ).catch((error) => {
      throw new Error(`release ${n}: ${error.message}`, { cause: error });
    });
    if (n !== 3 && n !== RELEASES) continue;
    const contract = await w.get(
      nick,
      `/api/v1/story-contract?template=${NAME}`,
    );
    if (contract.status === 200)
      assert.equal(
        contract.json.theme.effective.light.roles["brand.accent"],
        color,
      );
    costs.set(n, {
      submit: cost.submit,
      approve: cost.approve,
      published: await readCost(
        d,
        paula,
        `/api/v1/documents/${ids.theme}/published`,
      ),
      draft: await readCost(d, paula, `/api/v1/documents/${cost.draftId}`),
      contract: await readCost(
        d,
        paula,
        `/api/v1/story-contract?template=${NAME}`,
      ),
      closure: await closure(d, ids.theme),
    });
  }
  t.diagnostic(
    `${RELEASES - 1} releases in ${((performance.now() - began) / 1000).toFixed(0)} s; statements ${JSON.stringify([...costs])}`,
  );
  const [early, late] = [costs.get(3), costs.get(RELEASES)];
  for (const what of ["submit", "approve", "published", "draft", "contract"])
    assert.ok(
      late[what] <= early[what],
      `${what}: ${early[what]} statements at release 3, ${late[what]} at ${RELEASES}`,
    );
  // Every passed-over copy is still named as a source: a deleted one hides the row.
  assert.equal(early.closure.denied, false);
  assert.deepEqual(
    { ...late.closure, sources: 0 },
    { ...early.closure, sources: 0 },
  );
  assert.ok(late.closure.sources > early.closure.sources);
});

test("a story design and a document design are released a hundredth time, and a story shows what changed", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, ids } = d;
  const story = await d.story("Pinned", { pin: "template-version: 2.1.0\n" });
  const texts = {
    house: (n) =>
      d.houseText(`2.${n}.0`, (m) => {
        m.description = `Release ${n}`;
      }),
    brief: (n) => d.briefText(`1.${n}.0`, { label: `Brief ${n}` }),
  };
  for (const [key, text] of Object.entries(texts)) {
    await releaseStored(
      w.store,
      erin.actor,
      ids[key],
      Array.from({ length: RELEASES - 2 }, (_, i) => text(i + 2)),
    );
    await release(d, paula, erin, ids[key], text(RELEASES));
    assert.equal(
      await d.currentVersion(ids[key]),
      text(RELEASES).match(/^version: "?([\d.]+)/m)[1],
    );
    const { rows } = await w.db.query(
      "SELECT count(*)::int AS n FROM publications WHERE document_id=$1",
      [ids[key]],
    );
    assert.equal(rows[0].n, RELEASES);
  }
  // The story's template panel asked the reader's permission once per release (429 at 32).
  const panel = await w.get(w.author, `/api/v1/stories/${story}/template`);
  assert.equal(panel.status, 200, panel.body);
  assert.equal(panel.json.resolved.version, "2.1.0");
  assert.equal(panel.json.latest.version, `2.${RELEASES}.0`);
  assert.deepEqual(
    panel.json.changes.map((change) => change.version),
    Array.from({ length: 20 }, (_, i) => `2.${RELEASES - i}.0`),
  );
});

test("a copy of the hundredth release is refused as a copy of the third is", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, dora, sections, ids } = d;
  await releaseStored(
    w.store,
    erin.actor,
    ids.whitepaper,
    Array.from({ length: RELEASES - 1 }, (_, i) =>
      d.briefText(`1.${i + 3}.0`, { design: "whitepaper" }),
    ),
  );
  await releaseStored(w.store, erin.actor, ids.brief, [
    d.briefText("1.1.0"),
    d.briefText("1.2.0"),
  ]);
  const copies = {};
  for (const key of ["whitepaper", "brief"])
    copies[key] = (
      await d.draftOf(dora, {
        sourcePublicationId: (await w.record(ids[key])).publicationId,
      })
    ).documentId;
  const answersFor = async (who = dora) => {
    const answers = {};
    for (const [key, id] of Object.entries(copies)) {
      const { status, json } = await w.get(who, `/api/v1/documents/${id}`);
      answers[key] = [status, status === 200 ? null : json.code];
    }
    return answers;
  };
  const opened = async (who) => {
    const answers = await answersFor(who);
    assert.deepEqual(answers.whitepaper, answers.brief, "long as short");
    return answers.brief;
  };
  assert.deepEqual(await opened(), [200, null]);
  // Nobody else's: the passed releases prove nothing about the copy itself.
  const strangers = await opened(paula);
  assert.equal(strangers[0], 404);

  // A copy between the latest release and the first is deleted: the first copied one of each.
  // Storage refuses that for a published copy; access must not depend on it, so it is forced.
  const deleted = async (value) => {
    for (const key of ["whitepaper", "brief"])
      await w.db.query(
        `UPDATE documents SET deleted_at=${value},version=version+1 WHERE id=(SELECT revision_document_id FROM publications WHERE document_id=$1 AND number=2)`,
        [ids[key]],
      );
  };
  await assert.rejects(deleted("now()"), /retained publication container/);
  const forced = async (write) => {
    await w.db.query("SET session_replication_role = replica");
    try {
      await write();
    } finally {
      await w.db.query("SET session_replication_role = origin");
    }
  };
  await forced(() => deleted("now()"));
  // Not passed over any more: both are walked release by release. The short one reaches the
  // deleted copy; the long one is stopped by the depth limit before it. Neither opens.
  const hidden = await answersFor();
  assert.equal(hidden.brief[0], 404);
  assert.deepEqual(hidden.whitepaper, [429, "capacity-exceeded"]);
  await forced(() => deleted("NULL"));
  assert.deepEqual(await opened(), [200, null]);

  // Dora's access to the document designs is withdrawn. Everyone signed in reads the Design area
  // and storage keeps it so; the same kinds in an ordinary folder can lose a reader, so the closed
  // section is written against that rule, after Dora stops owning it.
  const folderId = sections["design-documents"].id;
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const keep = [erin, paula];
  await d.folders.setGrants({
    actor: erin.actor,
    folderId,
    input: {
      accessMode: "inherited",
      owners: keep.map(selection),
      grants: keep.map((who) => ({
        principal: selection(who),
        role: "folder-owner",
      })),
    },
    ifMatch: (await d.reads.folder({ actor: erin.actor, folderId })).etag,
    requestId: randomUUID(),
  });
  assert.deepEqual(await opened(), [200, null]);
  await w.db.query(
    "ALTER TABLE folders DROP CONSTRAINT folders_slot_child_shape",
  );
  await forced(() =>
    w.db.query(
      "UPDATE folders SET access_mode='restricted',version=version+1 WHERE id=$1",
      [folderId],
    ),
  );
  await w.db.query("UPDATE policy_state SET epoch=epoch+1");
  assert.equal((await opened())[0], 404);
});

test("a release that breaks one condition of the proof is not passed over", async (t) => {
  const d = await packageWorld(t);
  const { w, erin, paula, dora, ids } = d;
  await releaseStored(
    w.store,
    erin.actor,
    ids.brief,
    [1, 2, 3, 4].map((n) => d.briefText(`1.${n}.0`)),
  );
  const { rows: releases } = await w.db.query(
    "SELECT id,number::int,revision_id,revision_document_id,proposal_id FROM publications WHERE document_id=$1 ORDER BY number",
    [ids.brief],
  );
  assert.equal(releases.length, 5);
  const copy = (await d.draftOf(dora, { sourcePublicationId: releases[4].id }))
    .documentId;
  // Storage refuses most of these states; the proof must not depend on that. The database is
  // this test's own.
  await w.db.query(
    "DO $$ DECLARE c record; BEGIN FOR c IN SELECT conrelid::regclass AS t,conname FROM pg_constraint WHERE contype='c' AND conrelid=ANY(ARRAY['documents','revisions','proposals','publications','copy_origins','revision_dependencies','revision_catalog_snapshots']::regclass[]) LOOP EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',c.t,c.conname); END LOOP; END $$",
  );
  const role = (tx, name) =>
    tx.query("SELECT set_config('session_replication_role',$1,true)", [name]);
  /** The policy's shortcut and the stored closure of Dora's copy after `change`, then undone. */
  const after = async (change, { maxReleases = 10000, search = true } = {}) => {
    let found;
    await w.store
      .transaction(async (tx) => {
        await role(tx, "replica");
        await change(tx);
        await role(tx, "origin");
        const run = await tx.readModels.publications.sourceRun({
          tenantId,
          documentId: ids.brief,
          publicationId: releases[4].id,
          revisionId: releases[4].revision_id,
          maxReleases,
        });
        const { rows } = search
          ? await tx.query(
              "UPDATE document_search_text SET closure_revision_id=NULL WHERE document_id=$1 AND source='head' RETURNING closure_depth AS depth,closure_sources AS sources",
              [copy],
            )
          : { rows: [{}] };
        assert.equal(rows.length, 1);
        found = { first: run?.publicationId ?? null, ...rows[0] };
        throw new Error("undo");
      })
      // The store answers every foreign error with one of its own; `found` is set last.
      .catch((error) => {
        if (!found) throw error;
      });
    return found;
  };
  // Release 3 is passed over: its copy C, revision V, proposal Q and publication P.
  const [first, second, third] = releases;
  const on = (table, id, set, values = []) => {
    return async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE ${table} SET ${set} WHERE id=$1`,
        [id, ...values],
      );
      assert.equal(rowCount, 1, set);
    };
  };
  const C = (set, values) =>
      on("documents", third.revision_document_id, set, values),
    V = (set, values) => on("revisions", third.revision_id, set, values),
    Q = (set, values) => on("proposals", third.proposal_id, set, values);
  const all =
    (...changes) =>
    async (tx) => {
      for (const change of changes) await change(tx);
    };
  const clean = await after(async () => {});
  assert.equal(clean.first, first.id);
  assert.equal(clean.depth, 1);

  const other = paula.actor.id;
  const conditions = {
    "an invalid revision": V("valid=false"),
    "a revision by someone else, after the author's first": async (tx) => {
      const root = randomUUID();
      await tx.query(
        "INSERT INTO revisions SELECT (jsonb_populate_record(r,jsonb_build_object('id',$2::uuid))).* FROM revisions r WHERE r.id=$1",
        [third.revision_id, root],
      );
      await V("actor_id=$2,parent_revision_id=$3", [other, root])(tx);
    },
    "a copy someone else began": async (tx) => {
      const root = randomUUID();
      await tx.query(
        "INSERT INTO revisions SELECT (jsonb_populate_record(r,jsonb_build_object('id',$2::uuid,'actor_id',$3::uuid))).* FROM revisions r WHERE r.id=$1",
        [third.revision_id, root, other],
      );
      await V("parent_revision_id=$2", [root])(tx);
    },
    "another review base than the proposal's": V(
      "review_base_publication_id=$2",
      [first.id],
    ),
    "a shared copy": C("visibility='shared'"),
    "a copy of another kind": C("kind='story-template'"),
    "a copy that belongs to a document": C("parent_document_id=$2", [
      ids.house,
    ]),
    "a proposal that is not approved": Q("status='submitted'"),
    "a proposal by someone else": Q("author_id=$2", [other]),
    "a proposal for another document": Q("target_document_id=$2", [ids.house]),
    "a proposal of another copy": Q("submitted_document_id=$2", [
      second.revision_document_id,
    ]),
    "a proposal of another revision": Q("submitted_revision_id=$2", [
      second.revision_id,
    ]),
    "an approval that published another revision": Q(
      "approved_revision_id=$2",
      [second.revision_id],
    ),
    "a proposal based on its own release": all(
      Q("expected_publication_id=$2", [third.id]),
      V("review_base_publication_id=$2", [third.id]),
    ),
    "a proposal based on another design's release": async (tx) => {
      const { publicationId } = await w.record(ids.house);
      await Q("expected_publication_id=$2", [publicationId])(tx);
      await V("review_base_publication_id=$2", [publicationId])(tx);
    },
    "a pin": async (tx) => {
      await tx.query(
        "INSERT INTO revision_dependencies(revision_id,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning) SELECT $1,'other','diagram',document_id,id,content_hash,'yaml-bytes' FROM revisions WHERE document_id=$2 LIMIT 1",
        [third.revision_id, ids.house],
      );
    },
    "a catalog entry": async (tx) => {
      const hash = `sha256:${"0".repeat(64)}`;
      await tx.query(
        "INSERT INTO revision_catalog_snapshots(revision_id,reference,position,requested_references,catalog_entry,canonical_metadata,metadata_hash,adapter_version,icon_index_hash,provenance) VALUES($1,'catalog/a/b',0,'[]','{}','{}',$2,'atlas-catalog-v1',$2,'builtin')",
        [third.revision_id, hash],
      );
    },
  };
  for (const [what, change] of Object.entries(conditions)) {
    const found = await after(change);
    assert.equal(found.first, null, `${what}: the policy passes it over`);
    assert.ok(found.depth > 1, `${what}: search passes it over`);
  }

  // Deletion is not stored for search, which checks every source itself at each query.
  const deleted = await after(C("deleted_at=now()"));
  assert.equal(deleted.first, null);
  assert.equal(deleted.depth, 1);
  assert.ok(deleted.sources.includes(third.revision_document_id));
  // Nor is the owner's tenant, which the policy decides for each row.
  const foreign = await after(async (tx) => {
    const id = randomUUID();
    await tx.query(
      "INSERT INTO subjects SELECT (jsonb_populate_record(s,jsonb_build_object('id',$2::uuid,'tenant_id',$3::uuid,'object_id',$2::uuid))).* FROM subjects s WHERE s.id=$1",
      [other, id, randomUUID()],
    );
    await C("owner_id=$2", [id])(tx);
  });
  assert.equal(foreign.first, null);

  // The shape of the run: more releases than may be passed over, a circle, and a release whose
  // copy came from another document, where the run ends and the policy goes on as ever.
  const step = (tx, documentId, publicationId, sourceId = ids.brief) =>
    tx.query(
      "UPDATE copy_origins SET source_publication_id=$2,source_document_id=$3 WHERE document_id=$1",
      [documentId, publicationId, sourceId],
    );
  assert.equal((await after(async () => {}, { maxReleases: 4 })).first, null);
  assert.equal(
    (await after(async () => {}, { maxReleases: 5 })).first,
    first.id,
  );
  const circle = await after(
    (tx) => step(tx, second.revision_document_id, releases[3].id),
    { search: false },
  );
  assert.equal(circle.first, null);
  const elsewhere = await after(async (tx) => {
    const { publicationId } = await w.record(ids.house);
    await step(tx, third.revision_document_id, publicationId, ids.house);
  });
  assert.equal(elsewhere.first, third.id);
});
