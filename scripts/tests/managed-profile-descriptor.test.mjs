// DG-260: the one profile-descriptor inspector against every profile kind's
// fixtures (RS-23 contract §12, RS-22 §14), byte-exact, and proof that a new
// kind needs only a key table.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  inspectProfileDescriptor,
  profileReferenceRules,
} from "../../server/managed/profile-descriptor.mjs";
import { inspectProductDescriptor } from "../../server/managed/product-descriptor.mjs";
import {
  PROFILE_KINDS,
  PROFILE_KIND_IDS,
} from "../../server/managed/profile-kinds.mjs";
import {
  catalogIconReference,
  folderProduct,
  folderProfile,
  wsDocumentId,
} from "../../server/managed/profile-checks.mjs";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const ROOT = fileURLToPath(
  new URL("./fixtures/profile-descriptor/", import.meta.url),
);
const folders = readdirSync(ROOT)
  .filter((name) => statSync(join(ROOT, name)).isDirectory())
  .sort();

/** The fixture's projection of a result (RS-22 §14). */
const project = (result) => ({
  valid: result.valid,
  diagnostics: result.diagnostics.map(({ code, path }) => ({ code, path })),
  references: result.references.map(({ id, role }) => ({ id, role })),
});

test("every fixture folder is a kind with a key table or is skipped by name", (t) => {
  assert.ok(folders.includes("project"), "the project fixtures exist");
  const skipped = folders.filter((kind) => !PROFILE_KIND_IDS.includes(kind));
  // DG-256 added the product key table, so no folder is skipped; a new
  // folder without a table fails here instead of being skipped silently.
  assert.deepEqual(skipped, []);
  assert.ok(folders.includes("product"), "the product fixtures exist");
  for (const kind of skipped)
    t.diagnostic(
      `fixtures/profile-descriptor/${kind}/ skipped: no ${kind} key table in profile-kinds.mjs yet`,
    );
});

for (const kind of folders) {
  const dir = join(ROOT, kind);
  const cases = readdirSync(dir)
    .filter((name) => name.endsWith(".yaml"))
    .sort();
  if (!PROFILE_KIND_IDS.includes(kind)) {
    test(
      `${kind} fixtures`,
      {
        skip: `no ${kind} key table in profile-kinds.mjs yet (DG-256 adds it)`,
      },
      () => {},
    );
    continue;
  }
  for (const file of cases) {
    test(`${kind}/${file}`, () => {
      const text = readFileSync(join(dir, file), "utf8");
      const expected = readFileSync(
        join(dir, file.replace(/\.yaml$/, ".expected.json")),
        "utf8",
      );
      const result =
        kind === "product"
          ? inspectProductDescriptor(text)
          : inspectProfileDescriptor(kind, text);
      assert.equal(
        `${JSON.stringify(project(result), null, 2)}\n`,
        expected,
        `${kind}/${file}`,
      );
      for (const d of result.diagnostics) {
        assert.equal(d.stage, "dialect");
        assert.equal(d.severity, "error");
        assert.equal(typeof d.message, "string");
        assert.ok(d.message.length > 0);
      }
      if (result.valid) assert.ok(result.profile ?? result.product);
    });
  }
}

test("a valid project file yields its well-formed profile", () => {
  const text = readFileSync(
    join(ROOT, "project", "01-full-valid.yaml"),
    "utf8",
  );
  const { profile, references } = inspectProfileDescriptor("project", text);
  assert.equal(profile.name, "Atlas");
  assert.equal(profile.owner.subject, "00000001-0000-4000-8000-000000000001");
  assert.equal(profile.contributors.length, 2);
  assert.deepEqual(profile.tags, ["platform", "presales", "acme-cloud"]);
  assert.deepEqual(profile.attributes, {
    team: "Strategic Presales EMEA",
    since: 2026,
  });
  assert.equal(references[0].path, "image");
  assert.equal(references[3].path, "gallery[0]");
});

test("malformed fields are left out of the profile, never guessed", () => {
  const text = readFileSync(join(ROOT, "project", "04-enums.yaml"), "utf8");
  const { profile } = inspectProfileDescriptor("project", text);
  assert.equal(profile.type, undefined);
  assert.equal(profile.stage, undefined);
  assert.deepEqual(profile.tags, ["ok"]);
  assert.equal(profile.links.length, 0);
});

test("unreadable input is one diagnostic, never an exception", () => {
  const cases = [
    ["", "content-unreadable", ""],
    ["name: [", "yaml-syntax", ""],
    ["a: &x 1\nb: *x\n", "yaml-syntax", ""],
    [
      "owner:\n  subject: a\n  subject: b\n",
      "yaml-duplicate-key",
      "owner.subject",
    ],
    ["just text", "content-unreadable", ""],
    ["name: \uD800", "content-unreadable", ""],
    [`name: ${"x".repeat(16001)}`, "out-of-range", ""],
  ];
  for (const [text, code, path] of cases) {
    const result = inspectProfileDescriptor("project", text);
    assert.equal(result.valid, false, text.slice(0, 20));
    assert.deepEqual(
      result.diagnostics.map((d) => [d.code, d.path]),
      [[code, path]],
      text.slice(0, 20),
    );
    assert.equal(result.profile, null);
    assert.deepEqual(result.references, []);
  }
});

test("the remaining project rules each have their diagnostic", () => {
  const base =
    "name: P\nslug: p\ntype: demo\nstage: planning\nowner: {subject: a}\n";
  const cases = [
    ["name: '  '\n", "missing-field", "name"],
    [`summary: ${"s".repeat(281)}\n`, "out-of-range", "summary"],
    ["slug2: x\n", "unknown-prop", "slug2"],
    [
      "links:\n  - {label: x, url: not a url, kind: site}\n",
      "bad-ref",
      "links[0].url",
    ],
    [
      "links:\n  - {label: '', url: https://a.b, kind: site}\n",
      "missing-field",
      "links[0].label",
    ],
    [
      "links:\n  - {label: x, url: https://a.b, kind: site, extra: 1}\n",
      "unknown-prop",
      "links[0].extra",
    ],
    ["tags: [a, a]\n", "duplicate-id", "tags[1]"],
    [
      "gallery: ws/00000001-0000-4000-8000-000000000000\n",
      "wrong-field-type",
      "gallery",
    ],
    ["image: ws/00000001-0000-4000-8000-00000000000A\n", "bad-ref", "image"],
    [
      "contributors:\n  - {subject: b, since: 2026-02-30}\n",
      "wrong-field-type",
      "contributors[0].since",
    ],
    ["attributes: {Big: 1}\n", "not-in-enum", "attributes.Big"],
    ["attributes: {k: [1, {a: 1}]}\n", "wrong-field-type", "attributes.k[1]"],
  ];
  for (const [extra, code, path] of cases) {
    const text = extra.startsWith("name:")
      ? base.replace("name: P\n", extra)
      : base + extra;
    const result = inspectProfileDescriptor("project", text);
    assert.deepEqual(
      result.diagnostics.map((d) => [d.code, d.path]),
      [[code, path]],
      extra,
    );
  }
});

test("an unknown kind is refused", () => {
  assert.throws(() => inspectProfileDescriptor("widget", "a: 1"), TypeError);
  assert.throws(() => inspectProfileDescriptor("toString", "a: 1"), TypeError);
});

test("the project reference rules come from its table", () => {
  const rules = profileReferenceRules("project");
  assert.deepEqual(Object.keys(rules), [
    "image",
    "about",
    "releases",
    "gallery",
    "product",
    "related",
  ]);
  assert.equal(rules.releases.frontMatterKind, "release-notes");
  assert.equal(rules.gallery.list, true);
  assert.equal(rules.gallery.below, true);
  assert.equal(rules.related.below, false);
  assert.deepEqual(rules.related.exclude, ["catalog-entry", "story-template"]);
});

test("a new profile kind needs only a key table", () => {
  // A throw-away kind, registered for this test only.
  const tables = {
    ...PROFILE_KINDS,
    widget: {
      kind: "widget",
      maxBytes: 2000,
      titleKey: "label",
      keys: [
        { key: "label", required: true, type: "text", min: 1, max: 20 },
        { key: "color", type: "enum", values: ["red", "blue"] },
        {
          key: "parts",
          type: "list",
          max: 2,
          unique: true,
          item: { type: "ref", role: "part", targets: ["image"] },
        },
        { key: "cover", type: "ref", role: "cover", targets: ["image"] },
      ],
    },
  };
  const valid = inspectProfileDescriptor(
    "widget",
    "parts: [ws/00000002-0000-4000-8000-000000000000]\nlabel: Gear\ncolor: red\ncover: ws/00000001-0000-4000-8000-000000000000\n",
    tables,
  );
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.profile, {
    parts: ["ws/00000002-0000-4000-8000-000000000000"],
    label: "Gear",
    color: "red",
    cover: "ws/00000001-0000-4000-8000-000000000000",
  });
  // Table order, not document order.
  assert.deepEqual(
    valid.references.map((r) => r.role),
    ["part", "cover"],
  );
  const invalid = inspectProfileDescriptor(
    "widget",
    "color: green\nparts: [a, b, c]\nname: x\n",
    tables,
  );
  assert.deepEqual(
    invalid.diagnostics.map((d) => [d.code, d.path]),
    [
      ["missing-field", "label"],
      ["not-in-enum", "color"],
      ["out-of-range", "parts"],
      ["unknown-prop", "name"],
    ],
  );
  assert.deepEqual(Object.keys(profileReferenceRules("widget", tables)), [
    "part",
    "cover",
  ]);
  // The registry itself is untouched.
  assert.equal(PROFILE_KINDS.widget, undefined);
  assert.ok(Object.isFrozen(PROFILE_KINDS.project.keys));
});

// DG-256: the product table's own rules beyond its fixtures (RS-22 §1, §2).
test("a valid product file yields its well-formed product", () => {
  const text = readFileSync(
    join(ROOT, "product", "01-full-valid.yaml"),
    "utf8",
  );
  const { product, references } = inspectProductDescriptor(text);
  assert.equal(product.name, "Acme Cloud");
  assert.equal(product.catalog, "catalog/acme/acme-cloud");
  assert.equal(
    product.defaults.icon,
    "ws/00000001-0000-4000-8000-000000000000",
  );
  assert.deepEqual(Object.keys(product.people), [
    "product-manager",
    "specialist",
  ]);
  assert.equal(product.people.specialist.length, 2);
  assert.deepEqual(product.attributes.regions, ["EU", "US", "APAC", "Gov"]);
  assert.equal(references[0].path, "defaults.icon");
  assert.equal(references[6].path, "children[0]");
});

test("the remaining product rules each have their diagnostic", () => {
  const base = "name: P\nslug: p\n";
  const categories = Array.from({ length: 17 }, (_, i) => `  c${i}: []`);
  const cases = [
    [
      "defaults: [ws/00000001-0000-4000-8000-000000000000]\n",
      "wrong-field-type",
      "defaults",
    ],
    ["catalog: 7\n", "wrong-field-type", "catalog"],
    ["catalog: catalog/quark\n", "bad-ref", "catalog"],
    ["catalog: design/quark/cloud\n", "bad-ref", "catalog"],
    [`people:\n${categories.join("\n")}\n`, "out-of-range", "people"],
    ["people: [a]\n", "wrong-field-type", "people"],
    [
      "people:\n  specialist: [someone]\n",
      "wrong-field-type",
      "people.specialist[0]",
    ],
    [
      "people:\n  specialist: {subject: a}\n",
      "wrong-field-type",
      "people.specialist",
    ],
    [
      `children:\n${Array.from({ length: 257 }, (_, i) => `  - ws/${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`).join("\n")}\n`,
      "out-of-range",
      "children",
    ],
    [
      "defaults:\n  icon: ws/00000001-0000-4000-8000-00000000000A\n",
      "bad-ref",
      "defaults.icon",
    ],
  ];
  for (const [extra, code, path] of cases) {
    const result = inspectProductDescriptor(base + extra);
    assert.deepEqual(
      result.diagnostics.map((d) => [d.code, d.path]),
      [[code, path]],
      extra.slice(0, 40),
    );
  }
});

test("the product reference rules come from its table", () => {
  const rules = profileReferenceRules("product");
  assert.deepEqual(Object.keys(rules), [
    "icon",
    "illustration",
    "documentation",
    "presentation",
    "gallery",
    "child",
  ]);
  assert.equal(rules.icon.key, "defaults.icon");
  assert.deepEqual(rules.illustration.targets, ["diagram", "image"]);
  assert.equal(rules.gallery.below, true);
  assert.equal(rules.child.children, true);
  assert.equal(rules.child.below, false);
});

test("DG-311: a catalog entry icon is iconCatalog in every folder projection, never a document", () => {
  const text = (icon) => `name: P\nslug: p\ndefaults:\n  icon: ${icon}\n`;
  const entry = folderProduct(A, text("catalog/quark/quark-cloud"));
  assert.equal(entry.iconCatalog, "catalog/quark/quark-cloud");
  assert.equal(entry.iconDocumentId, null);
  const profile = folderProfile(
    "product",
    A,
    text("catalog/quark/quark-cloud"),
  );
  assert.equal(profile.iconCatalog, "catalog/quark/quark-cloud");
  assert.equal(profile.iconDocumentId, null);
  // An Image asset icon is iconDocumentId alone.
  const own = folderProduct(A, text(`ws/${B}`));
  assert.equal(own.iconDocumentId, B);
  assert.equal(own.iconCatalog, null);
  assert.equal(folderProfile("product", A, text(`ws/${B}`)).iconCatalog, null);
  // A malformed or refused value, no icon, or no text: both null.
  for (const value of [
    text("foo/bar"),
    text("catalog/lucide/box"),
    text("catalog/quark/platform/mcp-server"),
    "name: P\nslug: p\n",
    null,
  ]) {
    assert.equal(folderProduct(A, value).iconCatalog, null, String(value));
    assert.equal(folderProduct(A, value).iconDocumentId, null, String(value));
  }
  // A project has no catalog icon: its `image` takes ws/ only.
  assert.equal(
    folderProfile(
      "project",
      A,
      "name: P\nslug: p\nstage: planning\ntype: demo\n",
    ).iconCatalog,
    null,
  );
  assert.equal(
    catalogIconReference("catalog/quark/quark-cloud"),
    "catalog/quark/quark-cloud",
  );
  assert.equal(wsDocumentId("catalog/quark/quark-cloud"), null);
  assert.equal(catalogIconReference(`ws/${B}`), null);
});

test("a product catalog binding is never a reference to follow", () => {
  const { valid, references } = inspectProductDescriptor(
    "name: P\nslug: p\ncatalog: catalog/quark/quark-cloud\n",
  );
  assert.equal(valid, true);
  assert.deepEqual(references, []);
});
