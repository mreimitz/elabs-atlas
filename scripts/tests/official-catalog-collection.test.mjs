import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import {
  officialCollection as officialCollectionOf,
  mergeOfficialCollectionParts,
  mergeOfficialCollectionHierarchy,
} from "../../server/managed/official-catalog-collection.mjs";

// DG-347: the curated collection's conventions are pack data (release.curation). These cases prove
// the mechanism with a made-up organization's conventions (Qbit: id prefix `qbit-`, icon set
// `qbit-generic`, retired folder `generic/qbit-icons`), so they hold under every pack; the same
// cases on the active pack's own curation are a pack check (pack/<id>/checks/<this file name>).
const curation = {
  vendor: "generic",
  version: 2,
  idPrefix: "qbit-",
  iconSet: "qbit-generic",
  retiredFolder: "generic/qbit-icons",
  baseline: { parts: {}, folders: {}, entries: {} },
};
const officialCollection = (release) =>
  officialCollectionOf({ curation, ...release });

const release = {
  parts: {
    generic:
      "qbit-cloud: {name: Cloud, icon: qbit-generic/cloud, kind: service}\nqbit-person: {name: Person, icon: qbit-generic/person, kind: service}\nlegacy: {icon: qbit-generic/legacy}\n",
  },
  hierarchy:
    "version: 1\nfolders: {generic/qbit-icons: Official, generic/qbit-icons/data: Data, generic/other: Other}\nentries: {generic/qbit-cloud: generic/qbit-icons/data, generic/qbit-person: generic/qbit-icons, generic/legacy: generic/other}\n",
};
const collection = officialCollection(release);

test("collection merge preserves custom metadata and imports only dedicated official entries", () => {
  const source =
    '# My comment\nqbit-cloud: {icon: custom/old, name: "My cloud", documentation: "Keep", tags: [special]}\ncustom: {icon: custom/logo}\n';
  const merged = mergeOfficialCollectionParts(source, collection);
  const parts = parse(merged);
  assert.deepEqual(Object.keys(parts).sort(), [
    "custom",
    "qbit-cloud",
    "qbit-person",
  ]);
  assert.deepEqual(parts["qbit-cloud"], {
    icon: "qbit-generic/cloud",
    name: "My cloud",
    documentation: "Keep",
    tags: ["special"],
    kind: "service",
  });
  assert.ok(merged.includes("# My comment"));
  assert.equal(mergeOfficialCollectionParts(merged, collection), merged);
  assert.equal(
    Object.keys(parse(mergeOfficialCollectionParts(null, collection))).length,
    2,
  );
});

test("collection hierarchy updates only approved placements and preserves custom folder labels", () => {
  const source =
    'version: 1\nfolders: {generic/qbit-icons: "My collection", generic/custom: Custom}\nentries: {generic/qbit-cloud: generic/custom, generic/other: generic/custom}\n';
  const merged = mergeOfficialCollectionHierarchy(source, collection);
  const hierarchy = parse(merged);
  assert.equal(hierarchy.folders["generic/qbit-icons"], "My collection");
  assert.equal(hierarchy.folders["generic/custom"], "Custom");
  assert.equal(hierarchy.folders["generic/other"], undefined);
  assert.equal(
    hierarchy.entries["generic/qbit-cloud"],
    "generic/qbit-icons/data",
  );
  assert.equal(hierarchy.entries["generic/other"], "generic/custom");
  assert.equal(mergeOfficialCollectionHierarchy(merged, collection), merged);
  assert.equal(
    Object.keys(
      parse(mergeOfficialCollectionHierarchy(null, collection)).folders,
    ).length,
    2,
  );
});

test("collection validation fails closed on invalid references, placements, shared aliases and hierarchy", () => {
  assert.equal(
    officialCollection({
      parts: { generic: "legacy: {icon: qbit-generic/cloud}" },
    }),
    null,
  );
  assert.throws(
    () =>
      officialCollection({
        ...release,
        parts: { generic: "qbit-cloud: {icon: custom/cloud}" },
      }),
    { code: "invalid-input" },
  );
  assert.throws(
    () =>
      officialCollection({
        ...release,
        hierarchy: release.hierarchy.replace(
          "generic/qbit-cloud: generic/qbit-icons/data",
          "generic/qbit-cloud: generic/other",
        ),
      }),
    { code: "invalid-input" },
  );
  assert.throws(
    () =>
      mergeOfficialCollectionParts(
        "qbit-cloud: &shared {icon: custom/cloud}\ncustom: *shared\n",
        collection,
      ),
    { code: "invalid-input" },
  );
  assert.throws(
    () =>
      mergeOfficialCollectionHierarchy(
        "version: 1\nfolders: []\nentries: {}\n",
        collection,
      ),
    { code: "invalid-input" },
  );
});
