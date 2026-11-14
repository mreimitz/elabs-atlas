import assert from "node:assert/strict";
import test from "node:test";
import {
  applyDocumentation,
  applyEdit,
  applyFolder,
  applyNewEntry,
  applyPlacement,
  applyRemove,
  CatalogError,
  docEntry,
  documentationOf,
  mergeCatalog,
  parseImageUpload,
  planEdit,
  planFolder,
  planNewEntry,
  planRemove,
  revisionOf,
} from "../../server/catalog-core.mjs";

const VENDOR_TEXT = `# Atlas catalog — acme.
# keep this header

widget:
  name: Widget # trailing comment
  kind: service
  curated: false
`;

test("revisionOf hashes the text, an absent text as empty", () => {
  assert.equal(revisionOf(null), revisionOf(""));
  assert.notEqual(revisionOf("a"), revisionOf("b"));
  assert.match(revisionOf("a"), /^[a-f0-9]{64}$/);
});

test("editing an entry keeps comments, header and untouched fields", () => {
  const plan = planEdit({
    vendor: "acme",
    slug: "widget",
    fields: { description: "A widget", curated: true },
  });
  const { text } = applyEdit(VENDOR_TEXT, plan, {
    icon: undefined,
    shipped: false,
  });
  assert.match(text, /# keep this header/);
  assert.match(text, /name: Widget # trailing comment/);
  assert.match(text, /description: A widget/);
  assert.match(text, /curated: true/);
  assert.throws(
    () =>
      applyEdit(
        VENDOR_TEXT,
        planEdit({ vendor: "acme", slug: "gone", fields: { name: "x" } }),
        { icon: undefined, shipped: false },
      ),
    (e) => e instanceof CatalogError && e.status === 404,
  );
});

test("removing an entry drops only that entry", () => {
  const two = `${VENDOR_TEXT}gadget:\n  kind: actor\n`;
  const { text } = applyRemove(
    two,
    planRemove({ vendor: "acme", slug: "widget" }),
  );
  assert.doesNotMatch(text, /widget/);
  assert.match(text, /gadget:/);
  assert.match(text, /# keep this header/);
  assert.throws(
    () => applyRemove(text, { vendor: "acme", slug: "widget", part: false }),
    (e) => e.status === 404,
  );
});

test("a folder is added to the hierarchy text and a stale revision is refused", () => {
  const plan = planFolder({
    parent: "acme",
    name: "Edge Services",
    revision: revisionOf(null),
  });
  const done = applyFolder(plan, {
    hierarchyText: null,
    vendorExists: true,
    entryNames: new Set(),
  });
  assert.equal(done.path, "acme/edge-services");
  assert.match(done.text, /acme\/edge-services/);
  assert.equal(done.revision, revisionOf(done.text));
  assert.throws(
    () =>
      applyFolder(plan, {
        hierarchyText: done.text,
        vendorExists: true,
        entryNames: new Set(),
      }),
    (e) => e.status === 409,
  );
  assert.throws(
    () =>
      applyFolder(plan, {
        hierarchyText: null,
        vendorExists: false,
        entryNames: null,
      }),
    (e) => e.status === 400,
  );
});

test("a new item from an uploaded picture joins the vendor file and its folder", () => {
  const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>");
  const data = `data:image/svg+xml;base64,${svg.toString("base64")}`;
  const plan = planNewEntry({
    vendor: "acme",
    folder: "acme/edge-services",
    name: " Edge Answers ",
    data,
  });
  assert.equal(plan.label, "Edge Answers");
  assert.equal(plan.slug, "edge-answers");
  assert.equal(plan.image.name, "custom/acme-edge-answers");
  const text = applyNewEntry(VENDOR_TEXT, { ...plan, icon: plan.image.name });
  assert.match(text, /# keep this header/);
  assert.match(text, /widget:\n {2}name: Widget # trailing comment/);
  const merged = mergeCatalog({
    index: {},
    iconNames: new Set([plan.image.name]),
    vendors: new Map([["acme", text]]),
    parts: new Map(),
    hierarchyText: null,
  });
  const item = merged.entries.find((e) => e.name === "acme/edge-answers");
  assert.equal(item.label, "Edge Answers");
  assert.equal(item.kind, "service");
  assert.equal(item.icon, "custom/acme-edge-answers");
  assert.ok(!merged.problems.length, merged.problems.join("; "));
  assert.throws(
    () => applyNewEntry(text, { ...plan, icon: plan.image.name }),
    (e) => e.status === 409,
  );
  // A vendor without a file yet gets one.
  assert.match(
    applyNewEntry(null, { ...plan, icon: plan.image.name }),
    /edge-answers:/,
  );
  const folders = applyFolder(
    planFolder({
      parent: "acme",
      name: "Edge Services",
      revision: revisionOf(null),
    }),
    { hierarchyText: null, vendorExists: true, entryNames: new Set() },
  ).text;
  const placed = applyPlacement(folders, {
    name: "acme/edge-answers",
    folder: "acme/edge-services",
  });
  assert.match(placed, /acme\/edge-answers: acme\/edge-services/);
  assert.throws(
    () =>
      applyPlacement(folders, {
        name: "acme/edge-answers",
        folder: "acme/gone",
      }),
    (e) => e.status === 400,
  );
  for (const input of [
    { vendor: "acme", folder: "other/x", name: "X", data },
    { vendor: "custom", folder: "custom", name: "X", data },
    { vendor: "acme", folder: "acme", name: "  ", data },
    { vendor: "acme", folder: "acme", name: "!!!", data },
    { vendor: "acme", folder: "acme", name: "X", data: "nope" },
  ])
    assert.throws(
      () => planNewEntry(input),
      (e) => e instanceof CatalogError && e.status === 400,
      JSON.stringify(input),
    );
});

test("documentation is written into the entry and read back with its revision", () => {
  const entries = [{ name: "acme/widget", vendor: "acme", slug: "widget" }];
  const entry = docEntry(entries, "catalog/acme/widget");
  const source = documentationOf(VENDOR_TEXT, entry);
  assert.equal(source.documentation, "");
  const done = applyDocumentation(source, entry, "# Hello\n\nbody\n");
  assert.equal(done.unchanged, false);
  assert.match(done.text, /# keep this header/);
  const back = documentationOf(done.text, entry);
  assert.equal(back.documentation, "# Hello\n\nbody\n");
  assert.equal(back.revision, done.revision);
});

test("mergeCatalog merges source texts into entries and reports problems", () => {
  const all = mergeCatalog({
    index: {},
    iconNames: new Set(["lucide/box"]),
    vendors: new Map([
      ["acme", VENDOR_TEXT],
      ["broken", "[: nope"],
    ]),
    parts: new Map(),
    hierarchyText: null,
  });
  assert.ok(all.entries.some((e) => e.name === "acme/widget" && e.generic));
  assert.ok(all.problems.some((p) => p.startsWith("catalog/broken.yaml")));
  assert.equal(all.revision, revisionOf(null));
});

test("image uploads are validated without touching a disk", () => {
  const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>");
  const ok = parseImageUpload({
    name: "logo",
    data: `data:image/svg+xml;base64,${svg.toString("base64")}`,
  });
  assert.equal(ok.name, "custom/logo");
  assert.equal(ok.mediaType, "image/svg+xml");
  const bad = Buffer.from("<svg><script>1</script></svg>");
  assert.throws(
    () =>
      parseImageUpload({
        name: "x",
        data: `data:image/svg+xml;base64,${bad.toString("base64")}`,
      }),
    (e) => e instanceof CatalogError && e.status === 400,
  );
});
