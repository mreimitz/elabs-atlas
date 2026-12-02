/**
 * DG-516 (RS-38 contract 4 section 7): the search modal's local catalog source, which the
 * catalog entry and icon choosers open (New product from a catalog entry, a product's icon, an
 * element's icon and its catalog-only identity).
 *
 * - Entries: a typed question ranks the offered entries as the completion does (`catalogPicks`,
 *   no icon-only vendor, at most its limit); nothing typed lists every entry, by vendor.
 * - Icons: Recent first, then the vendor's icons, ranked by the question; the selection rests on
 *   the tile moved to while it is drawn, else the first.
 * - The answer: an entries chooser answers the entry's `catalog/` pick, an icons chooser the
 *   entry itself, remembered for Recent. The chooser reads the catalog alone.
 *
 * Pure: no request is made; the catalog read is a stub.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};
const m = (
  await runnerImport(
    `${root}scripts/tests/helpers/search-modal-catalog-source-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const entry = (name, more = {}) => {
  const [vendor, ...rest] = name.split("/");
  return {
    name,
    vendor,
    slug: rest.at(-1),
    label: `Label of ${name}`,
    tags: [],
    aliases: [],
    icon: name,
    curated: true,
    ...more,
  };
};
const storageEntry = entry("aws/storage/simple-storage-service", {
  label: "Amazon Simple Storage Service",
  aliases: ["S3"],
});
const lambda = entry("aws/compute/lambda", { label: "AWS Lambda" });
const queue = entry("azure/queue-storage", { label: "Queue Storage" });
const glyph = entry("lucide/box", { label: "Box" });
const ALL = [queue, glyph, lambda, storageEntry];
const names = (sections) =>
  sections.flatMap((section) => section.rows.map((row) => row.entry.name));

test("entries, typed: ranked as the completion ranks them, keyed by the reference", () => {
  const sections = m.catalogEntrySections(ALL, "  storage ", {});
  assert.equal(sections.length, 1);
  assert.equal(sections[0].id, "catalog");
  assert.equal(sections[0].count, sections[0].rows.length);
  // The same order as the completion (`catalogPicks`), the icon-only vendor never offered.
  assert.deepEqual(
    names(sections),
    m.catalogPicks(ALL, "storage").map((pick) => pick.name),
  );
  assert.ok(names(sections).includes(storageEntry.name));
  assert.ok(names(sections).includes(queue.name));
  assert.ok(!names(sections).includes(glyph.name));
  // An alias finds its entry.
  assert.deepEqual(names(m.catalogEntrySections(ALL, "s3", {})), [
    storageEntry.name,
  ]);
  assert.deepEqual(
    sections[0].rows.map((row) => row.key),
    names(sections).map((name) => `catalog:catalog/${name}`),
  );
  assert.deepEqual(m.catalogEntrySections(ALL, "nothing-like-it", {}), []);
});

test("entries, nothing typed: every entry, one section per vendor by its name", () => {
  const sections = m.catalogEntrySections(ALL, " ", {
    aws: "Amazon Web Services",
    azure: "Azure",
  });
  assert.deepEqual(
    sections.map((section) => [section.id, section.label, section.count]),
    [
      ["vendor:aws", "Amazon Web Services", 2],
      ["vendor:azure", "Azure", 1],
    ],
  );
  // Each vendor's entries by their names; the icon-only vendor is left out.
  assert.deepEqual(names(sections), [
    storageEntry.name,
    lambda.name,
    queue.name,
  ]);
  // A vendor without a name in the layout is named by its id.
  assert.deepEqual(
    m.catalogEntrySections(ALL, "", {}).map((section) => section.label),
    ["aws", "azure"],
  );
});

test("icons: Recent first, then the vendor's icons; the selection rests on a drawn tile", () => {
  const offered = m.offeredEntries(ALL, "icons");
  // The icons offered: every entry a reference names, by label, the icon-only vendor left out.
  assert.deepEqual(
    offered.map((e) => e.name),
    [storageEntry.name, lambda.name, queue.name],
  );
  const sections = m.catalogIconSections(
    offered,
    [queue.name, "aws/not-there"],
    "all",
    "",
  );
  assert.deepEqual(
    sections.map((section) => [section.id, section.entries.map((e) => e.name)]),
    [
      ["recent", [queue.name]],
      ["all", [storageEntry.name, lambda.name, queue.name]],
    ],
  );
  assert.equal(m.iconCount(sections), 3, "Recent repeats; the count does not");
  assert.equal(m.shownIcon(sections, null)?.name, queue.name, "the first tile");
  assert.equal(m.shownIcon(sections, lambda.name)?.name, lambda.name);
  assert.equal(m.shownIcon(sections, "gone/away")?.name, queue.name);
  // The vendor narrows both sections; the question ranks them.
  const aws = m.catalogIconSections(offered, [queue.name], "aws", " lamb ");
  assert.deepEqual(
    aws.map((section) => section.entries.map((e) => e.name)),
    [[], [lambda.name]],
  );
  assert.equal(m.shownIcon(aws, queue.name)?.name, lambda.name);
  assert.equal(
    m.shownIcon(m.catalogIconSections(offered, [], "all", "zzz"), null),
    null,
  );
  // A tile past the grid's limit is not drawn, so the selection does not rest on it.
  const many = Array.from({ length: m.ICON_GRID_LIMIT + 3 }, (_, n) =>
    entry(`v/icon-${String(n).padStart(3, "0")}`),
  );
  const big = m.catalogIconSections(many, [], "all", "");
  const last = many.at(-1).name;
  assert.equal(m.shownIcon(big, last)?.name, many[0].name);
  assert.equal(m.iconCount(big), many.length);
});

test("the answer: an entry's catalog pick, or the icon entry remembered for Recent", () => {
  const picks = [];
  const entries = {
    open: true,
    view: "entries",
    onClose: () => {},
    onChoose: (pick) => picks.push(pick),
  };
  m.answerChoice(entries, storageEntry);
  assert.deepEqual(picks, [m.catalogPick(storageEntry)]);
  assert.deepEqual(picks[0], {
    source: "catalog",
    ref: "catalog/aws/storage/simple-storage-service",
    title: "Amazon Simple Storage Service",
    name: "aws/storage/simple-storage-service",
  });
  m.setStorageAccount({ tenantId: "t1", id: "a" });
  const icons = [];
  const iconChooser = {
    open: true,
    view: "icons",
    onClose: () => {},
    onChoose: (chosen) => icons.push(chosen),
  };
  m.answerChoice(iconChooser, lambda);
  assert.deepEqual(icons, [lambda], "the entry itself");
  assert.equal(m.recentIcons()[0], lambda.name, "it leads Recent next time");
});

test("the chooser's source: the catalog read alone, its words, and its answer", async () => {
  let reads = 0;
  const closed = [];
  const chosen = [];
  const source = m.chooserSource(
    {
      open: true,
      view: "icons",
      onClose: () => closed.push(true),
      onChoose: (e) => chosen.push(e.name),
    },
    async () => {
      reads += 1;
      return ALL;
    },
  );
  assert.equal(source.mode, "catalog");
  assert.equal(source.view, "icons");
  assert.equal(source.title, m.CATALOG_CHOOSER_LABELS.iconTitle);
  assert.equal(source.description, m.CATALOG_CHOOSER_LABELS.iconDescription);
  const offered = await source.read(new AbortController().signal);
  assert.equal(reads, 1);
  assert.ok(!offered.some((e) => e.vendor === "lucide"));
  source.onChoose(queue);
  assert.deepEqual(chosen, [queue.name]);
  source.onClose();
  assert.deepEqual(closed, [true]);
  const named = m.chooserSource(
    {
      open: true,
      view: "entries",
      title: "Pick one",
      description: "Some words",
      onClose: () => {},
      onChoose: () => {},
    },
    async () => ALL,
  );
  assert.equal(named.title, "Pick one");
  assert.equal(named.description, "Some words");
  const plain = m.chooserSource(
    { open: true, view: "entries", onClose: () => {}, onChoose: () => {} },
    async () => ALL,
  );
  assert.equal(plain.title, m.CATALOG_CHOOSER_LABELS.entryTitle);
  assert.equal(plain.description, m.CATALOG_CHOOSER_LABELS.entryDescription);
});

test("a catalog row's Enter chooses, as the key row says", () => {
  const row = m.catalogRow(queue);
  assert.equal(m.enterHint({ list: "answer", row, rows: 2 }), "choose");
  assert.deepEqual(
    m.keyHints({ list: "answer", row, rows: 2 }).map((hint) => hint.label),
    ["move", "choose", "close"],
  );
});
