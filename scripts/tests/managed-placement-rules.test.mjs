import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
// Namespace imports: a symbol DG-343 added is reached inside a test, so the
// file still loads at a base without it and each test fails on behaviour
// (the base exports `ASSET_KINDS`, `folderProposalPlaceable` and
// `kindsPlaceable` are asserted first).
import * as kinds from "../../server/managed/asset-kinds.mjs";
import * as placement from "../../server/managed/catalog-documents.mjs";
import * as reviews from "../../server/managed/review-services.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const { ASSET_KINDS, folderProposalPlaceable } = kinds;
const { kindsPlaceable } = placement;
const ownSlotRefusal = (...a) => kinds.ownSlotRefusal(...a),
  kindsPlacementRefusal = (...a) => placement.kindsPlacementRefusal(...a),
  requireKindsPlaceable = (...a) => placement.requireKindsPlaceable(...a);

/**
 * DG-343 (owner decision 2026-11-12): the top of Public/Projects takes only
 * a project. Every other kind refuses the folder itself, naming the rule
 * `public-projects-only`, while the project folders below it take any kind;
 * a folder moved there is the folder rules' (only a project folder), so a
 * folder move leaves the rule out. The database proof is
 * scripts/integration/managed-placement.test.mjs.
 */
const TOP = ["public-projects", "public-root"];
const BELOW = [null, "public-projects", "public-root"];
const OTHER_KINDS = ASSET_KINDS.map((k) => k.id).filter(
  (id) => id !== "project",
);

// A transaction whose area-slot walk answers `slots`, as the services read it.
const fake = (slots) => {
  let reads = 0;
  return {
    tx: {
      readModels: {
        withMetadataBudget: () => ({
          folders: {
            areaSlots: async () => {
              reads += 1;
              return slots;
            },
          },
          metadataConsumption: () => ({ total: 0 }),
        }),
      },
    },
    reads: () => reads,
  };
};
const c = { settings: { tenantId: "t", limits: { maxFolderDepth: 8 } } };
const state = () => ({ readBudget: { metadataBytes: "1000" } });

test("the top of Public/Projects refuses every kind but a project and names the rule", async () => {
  // Through the base's own helper first: the top refuses every other kind.
  for (const kind of OTHER_KINDS)
    assert.equal(
      await kindsPlaceable(fake(TOP).tx, c, state(), "folder", [kind]),
      false,
      kind,
    );
  assert.deepEqual(kinds.OWN_SLOT_RULES, {
    "public-projects": "public-projects-only",
  });
  assert.ok(Object.isFrozen(kinds.OWN_SLOT_RULES));
  for (const kind of OTHER_KINDS)
    assert.deepEqual(
      ownSlotRefusal([kind], "public-projects"),
      { rule: "public-projects-only" },
      kind,
    );
  // A project is not refused by this rule (its own profile rule decides).
  assert.equal(ownSlotRefusal(["project"], "public-projects"), null);
  // One refused kind among several refuses the set.
  assert.deepEqual(ownSlotRefusal(["project", "diagram"], "public-projects"), {
    rule: "public-projects-only",
  });
  // A folder without an own slot (a project folder below) refuses nothing.
  for (const kind of OTHER_KINDS)
    assert.equal(ownSlotRefusal([kind], null), null, kind);
  // A folder moved there carries its documents in its own folder.
  assert.equal(
    ownSlotRefusal(["diagram"], "public-projects", { folderMove: true }),
    null,
  );
  // The Design root's refusal stays, unnamed, for a folder move too.
  assert.deepEqual(
    ownSlotRefusal(["theme"], "design-root", { folderMove: true }),
    { rule: null },
  );
  assert.equal(ownSlotRefusal(["diagram"], "design-root"), null);
});

test("the placement helpers (kindsPlaceable, kindsPlacementRefusal, requireKindsPlaceable) refuse the top with the rule and accept a project folder below", async () => {
  for (const kind of OTHER_KINDS) {
    assert.equal(
      await kindsPlaceable(fake(TOP).tx, c, state(), "folder", [kind]),
      false,
      kind,
    );
    const top = fake(TOP);
    assert.deepEqual(
      await kindsPlacementRefusal(top.tx, c, state(), "folder", [kind]),
      { rule: "public-projects-only" },
      kind,
    );
    await assert.rejects(
      requireKindsPlaceable(fake(TOP).tx, c, state(), "folder", [kind]),
      (error) => {
        assert.ok(error instanceof StoreError, kind);
        assert.equal(error.code, "invalid-input", kind);
        assert.equal(error.rule, "public-projects-only", kind);
        return true;
      },
    );
    // A document in a folder moved to the top keeps its own folder, so it
    // meets only what a project folder below the top would refuse.
    assert.deepEqual(
      await kindsPlacementRefusal(fake(TOP).tx, c, state(), "folder", [kind], {
        folderMove: true,
      }),
      await refusedBelowTop(kind),
      `${kind} in a moved folder`,
    );
  }
  // Inside a project folder below Public/Projects every ordinary kind stays.
  for (const kind of ["diagram", "component", "doc", "image", "story"]) {
    const below = fake(BELOW);
    assert.equal(
      await kindsPlacementRefusal(below.tx, c, state(), "folder", [kind]),
      null,
      kind,
    );
    await requireKindsPlaceable(fake(BELOW).tx, c, state(), "folder", [kind]);
  }
  // A project file is not refused by the kind rules at the top or below.
  assert.equal(
    await kindsPlacementRefusal(fake(TOP).tx, c, state(), "folder", [
      "project",
    ]),
    null,
  );
  assert.equal(
    await kindsPlacementRefusal(fake(BELOW).tx, c, state(), "folder", [
      "project",
    ]),
    null,
  );
  // Any other refusal carries no rule (the Catalog refusing a document).
  await assert.rejects(
    requireKindsPlaceable(fake(["catalog-root"]).tx, c, state(), "f", ["doc"]),
    (error) => error.code === "invalid-input" && !Object.hasOwn(error, "rule"),
  );
});

test("a create the facts prove outside Public reads no slots for the Projects rule alone", async () => {
  // A diagram or a component refuses only the top of Public/Projects, so in
  // a folder outside Public it reads nothing, as before DG-343 (the B4
  // schema-5 fixture creates one through today's service).
  for (const kind of ["diagram", "component"]) {
    const outside = fake(["personal-root"]);
    assert.equal(
      await kindsPlacementRefusal(outside.tx, c, state(), "folder", [kind], {
        outsidePublic: true,
      }),
      null,
      kind,
    );
    assert.equal(outside.reads(), 0, kind);
    // Without that proof the slots are read and the top still refuses it.
    const top = fake(TOP);
    assert.deepEqual(
      await kindsPlacementRefusal(top.tx, c, state(), "folder", [kind]),
      { rule: "public-projects-only" },
      kind,
    );
    assert.equal(top.reads(), 1, kind);
  }
  // A kind with another refusal still reads them outside Public.
  const doc = fake(["catalog-root"]);
  assert.deepEqual(
    await kindsPlacementRefusal(doc.tx, c, state(), "folder", ["doc"], {
      outsidePublic: true,
    }),
    { rule: null },
  );
  assert.equal(doc.reads(), 1);
});

// The refusal a kind meets below the top of Public/Projects anyway (its
// refusedSlots reach every folder below Public or the section).
async function refusedBelowTop(kind) {
  return kindsPlacementRefusal(fake(BELOW).tx, c, state(), "folder", [kind]);
}

test("proposal submit and approval: a new document of any kind but a project is not proposed to the top", () => {
  for (const kind of OTHER_KINDS) {
    assert.equal(folderProposalPlaceable(kind, TOP), false, kind);
  }
  // A project folder below takes a proposal of an ordinary kind.
  for (const kind of ["diagram", "component", "doc", "image", "story"])
    assert.equal(folderProposalPlaceable(kind, BELOW), true, kind);
  // The Public sections that take any kind still do.
  assert.equal(
    folderProposalPlaceable("diagram", ["public-assets", "public-root"]),
    true,
  );
  // A project passes this rule; the profile rule (project-placement) decides.
  assert.equal(folderProposalPlaceable("project", TOP), true);
});

test("the named refusals keep their HTTP answers and carry the rule for MCP", async () => {
  // Behaviour first: the helper itself refuses the top naming the rule.
  await assert.rejects(
    requireKindsPlaceable(fake(TOP).tx, c, state(), "folder", ["diagram"]),
    { code: "invalid-input", rule: "public-projects-only" },
  );
  const refusal = placement.placementRefused("public-projects-only");
  assert.equal(refusal.code, "invalid-input");
  assert.equal(refusal.rule, "public-projects-only");
  const http = writeError(refusal);
  assert.equal(http.status, 400);
  assert.equal(http.code, "invalid-request");
  assert.equal(Object.hasOwn(placement.placementRefused(), "rule"), false);
  assert.equal(reviews.REVISION_PROPOSED_RULE, "revision-already-proposed");
  const duplicate = writeError(
    Object.assign(new StoreError("conflict"), {
      rule: reviews.REVISION_PROPOSED_RULE,
    }),
  );
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.code, "conflict");
  // DG-547: a packaged design proposed alone.
  assert.equal(reviews.PACKAGE_MEMBER_RULE, "design-package-member");
  const packaged = writeError(
    Object.assign(new StoreError("conflict"), {
      rule: reviews.PACKAGE_MEMBER_RULE,
    }),
  );
  assert.equal(packaged.status, 409);
  assert.equal(packaged.code, "conflict");
});

test("every import path that refuses a placement names its rule (requireKindsPlaceable), never a bare invalid-input", async () => {
  // Structural: the import services need archives and their own stores; the
  // refusal itself is the helper's, proven above and on PostgreSQL.
  const files = [
    "import-services.mjs",
    "markdown-import-services.mjs",
    "file-import-services.mjs",
  ];
  for (const file of files) {
    const text = await readFile(
      new URL(`../../server/managed/${file}`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(
      text,
      /!\(await kindsPlaceable\([^)]*\)\)\)\s*throw new StoreError\("invalid-input"\)/,
      file,
    );
    assert.match(text, /await requireKindsPlaceable\(tx, c, state, /, file);
  }
  // The count of named placement checks per import path, so a refusal
  // path added or dropped is noticed.
  const expected = {
    // Shared document, private draft and (DG-572) files that belong together.
    "import-services.mjs": 3,
    "markdown-import-services.mjs": 2,
    "file-import-services.mjs": 1,
  };
  for (const file of files) {
    const text = await readFile(
      new URL(`../../server/managed/${file}`, import.meta.url),
      "utf8",
    );
    assert.equal(
      text.match(/await requireKindsPlaceable\(/g)?.length ?? 0,
      expected[file],
      file,
    );
  }
});
