/**
 * DG-323: the release story design moves from Public › Templates to Design › Story designs. The
 * decision (`storyDesignMoveStep`), the cheap check the delivery's first read makes
 * (`storyDesignMoveWaiting`, `starterStoryDesignMoveWaiting`) and which starter file is the story
 * design (`isStarterStoryDesign`). Scripted reads, no database; the move itself is proven by the
 * DB suite (scripts/integration/managed-starter-content.test.mjs).
 * Run: node --test scripts/tests/design-story-move.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  STORY_DESIGN_MOVE_AUDIT_ACTION,
  starterStoryDesignMoveWaiting,
  storyDesignMoveStep,
  storyDesignMoveWaiting,
} from "../../server/managed/design-story-move.mjs";
import {
  STARTER_STORY_DESIGN_SLOT,
  isStarterStoryDesign,
  readStarterContent,
  starterStoryDesignDelivery,
  starterTemplatesWaiting,
} from "../../server/managed/starter-seed.mjs";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";

const MANIFEST = "templates/corporate.story-template.yaml";
/**
 * The active pack's starter content with the core tests' own story design as its story design
 * (tests/fixtures/design/corporate.story-template.yaml, written under the shipped design's key):
 * the neutral base ships none, and a pack that ships one has its own check of it
 * (pack/<id>/checks/). A fresh folder, so the real starters stay untouched.
 */
const workspaceRoot = layeredWorkspace();
copyFileSync(
  fileURLToPath(
    new URL(
      "../../tests/fixtures/design/corporate.story-template.yaml",
      import.meta.url,
    ),
  ),
  join(workspaceRoot, MANIFEST),
);
const FORMER = "templates/corporate.presentation-template.yaml";
const T = "f-templates";
const S = "f-stories";

test("DG-323: the story design starter is the one starter that moves, into slot design-stories", async () => {
  assert.equal(STARTER_STORY_DESIGN_SLOT, "design-stories");
  const files = await readStarterContent(workspaceRoot);
  const designs = files.filter(isStarterStoryDesign).map((f) => f.path);
  assert.deepEqual(designs, [MANIFEST]);
  assert.equal(isStarterStoryDesign(null), false);
  assert.equal(
    isStarterStoryDesign({ kind: "story-template", group: "examples" }),
    false,
  );
  assert.equal(
    isStarterStoryDesign({ kind: "story", group: "templates" }),
    false,
  );
});

test("DG-323: the move decision: moved once from Templates, never against a person's later move", () => {
  const step = (doc, marked = false, stories = S) =>
    storyDesignMoveStep({
      doc,
      marked,
      templatesFolderId: T,
      storiesFolderId: stories,
    });
  assert.equal(step(null), "absent");
  assert.equal(step({ folderId: T, deletedAt: "2026-11-01" }), "absent");
  assert.equal(step({ folderId: T }), "move");
  // Moved before: never again, also when someone moved it back to Templates.
  assert.equal(step({ folderId: T }, true), "existing");
  assert.equal(step({ folderId: S }, true), "existing");
  // Already in Story designs without the marker (an interrupted move): only the marker.
  assert.equal(step({ folderId: S }), "mark");
  // Someone put it elsewhere: left alone.
  assert.equal(step({ folderId: "f-other" }), "elsewhere");
  // No Story designs folder: nothing to move into.
  assert.equal(step({ folderId: T }, false, null), "elsewhere");
  assert.equal(
    storyDesignMoveStep({
      doc: { folderId: T },
      marked: false,
      templatesFolderId: null,
      storiesFolderId: S,
    }),
    "elsewhere",
  );
});

/** A scripted read transaction: `published` delivery key to id, `records` id to record. */
function scriptedTx({ published = {}, records = {}, marked = [] }) {
  const asked = [];
  return {
    asked,
    starterDeliveries: {
      publishedDocument: async ({ key }) => published[key] ?? null,
    },
    readModels: {
      documents: {
        getProjectionRecord: async ({ id }) => {
          if (!records[id])
            throw Object.assign(new Error("gone"), { code: "not-found" });
          return records[id];
        },
      },
    },
    audit: {
      recorded: async ({ resourceId, action }) => {
        asked.push({ resourceId, action });
        return marked.includes(resourceId);
      },
    },
  };
}

test("DG-323: a move is waiting only for an unmarked delivered story design directly in Templates", async () => {
  const folderIds = { templates: T };
  const tx = scriptedTx({});
  assert.equal(
    await storyDesignMoveWaiting(tx, {
      record: { id: "d1", folderId: T },
      folderIds,
    }),
    true,
  );
  assert.deepEqual(tx.asked, [
    { resourceId: "d1", action: STORY_DESIGN_MOVE_AUDIT_ACTION },
  ]);
  assert.equal(
    await storyDesignMoveWaiting(scriptedTx({ marked: ["d1"] }), {
      record: { id: "d1", folderId: T },
      folderIds,
    }),
    false,
  );
  assert.equal(
    await storyDesignMoveWaiting(tx, {
      record: { id: "d1", folderId: S },
      folderIds,
    }),
    false,
  );
  assert.equal(
    await storyDesignMoveWaiting(tx, { record: null, folderIds }),
    false,
  );
  assert.equal(
    await storyDesignMoveWaiting(tx, {
      record: { id: "d1", folderId: T },
      folderIds: {},
    }),
    false,
  );
});

test("DG-323: the delivery's first read sees a move due from the starter's delivered document", async () => {
  const files = await readStarterContent(workspaceRoot);
  const folderIds = { templates: T };
  const due = scriptedTx({
    published: { [MANIFEST]: "d1" },
    records: { d1: { id: "d1", folderId: T } },
  });
  assert.equal(
    await starterStoryDesignMoveWaiting(due, {
      tenantId: "t",
      files,
      folderIds,
    }),
    true,
  );
  for (const [label, tx] of [
    [
      "moved",
      scriptedTx({
        published: { [MANIFEST]: "d1" },
        records: { d1: { id: "d1", folderId: S } },
      }),
    ],
    [
      "marked",
      scriptedTx({
        published: { [MANIFEST]: "d1" },
        records: { d1: { id: "d1", folderId: T } },
        marked: ["d1"],
      }),
    ],
    ["never delivered", scriptedTx({})],
    ["purged", scriptedTx({ published: { [MANIFEST]: "d1" }, records: {} })],
  ])
    assert.equal(
      await starterStoryDesignMoveWaiting(tx, {
        tenantId: "t",
        files,
        folderIds,
      }),
      false,
      label,
    );
});

test("DG-323: the starter's copy is found under its key, then under the key before the story rename", async () => {
  const file = { path: MANIFEST };
  const find = (published) =>
    starterStoryDesignDelivery(scriptedTx({ published }), {
      tenantId: "t",
      file,
    });
  assert.deepEqual(await find({ [FORMER]: "d-old" }), {
    key: FORMER,
    documentId: "d-old",
  });
  assert.deepEqual(await find({ [MANIFEST]: "d-new", [FORMER]: "d-old" }), {
    key: MANIFEST,
    documentId: "d-new",
  });
  // No `published` delivery under either key (a person's document recorded as `existing`).
  assert.equal(await find({}), null);
});

test("DG-323: a pre-rename copy in Templates is due a move, and due the patch when older", async () => {
  const files = await readStarterContent(workspaceRoot);
  const folderIds = { templates: T };
  const held = {
    published: { [FORMER]: "d-old" },
    records: { "d-old": { id: "d-old", folderId: T, publicationId: "p-old" } },
  };
  assert.equal(
    await starterStoryDesignMoveWaiting(scriptedTx(held), {
      tenantId: "t",
      files,
      folderIds,
    }),
    true,
  );
  assert.equal(
    await starterStoryDesignMoveWaiting(
      scriptedTx({ ...held, marked: ["d-old"] }),
      { tenantId: "t", files, folderIds },
    ),
    false,
    "moved once: the marker holds for a pre-rename copy too",
  );
  const shipped = files.find((f) => f.path === MANIFEST).yaml;
  const older = shipped.replace(/^version: 1\.2\.0$/m, "version: 1.1.1");
  assert.notEqual(older, shipped);
  const withText = (text, revisionId) => ({
    ...scriptedTx(held),
    presentationTemplates: {
      templatePublication: async () => ({ revisionId }),
      revisionText: async () => ({ text }),
    },
  });
  assert.equal(
    await starterTemplatesWaiting(withText(older, "r-move-older"), {
      tenantId: "t",
      files,
    }),
    true,
  );
  assert.equal(
    await starterTemplatesWaiting(withText(shipped, "r-move-shipped"), {
      tenantId: "t",
      files,
    }),
    false,
  );
});
