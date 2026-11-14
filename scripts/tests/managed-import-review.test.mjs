/**
 * DG-131: the reference review of a YAML import. The scan finds every broken `ref`,
 * `protocolRef` and `component.catalog` with the editor's checker, the rewrite writes a pick
 * into exactly that value, and the model turns picks into what each file is created with.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

// The review dialog draws in a portal, so its title and footer are read from a browser DOM
// (jsdom). Radix picks its layout effect when it is first imported: the DOM comes first.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = dom.window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = dom.window;
globalThis.document = dom.window.document;
// Node has its own; React and Radix dispatch jsdom's.
globalThis.Event = dom.window.Event;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/import-review-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const catalog = ui.bundledCatalog();
const nothingPublished = { catalog, resolve: async () => null };
const SHOP = `diagram: "1"
title: Shop
# the shop's parts
nodes:
  - id: web
    ref: ws/components/e2e-cart
  - id: pay   # payment
    ref: "catalog/acme/payment-gateway"

  - id: glue
    ref: catalog/aws/glu
flows:
  - web -> pay: { protocolRef: catalog/acme/rpc }
  - from: pay
    to: glue
    protocolRef: catalog/acme/rpc
`;
const CART = `diagram: "1"
title: Cart
nodes:
  - id: basket
    ref: catalog/acme/payment-gateway
`;
const errorsOf = (text) =>
  ui
    .checkText(text, ui.ICON_NAMES, { catalog, files: new Map() })
    .issues.filter((issue) => issue.severity === "error");

test("each broken value is one row naming every file that uses it", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      {
        name: "notes.yaml",
        text: `diagram: "1"\ntitle: Notes\nnodes:\n  - id: a\n`,
      },
      { name: "cart.yaml", text: CART },
    ],
    nothingPublished,
  );
  const gateway = scan.rows.find(
    (row) => row.value === "catalog/acme/payment-gateway",
  );
  assert.deepEqual(gateway.files, [0, 2]);
  assert.equal(gateway.uses, 2);
  assert.deepEqual(gateway.kinds, ["catalog"]);
  const rpc = scan.rows.find((row) => row.value === "catalog/acme/rpc");
  assert.equal(rpc.uses, 2);
  assert.deepEqual(rpc.kinds, ["protocol"]);
  assert.deepEqual(rpc.groups, ["files", "catalog", "published"]);
  // `ws/components/e2e-cart` names no file of this import and nothing published.
  assert.ok(scan.rows.some((row) => row.value === "ws/components/e2e-cart"));
  assert.equal(scan.files[1].broken.length, 0);
  assert.equal(scan.files[1].failure, null);
});

test("a close catalog entry is suggested by its canonical name", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const glue = scan.rows.find((row) => row.value === "catalog/aws/glu");
  assert.equal(glue.suggestion, "aws/analytics/glue");
  assert.deepEqual(ui.initialPicks(scan.rows).get("catalog/aws/glu"), {
    type: "catalog",
    name: "aws/analytics/glue",
  });
  assert.deepEqual(
    ui.initialPicks(scan.rows).get("catalog/acme/payment-gateway"),
    { type: "remove" },
  );
});

test("a file of the same import is linked by file name, with no row", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      { name: "E2E-Cart.yaml", text: CART },
    ],
    nothingPublished,
  );
  assert.equal(scan.files[0].links.length, 1);
  assert.equal(scan.files[0].links[0].target, 1);
  assert.equal(scan.files[0].links[0].value, "ws/components/e2e-cart");
  assert.ok(!scan.rows.some((row) => row.value === "ws/components/e2e-cart"));
  const plan = ui.planImport(scan, ui.initialPicks(scan.rows));
  assert.deepEqual(plan.order, [1, 0]);
});

test("two files named alike are not linked automatically", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      { name: "e2e-cart.yaml", text: CART },
      { name: "e2e-cart.yml", text: CART },
    ],
    nothingPublished,
  );
  assert.equal(scan.files[0].links.length, 0);
  assert.ok(scan.rows.some((row) => row.value === "ws/components/e2e-cart"));
});

test("files linking to each other: the closing link goes to the review, its file option disabled", async () => {
  const a = `diagram: "1"\ntitle: A\nnodes:\n  - id: x\n    ref: ws/b\n`;
  const b = `diagram: "1"\ntitle: B\nnodes:\n  - id: y\n    ref: ws/a\n`;
  const scan = await ui.scanImport(
    [
      { name: "a.yaml", text: a },
      { name: "b.yaml", text: b },
    ],
    nothingPublished,
  );
  assert.equal(scan.files[0].links.length, 1);
  const row = scan.rows.find((r) => r.value === "ws/a");
  assert.deepEqual(row.cycle, { a: "b.yaml", b: "a.yaml" });
  const groups = ui.pickerGroups(row, {
    scan,
    picks: ui.initialPicks(scan.rows),
    catalog: [],
    published: { status: "ready", items: [] },
  });
  const option = groups
    .find((group) => group.key === "files")
    .items.find((item) => item.label === "a.yaml");
  assert.equal(option.disabled, true);
  assert.equal(
    option.description,
    "b.yaml and a.yaml would link to each other",
  );
  // Removing the closing link creates both, linked-to file first.
  const plan = ui.planImport(scan, ui.initialPicks(scan.rows));
  assert.deepEqual(plan.order, [1, 0]);
  assert.equal(plan.files[1].edits[0].to, null);
});

test("a readable published document is pinned and never shown", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const text = `diagram: "1"\ntitle: P\nnodes:\n  - id: x\n    ref: ws/${id}\n`;
  const asked = [];
  const scan = await ui.scanImport([{ name: "p.yaml", text }], {
    catalog,
    resolve: async (path) => {
      asked.push(path);
      return { documentId: id, publicationId: "pub-1" };
    },
  });
  assert.deepEqual(asked, [`${id}.yaml`]);
  assert.equal(scan.rows.length, 0);
  assert.deepEqual(scan.files[0].pins, [
    {
      kind: "diagram",
      reference: `ws/${id}`,
      source: { type: "publication", publicationId: "pub-1" },
    },
  ]);
});

test("component.catalog naming no entry is a catalog-only row", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\ncomponent:\n  catalog: catalog/acme/thing\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  assert.equal(scan.rows.length, 1);
  assert.deepEqual(scan.rows[0].groups, ["catalog"]);
  const groups = ui.pickerGroups(scan.rows[0], {
    scan,
    picks: new Map(),
    catalog: [...new Set(catalog.values())],
    published: { status: "ready", items: [] },
  });
  assert.deepEqual(
    groups.map((group) => group.key),
    ["none", "catalog"],
  );
});

test("a broken value shared through an anchor fails the file with its line", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - ref: &g catalog/acme/gw\n    id: a\n  - { id: b, ref: *g }\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  assert.match(scan.files[0].failure, /YAML anchor/);
  assert.match(scan.files[0].failure, /line 4/);
  assert.equal(scan.rows.length, 0);
});

test("a file with another error fails up front with the checker's message and line", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\n    ref: catalog/acme/gw\nflows:\n  - a -> nowhere\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  assert.match(scan.files[0].failure, /\(line 7\)$/);
  assert.equal(scan.rows.length, 0);
});

test("a pick changes only that value's characters; comments and blank lines stay", () => {
  const value = '"catalog/acme/payment-gateway"';
  const from = SHOP.indexOf(value);
  const out = ui.rewriteReferences(SHOP, [
    {
      path: "nodes[1].ref",
      key: "ref",
      value: "catalog/acme/payment-gateway",
      offset: [from, from + value.length],
      line: 8,
      to: "catalog/aws/analytics/glue",
    },
  ]);
  assert.equal(out.text, SHOP.replace(value, '"catalog/aws/analytics/glue"'));
});

test("Remove link takes out the key and keeps the element", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const removeAll = new Map(
    scan.rows.map((row) => [row.value, { type: "remove" }]),
  );
  const plan = ui.planImport(scan, removeAll);
  const out = ui.rewriteReferences(SHOP, plan.files[0].edits);
  assert.equal(
    out.text,
    `diagram: "1"
title: Shop
# the shop's parts
nodes:
  - id: web
  - id: pay   # payment

  - id: glue
flows:
  - web -> pay
  - from: pay
    to: glue
`,
  );
  assert.deepEqual(errorsOf(out.text), []);
});

test("Remove link on component.catalog removes the component block it was alone in", async () => {
  const text = `diagram: "1"\ntitle: C\nnodes:\n  - id: a\ncomponent:\n  catalog: catalog/acme/thing\n`;
  const scan = await ui.scanImport(
    [{ name: "c.yaml", text }],
    nothingPublished,
  );
  const plan = ui.planImport(scan, new Map());
  const out = ui.rewriteReferences(text, plan.files[0].edits);
  assert.equal(out.text, `diagram: "1"\ntitle: C\nnodes:\n  - id: a\n`);
});

test("a published pick is written as ws/<id> and pinned once", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const picks = ui.initialPicks(scan.rows);
  const choice = ui.parseChoice(
    ui.choiceId({
      type: "document",
      documentId: "22222222-2222-4222-8222-222222222222",
      publicationId: "pub-2",
    }),
  );
  picks.set("catalog/acme/rpc", choice);
  const plan = ui.planImport(scan, picks);
  const rpc = plan.files[0].edits.filter((e) => e.value === "catalog/acme/rpc");
  assert.deepEqual(
    rpc.map((e) => e.to),
    [
      "ws/22222222-2222-4222-8222-222222222222",
      "ws/22222222-2222-4222-8222-222222222222",
    ],
  );
  assert.equal(plan.files[0].pins.length, 1);
  const out = ui.rewriteReferences(SHOP, plan.files[0].edits);
  assert.deepEqual(errorsOf(out.text), []);
});

test("the picker offers protocols first for a protocol row and never shows an ID", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const row = scan.rows.find((r) => r.value === "catalog/acme/rpc");
  const groups = ui.pickerGroups(row, {
    scan,
    picks: ui.initialPicks(scan.rows),
    catalog: [...new Set(catalog.values())],
    published: {
      status: "ready",
      items: [
        {
          documentId: "22222222-2222-4222-8222-222222222222",
          publicationId: "pub-2",
          title: "Payments",
          place: "Team",
        },
      ],
    },
  });
  const entries = groups.find((group) => group.key === "catalog").items;
  assert.ok(
    catalog
      .get(entries[0].id.slice("catalog:".length))
      .tags.includes("protocol"),
  );
  const published = groups.find((group) => group.key === "published").items;
  assert.equal(published[0].label, "Payments");
  assert.equal(published[0].description, "Team");
  for (const group of groups)
    for (const item of group.items)
      assert.doesNotMatch(
        `${item.label} ${item.description ?? ""}`,
        /[0-9a-f]{8}-[0-9a-f]{4}-/,
      );
});

test("other kinds: a message shorthand goes back to its bare arrow; a lane takes catalog parts only", async () => {
  const sequence = `diagram: "2"
kind: sequence
title: S
participants:
  - id: a
  - id: b
messages:
  - a -> b: { protocolRef: catalog/acme/rpc }
  - a -> b:
      label: Hi
      protocolRef: catalog/acme/rpc
`;
  const scan = await ui.scanImport(
    [{ name: "s.yaml", text: sequence }],
    nothingPublished,
  );
  const plan = ui.planImport(scan, new Map());
  const out = ui.rewriteReferences(sequence, plan.files[0].edits);
  assert.equal(
    out.text,
    sequence
      .replace("a -> b: { protocolRef: catalog/acme/rpc }", "a -> b")
      .replace("\n      protocolRef: catalog/acme/rpc", ""),
  );
  assert.deepEqual(errorsOf(out.text), []);
  const process = `diagram: "2"
kind: process
title: P
lanes:
  - id: l
    ref: catalog/acme/lane
steps:
  - id: u
    type: subprocess
    lane: l
    ref: ws/sub
`;
  const rows = (
    await ui.scanImport([{ name: "p.yaml", text: process }], nothingPublished)
  ).rows;
  assert.deepEqual(rows.find((r) => r.value === "catalog/acme/lane").groups, [
    "catalog",
  ]);
  assert.deepEqual(rows.find((r) => r.value === "ws/sub").groups, [
    "files",
    "catalog",
    "published",
  ]);
});

test("published diagrams and components that fail to load leave every other choice working", async () => {
  const scan = await ui.scanImport(
    [{ name: "shop.yaml", text: SHOP }],
    nothingPublished,
  );
  const row = scan.rows.find((r) => r.value === "catalog/acme/payment-gateway");
  const groups = ui.pickerGroups(row, {
    scan,
    picks: ui.initialPicks(scan.rows),
    catalog: [...new Set(catalog.values())],
    published: { status: "error" },
  });
  assert.deepEqual(
    groups.map((group) => group.key),
    ["none", "catalog", "published"],
  );
  const published = groups.find((group) => group.key === "published").items;
  assert.deepEqual(
    published.map((item) => [item.label, item.disabled]),
    [[ui.IMPORT_REVIEW_LABELS.publishedFailed, true]],
  );
  assert.equal(groups[0].items[0].disabled, undefined);
  assert.ok(groups.find((group) => group.key === "catalog").items.length > 100);
});

test("published candidates: every page, diagrams and components only, named by folder", async () => {
  const item = (id, kind, folderId, title) => ({
    id,
    kind,
    folderId,
    title,
    publicationId: `pub-${id}`,
  });
  const asked = [];
  const client = {
    listLibrary: async (options) => {
      asked.push([options.cursor ?? null, options.limit]);
      return options.cursor
        ? { items: [item("d2", "diagram", "f-2", "Two")], nextCursor: null }
        : {
            items: [
              item("c1", "component", "f-1", "One"),
              item("e1", "catalog-entry", "f-1", "Entry"),
            ],
            nextCursor: "next",
          };
    },
  };
  const found = await ui.loadPublishedCandidates(client, (id) =>
    id === "f-1" ? "Team" : null,
  );
  assert.deepEqual(asked, [
    [null, 100],
    ["next", 100],
  ]);
  assert.deepEqual(found, [
    { documentId: "c1", publicationId: "pub-c1", title: "One", place: "Team" },
    {
      documentId: "d2",
      publicationId: "pub-d2",
      title: "Two",
      place: ui.IMPORT_REVIEW_LABELS.diagram,
    },
  ]);
});

test("the review lists each value once with its use, its pick and the two actions", async () => {
  const scan = await ui.scanImport(
    [
      { name: "shop.yaml", text: SHOP },
      { name: "cart.yaml", text: CART },
    ],
    nothingPublished,
  );
  // The rows render on their own here; the dialog shell around them (title, Cancel, Import)
  // draws in a portal and is mounted in the DOM below.
  const html = renderToStaticMarkup(
    h(
      ui.Dialog,
      { open: true },
      h(ui.ImportReviewRows, {
        context: {
          scan,
          picks: ui.initialPicks(scan.rows),
          catalog: [...new Set(catalog.values())],
          published: { status: "loading" },
        },
        onPick() {},
      }),
    ),
  );
  assert.equal(html.split("catalog/acme/payment-gateway</").length - 1, 1);
  assert.match(html, /Catalog part · used 2 times in shop\.yaml, cart\.yaml/);
  // The checker's suggestion is the starting pick; a value without one starts on Remove link.
  assert.match(
    html,
    /aria-label="Replacement for catalog\/aws\/glu"[^>]*>[\s\S]*?AWS Glue/,
  );
  assert.match(
    html,
    /aria-label="Replacement for catalog\/acme\/payment-gateway"[^>]*>[\s\S]*?Remove link/,
  );
  assert.doesNotMatch(html, /[0-9a-f]{8}-[0-9a-f]{4}-/);

  // The dialog around the rows: its title, how many values in how many files, then Cancel and
  // Import.
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () =>
      reactRoot.render(
        h(
          ui.Dialog,
          { open: true },
          h(ui.ImportReviewBody, {
            context: {
              scan,
              picks: ui.initialPicks(scan.rows),
              catalog: [...new Set(catalog.values())],
              published: { status: "loading" },
            },
            onPick() {},
            onCancel() {},
            onImport() {},
          }),
        ),
      ),
    );
    const dialog = document.querySelector('[role="dialog"]');
    assert.equal(
      dialog.querySelector('[data-slot="dialog-title"]').textContent,
      "Review references",
    );
    assert.equal(
      dialog.querySelector('[data-slot="dialog-description"]').textContent,
      "4 references in 2 files point to nothing in this Atlas. Pick a replacement, or leave one empty to remove that link.",
    );
    assert.deepEqual(
      [...dialog.querySelectorAll('[data-slot="dialog-footer"] button')].map(
        (button) => button.textContent.trim(),
      ),
      ["Cancel", "Import"],
    );
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});
