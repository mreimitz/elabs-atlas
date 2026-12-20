// DG-611: the folder design system model: banner words, the Properties choice, move toast and
// the Design home sections. Pure logic, run as it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/managed/folder-design-model.ts");
const home = await load("src/design/design-system-model.ts");
const fixtures = await load("src/design/design-system-fixtures.ts");
const pin = await load("src/story-player/compare/template-pin.ts");

const A = "11111111-1111-4111-8111-111111111111";
const F1 = "22222222-2222-4222-8222-222222222222";
const state = (packageId, folderId, inherited) => ({
  folderId: F1,
  own: null,
  nearest: { packageId, folderId, inherited },
});

test("the banner says own or from the parent, and nothing for an unreadable system", () => {
  const name = (id) => (id === F1 ? "Customers" : null);
  assert.equal(
    model.folderBanner(state(A, F1, false), name).chip,
    "Design system of this folder",
  );
  assert.equal(
    model.folderBanner(state(A, F1, true), name).chip,
    "From Customers",
  );
  assert.equal(model.folderBanner(state(null, F1, true), name), null);
  assert.equal(model.folderBanner(null, name), null);
});

test("the count sentence appears only when the counts are known", () => {
  assert.equal(model.bannerCounts(null), null);
  assert.equal(
    model.bannerCounts({ follow: 3, own: 1 }),
    "3 of 4 assets follow it; 1 keep their own choice.",
  );
});

test("a subfolder names its inherited system, an own one is left alone", () => {
  assert.equal(
    model.subfolderLabel("Acme", state(A, F1, true)),
    "Acme · from parent",
  );
  assert.equal(model.subfolderLabel("Acme", state(A, F1, false)), "Acme");
  assert.equal(model.subfolderLabel("Acme", null), "Acme");
});

test("only an owner is offered Change and Clear", () => {
  assert.equal(model.canManageDesignSystem(["a"], "a"), true);
  assert.equal(model.canManageDesignSystem(["a"], "b"), false);
  assert.equal(model.canManageDesignSystem(["a"], null), false);
});

test("follow is no key, `follow` or blank; anything else is an own choice", () => {
  const systems = [{ id: A, name: "acme", official: false }];
  const none = new Map();
  for (const value of [null, "", "follow", "  "])
    assert.deepEqual(model.selectedChoice(value, systems, none), {
      kind: "follow",
    });
  assert.deepEqual(model.selectedChoice("acme", systems, none), {
    kind: "system",
    id: A,
    name: "acme",
  });
  assert.deepEqual(model.selectedChoice("other", systems, none), {
    kind: "system",
    id: null,
    name: "other",
  });
});

test("an own choice is the member named like the system, else the first by name", () => {
  const system = {
    name: "acme",
    members: [
      { kind: "document-design", name: "b-doc" },
      { kind: "document-design", name: "acme" },
      { kind: "story-template", name: "s" },
    ],
  };
  assert.equal(model.ownChoiceName("document", system), "acme");
  assert.equal(model.ownChoiceName("story", system), "s");
  assert.equal(model.ownChoiceName("diagram", system), null);
});

test("systems are searched by name or label, official first", () => {
  const rows = [
    { name: "zeta", label: "Zeta", official: false },
    { name: "alpha", label: "Alpha", official: false },
    { name: "corp", label: "Corporate", official: true },
  ];
  assert.deepEqual(
    model.searchSystems(rows, "").map((r) => r.name),
    ["corp", "alpha", "zeta"],
  );
  assert.deepEqual(
    model.searchSystems(rows, "ZET").map((r) => r.name),
    ["zeta"],
  );
});

test("the split counts assets that name their own design", () => {
  assert.deepEqual(
    model.followSplit([
      { named: null },
      { named: "follow" },
      { named: "acme" },
    ]),
    { follow: 2, own: 1 },
  );
});

test("a move names the new system only for an asset that follows and whose nearest changed", () => {
  const nameOf = (id) => (id === A ? "Acme" : null);
  const from = state(null, null, false);
  const to = state(A, F1, false);
  assert.equal(model.moveToastName({ follows: true, from, to, nameOf }), "Acme");
  assert.equal(
    model.moveToastName({ follows: false, from, to, nameOf }),
    null,
  );
  assert.equal(
    model.moveToastName({ follows: true, from: to, to, nameOf }),
    null,
  );
  assert.equal(
    model.moveToastName({ follows: true, from: to, to: from, nameOf }),
    null,
  );
});

test("Properties writes follow as no key and an own choice as the key", () => {
  const text = "---\nkind: document\ndesign: acme\n---\n# Hi\n";
  assert.equal(pin.namedDesign(text, "design"), "acme");
  const followed = pin.setDesignName(text, "design", null);
  assert.equal(pin.namedDesign(followed, "design"), null);
  assert.equal(
    pin.namedDesign(pin.setDesignName(followed, "design", "corp"), "design"),
    "corp",
  );
});

test("folder paths walk the known parents", () => {
  const folders = [
    { id: "a", parentId: null, name: "Customers" },
    { id: "b", parentId: "a", name: "Acme" },
  ];
  assert.equal(model.folderPath(folders, "b"), "Customers / Acme");
});

test("Design home lists folder systems under In folders, with where they live", () => {
  const folderSystem = {
    ...fixtures.FIXTURE_CORPORATE,
    id: "33333333-3333-4333-8333-333333333333",
    official: false,
    isDefault: false,
    lives: { area: "folder", folderId: F1, path: ["Customers", "Acme"] },
  };
  const sections = home.systemSections([
    fixtures.FIXTURE_CORPORATE,
    fixtures.FIXTURE_BASE,
    folderSystem,
  ]);
  assert.deepEqual(
    sections.inFolders.map((r) => [r.id, r.livesIn]),
    [[folderSystem.id, "Customers / Acme"]],
  );
  assert.equal(sections.official.length, 2);
  assert.equal(sections.official.filter((r) => r.isDefault).length, 1);
});
