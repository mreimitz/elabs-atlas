# Managed recovery: permanent manifest seals

This is the database integrity contract for migration 002. It establishes a local logical-restore regression; it is not an Azure backup integration, production recovery runbook, physical PITR validation or measured RPO/RTO acceptance. Those deployment/operator gates remain outstanding.

## Why seals are durable data

Migration 001 stores each parent's `creation_xid` and admits children only in a matching transaction. A full logical dump preserves that value, while a fresh restored cluster allocates its own transaction IDs. A later target transaction can match a historical value. The confirmed historical gap allowed a new asset link on an already committed restored revision. It did not demonstrate corruption in a normal cluster or establish an application-facing exploit.

Migration 002 retains the same-transaction guard and adds immutable sidecars: `document_manifest_seals`, `revision_manifest_seals` and `publication_manifest_seals`. Every existing parent is closed by atomic migration backfill with parent-write exclusion. A deferred insertion trigger closes every new parent before its creation transaction commits. Historical closure therefore survives dump/restore independently of transaction ID reuse. Parent source bytes, hashes and immutable revision/publication rows are unchanged.

Seals are mandatory recovery data, including for a document created without an origin and a revision/publication created with no children. Missing children do not mean that their parent remains open. Runtime has SELECT only on seals; migration-owner trigger functions provide their automatic insertion. Runtime may neither mutate seals nor disable/bypass triggers. A separately over-granted DML role still cannot update/delete seal rows; inserting a seal only safely closes a current creation transaction and never opens one.

## Bounded full logical restore contract

1. Keep application traffic and runtime credentials disconnected during operator-controlled restore and migration work.
2. Restore the complete schema and data, including all three seal tables, parent/child tables, migration records, immutable/closure triggers and foreign keys. A custom-format full pg_dump/pg_restore with schema/data/post-data ordering is the locally tested path. The fixture uses no-owner/no-privileges and reapplies its explicit fixture role grants; production ownership and grants require an operator-controlled mapping that preserves the restricted trigger-function owner.
3. For a migration001 backup, run the explicit unchanged-checksum migrator through migration002 before any runtime access. It seals all historical parents atomically. For a migration002 backup, verify checksums and an empty migration rerun. Do not reset `creation_xid`, modify immutable source rows, advance/reset transaction sequences as a substitute, or rely on startup resealing.
4. Validate required constraints/triggers and restricted runtime grants, then run the coverage query below with an operator credential. All three counts must be zero. This check supplements schema/checksum validation; a missing seal table is a failed restore, not an empty result.
5. Verify representative exact bytes/hashes and rejection of late child/origin inserts using the restricted runtime role. Admit traffic only after the restored invariants and the deployment's separate policy/revocation checks pass.

```sql
SELECT
  (SELECT count(*) FROM public.documents d
   LEFT JOIN public.document_manifest_seals s ON s.document_id=d.id
   WHERE s.document_id IS NULL) AS unsealed_documents,
  (SELECT count(*) FROM public.revisions r
   LEFT JOIN public.revision_manifest_seals s ON s.revision_id=r.id
   WHERE s.revision_id IS NULL) AS unsealed_revisions,
  (SELECT count(*) FROM public.publications p
   LEFT JOIN public.publication_manifest_seals s ON s.publication_id=p.id
   WHERE s.publication_id IS NULL) AS unsealed_publications;
```

Selective/data-only restore into an existing trigger-enabled schema is not supported by this correction. The historical investigation found that pg_restore's empty search path exposed unqualified migration001 function lookups; a COPY with public search path then correctly reached the creation-transaction guard and failed for historical children. Migration002 qualifies the replaced guard functions and fixes their search path, but keeps their enforcement. It does not authorize application trigger bypass or turn data-only imports into a recovery API. A later selective recovery design must define operator privilege, trigger/constraint ordering, complete seal preservation and validation before traffic.

## Local evidence

Run `node scripts/test-managed-db.mjs`. Its sealing suite owns two uniquely named loopback-only containers, pins the harness's resolved PostgreSQL16 digest, performs a real full dump/restore, naturally advances target transactions to a historical parent `creation_xid`, and attempts revision-asset, revision-dependency, publication-dependency and copy-origin insertion using an unprivileged runtime role. Every insertion is rejected, while legitimate children/origins in new creation transactions succeed. It also covers upgrade/backfill, rerun/checksum drift, early forced closure, seal privileges/immutability, audit/outbox rollback, terminal outbox lock ordering and an actual own-cluster restart. Cleanup removes only its own containers and volumes.

The deferred seal work inserts only transaction-private parent keys. Its foreign-key checks concern the same transaction's new rows and its unique keys cannot be owned by a competing committed parent with the same primary key. It takes no existing cross-resource mutable-domain row lock after the terminal outbox counter lock. This is verified by committing new parents and events while another client holds an unrelated existing document lock; it does not assert that PostgreSQL takes no relation or internal index locks during commit.

## Workflow metadata recovery (schema 4)

Migration 004 adds immutable `proposal_display_metadata`, `publication_display_metadata` and `proposal_manifest_seals`, with a fixed-path trigger-only SECURITY DEFINER proposal seal writer. Proposal status/version/decision fields remain mutable, while submitted tuple, creation timestamp/XID and frozen display metadata remain immutable. Backfill inventories legacy workflows as explicitly unavailable before runtime guards are installed, without rewriting comments, raw bytes, hashes or historical publications. Runtime inserts require recorded metadata; late repair is forbidden. New publications derive metadata only from the exact reviewed proposal. Both the deferred parent requirement and the permanent seal's SELECT-only validator require complete final metadata, including after targeted early constraint execution. Publication metadata also uses the existing permanent publication seal.

Full schema-4 dump/restore must retain all four seal tables and both workflow metadata tables. Runtime requires schema 4; old schema 1–3 backups must pass the explicit unchanged-checksum migrator through 004 before admission. Restored schema-4 readiness rejects missing proposal/publication metadata or any permanent parent seal. In addition to the existing operator query, require zero for all following counts:

```sql
SELECT
  (SELECT count(*) FROM public.proposals p
   LEFT JOIN public.proposal_manifest_seals s ON s.proposal_id=p.id
   WHERE s.proposal_id IS NULL) AS unsealed_proposals,
  (SELECT count(*) FROM public.proposals p
   LEFT JOIN public.proposal_display_metadata m ON m.proposal_id=p.id
   WHERE m.proposal_id IS NULL) AS proposals_without_display_metadata,
  (SELECT count(*) FROM public.publications p
   LEFT JOIN public.publication_display_metadata m ON m.publication_id=p.id
   WHERE m.publication_id IS NULL) AS publications_without_display_metadata;
```

Explicitly grant runtime SELECT/INSERT on the new display sidecars, SELECT only on `proposal_manifest_seals`, and appropriate mutable proposal UPDATE for later decision commands. Withhold seal/sidecar mutation, DDL, ownership, TRUNCATE and trigger bypass. Schema-4 restore tests use the full custom-format dump with no-owner/no-privileges, verify exact normalized metadata and complete proposal seals, naturally allocate an exact historical proposal creation XID in a fresh owned cluster and confirm late sidecar insertion still rejects. This extends local logical recovery evidence; it does not supply Azure PITR, production RPO/RTO or a selective/data-only import workflow.
