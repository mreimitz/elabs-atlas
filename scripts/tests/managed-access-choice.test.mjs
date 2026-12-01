/**
 * DG-506: General access and the people reached through a folder above, as data
 * (`src/managed/access-choice.ts`). The dialog works against a server before DG-506 too: the
 * value is derived when the server does not report it. The client reading and sending them is
 * `managed-access-client.test.mjs`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const choice = await load("src/managed/access-choice.ts");

const TENANT = "00000000-0000-4000-8000-000000000001";
const FOLDER = "00000000-0000-4000-8000-0000000000f1";
const ABOVE = "00000000-0000-4000-8000-0000000000f2";
const DOC = "00000000-0000-4000-8000-0000000000a1";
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
  "00000000-0000-4000-8000-0000000000b2",
);
const CAL = principal("user", "00000000-0000-4000-8000-0000000000c1", "Cal");
const TEAM = principal("group", "00000000-0000-4000-8000-0000000000d1", "Team");
const EVERYONE = principal(
  "everyone-signed-in",
  TENANT,
  "Everyone signed in to Atlas",
);
const grant = (p, role, id = "00000000-0000-4000-8000-000000000099") => ({
  id,
  principal: p,
  role,
});
const inherited = (p, role, folderId, name) => ({
  principal: p,
  role,
  through: { folderId, name },
});

test("General access: the server's value wins, else the grant, else the access mode", () => {
  const of = (args) =>
    choice.generalAccessOf({ kind: "folder", grants: [], ...args });
  assert.equal(of({ accessMode: "restricted" }), "listed");
  assert.equal(of({ accessMode: "inherited" }), "parent");
  assert.equal(
    of({ accessMode: "restricted", grants: [grant(EVERYONE, "reader")] }),
    "everyone",
  );
  assert.equal(
    of({ accessMode: "inherited", reported: "listed" }),
    "listed",
    "a reported value is taken as it is",
  );
  // A single item has no restricted mode: Everyone signed in or Same as its folder.
  assert.equal(
    choice.generalAccessOf({
      kind: "document",
      accessMode: "restricted",
      grants: [grant(BEA, "reader")],
    }),
    "parent",
  );
});

test("General access offers: a folder three, a root no Same as, an item two, Public none", () => {
  const values = (args) => choice.generalOptions(args).map((o) => o.value);
  assert.deepEqual(
    values({ kind: "folder", curated: false, parent: { name: "Team" } }),
    ["listed", "everyone", "parent"],
  );
  const named = choice.generalOptions({
    kind: "folder",
    curated: false,
    parent: { name: "Team" },
  });
  assert.equal(named[0].label, "Only people listed");
  assert.equal(named[0].hint, "Nobody else at your company can open it");
  assert.equal(named[1].label, "Everyone signed in to Atlas");
  assert.equal(named[1].hint, "Everyone signed in can open it (Reader)");
  assert.equal(named[2].label, "Same as “Team”");
  assert.equal(named[2].hint, "Who has access to “Team” has access here");
  // A Personal root: no folder above.
  assert.deepEqual(values({ kind: "folder", curated: false, parent: null }), [
    "listed",
    "everyone",
  ]);
  // An item: no Only people listed; Same as its folder.
  assert.deepEqual(
    values({ kind: "document", curated: false, parent: { name: "Team" } }),
    ["everyone", "parent"],
  );
  // A folder above the person may not read is not named.
  assert.equal(
    choice.generalOptions({
      kind: "folder",
      curated: false,
      parent: { name: null },
    })[2].label,
    "Same as the folder above",
  );
  // Public, Catalog and Design keep their own rows.
  assert.deepEqual(
    values({ kind: "folder", curated: true, parent: { name: "Team" } }),
    [],
  );
});

test("Everyone signed in is the choice, not a row: split on read, added back on save", () => {
  const rows = [grant(BEA, "folder-owner"), grant(EVERYONE, "reader")];
  const { rows: people, everyone } = choice.splitEveryone(rows);
  assert.deepEqual(
    people.map((r) => r.principal.displayName),
    ["Bea Author"],
  );
  assert.equal(everyone.principal.type, "everyone-signed-in");
  const row = { principal: EVERYONE, role: "reader" };
  assert.deepEqual(
    choice.rowsForChoice(people, "everyone", row).map((r) => r.principal.type),
    ["user", "everyone-signed-in"],
  );
  for (const value of ["listed", "parent"])
    assert.deepEqual(
      choice.rowsForChoice(rows, value, row).map((r) => r.principal.type),
      ["user"],
      value,
    );
  assert.equal(choice.accessModeFor("listed", "inherited"), "restricted");
  assert.equal(choice.accessModeFor("parent", "restricted"), "inherited");
  assert.equal(choice.accessModeFor("everyone", "restricted"), "restricted");
  assert.equal(choice.accessModeFor("everyone", "inherited"), "inherited");
});

test("A folder save sends General access only to a server that reported it, never Same as on a root", () => {
  assert.equal(
    choice.generalToSend({
      reported: true,
      choice: "everyone",
      hasParent: true,
    }),
    "everyone",
  );
  assert.equal(
    choice.generalToSend({
      reported: false,
      choice: "listed",
      hasParent: true,
    }),
    undefined,
  );
  assert.equal(
    choice.generalToSend({
      reported: true,
      choice: "parent",
      hasParent: false,
    }),
    undefined,
  );
});

test("Inherited rows: one per principal, hidden when listed here with an equal or higher role", () => {
  const list = [
    inherited(BEA, "contributor", ABOVE, "Team"),
    inherited(CAL, "folder-owner", ABOVE, null),
    inherited(TEAM, "reader", ABOVE, "Team"),
    inherited(BEA, "reader", FOLDER, "Division"),
  ];
  const shown = choice.visibleInherited(list, [
    { principal: TEAM, role: "contributor" },
    { principal: CAL, role: "reader" },
  ]);
  assert.deepEqual(
    shown.map((r) => [r.principal.displayName, r.role]),
    [
      ["Bea Author", "contributor"],
      // Listed with a lower role: the higher role reached through above still shows.
      ["Cal", "folder-owner"],
    ],
  );
  assert.equal(choice.throughLine(shown[0].through), "Through “Team”");
  assert.equal(choice.throughLine(shown[1].through), "Through a folder above");
  // Equal role listed here: hidden.
  assert.deepEqual(
    choice.visibleInherited(list.slice(0, 1), [
      { principal: BEA, role: "contributor" },
    ]),
    [],
  );
});

test("The client's own walk becomes the same list: highest role, nearest folder on a tie", () => {
  const near = { id: FOLDER, name: "Team" };
  const far = { id: ABOVE, name: "Division" };
  const hidden = { id: DOC, name: "Secret" };
  const row = (p, role) => ({
    key: p.objectId,
    principal: p,
    role,
    saved: true,
    inert: false,
  });
  const { rows, unreadable } = choice.inheritedFromSources([
    { folder: near, rows: [row(BEA, "reader"), row(CAL, "contributor")] },
    { folder: hidden, rows: null },
    { folder: far, rows: [row(BEA, "folder-owner"), row(CAL, "contributor")] },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.principal.displayName, r.role, r.through.name]),
    [
      ["Bea Author", "folder-owner", "Division"],
      ["Cal", "contributor", "Team"],
    ],
  );
  assert.deepEqual(unreadable, [hidden]);
});
