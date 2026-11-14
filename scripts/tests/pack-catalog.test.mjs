// DG-347: the pack's catalog layered over the base catalog (src/catalog/pack-catalog.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import {
  layerEntriesText,
  layerLayoutText,
  layerReleaseCatalog,
} from "../../src/catalog/pack-catalog.mjs";

const BASE = `# Base parts.
users:
  name: Users
  icon: lucide/users # people
  kind: actor
  tags:
    - people
api:
  name: API
  icon: lucide/plug
  kind: service
`;

test("a pack that only adds entries yields base text then its entries, byte for byte", () => {
  const pack = `# Pack header: describes the pack file only.\nqds-a:\n  name: A\n  icon: org/a\n`;
  assert.equal(
    layerEntriesText(BASE, pack),
    `${BASE}qds-a:\n  name: A\n  icon: org/a\n`,
  );
  assert.equal(
    layerEntriesText(BASE.trimEnd(), "x:\n  name: X\n"),
    `${BASE}x:\n  name: X\n`,
  );
});

test("a pack overrides a base entry's icon by id and keeps every other byte", () => {
  const out = layerEntriesText(
    BASE,
    "users:\n  icon: org-generic/people-team\n",
  );
  assert.equal(out, BASE.replace("lucide/users", "org-generic/people-team"));
});

test("a non-scalar override re-renders only that entry; additions follow the base", () => {
  const out = layerEntriesText(
    BASE,
    "api:\n  aliases: [generic/old-api]\nnew-one:\n  name: New\n",
  );
  const data = parse(out);
  assert.deepEqual(Object.keys(data), ["users", "api", "new-one"]);
  assert.deepEqual(data.api, {
    name: "API",
    icon: "lucide/plug",
    kind: "service",
    aliases: ["generic/old-api"],
  });
  assert.ok(out.startsWith(BASE.slice(0, BASE.indexOf("api:"))));
});

test("an override is copied as the pack writes it: in place, inserted last, every other byte kept", () => {
  const base = `users:\n  name: Users\n  icon: lucide/users\n  aliases:\n    - People\n  tags:\n    - people\napi:\n  name: API\n  icon: lucide/plug\n`;
  const pack = `users:\n    icon: "org/people"\n    aliases:\n        - People\n        - org/old-users # moved\napi:\n  docs: https://example.test/api\n  aliases: [ old-api ]\n`;
  assert.equal(
    layerEntriesText(base, pack),
    `users:\n  name: Users\n  icon: "org/people"\n  aliases:\n      - People\n      - org/old-users # moved\n  tags:\n    - people\napi:\n  name: API\n  icon: lucide/plug\n  docs: https://example.test/api\n  aliases: [ old-api ]\n`,
  );
  // The base file's last entry without a final newline still gains the field on its own line.
  assert.equal(
    layerEntriesText("api:\n  name: API", "api:\n  docs: x\n"),
    "api:\n  name: API\n  docs: x\n",
  );
});

test("overrides and additions in one pack file: the additions follow as the pack writes them", () => {
  const pack = `# Pack note.\nusers:\n  icon: org/people\n# New parts.\nqds-a:\n  name: "A"   # quoted\nqds-b: { name: B }\n`;
  assert.equal(
    layerEntriesText(BASE, pack),
    `${BASE.replace("lucide/users", "org/people")}qds-a:\n  name: "A"   # quoted\nqds-b: { name: B }\n`,
  );
});

test("lines between a pack's --- and its first entry replace the base file's leading comment", () => {
  const pack = `# Pack note, dropped.\n---\n# Release header.\n# Second line.\nusers:\n  icon: org/people\n`;
  assert.equal(
    layerEntriesText(BASE, pack),
    BASE.replace(
      "# Base parts.\n",
      "# Release header.\n# Second line.\n",
    ).replace("lucide/users", "org/people"),
  );
  // Without ---, every comment line before the pack's first entry describes the pack file only.
  assert.ok(
    layerEntriesText(BASE, "# Note.\nusers:\n  icon: org/p\n").startsWith(
      "# Base parts.\n",
    ),
  );
});

test("a pack never removes a base entry and refuses a malformed file", () => {
  assert.deepEqual(Object.keys(parse(layerEntriesText(BASE, "{}\n"))), [
    "users",
    "api",
  ]);
  assert.throws(() => layerEntriesText(BASE, "- a\n"), /map of entries/);
  assert.throws(() => layerEntriesText(BASE, "users: 3\n"), /map of fields/);
  assert.throws(() => layerEntriesText(BASE, "a: 1\na: 2\n"), /not valid YAML/);
});

const LAYOUT = `version: 1
roots:
  - id: generic
    label: Generic
  - id: vendors
    label: Vendors
    group: true
labels:
  aws: AWS
folders:
  generic/ai: AI
entries:
  generic/users: generic/ai
`;

test("a pack layout holding every base key is the layout, byte for byte", () => {
  const pack = `# Org layout\nversion: 1\nroots:\n  - id: org\n    label: Org\n  - id: generic\n    label: Generic\n  - id: vendors\n    label: Vendors\n    group: true\nlabels:\n  aws: AWS\n  org: Org\nfolders:\n  generic/ai: AI\n  org/x: X\nentries:\n  generic/users: generic/ai\n  org/a: org/x\ncuration: 2\n`;
  assert.equal(layerLayoutText(LAYOUT, pack), pack);
});

test("a partial pack layout gains the base keys it does not name, roots in pack order first", () => {
  const out = parse(
    layerLayoutText(
      LAYOUT,
      "roots:\n  - id: org\n    label: Org\nfolders:\n  generic/ai: Artificial intelligence\n  org/x: X\ncuration: 2\n",
    ),
  );
  assert.deepEqual(
    out.roots.map((root) => root.id),
    ["org", "generic", "vendors"],
  );
  assert.equal(out.folders["generic/ai"], "Artificial intelligence");
  assert.equal(out.folders["org/x"], "X");
  assert.equal(out.entries["generic/users"], "generic/ai");
  assert.equal(out.labels.aws, "AWS");
  assert.equal(out.version, 1);
  assert.equal(out.curation, 2);
});

test("the release catalog adds pack vendors as they are and layers shared vendors", () => {
  const out = layerReleaseCatalog(
    {
      vendors: { aws: "a: {}\n" },
      parts: { generic: BASE },
      hierarchy: LAYOUT,
    },
    {
      vendors: { org: "# org\nx: {}\n" },
      parts: { generic: "qds-a:\n  name: A\n" },
    },
  );
  assert.deepEqual(out.vendors, { aws: "a: {}\n", org: "# org\nx: {}\n" });
  assert.equal(out.parts.generic, `${BASE}qds-a:\n  name: A\n`);
  assert.equal(out.hierarchy, LAYOUT);
  assert.deepEqual(
    layerReleaseCatalog({ vendors: {}, parts: {}, hierarchy: LAYOUT }),
    { vendors: {}, parts: {}, hierarchy: LAYOUT },
  );
});
