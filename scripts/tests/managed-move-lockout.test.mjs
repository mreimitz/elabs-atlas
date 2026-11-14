import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { decideLockout } from "../../server/managed/move-lockout.mjs";
import { EVERYONE_SIGNED_IN } from "../../server/managed/policy.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

/**
 * DG-132 (owner decisions 2026-10-27): the pure lockout decision. A move or
 * access change locks people out when someone who can open a diagram D now,
 * and still could after the change, can read a component D uses now and
 * could not after it. The PostgreSQL side (pins, chains, refusals, what a
 * mover learns) is scripts/integration/managed-move-lockout.test.mjs.
 */
const tenantId = randomUUID();
const user = (objectId = randomUUID()) => ({
  tenantId,
  type: "user",
  objectId,
});
const group = () => ({ tenantId, type: "group", objectId: randomUUID() });
const everyone = { tenantId, type: EVERYONE_SIGNED_IN, objectId: tenantId };
const [ANNA, BEN, CAROL] = [user(), user(), user()];

/** Restricted top-level folders, each granting `principals`. */
function state(spec, documentFolders = {}) {
  const folders = new Map(),
    grants = new Map();
  for (const [id, { parentId = null, principals = [] }] of Object.entries(
    spec,
  )) {
    folders.set(id, {
      parentId,
      accessMode: parentId ? "inherited" : "restricted",
    });
    grants.set(id, principals);
  }
  return {
    folders,
    grants,
    documentFolder: (docId, folderId) => documentFolders[docId] ?? folderId,
  };
}
const pin = (extra = {}) => ({
  sourceId: "map",
  sourceFolderId: "atelier",
  sourceVisibility: "shared",
  sourceAuthorObjectId: ANNA.objectId,
  targetId: "part",
  targetFolderId: "parts",
  ...extra,
});
const decide = (before, after, uses = [pin()]) =>
  decideLockout({ tenantId, uses, before, after });

test("a reader of the diagram who loses the part is locked out; one who keeps it is not", () => {
  const before = state({
    atelier: { principals: [ANNA, BEN] },
    parts: { principals: [ANNA, BEN] },
    vault: { principals: [ANNA] },
    open: { principals: [ANNA, BEN] },
  });
  const after = (to) => ({
    ...before,
    documentFolder: (id, f) => (id === "part" ? to : f),
  });
  assert.equal(decide(before, after("vault")), true);
  assert.equal(decide(before, after("open")), false);
  // Nobody uses it: nothing to lock anyone out of.
  assert.equal(decide(before, after("vault"), []), false);
});

test("a person who could not read the part before loses nothing", () => {
  // Ben reads the diagram but never could read the part.
  const spec = {
    atelier: { principals: [ANNA, BEN] },
    parts: { principals: [ANNA] },
    vault: { principals: [ANNA] },
  };
  assert.equal(decide(state(spec), state(spec, { part: "vault" })), false);
});

test("a private diagram counts its author only", () => {
  const spec = {
    atelier: { principals: [ANNA, BEN] },
    parts: { principals: [ANNA, BEN] },
    vault: { principals: [ANNA] },
  };
  const before = state(spec);
  const after = state(spec, { part: "vault" });
  // Ben reads the folder but not Anna's private diagram: no lockout.
  assert.equal(
    decide(before, after, [pin({ sourceVisibility: "private" })]),
    false,
  );
  // Ben's own private diagram: he is its reader and loses the part.
  assert.equal(
    decide(before, after, [
      pin({
        sourceVisibility: "private",
        sourceAuthorObjectId: BEN.objectId,
      }),
    ]),
    true,
  );
  // A private diagram whose author is unknown has no reader to lock out.
  assert.equal(
    decide(before, after, [
      pin({ sourceVisibility: "private", sourceAuthorObjectId: null }),
    ]),
    false,
  );
});

test("everyone signed in and groups are principals like people", () => {
  const team = group();
  const before = state({
    atelier: { principals: [ANNA, everyone] },
    parts: { principals: [ANNA, everyone] },
    vault: { principals: [ANNA] },
    wide: { principals: [everyone] },
    teamroom: { principals: [team, ANNA] },
  });
  const to = (folder) => ({
    ...before,
    documentFolder: (id, f) => (id === "part" ? folder : f),
  });
  assert.equal(decide(before, to("vault")), true);
  // Everyone signed in reads the destination: nobody loses the part.
  assert.equal(decide(before, to("wide")), false);
  // The diagram's group readers lose the part when only people keep it.
  const grouped = state({
    atelier: { principals: [ANNA, team] },
    parts: { principals: [ANNA, team] },
    vault: { principals: [ANNA] },
    teamroom: { principals: [team, ANNA] },
  });
  const moved = (folder) => ({
    ...grouped,
    documentFolder: (id, f) => (id === "part" ? folder : f),
  });
  assert.equal(decide(grouped, moved("vault")), true);
  assert.equal(decide(grouped, moved("teamroom")), false);
});

test("a reader who may read the part only through a dropped group is warned about (warn when unsure)", () => {
  // Owner decision 2026-10-27: Anna reads the part only through Team; her
  // diagram's folder names Anna directly. A move that drops Team warns,
  // although the server cannot tell whether Anna is in Team.
  const team = group();
  const before = state({
    atelier: { principals: [ANNA] },
    parts: { principals: [team] },
    vault: { principals: [BEN] },
    teamroom: { principals: [team] },
    annas: { principals: [ANNA, BEN] },
  });
  const to = (folder) => ({
    ...before,
    documentFolder: (id, f) => (id === "part" ? folder : f),
  });
  assert.equal(decide(before, to("vault")), true);
  // Team still reads the destination: nothing rests on a dropped group.
  assert.equal(decide(before, to("teamroom")), false);
  // The new folder names Anna herself: she keeps the part whatever Team does.
  assert.equal(decide(before, to("annas")), false);
});

test("someone who also loses the diagram itself is not counted", () => {
  // Anna and Ben read both; the diagram and part move together into Vault.
  const spec = {
    atelier: { principals: [ANNA, BEN] },
    parts: { principals: [ANNA, BEN] },
    vault: { principals: [ANNA] },
  };
  const before = state(spec);
  assert.equal(
    decide(before, state(spec, { part: "vault", map: "vault" })),
    false,
  );
});

test("inherited folders read their parents' grants up to the first restricted one", () => {
  const before = state({
    atelier: { principals: [ANNA, BEN] },
    parts: { principals: [ANNA, BEN] },
    shelf: { parentId: "parts", principals: [CAROL] },
    vault: { principals: [ANNA] },
  });
  const moveShelf = (parentId) => {
    const folders = new Map(before.folders);
    folders.set("shelf", { ...folders.get("shelf"), parentId });
    return { ...before, folders };
  };
  const shelved = [pin({ targetFolderId: "shelf" })];
  assert.equal(decide(before, moveShelf("vault"), shelved), true);
  assert.equal(decide(before, moveShelf("atelier"), shelved), false);
  // A narrower access list on the part's folder.
  const narrowed = state({
    atelier: { principals: [ANNA, BEN] },
    parts: { principals: [ANNA] },
    shelf: { parentId: "parts", principals: [CAROL] },
    vault: { principals: [ANNA] },
  });
  assert.equal(decide(before, narrowed), true);
  assert.equal(decide(before, before), false);
});

test("a broken folder chain fails closed as unavailable", () => {
  const loop = {
    folders: new Map([
      ["a", { parentId: "b", accessMode: "inherited" }],
      ["b", { parentId: "a", accessMode: "inherited" }],
    ]),
    grants: new Map(),
    documentFolder: (_id, f) => f,
  };
  assert.throws(
    () =>
      decide(loop, loop, [pin({ sourceFolderId: "a", targetFolderId: "a" })]),
    (e) => e instanceof StoreError && e.code === "unavailable",
  );
  const missing = state({});
  assert.throws(
    () => decide(missing, missing),
    (e) => e instanceof StoreError && e.code === "unavailable",
  );
});
