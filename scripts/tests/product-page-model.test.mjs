/**
 * DG-257: what the product reading page shows, worked out without React
 * (`src/managed/product/product-page-model.ts`): the people's groups and their order, key words,
 * the ancestor trail, the maintainer's missing defaults, which columns have anything to show and
 * which attribute values are links; and DG-258's usage read as the Used in block shows it
 * (`src/managed/product/product-uses.ts`). Pure modules only: no browser, no request.
 */
import assert from "node:assert/strict";
import test from "node:test";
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
const model = await load("src/managed/product/product-page-model.ts");
const uses = await load("src/managed/product/product-uses.ts");

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (n, displayName) => ({ id: ID(n), displayName });

const product = (over = {}) => ({
  name: "Analytics",
  slug: "analytics",
  summary: null,
  catalog: null,
  defaults: {
    icon: null,
    illustration: null,
    documentation: null,
    presentation: null,
  },
  gallery: [],
  children: [],
  parent: null,
  people: [],
  attributes: [],
  ...over,
});

const asset = (n) => ({
  documentId: ID(n),
  kind: "doc",
  title: "Overview",
  status: "published",
  publicationId: ID(n + 100),
});

test("people: managers, then specialists, then custom categories in stored order", () => {
  const groups = model.peopleGroups([
    ["partner-manager", [person(1, "Ada")]],
    ["specialist", [person(2, "Bo")]],
    ["empty", []],
    ["product-manager", [person(3, "Cy")]],
    ["pricing-owner", [person(4, "Di")]],
  ]);
  assert.deepEqual(
    groups.map((group) => [group.key, group.label]),
    [
      ["product-manager", "Product managers"],
      ["specialist", "Specialists"],
      ["partner-manager", "Partner manager"],
      ["pricing-owner", "Pricing owner"],
    ],
  );
  assert.equal(groups[0].people[0].displayName, "Cy");
});

test("a stored key reads as words", () => {
  assert.equal(model.keyLabel("pricing-unit"), "Pricing unit");
  assert.equal(model.keyLabel("sla"), "Sla");
  assert.equal(model.keyLabel("-"), "-");
});

test("the trail runs from the root to the parent, by a product's name", () => {
  const folders = [
    { id: "root", parentId: null, name: "Public" },
    { id: "products", parentId: "root", name: "Products" },
    {
      id: "cloud",
      parentId: "products",
      name: "cloud",
      product: { documentId: ID(9), name: "Acme Cloud" },
    },
    { id: "here", parentId: "cloud", name: "analytics" },
  ];
  assert.deepEqual(model.productTrail(folders, "here"), [
    { folderId: "root", name: "Public", productDocumentId: null },
    { folderId: "products", name: "Products", productDocumentId: null },
    { folderId: "cloud", name: "Acme Cloud", productDocumentId: ID(9) },
  ]);
  // A folder not known yet ends the trail; a cycle never loops.
  assert.deepEqual(model.productTrail(folders, "missing"), []);
  const cycle = [
    { id: "a", parentId: "b", name: "A" },
    { id: "b", parentId: "a", name: "B" },
  ];
  assert.deepEqual(
    model.productTrail(cycle, "a").map((step) => step.folderId),
    ["b"],
  );
});

test("missing defaults keep the contract's order", () => {
  const defaults = {
    icon: null,
    illustration: asset(1),
    documentation: null,
    presentation: null,
  };
  assert.deepEqual(model.missingDefaults(defaults), [
    "icon",
    "documentation",
    "presentation",
  ]);
});

test("a sparse product draws no main column and no facts", () => {
  const sparse = product();
  assert.equal(model.hasMainContent(sparse), false);
  assert.equal(model.hasFacts(sparse), false);
  // An icon alone is the header's, not the main column's.
  assert.equal(
    model.hasMainContent(
      product({ defaults: { ...sparse.defaults, icon: asset(1) } }),
    ),
    false,
  );
  assert.equal(
    model.hasMainContent(
      product({ defaults: { ...sparse.defaults, documentation: asset(1) } }),
    ),
    true,
  );
  assert.equal(model.hasMainContent(product({ gallery: [asset(2)] })), true);
  // A category without people is no fact.
  assert.equal(
    model.hasFacts(product({ people: [["specialist", []]] })),
    false,
  );
  assert.equal(
    model.hasFacts(product({ attributes: [["tier", "gold"]] })),
    true,
  );
});

test("only a plain https value is a link", () => {
  assert.equal(
    model.attributeLink("https://example.test/a"),
    "https://example.test/a",
  );
  assert.equal(model.attributeLink("http://example.test"), null);
  assert.equal(model.attributeLink("javascript:alert(1)"), null);
  assert.equal(model.attributeLink("https://a b"), null);
  assert.equal(model.attributeLink(42), null);
});

test("a link value reads as its site's name, not the whole address (owner 2026-10-31)", () => {
  assert.equal(
    model.linkSiteName(
      "https://help.example.com/en-US/cloud-services/Subsystems/Hub",
    ),
    "help.example.com",
  );
  assert.equal(
    model.linkSiteName("https://www.example.com/a?b=c"),
    "example.com",
  );
  assert.equal(model.linkSiteName("not a url"), "not a url");
});

test("the update date reads as the mockup writes it: Updated 31 October 2026", () => {
  const day = model.updatedOn("2026-10-31T09:30:00Z", "UTC");
  assert.equal(day, "31 October 2026");
  assert.equal(
    model.PRODUCT_PAGE_LABELS.updated(day),
    "Updated 31 October 2026",
  );
  assert.equal(model.updatedOn(undefined), null);
  assert.equal(model.updatedOn("not a date"), null);
});

test("the usage read's path is built only from valid input", () => {
  assert.equal(
    uses.productUsesPath({ documentId: ID(1) }),
    `/api/v1/products/${ID(1)}/uses`,
  );
  assert.equal(
    uses.productUsesPath({
      documentId: ID(1),
      subproducts: true,
      via: "catalog",
      limit: uses.PRODUCT_USES_PREVIEW_LIMIT,
    }),
    `/api/v1/products/${ID(1)}/uses?subproducts=true&via=catalog&limit=3`,
  );
  assert.throws(() => uses.productUsesPath({ documentId: "../x" }));
  assert.throws(() => uses.productUsesPath({ documentId: ID(1), limit: 101 }));
  assert.throws(() => uses.productUsesPath({ documentId: ID(1), via: "all" }));
});

test("a usage page is parsed whole or refused", () => {
  const item = {
    documentId: ID(2),
    kind: "diagram",
    title: "Landscape",
    latest: true,
    published: false,
    via: "product",
    productDocumentId: ID(1),
  };
  const count = { count: 100, capped: true };
  const page = uses.parseProductUsesPage({
    items: [item],
    nextCursor: "c1",
    counts: { product: count, catalog: count, asset: count },
  });
  assert.equal(page.items[0].title, "Landscape");
  assert.equal(uses.productUsesCountText(page.counts.product), "100+");
  assert.equal(uses.productUsesCountText({ count: 3, capped: false }), "3");
  assert.equal(
    uses.parseProductUsesPage({ items: [], nextCursor: null }).counts,
    null,
  );
  assert.throws(() =>
    uses.parseProductUsesPage({
      items: [{ ...item, via: "x" }],
      nextCursor: null,
    }),
  );
  assert.throws(() =>
    uses.parseProductUsesPage({ items: [], nextCursor: null, extra: 1 }),
  );
});

test("Used in words the server's counts, never its own guess", () => {
  const c = (count, capped = false) => ({ count, capped });
  assert.equal(
    uses.productUsesSummary({ product: c(2), catalog: c(3), asset: c(1) }),
    "2 documents name it · 3 use its catalog entry · 1 uses its assets",
  );
  // A way of use with none is left out; one reads singular.
  assert.equal(
    uses.productUsesSummary({ product: c(1), catalog: c(0), asset: c(0) }),
    "1 document names it",
  );
  // A capped count reads "N+", in the line and in the total.
  assert.equal(
    uses.productUsesSummary({
      product: c(0),
      catalog: c(100, true),
      asset: c(0),
    }),
    "100+ use its catalog entry",
  );
  assert.deepEqual(
    uses.productUsesTotal({
      product: c(2),
      catalog: c(100, true),
      asset: c(1),
    }),
    { count: 103, capped: true },
  );
  assert.equal(
    uses.productUsesCountText(
      uses.productUsesTotal({ product: c(2), catalog: c(3), asset: c(1) }),
    ),
    "6",
  );
  assert.equal(
    uses.productUsesSummary({ product: c(0), catalog: c(0), asset: c(0) }),
    "",
  );
});

test("no uses means no Used in block", () => {
  const zero = { count: 0, capped: false };
  const none = { product: zero, catalog: zero, asset: zero };
  assert.equal(
    uses.hasProductUses({ items: [], nextCursor: null, counts: none }),
    false,
  );
  assert.equal(
    uses.hasProductUses({ items: [], nextCursor: null, counts: null }),
    false,
  );
  const use = {
    documentId: ID(2),
    kind: "doc",
    title: "Guide",
    latest: true,
    published: false,
    via: "product",
    productDocumentId: ID(1),
  };
  // A listed use shows the block even when the budget stopped every count at 0.
  assert.equal(
    uses.hasProductUses({ items: [use], nextCursor: null, counts: none }),
    true,
  );
  assert.equal(
    uses.hasProductUses({
      items: [],
      nextCursor: "c",
      counts: { ...none, asset: { count: 1, capped: false } },
    }),
    true,
  );
});

test("Used in links one source once, in the server's order, three at most", () => {
  const use = (n, via) => ({
    documentId: ID(n),
    kind: n % 2 ? "diagram" : "doc",
    title: `Source ${n}`,
    latest: true,
    published: true,
    via,
    productDocumentId: ID(1),
  });
  const links = uses.productUseLinks([
    use(2, "catalog"),
    use(2, "asset"),
    use(3, "product"),
    use(4, "asset"),
    use(5, "catalog"),
  ]);
  assert.deepEqual(
    links.map((l) => l.title),
    ["Source 2", "Source 3", "Source 4"],
  );
  assert.equal(uses.PRODUCT_USES_PREVIEW_LIMIT, 3);
});

test("a View all row names its kind, how it uses the product and its versions", () => {
  const names = new Map([
    [ID(1), "Acme Cloud"],
    [ID(9), "Acme Answers"],
  ]);
  const item = uses.productUseItem({
    documentId: ID(2),
    kind: "diagram",
    title: "Landscape",
    latest: true,
    published: false,
    via: "catalog",
    productDocumentId: ID(1),
  });
  // One item per (source, way, product): the same source in two ways is two rows.
  assert.equal(item.id, `${ID(2)}:catalog:${ID(1)}`);
  assert.deepEqual(uses.productUseRow(item, names), {
    id: item.id,
    title: "Landscape",
    kind: "Diagram · Uses the catalog entry of Acme Cloud",
    versions: "Latest version",
    href: `#m/doc/${ID(2)}`,
  });
  const sub = uses.productUseItem({
    ...item,
    kind: "doc",
    via: "product",
    productDocumentId: ID(9),
    published: true,
  });
  assert.equal(
    uses.productUseRow(sub, names).kind,
    "Document · Names Acme Answers",
  );
  // A sub-product below the direct children is not named by the page.
  const deep = uses.productUseItem({
    ...item,
    kind: "component",
    via: "asset",
    productDocumentId: ID(7),
  });
  assert.equal(
    uses.productUseRow(deep, names).kind,
    "Component · Uses an asset of a sub-product",
  );
});
