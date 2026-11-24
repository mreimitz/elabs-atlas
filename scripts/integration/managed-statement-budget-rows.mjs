// The route rows of the hosted read statement budget (DG-336, DG-337,
// DG-338), shared by the DB suite that enforces them
// (managed-statement-budget.test.mjs) and the unit test that holds
// docs/managed-platform-contract.md, "Route statement budgets", to the same
// numbers (scripts/tests/statement-budget-contract.test.mjs, DG-339). Data
// only: no imports, so a plain `node --test` can read it without a database.
// The counting rules are in the DB suite's header.

/**
 * The budget: one row per route. `measure` is the key of the route in
 * `ROUTES` of managed-statement-budget.test.mjs; `ceiling` is the measured count plus max(3, 5 % rounded up);
 * `target` is RS-28 section 5.4. A row marked `enforced` has reached its
 * target (DG-337) and fails above it, not only above its ceiling. DG-337
 * "Candidates filtered in SQL" lowered every enforced row's ceiling to its
 * target, so ceiling, target and "fails above" are one number there.
 */
export const BUDGET = [
  {
    route: "GET personal",
    measure: "personal",
    ceiling: 8,
    target: 8,
    enforced: true,
  },
  {
    route: "GET public",
    measure: "public",
    ceiling: 8,
    target: 8,
    enforced: true,
  },
  {
    route: "GET shared",
    measure: "shared",
    ceiling: 8,
    target: 8,
    enforced: true,
  },
  {
    route: "GET catalog-area",
    measure: "catalogArea",
    ceiling: 8,
    target: 8,
    enforced: true,
  },
  // DG-337 V: 9 measured (10 before; the revision rows come in the content
  // statement).
  {
    route: "GET documents shared-drafts in a folder (25)",
    measure: "documentsShared",
    ceiling: 10,
    target: 10,
    enforced: true,
  },
  // DG-337 V: 9 measured (10 before; the revision rows come in the content
  // statement).
  {
    route: "GET documents mine in a folder (25)",
    measure: "documentsMine",
    ceiling: 10,
    target: 10,
    enforced: true,
  },
  // DG-337 V: 9 measured (10 before; the revision rows come in the content
  // statement).
  {
    route: "GET documents shared-drafts, no folder (25)",
    measure: "documentsAll",
    ceiling: 10,
    target: 10,
    enforced: true,
  },
  // DG-337 V: 10 measured (11 before; 17 before S). The record prefetch
  // reads its revision rows inside its content statement. What is left past
  // BEGIN, policy, session and ROLLBACK: tree, candidates, the
  // three-statement record prefetch (documents, content, publications) and
  // the names (trace: the TRACE block this suite prints).
  {
    route: "GET projects",
    measure: "projects",
    ceiling: 10,
    target: 10,
    enforced: true,
  },
  // DG-337 V: 14 measured (15 before; 18 before S; the revision rows come in
  // the content statement); the ceiling stays at its target. DG-338 chips: 14
  // measured with two product chips with icons (the icons are pinned through
  // the products the project's own set read reads, so they cost nothing more).
  {
    route: "GET projects/{id}",
    measure: "projectPage",
    ceiling: 20,
    target: 20,
    enforced: true,
  },
  // DG-337 V: 7 measured (8 before; the revision rows come in the content
  // statement).
  {
    route: "GET documents/{id}",
    measure: "document",
    ceiling: 8,
    target: 8,
    enforced: true,
  },
  {
    route: "GET revisions/{rid}",
    measure: "revision",
    // DG-337 V: 7 measured (8 before; the revision rows come in the content
    // statement); the ceiling stays at its RS-28 target, never below it.
    ceiling: 12,
    target: 12,
    enforced: true,
  },
  // The lock view keeps its fresh folder-path walks inside its write
  // transaction (owner decision 2026-11-11), so RS-28's lock read of 10 is
  // not reachable. DG-337 V: 14 measured (15 before; the revision rows come
  // in the content statement). Owner decision 2026-11-24: the lock read's
  // budget is 15 statements, enforced.
  {
    route: "GET lock",
    measure: "lock",
    ceiling: 15,
    target: 15,
    enforced: true,
  },
  // DG-337 V: measured 9. RS-28's target of 6 is lowered to 9 by owner
  // decision 2026-11-12, because the remaining statements are the access
  // decision itself (BEGIN, policy, session, tree, set, content,
  // publications, totals, ROLLBACK).
  {
    route: "GET stats/views (100)",
    measure: "views",
    ceiling: 9,
    target: 9,
    enforced: true,
  },
  {
    route: "GET catalog/all",
    measure: "catalogAll",
    ceiling: 10,
    target: 10,
    enforced: true,
  },
  // DG-338 D: pages in one hop. Each asset of the page names its head revision (draft) or
  // publication (published) from the row its check already read: no statement is added, and
  // the 304 sends what its 200 sends. The project page's 304 measured 15, as its 200 (the
  // ceiling stays at the 200's target); the product page's 200 and 304 measured 21 each.
  // DG-338 chips: with two sub-products with icons the product page measured 27 (two folder
  // reads per sub-product, a separate icon set read, one row read per default). It now reads the
  // folder tree once before its decisions, as the project page does, and every document it
  // decides (defaults, gallery, sub-product icons) in one set read: expected 21 for the 200 and
  // the 304, and the same with four sub-products (not yet measured on PostgreSQL when written).
  // DG-337 set reads: the walk up to the parent product reads the folder ancestry in one
  // statement and the profiles of every folder above in one more, where it read two statements
  // and one profile per level: 15 measured for the 200 and the 304 (21 before), so the target
  // and ceiling come down with it.
  {
    route: "GET projects/{id} 304",
    measure: "projectPage304",
    ceiling: 20,
    target: 20,
    enforced: true,
  },
  {
    route: "GET products/{id}",
    measure: "productPage",
    ceiling: 15,
    target: 15,
    enforced: true,
  },
  {
    route: "GET products/{id} 304",
    measure: "productPage304",
    ceiling: 15,
    target: 15,
    enforced: true,
  },
  // DG-338 A: the conditional reads. A 304 runs the same permission check and builds the same
  // body as its 200 (the tag is the body's), so its target is its 200's count.
  // DG-337 V: 7 measured (8 before; the revision rows come in the content
  // statement).
  {
    route: "GET revisions/{rid} 304",
    measure: "revision304",
    ceiling: 8,
    target: 8,
    enforced: true,
  },
  // DG-337 V: 9 measured (10 before; the revision rows come in the content
  // statement).
  {
    route: "GET revisions/{rid}/snapshot",
    measure: "revisionSnapshot",
    ceiling: 10,
    target: 10,
    enforced: true,
  },
  // DG-337 V: 9 measured (10 before; the revision rows come in the content
  // statement).
  {
    route: "GET revisions/{rid}/snapshot 304",
    measure: "revisionSnapshot304",
    ceiling: 10,
    target: 10,
    enforced: true,
  },
  {
    route: "GET documents/{id}/published",
    measure: "published",
    ceiling: 33,
    target: 33,
    enforced: true,
  },
  {
    route: "GET documents/{id}/published 304",
    measure: "published304",
    ceiling: 33,
    target: 33,
    enforced: true,
  },
  {
    route: "GET publications/{pid}/snapshot",
    measure: "publicationSnapshot",
    ceiling: 29,
    target: 29,
    enforced: true,
  },
  {
    route: "GET publications/{pid}/snapshot 304",
    measure: "publicationSnapshot304",
    ceiling: 29,
    target: 29,
    enforced: true,
  },
  // DG-338 B: the design state, version first. Its 200 reads the design generation before the
  // state (9 on the first read of a generation, which reads it twice, 8 after); its 304 reads
  // only the generation after the session check. Measured 2026-11-12.
  {
    route: "GET catalog/design",
    measure: "design",
    ceiling: 9,
    target: 9,
    enforced: true,
  },
  {
    route: "GET catalog/design 304",
    measure: "design304",
    ceiling: 5,
    target: 5,
    enforced: true,
  },
];

/**
 * DG-338: each conditional row's unconditional row; its 304 never sends more statements.
 */
export const CONDITIONAL_PAIRS = Object.freeze({
  revision304: "revision",
  revisionSnapshot304: "revisionSnapshot",
  published304: "published",
  publicationSnapshot304: "publicationSnapshot",
  design304: "design",
  projectPage304: "projectPage",
  productPage304: "productPage",
});

/**
 * DG-337: the identity transaction every authenticated request runs before
 * its route (stubbed in the route rows above). Measured with the real
 * `identity.authenticate` on fresh session evidence, the production path
 * between directory checks: 5 statements, plus one when the idle extension
 * is due (managed-identity covers that write). Ceiling as above.
 */
export const IDENTITY_BUDGET = Object.freeze({
  route: "identity.authenticate (fresh evidence)",
  ceiling: 8,
  // RS-28 sets no target for it.
  target: null,
});
