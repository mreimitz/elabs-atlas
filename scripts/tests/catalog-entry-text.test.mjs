import test from "node:test";
import assert from "node:assert/strict";
import {
  catalogEntryText,
  hasCatalogEntry,
  withCatalogEntry,
} from "../../server/managed/catalog-entry-text.mjs";

const FILE = `# Atlas catalog — demo.
demo:
  name: Demo
cloud:
  name: Demo Cloud
  aliases: [One, Two]

# Platform entries.
platform:
  icon: demo/demo
  name: Demo Platform
  tags: [platform]

tail:
  name: Tail
`;

test("DG-259: an entry's release text is its key line through its last indented line", () => {
  assert.equal(
    catalogEntryText(FILE, "platform"),
    "platform:\n  icon: demo/demo\n  name: Demo Platform\n  tags: [platform]\n",
  );
  assert.equal(
    catalogEntryText(FILE, "cloud"),
    "cloud:\n  name: Demo Cloud\n  aliases: [One, Two]\n",
  );
  assert.equal(catalogEntryText(FILE, "tail"), "tail:\n  name: Tail\n");
  assert.equal(catalogEntryText(FILE, "missing"), null);
  assert.equal(catalogEntryText(FILE, "Bad Key"), null);
  assert.equal(catalogEntryText("flat: value\n", "flat"), null);
  assert.equal(catalogEntryText(null, "demo"), null);
});

test("DG-259: appending an entry keeps every other byte, and an entry already there (any text) is kept", () => {
  const block = catalogEntryText(FILE, "platform");
  const without = FILE.replace(block, "");
  assert.equal(hasCatalogEntry(without, "platform"), false);
  assert.equal(
    withCatalogEntry(without, "platform", block),
    `${without}${block}`,
  );
  // A file without a final newline gains one before the entry.
  assert.equal(
    withCatalogEntry("demo:\n  name: Demo", "platform", block),
    `demo:\n  name: Demo\n${block}`,
  );
  const custom = `${without}platform:\n  name: Ours\n`;
  assert.equal(hasCatalogEntry(custom, "platform"), true);
  assert.equal(withCatalogEntry(custom, "platform", block), custom);
  assert.equal(withCatalogEntry("", "platform", block), block);
});

test("DG-259: a file that cannot take the entry by appending alone is left alone", () => {
  const block = catalogEntryText(FILE, "platform");
  // Unreadable, flow style, or a block that is not that one entry.
  assert.equal(withCatalogEntry("demo: [\n", "platform", block), null);
  assert.equal(hasCatalogEntry("{demo: {name: Demo}}", "platform"), null);
  assert.equal(
    withCatalogEntry("{demo: {name: Demo}}", "platform", block),
    null,
  );
  assert.equal(
    withCatalogEntry("demo:\n  name: Demo\n", "platform", "other:\n  a: 1\n"),
    null,
  );
  // An empty block scalar at the end stays empty: the check holds.
  assert.equal(
    withCatalogEntry("demo:\n  notes: |\n", "platform", block),
    `demo:\n  notes: |\n${block}`,
  );
});
