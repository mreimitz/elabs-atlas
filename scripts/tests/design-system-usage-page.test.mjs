// DG-607: the Usage and export page's model and its server render.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const model = await server.ssrLoadModule("/src/design/system-usage-model.ts");
const overviewModel = await server.ssrLoadModule(
  "/src/design/design-system-model.ts",
);
const page = await server.ssrLoadModule("/src/design/system-usage-page.tsx");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);

const usage = {
  total: 152,
  byVersion: [
    { version: "1.4", count: 142, current: true },
    { version: "1.3", count: 6, current: false },
    { version: "1.2", count: 4, current: false },
  ],
  byKind: [
    { kind: "document", count: 58 },
    { kind: "diagram", count: 49 },
    { kind: "story", count: 37 },
    { kind: "illustration", count: 8 },
  ],
};
const health = [
  {
    id: "contrast",
    status: "warning",
    text: "Infrastructure on Ground: 2.8:1, graphics need 3:1",
    action: { kind: "fix-in-draft", page: "colours" },
  },
  {
    id: "logo-dark",
    status: "warning",
    text: "Logo on dark is missing",
    action: { kind: "upload", page: "logos" },
  },
  { id: "text", status: "ok", text: "All text pairs meet 4.5:1", action: null },
];

test("the bar: shares sum to 100, the current version first and accented", () => {
  const segments = model.usageSegments({
    ...usage,
    byVersion: [...usage.byVersion].reverse(),
  });
  assert.equal(segments[0].version, "1.4");
  assert.equal(segments[0].tone, 0);
  assert.ok(segments.slice(1).every((s) => s.tone > 0 && !s.current));
  const sum = segments.reduce((total, s) => total + s.share, 0);
  assert.ok(Math.abs(sum - 100) < 1e-9);
  const empty = model.usageSegments({
    total: 0,
    byVersion: [{ version: "1.0", count: 0, current: true }],
    byKind: [],
  });
  assert.equal(empty[0].share, 0);
});

test("the kind rows keep the read's order and say plural labels", () => {
  assert.deepEqual(
    model.kindRows(usage).map((r) => [r.label, r.count]),
    [
      ["Documents", 58],
      ["Diagrams", 49],
      ["Stories", 37],
      ["Illustrations", 8],
    ],
  );
});

test("the health badge counts the items to fix and is absent at zero", () => {
  assert.equal(model.healthBadge(health), "2 to fix");
  assert.equal(model.healthBadge([health[2]]), null);
  assert.equal(model.healthBadge([]), null);
});

test("health rows share the overview's mapping, drop the link to this page, none for base", () => {
  const rows = model.usageHealthRows("sys-1", [
    ...health,
    {
      id: "adoption",
      status: "warning",
      text: "Older versions are in use",
      action: { kind: "open", page: "usage" },
    },
    {
      id: "other",
      status: "warning",
      text: "Open elsewhere",
      action: { kind: "open", page: null },
    },
  ]);
  assert.deepEqual(rows[0].action, {
    label: "Fix",
    href: "#m/design/sys-1/colours",
  });
  assert.equal(rows[1].action.label, "Upload");
  assert.equal(rows[2].action, null);
  assert.equal(rows[3].action, null);
  assert.equal(rows[4].action.href, "#m/design/sys-1");
  assert.deepEqual(rows[0], overviewModel.healthRow("sys-1", health[0]));
});

test("the MCP lines name the system by document ID", () => {
  assert.deepEqual(model.mcpLines("abc"), [
    "design read documentId=abc part=usage",
    "design read documentId=abc part=design-md",
  ]);
});

const system = { id: "sys-1", label: "Corporate", usage, health };
const render = (value) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(page.SystemUsagePage, { system: value }),
    ),
  );

test("the page draws four cards, one export row and the MCP lines", () => {
  const markup = render(system);
  for (const card of ["who", "health", "export", "mcp"])
    assert.match(markup, new RegExp(`data-usage-card="${card}"`));
  assert.equal((markup.match(/data-export-row=/g) ?? []).length, 1);
  assert.match(markup, /DESIGN\.md/);
  assert.match(markup, /design read documentId=sys-1 part=usage/);
  assert.match(markup, /design read documentId=sys-1 part=design-md/);
  assert.match(markup, /2 to fix/);
  assert.match(markup, /1\.4 · 142/);
  assert.doesNotMatch(markup, /CSS variables|brand pack|Design tokens/i);
  assert.doesNotMatch(markup, /pinned|All \d+ assets/);
});

test("the built-in base draws no action link even when a health item carries one", () => {
  const withAction = render(system);
  assert.match(withAction, /href="#m\/design\/sys-1\/colours"/);
  const markup = render({ ...system, id: "base" });
  assert.match(markup, /Infrastructure on Ground/);
  assert.doesNotMatch(markup, /data-health[^>]*>[\s\S]*<a /);
  assert.doesNotMatch(markup, /href="#m\/design\/base\//);
});

test("the export and MCP buttons are named for what they copy", () => {
  const markup = render(system);
  assert.match(markup, /aria-label="Copy DESIGN\.md"/);
  assert.match(markup, /aria-label="Copy MCP lines"/);
  assert.match(markup, /aria-label="Download"/);
});

test("an unused system says so once, with no bar and no legend", () => {
  const markup = render({
    ...system,
    usage: {
      total: 0,
      byVersion: [{ version: "1.4", count: 0, current: true }],
      byKind: [],
    },
  });
  assert.match(markup, /Not used yet/);
  assert.doesNotMatch(markup, /data-usage-bar|data-usage-legend/);
});
