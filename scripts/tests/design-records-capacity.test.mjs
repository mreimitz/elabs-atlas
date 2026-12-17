/**
 * DG-323 A2: the tenant's published document design texts, read for a save that names a
 * design, are bounded and never cut short: the read asks for one more than its limit, and a
 * tenant past it is `capacity-exceeded` (a name past a silent cut would be refused).
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_DESIGN_BATCH,
  designRecordRepositories,
} from "../../server/managed/repositories/design-records.mjs";
import {
  loadPackageEntries,
  packageOf,
} from "../../server/managed/design-packages.mjs";

function fakeTx(count) {
  const calls = [];
  return {
    calls,
    async query(text, params) {
      calls.push({ text, params });
      const limit = params.at(-1);
      return {
        rows: Array.from({ length: Math.min(count, limit) }, (_, i) => ({
          text: `design: d${i}\n`,
        })),
      };
    },
  };
}

test("DG-323: the published document design texts are read up to their limit and refused past it", async () => {
  const within = fakeTx(3);
  assert.deepEqual(
    await designRecordRepositories(
      within,
    ).designRecords.publishedDocumentDesignTexts({ limit: 3 }),
    ["design: d0\n", "design: d1\n", "design: d2\n"],
  );
  assert.equal(within.calls.length, 1);
  assert.equal(within.calls[0].params.at(-1), 4);

  const past = fakeTx(4);
  await assert.rejects(
    designRecordRepositories(past).designRecords.publishedDocumentDesignTexts({
      limit: 3,
    }),
    { code: "capacity-exceeded" },
  );
  // The default limit (200) is bounded the same way.
  const many = fakeTx(201);
  await assert.rejects(
    designRecordRepositories(many).designRecords.publishedDocumentDesignTexts(),
    { code: "capacity-exceeded" },
  );
  assert.equal(many.calls[0].params.at(-1), 201);
});

test("DG-547: more package memberships than one read takes are refused, not cut", async () => {
  const limited = (count) => ({
    async query(text, params) {
      // The transaction's presence probe (`historySchema`): migration 138 is in.
      if (text.includes("to_regclass"))
        return { rows: [{ design_packages: true }] };
      return {
        rows: Array.from({ length: Math.min(count, params[0]) }, (_, i) => ({
          member_document_id: `member-${i}`,
          package_document_id: "package",
          kind: "story-template",
          name: `deck-${i}`,
        })),
      };
    },
  });
  const read = (count) =>
    designRecordRepositories(limited(count)).designRecords.packageMemberships();
  assert.equal((await read(MAX_DESIGN_BATCH)).size, MAX_DESIGN_BATCH);
  await assert.rejects(read(MAX_DESIGN_BATCH + 1), {
    code: "capacity-exceeded",
  });
});

/**
 * DG-547: before migration 138 there are no theme package tables. A transaction whose presence
 * probe (`historySchema`) finds them missing answers every package read empty without naming a
 * package table, as the other optional tables' reads do; an approval, a publish and a design
 * resolution on such a database read no package (an upgrade suite's 42P01).
 */
const UUID_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const PACKAGE_TABLES =
  /design_package_members|design_package_memberships|design_package_draft_members|design_package_proposal_members|content_package_publications/;
function schemaTx(designPackages) {
  const sent = [];
  return {
    sent,
    async query(text) {
      sent.push(text);
      if (text.includes("to_regclass"))
        return { rows: [{ design_packages: designPackages }] };
      return { rows: [] };
    },
  };
}
const asked = (tx) => tx.sent.filter((text) => !text.includes("to_regclass"));

test("DG-547: on a schema before migration 138 every package read answers empty and names no package table", async () => {
  const tx = schemaTx(false);
  tx.designRecords = designRecordRepositories(tx).designRecords;
  const records = tx.designRecords;
  assert.deepEqual(await loadPackageEntries(tx, 200), []);
  assert.deepEqual(
    asked(tx),
    [],
    "loadPackageEntries sends nothing but the probe",
  );
  assert.equal(await packageOf(tx, UUID_A), null);
  assert.deepEqual(await records.packagePublications({ limit: 5 }), []);
  assert.deepEqual(await records.packageReleaseMembers([UUID_A]), []);
  assert.deepEqual(await records.firstPackageReleases([UUID_A]), []);
  assert.equal((await records.packageMemberships()).size, 0);
  assert.equal((await records.packageMemberships([UUID_A])).size, 0);
  assert.equal(await records.packagesWaiting(), false);
  assert.deepEqual(await records.packageDraftMembers(UUID_A), []);
  assert.deepEqual(await records.proposalMembers(UUID_A), []);
  assert.equal(
    await records.proposedWithOtherMembers({
      submittedDocumentId: UUID_A,
      submittedRevisionId: UUID_A,
      rows: [],
    }),
    false,
  );
  assert.equal(await records.packageDraftOf(UUID_A), null);
  assert.deepEqual(await records.packageMemberDocuments(UUID_A), []);
  assert.deepEqual(asked(tx), []);
  // The as-approved records read the other three tables only.
  await records.approvedRecords([UUID_A]);
  assert.equal(asked(tx).length, 1);
  assert.doesNotMatch(asked(tx)[0], PACKAGE_TABLES);
  assert.match(asked(tx)[0], /content_theme_publications/);
  // One probe for the whole transaction.
  assert.equal(tx.sent.filter((t) => t.includes("to_regclass")).length, 1);
  // Bad input is still refused before the schema is asked.
  await assert.rejects(records.packageDraftOf("not-an-id"), {
    code: "invalid-input",
  });
});

test("DG-547: with migration 138 in, the package reads query their tables", async () => {
  const tx = schemaTx(true);
  tx.designRecords = designRecordRepositories(tx).designRecords;
  const records = tx.designRecords;
  assert.deepEqual(await loadPackageEntries(tx, 200), []);
  assert.match(asked(tx)[0], /FROM design_package_members m/);
  await records.packageMemberships([UUID_A]);
  assert.match(asked(tx).at(-1), /FROM design_package_memberships/);
  await records.packageDraftOf(UUID_A);
  assert.match(asked(tx).at(-1), /FROM design_package_draft_members/);
  await records.approvedRecords([UUID_A]);
  assert.match(asked(tx).at(-1), /FROM content_package_publications/);
});
