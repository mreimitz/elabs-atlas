/**
 * DG-610: a text that names a design by its own choice, on its way to Public
 * (docs/managed-platform-contract.md, "Brand mode and Public"). Which design system it is drawn
 * with is the design resolver's answer; the check asks for it only where it could refuse. Over
 * the transaction double of brand-public-fixtures.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { brandFacts } from "../../server/managed/brand-mode.mjs";
import { publicBrandCheck } from "../../server/managed/brand-public.mjs";
import { redrawText } from "../../server/managed/brand-redraw.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { brandWorld, idOf } from "./brand-public-fixtures.mjs";

const PUBLIC = idOf("public-team"),
  TEAM = idOf("team"),
  // A document of the fixture, so its readers are decided by the real policy.
  LOOK = idOf("shared"),
  SYSTEM = { id: LOOK, name: "Team look" };
const FOLDER_RULE = "folder-design-system-public",
  OFF_RULE = "off-brand-public";
const doc = (...lines) => `---\ntitle: A\n${lines.join("\n")}\n---\n# A\n`;
const TEXTS = [
  ["doc", doc("design: teamlook")],
  ["story", doc("template: teamlook")],
  ["diagram", "theme: teamlook\nnodes: []\n"],
];
const DESIGNS = [
  { kind: "document-design", name: "teamlook", packageId: LOOK },
  { kind: "story-template", name: "teamlook", packageId: LOOK },
  { kind: "theme", name: "teamlook", packageId: LOOK },
  { kind: "document-design", name: "official" },
];

/** A world with the team's package in folder `folder`, and the check as `who` asks it. */
async function world({ folder = TEAM, trashed = false, ...options } = {}) {
  const query = async (sql) => {
    assert.match(sql, /^SELECT folder_id,title FROM documents/);
    return {
      rows:
        trashed && sql.includes("deleted_at IS NULL")
          ? []
          : [{ folder_id: folder, title: SYSTEM.name }],
    };
  };
  const w = brandWorld({
    who: "alice",
    designs: DESIGNS,
    ...options,
    members: { query, ...options.members },
    edit(facts) {
      facts.documents[LOOK].folderId = folder;
      options.edit?.(facts);
    },
  });
  const c = createServiceContext(w.config),
    state = await c.authenticate(w.tx, w.actor),
    check = publicBrandCheck(w.tx, c, w.actor, state);
  w.calls.length = 0;
  return {
    ...w,
    c,
    state,
    ask: (kind, text, folderId = PUBLIC) =>
      check({ documentId: "asset", facts: brandFacts(kind, text), folderId }),
  };
}
const designCalls = (w) => w.calls.filter((c) => c.startsWith("designRecords"));

test("a text of each kind that names a folder system's design is refused with the setting off, and goes with it on", async () => {
  for (const [kind, text] of TEXTS) {
    const refused = await (await world()).ask(kind, text);
    assert.ok(refused instanceof StoreError, kind);
    assert.equal(refused.code, "invalid-input");
    assert.equal(refused.rule, FOLDER_RULE);
    assert.deepEqual(refused.brandRefusal, {
      documentId: "asset",
      designSystem: SYSTEM,
      setting: "folderSystemsPublic",
      redraw: true,
      colourValues: [],
    });
    const on = await world({ settings: { folderSystemsPublic: true } });
    assert.equal(await on.ask(kind, text), null);
    assert.deepEqual(designCalls(on), []);
  }
});

test("a text whose brand line cannot be read names no colour: the line is the reason", async () => {
  const w = await world();
  for (const line of ["brand: nope\n", "brand: [\n"]) {
    const { rule, brandRefusal } = await w.ask(
      "diagram",
      `theme: teamlook\n${line}nodes:\n  - { id: a, fill: "#ff0000" }\n`,
    );
    assert.equal(rule, "off-brand-public", line);
    assert.equal(brandRefusal.redraw, false, line);
    assert.deepEqual(brandRefusal.colourValues, [], line);
  }
});

test("a design in the Design area, one in no package, a name or a pin that is not there, and the shipped base go", async () => {
  // The folder the package lies in is the Design area's own.
  const official = await world({
    edit(facts) {
      facts.folders[TEAM].slot = "design-root";
    },
  });
  for (const [kind, text] of TEXTS)
    assert.equal(await official.ask(kind, text), null, kind);
  const w = await world();
  for (const text of [
    doc("design: official"),
    doc("design: nothing"),
    doc("design: teamlook", "design-version: 9.0.0"),
  ])
    assert.equal(await w.ask("doc", text), null, text);
  assert.equal(await w.ask("diagram", "theme: base\nnodes: []\n"), null);
});

test("the resolver decides the version and, of two designs with one name, which is drawn", async () => {
  const documentId = randomUUID(),
    two = (first, second) => [
      { kind: "document-design", name: "both", version: "1.0.0", ...first },
      { kind: "document-design", name: "both", version: "2.0.0", ...second },
    ];
  const versions = await world({
    designs: two(
      { documentId, packageId: LOOK },
      { documentId, packageId: LOOK },
    ),
  });
  for (const pin of ["1.0.0", "2.0.0"])
    assert.equal(
      (await versions.ask("doc", doc("design: both", `design-version: ${pin}`)))
        ?.rule,
      FOLDER_RULE,
      pin,
    );
  // In the Design area at 1.0.0 and in the team's system at 2.0.0: the version decides.
  const both = await world({ designs: two({}, { packageId: LOOK }) });
  assert.equal(
    await both.ask("doc", doc("design: both", "design-version: 1.0.0")),
    null,
  );
  assert.equal(
    (await both.ask("doc", doc("design: both", "design-version: 2.0.0")))?.rule,
    FOLDER_RULE,
  );
});

test("a system in the Trash still refuses a text that names one of its designs: they are still drawn", async () => {
  const w = await world({ trashed: true });
  assert.equal((await w.ask(...TEXTS[0]))?.rule, FOLDER_RULE);
});

test("a system the person may not read is not named, and the refusal stands", async () => {
  const refused = await (
    await world({ folder: idOf("restricted") })
  ).ask(...TEXTS[0]);
  assert.equal(refused.rule, FOLDER_RULE);
  assert.equal(refused.brandRefusal.designSystem, null);
});

test("the text's own brand comes first, and asks for no design", async () => {
  const w = await world();
  for (const [line, redraw] of [
    ["brand: off", true],
    ["brand: maybe", false],
  ]) {
    const refused = await w.ask("doc", doc("design: teamlook", line));
    assert.equal(refused.rule, OFF_RULE, line);
    assert.equal(refused.brandRefusal.redraw, redraw);
    assert.equal(refused.brandRefusal.designSystem, null);
  }
  assert.deepEqual(designCalls(w), []);
  const allowed = await world({ settings: { offBrandPublic: true } });
  assert.equal(
    (await allowed.ask("doc", doc("design: teamlook", "brand: off"))).rule,
    FOLDER_RULE,
  );
});

test("no design is read for a text that names none, nor outside Public; many texts read them once", async () => {
  const w = await world();
  assert.equal(await w.ask("doc", doc("lang: en")), null);
  assert.equal(await w.ask("doc", doc("design: follow")), null);
  // Nothing but the folder's own design system, as before this rule.
  assert.deepEqual([...new Set(w.calls)], ["folderDesignSystems.nearest"]);
  assert.equal(await w.ask(...TEXTS[0], TEAM), null);
  assert.deepEqual(designCalls(w), []);
  w.calls.length = 0;
  for (let n = 0; n < 40; n++)
    for (const [kind, text] of TEXTS)
      assert.equal((await w.ask(kind, text)).rule, FOLDER_RULE);
  const count = (name) => w.calls.filter((c) => c === name).length;
  for (const read of [
    "designRecords.designPublications",
    "designRecords.packageMemberships",
    "brandSettings.get",
    "query",
  ])
    assert.equal(count(read), 1, read);
});

test("the redraw replaces the named design and its pins by the official one, and the result goes", async () => {
  const w = await world({
    designs: [
      ...DESIGNS,
      { kind: "story-template", name: "official" },
      { kind: "theme", name: "official" },
    ],
  });
  for (const [kind, text, pins] of [
    ["doc", doc("design: teamlook"), []],
    [
      "doc",
      doc(
        "design: teamlook",
        "design-version: 1.0.0",
        "package-version: 1.0.0",
      ),
      ["design-version", "package-version"],
    ],
    [
      "story",
      doc("template: teamlook", "template-version: 1.0.0"),
      ["template-version"],
    ],
    ["diagram", "theme: teamlook\nnodes: []\n", []],
  ]) {
    const refused = await w.ask(kind, text);
    assert.equal(refused.rule, FOLDER_RULE, text);
    assert.equal(refused.brandRefusal.redraw, true);
    const redrawn = redrawText({ kind, text, design: "official" });
    assert.equal(redrawn.ok, true, redrawn.reason);
    assert.match(redrawn.text, /: official$/m);
    for (const gone of ["teamlook", ...pins])
      assert.ok(!redrawn.text.includes(gone), gone);
    assert.equal(await w.ask(kind, redrawn.text), null);
  }
});
