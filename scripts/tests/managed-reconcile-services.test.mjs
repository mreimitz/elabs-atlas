import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createReconcileServices } from "../../server/managed/reconcile-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { MERGE_LIMITS } from "../../server/managed/three-way-merge.mjs";

const tenantId = randomUUID();
const ids = {
  proposal: randomUUID(),
  copy: randomUUID(),
  target: randomUUID(),
  submitted: randomUUID(),
  head: randomUUID(),
  base: randomUUID(),
  current: randomUUID(),
};
const BASE = `diagram: "1"\ntitle: Payments\na: 1\nb: 1\n`;
const OURS = `diagram: "1"\ntitle: Payments\na: 2\nb: 1\n`;
const THEIRS = `diagram: "1"\ntitle: Payments\na: 1\nb: 2\n`;

function setup({ save, plan = {}, yaml = {}, renamedReferences } = {}) {
  const calls = { save: [] };
  const services = createReconcileServices({
    tenantId,
    reviewServices: {
      async reconcilePlan() {
        return {
          proposalId: ids.proposal,
          targetDocumentId: ids.target,
          kind: "diagram",
          submittedDocumentId: ids.copy,
          submittedRevisionId: ids.submitted,
          expectedPublicationId: ids.base,
          currentPublicationId: ids.current,
          documentVersion: "3",
          head: {
            id: ids.head,
            contentHash: "sha256:none",
            reviewBasePublicationId: ids.base,
          },
          ...plan,
        };
      },
      renamedReferences,
    },
    readServices: {
      async review() {
        return {
          submitted: {
            root: {
              revisionId: ids.submitted,
              yaml: yaml.ours ?? OURS,
              schemaVersion: "1",
            },
          },
          base: { root: { yaml: yaml.base ?? BASE } },
        };
      },
      async publicationSnapshot() {
        return { snapshot: { root: { yaml: yaml.theirs ?? THEIRS } } };
      },
    },
    contentServices: {
      async save(args) {
        calls.save.push(args);
        if (save) return save(args);
        return { value: { id: randomUUID() } };
      },
    },
  });
  const reconcile = (input = { expectedRevisionId: ids.head }) =>
    services.reconcile({
      actor: { id: randomUUID() },
      proposalId: ids.proposal,
      input,
      ifMatch: `"${"a".repeat(43)}"`,
      requestId: randomUUID(),
    });
  return { reconcile, calls };
}

const code = (expected) => (error) => {
  assert.equal(error?.name, "StoreError");
  assert.equal(error.code, expected);
  return true;
};

test("reconcile saves a clean merge on the copy head", async () => {
  const { reconcile, calls } = setup();
  const result = await reconcile();
  assert.equal(result.outcome, "reconciled");
  assert.equal(calls.save.length, 1);
  assert.equal(calls.save[0].input.expectedRevisionId, ids.head);
  assert.equal(calls.save[0].input.reviewBasePublicationId, ids.current);
});

test("an expectedRevisionId that is not the copy head is 409 conflict and saves nothing", async () => {
  const { reconcile, calls } = setup();
  await assert.rejects(
    reconcile({ expectedRevisionId: randomUUID() }),
    code("conflict"),
  );
  assert.equal(calls.save.length, 0);
});

test("a copy saved between plan and save (derived ETag stale) is 409, not 412", async () => {
  const { reconcile } = setup({
    save: () => {
      throw new StoreError("precondition-failed");
    },
  });
  await assert.rejects(reconcile(), code("conflict"));
});

test("inputs over the combined merge cap are 413 content-too-large and save nothing", async () => {
  const third = Math.floor(MERGE_LIMITS.maxInputBytes / 3);
  const pad = (text) => `${text}# ${"x".repeat(third)}\n`;
  const { reconcile, calls } = setup({
    yaml: { base: pad(BASE), ours: pad(OURS), theirs: pad(THEIRS) },
  });
  await assert.rejects(reconcile(), code("content-too-large"));
  assert.equal(calls.save.length, 0);
});

test("other save failures pass through unchanged", async () => {
  for (const failure of ["stale-base", "invalid-content", "not-found"]) {
    const { reconcile } = setup({
      save: () => {
        throw new StoreError(failure);
      },
    });
    await assert.rejects(reconcile(), code(failure));
  }
});

// DG-574: the target's chart that came from the copy is the copy's own chart.
test("a chart the target got from the copy merges as the copy's own chart", async () => {
  const mine = randomUUID(),
    theirs = randomUUID();
  const text = (chart, first, last) =>
    `${first}\n\n::chart-asset{ref=ws/${chart}}\n\n${last}\n`;
  const { reconcile, calls } = setup({
    plan: { kind: "doc", chartIds: { [theirs]: mine } },
    yaml: {
      base: text(theirs, "One.", "Two."),
      ours: text(mine, "One, mine.", "Two."),
      theirs: text(theirs, "One.", "Two, theirs."),
    },
    renamedReferences: async ({ kind, text: from, ids: names }) => {
      assert.equal(kind, "doc");
      return from.replaceAll(theirs, names[theirs]);
    },
  });
  assert.equal((await reconcile()).outcome, "reconciled");
  assert.equal(
    calls.save[0].input.yaml,
    text(mine, "One, mine.", "Two, theirs."),
  );
});

// DG-315: a Markdown document merges line by line, never as YAML.
test("a Markdown document reconciles line by line", async () => {
  const base = "# Payments\n\nIntro.\n\nDetails.\n";
  const { reconcile, calls } = setup({
    plan: { kind: "doc" },
    yaml: {
      base,
      ours: "# Payments\n\nIntro, reworded.\n\nDetails.\n",
      theirs: "# Payments\n\nIntro.\n\nDetails, extended.\n",
    },
  });
  const result = await reconcile();
  assert.equal(result.outcome, "reconciled");
  assert.equal(
    calls.save[0].input.yaml,
    "# Payments\n\nIntro, reworded.\n\nDetails, extended.\n",
  );
});

test("a Markdown clash is reported by line and saves nothing", async () => {
  const { reconcile, calls } = setup({
    plan: { kind: "doc" },
    yaml: {
      base: "# Payments\n\nIntro.\n",
      ours: "# Payments\n\nIntro A.\n",
      theirs: "# Payments\n\nIntro B.\n",
    },
  });
  const result = await reconcile();
  assert.equal(result.outcome, "conflicts");
  assert.deepEqual(result.conflicts, [
    { path: [3], base: "Intro.\n", ours: "Intro A.\n", theirs: "Intro B.\n" },
  ]);
  assert.equal(calls.save.length, 0);
});

test("a brand template is never reconciled", async () => {
  const { reconcile, calls } = setup({
    plan: { kind: "story-template" },
  });
  await assert.rejects(reconcile(), code("invalid-input"));
  assert.equal(calls.save.length, 0);
});
