import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/managed/access-model.ts");
const { grantsInput } = await load("src/managed/share-dialog.tsx");

const TENANT = "00000000-0000-4000-8000-000000000001";
const principal = (type, objectId, displayName, subjectId = null) => ({
  type,
  tenantId: TENANT,
  objectId,
  displayName,
  subjectId,
});
const BEA = principal(
  "user",
  "00000000-0000-4000-8000-0000000000b1",
  "Bea Author",
  "subject-bea",
);
const CAL = principal("user", "00000000-0000-4000-8000-0000000000c1", "Cal");
const TEAM = principal("group", "00000000-0000-4000-8000-0000000000d1", "Team");
const EVERYONE = principal("everyone-signed-in", TENANT, "Everyone");
const grants = [
  { id: "g1", principal: BEA, role: "folder-owner" },
  { id: "g2", principal: CAL, role: "reader" },
  { id: "g3", principal: TEAM, role: "reader" },
  { id: "g4", principal: EVERYONE, role: "reader" },
];

test("inside Public only a person's co-owner grant counts; the rest are inert and dropped on save", () => {
  const rows = model.accessRows(grants, true);
  assert.deepEqual(
    rows.map((row) => [row.key, row.role, row.saved, row.inert]),
    [
      ["g1", "folder-owner", true, false],
      ["g2", "reader", true, true],
      ["g3", "reader", true, true],
      ["g4", "reader", true, true],
    ],
  );
  const kept = model.rowsToSave(rows);
  assert.deepEqual(
    kept.map((row) => row.key),
    ["g1"],
  );
  const body = grantsInput("inherited", kept);
  const validate = managedValidator("SetGrants");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.equal(body.grants.length, 1);
  assert.equal(body.owners.length, 1);
});

test("a hidden Public folder keeps a person's Reader grant; groups and everyone stay inert (owner request 2026-11-06)", () => {
  const rows = model.accessRows(grants, true, true);
  assert.deepEqual(
    rows.map((row) => [row.key, row.inert]),
    [
      ["g1", false],
      ["g2", false],
      ["g3", true],
      ["g4", true],
    ],
  );
  assert.deepEqual(
    model.rowsToSave(rows).map((row) => row.key),
    ["g1", "g2"],
  );
  assert.deepEqual(model.rolesFor("user", true, true), [
    "reader",
    "folder-owner",
  ]);
  assert.deepEqual(model.rolesFor("group", true, true), []);
  assert.deepEqual(model.addRoles(true, true), ["reader", "folder-owner"]);
});

test("outside Public every grant counts and is saved", () => {
  const rows = model.accessRows(grants, false);
  assert.equal(
    rows.some((row) => row.inert),
    false,
  );
  assert.equal(model.rowsToSave(rows).length, 4);
});

test("roles offered per principal and in the add row", () => {
  assert.deepEqual(model.rolesFor("user", false), [
    "reader",
    "contributor",
    "folder-owner",
  ]);
  assert.deepEqual(model.rolesFor("group", false), ["reader", "contributor"]);
  assert.deepEqual(model.rolesFor("everyone-signed-in", false), ["reader"]);
  assert.deepEqual(model.rolesFor("user", true), ["folder-owner"]);
  assert.deepEqual(model.rolesFor("group", true), []);
  assert.deepEqual(model.rolesFor("everyone-signed-in", true), []);
  assert.deepEqual(model.addRoles(false), [
    "reader",
    "contributor",
    "folder-owner",
  ]);
  assert.deepEqual(model.addRoles(true), ["folder-owner"]);
});

test("a row added in the dialog is unsaved, live and keyed by identity", () => {
  assert.deepEqual(model.newRow(CAL, "folder-owner"), {
    key: `new:user:${CAL.objectId}`,
    principal: CAL,
    role: "folder-owner",
    saved: false,
    inert: false,
  });
});

test("removing yourself warns only when you would stop managing the folder", () => {
  const leaving = (inPublic, administrator, coOwnsAbove) =>
    model.confirmLeaving({
      leaving: true,
      inPublic,
      administrator,
      coOwnsAbove,
    });
  // Outside Public a listed owner who leaves the list stops managing it, administrator or not.
  assert.equal(leaving(false, false, false), true);
  assert.equal(leaving(false, true, false), true);
  // Inside Public an administrator manages by role, and a co-owner of a folder above keeps it.
  assert.equal(leaving(true, true, false), false);
  assert.equal(leaving(true, false, true), false);
  assert.equal(leaving(true, false, false), true);
  assert.equal(
    model.confirmLeaving({
      leaving: false,
      inPublic: false,
      administrator: false,
      coOwnsAbove: false,
    }),
    false,
  );
});
