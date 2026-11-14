/* DG-95 E5 browser proof: the ERD kind drawn end to end, run from the root of an isolated
 * checkout (it writes workspace/_erd/ and one created file, and removes them).
 *   URL=http://localhost:5641 OUT=docs/findings/2026-10-05-dg95-erd-activation/ \
 *   node tests/erd-activation.mjs
 * It writes into workspace/_erd/: twenty.yaml (E1's 20-table model, the scene of
 * scripts/tests/fixtures/erd-scenes.mjs written back as YAML), twenty-keys.yaml and
 * twenty-names.yaml (the same with `detail: keys` / `names`) and star.yaml (a fact table and six
 * dimensions, `arrangement: star`), copies of the shipped starters/erd/star.yaml and data-model.yaml
 * (starter-star.yaml, starter-data-model.yaml) and banking.yaml, created through the merged MCP
 * path: `diagram_create(kind: erd, starter: <the pack's model-import starter>, model)` over the dev
 * server's /mcp with the pack's sample model (its starters.json, `erd.model`). Reduced motion throughout.
 *
 * (a) 20 tables on the canvas in all three view modes (switched with the Detail control): every
 *     relation's painted end point sits on its entity's left or right border at its column row's
 *     vertical middle (the header's middle when the row is hidden; a same-anchor self relation
 *     ±selfSplit), read from the DOM; crow's feet measured on screen at fit; no console error;
 *     the file text and the file on disk never change.
 * (b) star: the fact card's centre is the centroid of the ring and every dimension's centre sits
 *     at one radius from it (ring 1), from DOM geometry.
 * (c) viewer parity: Interactive HTML of the 20-table file in each view mode (the viewer's own
 *     Detail control) and of the star: the viewer's DOM picture equals the canvas's.
 * (d) export: SVG and PNG of the 20-table file sized from the layout (the drawing's box at zoom 1
 *     plus the picture padding), both themes.
 * (e) light and dark at 1440 and 390 (the compact bar's Detail menu at 390).
 * (f) keyboard: Tab reaches the Detail control (accessible name, view-only description);
 *     ArrowRight, End, Home and a wrapping ArrowLeft choose with focus following and an
 *     announcement each; Alt+ArrowLeft passes through untouched; `L` cycles; an entity takes focus with its accessible name.
 * (g) Create: Data model + Blank (the disk starter) writes `kind: erd` and opens drawn.
 * (h) Model import (the pack's banking model): synthetic key, link table and data island cards with their
 *     hint chips, light and dark, every relation attached; save/open round trip: saved without a
 *     change and reopened, the text on disk is byte-identical and the picture is the same.
 * (j) Latin Extended names (zamówienia_łączne, název_položky, příjmení): drawn whole, nothing
 *     clipped, on the canvas and in the published viewer, which equals the canvas.
 * (k) a Latin Extended face held past the 1.5 s priming timeout: the reader zooms, the face
 *     arrives, the cards are measured again and the viewport is unchanged.
 * (i) the shipped starters: Star schema (fact centred, dimensions on ring 1) and Data model
 *     (every relation attached), light and dark.
 */
/* global localStorage, document, process, console, CSS, getComputedStyle, DOMMatrixReadOnly */
import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { stringify } from "yaml";
import { twentyTables } from "../scripts/tests/fixtures/erd-scenes.mjs";
import {
  THEME_PREFERENCE_KEY,
  packAlias,
  packFixture,
  packText,
  themeValue,
} from "./pack-values.mjs";
const packSample = packFixture("starters.json");
const HINTS_KEY = packAlias("keys", "hints");
const MODEL_STARTER = packText("modelImport.starter");

const base = process.env.URL ?? "http://localhost:5641";
const out = process.env.OUT ?? "docs/findings/2026-10-05-dg95-erd-activation/";
const workspace = new URL("../workspace/", import.meta.url);
const scratch = "node_modules/.erd-activation/";
const DIR = "_erd";

/** E1's 20-table scene written back as ERD YAML (erd-dialect.test.mjs `twentyTablesYaml`). */
function twentyTablesYaml(detail) {
  const schemas = twentyTables.nodes
    .filter((n) => n.type === "erd/schema")
    .map((n) => ({ id: n.id, name: n.data.title }));
  const entity = (n) => ({
    id: n.id,
    name: n.data.title,
    ...(n.data.schema && { schema: n.data.schema }),
    ...(n.data.rows !== undefined && { rows: n.data.rows }),
    ...(n.data.hints && {
      [HINTS_KEY]: Object.fromEntries(
        Object.entries(n.data.hints).map(([k, v]) => [
          k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
          v,
        ]),
      ),
    }),
    columns: n.data.columns.map(({ linked: _l, ...c }) => c),
  });
  const all = twentyTables.nodes.filter((n) => n.type === "erd/entity");
  const relations = twentyTables.edges.map((e) => ({
    from: e.data.fromColumn ? `${e.source}.${e.data.fromColumn}` : e.source,
    to: e.data.toColumn ? `${e.target}.${e.data.toColumn}` : e.target,
    cardinality: `${e.data.fromCardinality}-${e.data.toCardinality}`,
    ...(e.data.identifying && { identifying: true }),
    ...(e.data.label && { label: e.data.label }),
  }));
  return stringify({
    diagram: "2",
    kind: "erd",
    title: "Twenty tables",
    ...(detail ? { detail } : {}),
    schemas,
    entities: all.filter((n) => n.data.entityType === "table").map(entity),
    views: all.filter((n) => n.data.entityType === "view").map(entity),
    relations,
  });
}

const STAR = [
  'diagram: "2"',
  "kind: erd",
  "title: Sales star",
  "arrangement: star",
  "center: fact_sales",
  "detail: keys",
  "entities:",
  "  - name: fact_sales",
  "    rows: 1200000",
  `    ${HINTS_KEY}: { role: fact }`,
  "    columns: [id int pk, date_id int fk, product_id int fk, store_id int fk, customer_id int fk, promo_id int fk, channel_id int fk, amount numeric]",
  `  - { name: dim_date, ${HINTS_KEY}: { role: dimension }, columns: [id int pk, day date, month int] }`,
  `  - { name: dim_product, ${HINTS_KEY}: { role: dimension }, columns: [id int pk, name text] }`,
  `  - { name: dim_store, ${HINTS_KEY}: { role: dimension }, columns: [id int pk, city text] }`,
  `  - { name: dim_customer, ${HINTS_KEY}: { role: dimension }, columns: [id int pk, name text pii] }`,
  `  - { name: dim_promo, ${HINTS_KEY}: { role: dimension }, columns: [id int pk, code text] }`,
  `  - { name: dim_channel, ${HINTS_KEY}: { role: dimension }, columns: [id int pk, name text] }`,
  "relations:",
  "  - fact_sales.date_id -> dim_date.id",
  "  - fact_sales.product_id -> dim_product.id",
  "  - fact_sales.store_id -> dim_store.id",
  "  - fact_sales.customer_id -> dim_customer.id",
  "  - fact_sales.promo_id -> dim_promo.id: many-zero-one",
  "  - fact_sales.channel_id -> dim_channel.id",
  "",
].join("\n");

// Refine 2: names outside Latin-1, whose face is a separate unicode-range face.
const LATIN_EXT = [
  'diagram: "2"',
  "kind: erd",
  "title: Zamówienia",
  "schemas:",
  "  - name: sprzedaż",
  "entities:",
  "  - name: zamówienia_łączne",
  "    schema: sprzedaż",
  "    columns: [id int pk, název_položky text, klient_id int fk, łączna_kwota numeric]",
  "  - name: klienci",
  "    columns: [id int pk, příjmení text pii, město text]",
  "relations:",
  "  - zamówienia_łączne.klient_id -> klienci.id: many-one",
  "",
].join("\n");

const FILES = {
  "latin-ext": LATIN_EXT,
  twenty: twentyTablesYaml(),
  "twenty-keys": twentyTablesYaml("keys"),
  "twenty-names": twentyTablesYaml("names"),
  star: STAR,
};
await mkdir(out, { recursive: true });
await mkdir(scratch, { recursive: true });
await mkdir(new URL(`${DIR}/`, workspace), { recursive: true });
for (const [name, text] of Object.entries(FILES))
  await writeFile(new URL(`${DIR}/${name}.yaml`, workspace), text);
for (const name of ["star", "data-model"])
  await copyFile(
    new URL(`starters/erd/${name}.yaml`, workspace),
    new URL(`${DIR}/starter-${name}.yaml`, workspace),
  );

const browser = await chromium.launch();
const failures = [];
const results = [];
let passed = 0;
const only = process.env.ONLY?.split(",");
async function check(label, run) {
  const part = /^\((\w)\)/.exec(label)?.[1];
  if (only && !only.includes(part)) return;
  try {
    const note = await run();
    passed += 1;
    results.push(`ok   ${label}${note ? ` (${note})` : ""}`);
    console.log(`ok   ${label}${note ? ` (${note})` : ""}`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    results.push(`FAIL ${label}: ${String(error.message).split("\n")[0]}`);
    console.log(`FAIL ${label} - ${String(error.message).split("\n")[0]}`);
  }
}
const MODES = [
  ["columns", "All columns"],
  ["keys", "Keys"],
  ["names", "Names"],
];

async function newPage(theme, width, { height = 900, motion = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: motion ? "no-preference" : "reduce",
    acceptDownloads: true,
  });
  await context.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, themeValue(theme)],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const problems = [];
  page.on("console", (message) => {
    const text = message.text();
    if (/\.thumb\.png/.test(text)) return;
    if (message.type() === "error" || /React Flow/i.test(text))
      problems.push(`${message.type()}: ${text}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  return {
    context,
    page,
    problems: () =>
      problems.filter(
        (p) => !/Failed to load resource/.test(p) || /HTTP/.test(p),
      ),
  };
}

async function assertTheme(page, theme) {
  assert.equal(
    await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    ),
    themeValue(theme),
    "the requested theme is applied",
  );
}

async function openDoc(page, name, theme) {
  await page.goto(`${base}/#d/${DIR}/${name}.yaml`);
  await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(`[data-slot="erd-entity"]:visible`).first().waitFor();
  await page.waitForTimeout(1200);
  await assertTheme(page, theme);
}

/** Waits for a re-layout to land: the drawn detail and the DOM settle. */
async function settle(page) {
  await page.waitForTimeout(900);
  await page.locator(`[data-slot="erd-entity"]:visible`).first().waitFor();
}

/**
 * Every relation end against its entity, from the DOM: the end point on the left or right
 * border, at the row's middle (header's when the row is not shown). Also the crow's feet on
 * screen and the zoom.
 */
const attachment = (page) =>
  page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const drawn = diagramStore.get().drawn;
    const pane =
      document.querySelector('[data-lens-pane="technical"] .react-flow') ??
      document.querySelector(".react-flow");
    const viewport = pane.querySelector(".react-flow__viewport");
    const m = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
    const zoom = m.a;
    const origin = pane.getBoundingClientRect();
    const flowY = (y) => (y - origin.top - m.f) / zoom;
    const node = (id) =>
      pane.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    const at = (el) => {
      const t = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        el?.style.transform ?? "",
      );
      return t ? { x: Number(t[1]), y: Number(t[2]) } : null;
    };
    // The family's documented rule for ends that share one anchor on one side: spread around
    // its middle in relation order, within the row (or header) band (`anchorSpread`,
    // erd-measure.ts; `checkErdGeometry` holds the layout to it). One end alone: offset 0.
    const { anchorSpread } =
      await import("/src/layout/families/erd-measure.ts");
    const problems = [];
    let ends = 0;
    let rowEnds = 0;
    let headerEnds = 0;
    let atMiddle = 0;
    let maxOffset = 0;
    const edges = drawn.graph.edges;
    const found = [];
    for (const edge of edges) {
      const el = pane.querySelector(
        `.react-flow__edge[data-id="${CSS.escape(edge.id)}"] path.react-flow__edge-path`,
      );
      const nums = (el?.getAttribute("d") ?? "")
        .match(/-?\d+(?:\.\d+)?/g)
        ?.map(Number);
      if (!nums || nums.length < 4) {
        problems.push(`${edge.id}: no painted path`);
        continue;
      }
      const first = { x: nums[0], y: nums[1] };
      const last = { x: nums.at(-2), y: nums.at(-1) };
      for (const [point, id, column] of [
        [first, edge.source, edge.data.fromColumn],
        [last, edge.target, edge.data.toColumn],
      ]) {
        ends += 1;
        const card = node(id);
        const pos = at(card);
        if (!card || !pos) {
          problems.push(`${edge.id}: no card ${id}`);
          continue;
        }
        const left = pos.x;
        const right = pos.x + card.offsetWidth;
        const side =
          Math.abs(point.x - left) <= 0.75
            ? "left"
            : Math.abs(point.x - right) <= 0.75
              ? "right"
              : null;
        if (!side)
          problems.push(
            `${edge.id} @ ${id}: x ${point.x} not on border ${left}/${right}`,
          );
        const row = column
          ? [...card.querySelectorAll('[data-slot="erd-row"]')].find(
              (r) => r.dataset.column === column,
            )
          : undefined;
        // A row is `display: contents`; its name box is centred on it (erd-measure.ts).
        const anchor = row
          ? row.querySelector('[data-slot="erd-name"]')
          : card.querySelector('[data-slot="erd-header"]');
        if (row) rowEnds += 1;
        else headerEnds += 1;
        const r = anchor.getBoundingClientRect();
        const mid = flowY(r.top + r.height / 2);
        found.push({
          edge: edge.id,
          id,
          column,
          row: Boolean(row),
          side,
          dy: point.y - mid,
          key: `${id}\u0000${side}\u0000${row ? `row:${column}` : "header"}`,
        });
      }
    }
    const groups = new Map();
    for (const end of found)
      groups.set(end.key, [...(groups.get(end.key) ?? []), end]);
    for (const group of groups.values()) {
      const offsets = anchorSpread(group.length, {
        kind: group[0].row ? "row" : "header",
      });
      group.forEach((end, k) => {
        const want = offsets[k];
        if (Math.abs(end.dy - want) > 0.75)
          problems.push(
            `${end.edge} @ ${end.id}.${end.column ?? "(header)"}: ${end.dy.toFixed(2)} from the ${end.row ? "row" : "header"} middle, want ${want}`,
          );
        if (Math.abs(end.dy) <= 0.75) atMiddle += 1;
        maxOffset = Math.max(maxOffset, Math.abs(end.dy));
        // Inside its row (24 px) or header band, whatever the spread.
        if (Math.abs(end.dy) > (end.row ? 12 : 22))
          problems.push(`${end.edge} @ ${end.id}: outside its band`);
      });
    }
    // Crow's feet: every `many` / `zero-many` end, its foot on screen.
    const feet = [];
    for (const g of pane.querySelectorAll('[data-slot="erd-end-marks"]')) {
      const edgeEl = g.closest(".react-flow__edge");
      const id = edgeEl?.dataset.id;
      const edge = edges.find((e) => e.id === id);
      if (!edge) continue;
      const card =
        g.dataset.end === "source"
          ? edge.data.fromCardinality
          : edge.data.toCardinality;
      if (card !== "many" && card !== "zero-many") continue;
      const scale = Number(g.dataset.scale);
      const box = g
        .querySelector('[data-slot="erd-end-path"]')
        .getBoundingClientRect();
      feet.push({
        foot: 12 * scale * zoom,
        box: box.width,
        scale,
        self: edge.source === edge.target,
      });
    }
    const count = (s) => pane.querySelectorAll(s).length;
    return {
      problems,
      ends,
      rowEnds,
      headerEnds,
      atMiddle,
      maxOffset,
      zoom,
      feet,
      relations: edges.length,
      entities: count('[data-slot="erd-entity"]'),
      schemas: count('[data-slot="erd-schema"]'),
      rows: count('[data-slot="erd-row"]'),
      text: diagramStore.get().text,
      badge:
        document.querySelector(`[data-slot="diagram-kind-badge"]`)
          ?.textContent ?? null,
      notice:
        document.querySelector(`[data-slot="diagram-kind-notice"]`) !== null,
    };
  });

async function setMode(page, label) {
  await page
    .getByRole("radiogroup", { name: "Detail" })
    .getByRole("radio", { name: new RegExp(`^${label}`) })
    .click();
  await settle(page);
}

// ── (a) 20 tables, three view modes ───────────────────────────────────────────────────
const footAtFit = [];
for (const theme of ["light", "dark"])
  await check(
    `(a) 20 tables: every relation attached in all three view modes ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        const disk = await readFile(
          new URL(`${DIR}/twenty.yaml`, workspace),
          "utf8",
        );
        await openDoc(page, "twenty", theme);
        const notes = [];
        let before;
        for (const [mode, label] of [...MODES, MODES[0]]) {
          await setMode(page, label);
          const g = await attachment(page);
          before ??= g.text;
          assert.deepEqual(g.problems, [], `${mode}: attachment`);
          assert.equal(g.badge, "Data model");
          assert.equal(g.notice, false, "no not-drawn notice");
          assert.equal(g.entities, 20, "20 entity cards");
          assert.equal(g.ends, 2 * g.relations);
          assert.equal(g.text, before, `${mode}: the text is unchanged`);
          if (mode === "names") assert.equal(g.rows, 0, "names: no rows");
          else assert.ok(g.rows > 0);
          // A self relation's two ends on one side are capped so they never touch (contract,
          // "Self relations": about 0.9x base at every zoom); every other foot is >= 9 px.
          const minFoot = Math.min(
            ...g.feet.filter((f) => !f.self).map((f) => f.foot),
          );
          const selfFeet = g.feet.filter((f) => f.self);
          const selfFoot = selfFeet.length
            ? Math.min(...selfFeet.map((f) => f.foot))
            : null;
          if (selfFoot !== null)
            assert.ok(
              Math.min(...selfFeet.map((f) => f.scale)) >= 0.85,
              "self relation marks near base size",
            );
          if (theme === "light")
            footAtFit.push({
              mode,
              zoom: g.zoom,
              minFoot,
              selfFoot,
              feet: g.feet,
            });
          assert.ok(minFoot >= 8.9, `${mode}: crow's foot ${minFoot} px`);
          notes.push(
            `${mode}: ${g.relations} relations, ${g.rowEnds} row ends + ${g.headerEnds} header ends (${g.atMiddle} at the exact middle, the rest spread by the shared-anchor rule, max ${g.maxOffset.toFixed(1)} px), zoom ${g.zoom.toFixed(3)}, foot >= ${minFoot.toFixed(1)} px`,
          );
          await page.screenshot({
            path: `${out}a-twenty-${mode}-${theme}-1440.png`,
          });
        }
        assert.equal(
          await readFile(new URL(`${DIR}/twenty.yaml`, workspace), "utf8"),
          disk,
          "the file on disk is unchanged",
        );
        assert.deepEqual(problems(), []);
        return notes.join("; ");
      } finally {
        await context.close();
      }
    },
  );

// ── (b) star ──────────────────────────────────────────────────────────────────────────
const starGeometry = (page, center = "fact-sales") =>
  page.evaluate((center) => {
    const pane = document.querySelector(".react-flow");
    const centre = (id) => {
      const el = pane.querySelector(
        `.react-flow__node[data-id="${CSS.escape(id)}"]`,
      );
      const t = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        el.style.transform,
      );
      return {
        x: Number(t[1]) + el.offsetWidth / 2,
        y: Number(t[2]) + el.offsetHeight / 2,
      };
    };
    const ids = [...pane.querySelectorAll('[data-slot="erd-entity"]')].map(
      (e) => e.closest(".react-flow__node").dataset.id,
    );
    const fact = centre(center);
    const dimIds = ids.filter((id) => id !== center);
    const dims = dimIds.map(centre);
    const radii = dims.map((d) => Math.hypot(d.x - fact.x, d.y - fact.y));
    const mean = {
      x: dims.reduce((s, d) => s + d.x, 0) / dims.length,
      y: dims.reduce((s, d) => s + d.y, 0) / dims.length,
    };
    // Each relation's painted polyline (a rounded corner's control point is the corner).
    const routes = [...pane.querySelectorAll(".react-flow__edge")].map((e) => {
      const nums = (
        e
          .querySelector("path.react-flow__edge-path")
          ?.getAttribute("d")
          ?.match(/-?\d+(?:\.\d+)?/g) ?? []
      ).map(Number);
      const points = [];
      for (let i = 0; i + 1 < nums.length; i += 2)
        points.push({ x: nums[i], y: nums[i + 1] });
      return { id: e.dataset.id, points };
    });
    // Proper crossings between two relations' segments (touching ends do not count).
    const cross = (a, b, c, d) => {
      const o = (p, q, r) =>
        (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      const d1 = o(c, d, a);
      const d2 = o(c, d, b);
      const d3 = o(a, b, c);
      const d4 = o(a, b, d);
      return d1 * d2 < 0 && d3 * d4 < 0;
    };
    let crossings = 0;
    for (let i = 0; i < routes.length; i++)
      for (let j = i + 1; j < routes.length; j++)
        for (let s = 0; s + 1 < routes[i].points.length; s++)
          for (let t = 0; t + 1 < routes[j].points.length; t++)
            if (
              cross(
                routes[i].points[s],
                routes[i].points[s + 1],
                routes[j].points[t],
                routes[j].points[t + 1],
              )
            )
              crossings += 1;
    // Fans ordered by the centre's rows: on each side, dimensions top to bottom in the order
    // their relations leave the centre card.
    const factEl = pane.querySelector(
      `.react-flow__node[data-id="${CSS.escape(center)}"]`,
    );
    const factX = Number(
      /translate\(([-\d.]+)px/.exec(factEl.style.transform)[1],
    );
    const fan = { left: [], right: [] };
    for (const r of routes) {
      const first = r.points[0];
      const last = r.points.at(-1);
      // The end on the centre card's border, and the dimension at the other end.
      const onFact = (p) =>
        Math.abs(p.x - factX) < 1 ||
        Math.abs(p.x - (factX + factEl.offsetWidth)) < 1;
      const [at, other] = onFact(first) ? [first, last] : [last, first];
      const dim = dims.reduce(
        (best, d, k) =>
          Math.hypot(d.x - other.x, d.y - other.y) <
          Math.hypot(dims[best].x - other.x, dims[best].y - other.y)
            ? k
            : best,
        0,
      );
      const side = at.x > fact.x ? "right" : "left";
      fan[side].push({ rowY: at.y, dimY: dims[dim].y, dim: dimIds[dim] });
    }
    const ordered = Object.values(fan).every((list) =>
      list
        .sort((a, b) => a.rowY - b.rowY)
        .every((e, k, all) => k === 0 || all[k - 1].dimY <= e.dimY),
    );
    return {
      count: ids.length,
      fact,
      mean,
      radii,
      crossings,
      ordered,
      fans: `${fan.left.length} left, ${fan.right.length} right`,
      between: dims.some((d) => d.x < fact.x) && dims.some((d) => d.x > fact.x),
      schemas: pane.querySelectorAll('[data-slot="erd-schema"]').length,
    };
  }, center);
/**
 * The star from the DOM: the fact is the ring's centre (every dimension's centre at one radius
 * from the fact's, within 2 px) with dimensions on both sides of it (E7: two fans beside the
 * centre), each fan ordered by the fact's rows, and no two routes crossing.
 */
function assertStar(s) {
  const min = Math.min(...s.radii);
  const max = Math.max(...s.radii);
  assert.ok(max - min <= 2, `one ring: radii ${min}..${max}`);
  assert.ok(s.between, "dimensions on both sides of the fact");
  assert.ok(s.ordered, "each fan follows the fact's row order");
  assert.equal(s.crossings, 0, "no crossing routes");
  return `${s.count - 1} dimensions on ring 1 at radius ${min.toFixed(1)}..${max.toFixed(1)} px around the fact centre, fans ${s.fans} in row order, ${s.crossings} crossings`;
}
for (const theme of ["light", "dark"])
  await check(
    `(b) star: fact centred, every dimension on ring 1 ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, "star", theme);
        const s = await starGeometry(page);
        assert.equal(s.count, 7);
        const g = await attachment(page);
        assert.deepEqual(g.problems, [], "attachment");
        const note = assertStar(s);
        await page.screenshot({ path: `${out}b-star-${theme}-1440.png` });
        assert.deepEqual(problems(), []);
        return note;
      } finally {
        await context.close();
      }
    },
  );

// ── (c) viewer parity ─────────────────────────────────────────────────────────────────
async function exportFile(page, item, file) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloading = page.waitForEvent("download", { timeout: 120000 });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
  const download = await downloading;
  await download.saveAs(file);
  return readFile(file);
}
const pictureModel = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    return {
      nodes: [...pane.querySelectorAll(".react-flow__node")]
        .map((n) => [
          n.dataset.id,
          n.style.transform,
          n.offsetWidth,
          n.offsetHeight,
          n.textContent,
          n.getAttribute("aria-label"),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      edges: [...pane.querySelectorAll(".react-flow__edge")]
        .map((e) => [
          e.dataset.id,
          e.querySelector("path.react-flow__edge-path")?.getAttribute("d"),
          e.getAttribute("aria-label"),
          // The end marks are enlarged by the zoom (by design), and the two panes fit at
          // different zooms: compare what they mark, not their zoom-scaled paths.
          [...e.querySelectorAll('[data-slot="erd-end-marks"]')].map(
            (g) =>
              `${g.dataset.end}:${g.querySelector("circle") ? "ring" : "bar"}`,
          ),
          e.querySelector("path.react-flow__edge-path")?.dataset.from ?? null,
          e.querySelector("path.react-flow__edge-path")?.dataset.to ?? null,
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      labels: [
        ...document.querySelectorAll(`[data-slot="erd-relation-label"]`),
      ].map((l) => [l.dataset.edgeId, l.textContent, l.style.transform]),
    };
  });
async function openViewer(file) {
  const viewer = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const view = await viewer.newPage();
  const url = pathToFileURL(file).href;
  const external = [];
  view.on("request", (r) => {
    if (r.url() !== url && !r.url().startsWith("data:")) external.push(r.url());
  });
  const problems = [];
  view.on("console", (m) => {
    if (m.type() === "error" || /React Flow/i.test(m.text()))
      problems.push(m.text());
  });
  view.on("pageerror", (e) => problems.push(e.message));
  await view.goto(url);
  await view.locator(`[data-slot="erd-entity"]:visible`).first().waitFor();
  await view.waitForTimeout(1500);
  return { viewer, view, external, problems };
}
for (const name of ["twenty", "star"])
  for (const theme of ["light", "dark"])
    await check(`(c) ${name} viewer parity ${theme}`, async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, name, theme);
        const published = `${scratch}${name}-${theme}.atlas.html`;
        await exportFile(page, "Interactive HTML", published);
        const html = await readFile(published, "utf8");
        const {
          viewer,
          view,
          external,
          problems: vp,
        } = await openViewer(published);
        const modes = name === "twenty" ? MODES : [["keys", "Keys"]];
        const notes = [];
        for (const [mode, label] of modes) {
          if (name === "twenty") {
            await setMode(page, label);
            await view
              .getByRole("radiogroup", { name: "Detail" })
              .getByRole("radio", { name: new RegExp(`^${label}`) })
              .click();
            await settle(view);
          }
          const author = await pictureModel(page);
          const model = await pictureModel(view);
          assert.deepEqual(model, author, `${mode}: viewer DOM == canvas`);
          notes.push(
            `${mode}: ${model.nodes.length} nodes, ${model.edges.length} edges equal`,
          );
          await view.screenshot({
            path: `${out}c-${name}-${mode}-viewer-${theme}.png`,
          });
        }
        assert.equal(
          await view
            .locator(`[data-slot="diagram-kind-badge"]`)
            .first()
            .textContent(),
          "Data model",
        );
        assert.ok(
          !html.includes("fact_sales.qvd"),
          "no model source path in the file",
        );
        assert.deepEqual(external, [], "no network request from the file");
        assert.deepEqual(vp, [], "viewer console");
        assert.deepEqual(problems(), []);
        await viewer.close();
        return notes.join("; ");
      } finally {
        await context.close();
      }
    });

// ── (d) export sized from the layout ─────────────────────────────────────────────────
/** The drawing's box in flow units (zoom 1) from the DOM: cards, frames, route points, labels. */
const layoutBox = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const add = (x, y, w = 0, h = 0) => {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + w);
      y1 = Math.max(y1, y + h);
    };
    for (const n of pane.querySelectorAll(".react-flow__node")) {
      const t = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        n.style.transform,
      );
      add(Number(t[1]), Number(t[2]), n.offsetWidth, n.offsetHeight);
    }
    for (const p of pane.querySelectorAll("path.react-flow__edge-path")) {
      const nums = p
        .getAttribute("d")
        .match(/-?\d+(?:\.\d+)?/g)
        .map(Number);
      for (let i = 0; i + 1 < nums.length; i += 2) add(nums[i], nums[i + 1]);
    }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  });
for (const theme of ["light", "dark"])
  await check(
    `(d) twenty export SVG and PNG sized from the layout ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, "twenty", theme);
        const box = await layoutBox(page);
        const svg = (
          await exportFile(page, "SVG", `${scratch}twenty-${theme}.svg`)
        ).toString("utf8");
        const width = Number(/<svg[^>]* width="(\d+)"/.exec(svg)[1]);
        const height = Number(/<svg[^>]* height="(\d+)"/.exec(svg)[1]);
        assert.equal(box.x, 0, "the layout's drawing starts at x 0");
        assert.equal(box.y, 0, "the layout's drawing starts at y 0");
        // The export measures the drawing at the live zoom (the shared path for every kind),
        // so it can carry one pixel of rounding.
        assert.ok(
          Math.abs(width - Math.ceil(box.width + 64)) <= 1,
          `width = layout + padding: ${JSON.stringify(box)} -> ${width}`,
        );
        assert.ok(height > box.height + 64, "height = layout + title + legend");
        assert.match(svg, /erd-entity/, "the cards are in the picture");
        const png = await exportFile(
          page,
          "PNG 1×",
          `${out}d-twenty-${theme}.png`,
        );
        const pw = png.readUInt32BE(16);
        const ph = png.readUInt32BE(20);
        assert.equal(pw, width);
        assert.equal(ph, height);
        assert.deepEqual(problems(), []);
        return `layout ${box.width}x${box.height} -> SVG ${width}x${height}, PNG ${pw}x${ph}`;
      } finally {
        await context.close();
      }
    },
  );

// ── (e) phone width ──────────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(e) 390 wide: drawn, Detail in the options menu ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 390, {
        height: 844,
      });
      try {
        await openDoc(page, "twenty", theme);
        await page.screenshot({ path: `${out}e-twenty-${theme}-390.png` });
        await page.getByRole("button", { name: "Diagram options" }).click();
        const group = page.getByRole("group", { name: "Detail" });
        const radio = page.getByRole("menuitemradio", { name: "Names" });
        await radio.click();
        await settle(page);
        const g = await attachment(page);
        assert.deepEqual(
          g.problems,
          [],
          "attachment after Names from the menu",
        );
        assert.equal(g.rows, 0, "names drawn");
        void group;
        await page.screenshot({
          path: `${out}e-twenty-names-${theme}-390.png`,
        });
        assert.deepEqual(problems(), []);
        return `${g.entities} cards, names from the compact menu, all ${g.ends} ends attached`;
      } finally {
        await context.close();
      }
    },
  );

// ── (f) keyboard ─────────────────────────────────────────────────────────────────────
await check(
  "(f) keyboard: Detail by Tab and arrows, announcement, L cycles, entity focus",
  async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, "twenty", "dark");
      const group = page.getByRole("radiogroup", { name: "Detail" });
      assert.equal(
        await group.getAttribute("aria-describedby").then(Boolean),
        true,
      );
      // Tab until the checked Detail radio has focus.
      let reached = false;
      for (let i = 0; i < 40 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(
          () =>
            document.activeElement?.closest(
              '[data-slot="erd-detail-control"]',
            ) !== null,
        );
      }
      assert.ok(reached, "the Detail control is reachable by Tab");
      const focused = await page.evaluate(
        () => document.activeElement.textContent,
      );
      // One tab stop, on the checked mode; the arrow keys, Home and End choose and move focus.
      const focusedMode = () =>
        page.evaluate(() => document.activeElement?.dataset.erdDetail);
      const checkedMode = () =>
        page.evaluate(
          () =>
            document.querySelector(
              '[data-slot="erd-detail-control"] [aria-checked="true"]',
            )?.dataset.erdDetail,
        );
      const status = page.locator('[data-slot="erd-detail-status"]').first();
      assert.equal(await focusedMode(), "columns");
      const steps = [];
      for (const [key, want, words] of [
        ["ArrowRight", "keys", "Showing keys and related columns."],
        ["End", "names", "Showing table names only."],
        ["Home", "columns", "Showing all columns."],
        ["ArrowLeft", "names", "Showing table names only."],
        ["ArrowRight", "columns", "Showing all columns."],
      ]) {
        await page.keyboard.press(key);
        await settle(page);
        assert.equal(await checkedMode(), want, `${key}: checked`);
        assert.equal(await focusedMode(), want, `${key}: focus follows`);
        assert.equal(await status.textContent(), words, `${key}: announced`);
        steps.push(`${key} -> ${want}`);
      }
      const g = await attachment(page);
      assert.deepEqual(g.problems, [], "attached after the keyboard switches");
      // Refine 2: a modified arrow is someone else's shortcut (Alt+Left is Back): it passes
      // through untouched. Dispatched as a DOM event, so the browser itself does not go back.
      const passed = await page.evaluate(() => {
        const target = document.activeElement;
        let reachedWindow = false;
        const listen = () => {
          reachedWindow = true;
        };
        window.addEventListener("keydown", listen);
        const event = new KeyboardEvent("keydown", {
          key: "ArrowLeft",
          altKey: true,
          bubbles: true,
          cancelable: true,
        });
        target.dispatchEvent(event);
        window.removeEventListener("keydown", listen);
        return { prevented: event.defaultPrevented, reachedWindow };
      });
      await settle(page);
      assert.deepEqual(passed, { prevented: false, reachedWindow: true });
      assert.equal(
        await checkedMode(),
        "columns",
        "Alt+ArrowLeft chose nothing",
      );
      steps.push("Alt+ArrowLeft passed through");
      // `L` there cycles too.
      await page.keyboard.press("l");
      await settle(page);
      const said = await status.textContent();
      assert.equal(said, "Showing keys and related columns.");
      await page.screenshot({ path: `${out}f-keyboard-keys-dark.png` });
      // L cycles from the canvas: keys -> names.
      await page
        .locator(".react-flow__pane")
        .first()
        .click({ position: { x: 5, y: 5 } });
      await page.keyboard.press("l");
      await settle(page);
      assert.equal(await status.textContent(), "Showing table names only.");
      const checked = await group
        .getByRole("radio", { name: /^Names/ })
        .getAttribute("aria-checked");
      assert.equal(checked, "true");
      // Entity focus.
      let entity = null;
      for (let i = 0; i < 60 && !entity; i++) {
        await page.keyboard.press("Tab");
        entity = await page.evaluate(() => {
          const el = document.activeElement;
          return el?.classList.contains("react-flow__node") &&
            el.querySelector('[data-slot="erd-entity"]')
            ? el.getAttribute("aria-label")
            : null;
        });
      }
      assert.ok(entity, "an entity card takes focus");
      assert.match(entity, /^(Table|View) /);
      await page.screenshot({ path: `${out}f-keyboard-entity-dark.png` });
      assert.deepEqual(problems(), []);
      return `Tab reached "${focused.trim()}"; ${steps.join(", ")} (focus followed, each announced); L -> "${said}"; L -> names; focused entity "${entity}"`;
    } finally {
      await context.close();
    }
  },
);

// ── (g) Create ───────────────────────────────────────────────────────────────────────
await check(
  "(g) Create: Data model + Blank writes kind erd and opens drawn",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    // The dialog derives the file name from the entered name; the path is read back below.
    let created = null;
    try {
      await page.goto(`${base}/#home`);
      await page
        .getByRole("button", { name: /Create/ })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await dialog.getByRole("radio", { name: /Data model/ }).click();
      await page.screenshot({ path: `${out}g-create-dialog-light.png` });
      const name = dialog.getByRole("textbox", { name: /Name/ }).first();
      await name.fill(`${DIR}-created`);
      await dialog
        .getByRole("button", { name: /^Create/ })
        .last()
        .click();
      await page.locator(`[data-slot="erd-entity"]:visible`).first().waitFor();
      await page.waitForTimeout(1500);
      const { text, path } = await page.evaluate(async () => {
        const { diagramStore } = await import("/src/state/diagram-store.ts");
        return { text: diagramStore.get().text, path: diagramStore.get().path };
      });
      created = path;
      assert.ok(path?.endsWith(".yaml"), `created ${path}`);
      assert.match(text, /^kind: erd$/m);
      assert.match(text, /^diagram: "2"$/m);
      await page.screenshot({ path: `${out}g-created-light.png` });
      assert.deepEqual(problems(), []);
      return "created and drawn";
    } finally {
      await context.close();
      if (created) {
        await rm(new URL(created, workspace), { force: true });
        await rm(new URL(created.replace(/\.yaml$/, ".thumb.png"), workspace), {
          force: true,
        });
      }
    }
  },
);

// ── (j) names outside Latin-1: no clipping on the canvas or in the viewer ──────────────
/** Every text box of every card and frame whose text runs past its box (clipped). */
const clipped = (page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.react-flow [data-slot="erd-title"], .react-flow [data-slot="erd-subtitle"], .react-flow [data-slot="erd-name"], .react-flow [data-slot="erd-type"], .react-flow [data-slot="erd-schema-title"]',
      ),
    ]
      .filter(
        (el) => el.scrollWidth > el.clientWidth || el.textContent.includes("…"),
      )
      .map(
        (el) =>
          `${el.dataset.slot}: ${el.textContent} (${el.scrollWidth} > ${el.clientWidth})`,
      ),
  );
for (const theme of ["light", "dark"])
  await check(
    `(j) Latin Extended names drawn whole on the canvas and in the viewer ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, "latin-ext", theme);
        const names = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              '.react-flow [data-slot="erd-name"], .react-flow [data-slot="erd-title"]',
            ),
          ].map((e) => e.textContent),
        );
        for (const want of [
          "zamówienia_łączne",
          "název_položky",
          "łączna_kwota",
          "příjmení",
          "město",
        ])
          assert.ok(
            names.some((n) => n.startsWith(want)),
            want,
          );
        assert.deepEqual(await clipped(page), [], "canvas: nothing clipped");
        const g = await attachment(page);
        assert.deepEqual(g.problems, [], "attachment");
        await page.screenshot({
          path: `${out}j-latin-ext-canvas-${theme}.png`,
        });
        const author = await pictureModel(page);
        const published = `${scratch}latin-ext-${theme}.atlas.html`;
        await exportFile(page, "Interactive HTML", published);
        const { viewer, view, problems: vp } = await openViewer(published);
        assert.deepEqual(await clipped(view), [], "viewer: nothing clipped");
        assert.deepEqual(
          await pictureModel(view),
          author,
          "viewer DOM == canvas",
        );
        await view.screenshot({
          path: `${out}j-latin-ext-viewer-${theme}.png`,
        });
        assert.deepEqual(vp, []);
        assert.deepEqual(problems(), []);
        await viewer.close();
        return `${names.length} names and titles whole on both; viewer DOM == canvas`;
      } finally {
        await context.close();
      }
    },
  );

// ── (k) a late re-layout (a face past the priming timeout) leaves the reader's view alone ──
/** The pane's viewport transform and the drawn width of each entity card, from the DOM. */
const cameraAndCards = (page) =>
  page.evaluate(() => {
    const pane =
      document.querySelector('[data-lens-pane="technical"] .react-flow') ??
      document.querySelector(".react-flow");
    const m = new DOMMatrixReadOnly(
      getComputedStyle(pane.querySelector(".react-flow__viewport")).transform,
    );
    return {
      x: m.e,
      y: m.f,
      zoom: m.a,
      // Unscaled card widths (flow units): what the layout measured.
      cards: Object.fromEntries(
        [...pane.querySelectorAll('[data-slot="erd-entity"]')].map((el) => [
          el.closest(".react-flow__node")?.dataset.id,
          Math.round(el.getBoundingClientRect().width / m.a),
        ]),
      ),
    };
  });
for (const theme of ["light", "dark"])
  await check(
    `(k) late font re-layout keeps the reader's view ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        const DELAY = 5000;
        let held = 0;
        let released = 0;
        // Hold every Latin Extended face back past the 1.5 s priming timeout.
        await context.route(/latin-ext.*\.woff2/, async (route) => {
          held += 1;
          await new Promise((r) => setTimeout(r, DELAY));
          released += 1;
          await route.continue();
        });
        const started = Date.now();
        await page.goto(`${base}/#d/${DIR}/latin-ext.yaml`);
        await page
          .locator(`[data-slot="erd-entity"]:visible`)
          .first()
          .waitFor();
        await page.waitForTimeout(2200); // past the 1.5 s timeout: laid out with the fallback
        assert.ok(held > 0, "a Latin Extended face was requested and is held");
        assert.equal(released, 0, "still held");
        const fitted = await cameraAndCards(page);
        // The reader zooms out (the small model already fits at the maximum zoom) with Ctrl+wheel over the canvas.
        const box = await page
          .locator(".react-flow:visible")
          .first()
          .boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.keyboard.down("Control");
        for (let n = 0; n < 4; n++) {
          await page.mouse.wheel(0, 120);
          await page.waitForTimeout(80);
        }
        await page.keyboard.up("Control");
        await page.waitForTimeout(300);
        const zoomed = await cameraAndCards(page);
        assert.ok(
          zoomed.zoom < fitted.zoom * 0.8,
          `zoomed out ${fitted.zoom} -> ${zoomed.zoom}`,
        );
        // Let the face arrive and the late re-layout land.
        const wait = DELAY + 800 - (Date.now() - started);
        await page.waitForTimeout(Math.max(wait, 0) + 2500);
        assert.ok(released > 0, "the face arrived");
        const after = await cameraAndCards(page);
        assert.deepEqual(
          [after.x, after.y, after.zoom].map((v) => Math.round(v * 100) / 100),
          [zoomed.x, zoomed.y, zoomed.zoom].map(
            (v) => Math.round(v * 100) / 100,
          ),
          "the view stays where the reader left it",
        );
        const changed = Object.keys(after.cards).filter(
          (id) => after.cards[id] !== zoomed.cards[id],
        );
        assert.ok(
          changed.length > 0,
          "the cards were measured again in the arrived face",
        );
        assert.deepEqual(problems(), []);
        return `held ${held} face request(s) ${DELAY} ms; fit zoom ${fitted.zoom.toFixed(3)} -> reader ${zoomed.zoom.toFixed(3)}; after late layout ${after.zoom.toFixed(3)} at (${after.x.toFixed(1)}, ${after.y.toFixed(1)}) vs (${zoomed.x.toFixed(1)}, ${zoomed.y.toFixed(1)}); card widths ${changed.map((id) => `${zoomed.cards[id]}->${after.cards[id]}`).join(", ")}`;
      } finally {
        await context.close();
      }
    },
  );

// ── (l) the reader pans/zooms DURING the late re-layout's animation: the camera stays theirs ──
for (const theme of ["light", "dark"])
  await check(
    `(l) camera input during the late re-layout animation is not undone ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440, {
        motion: true,
      }); // the animation only runs with motion
      try {
        const DELAY = 7000;
        let released = 0;
        await context.route(/latin-ext.*\.woff2/, async (route) => {
          await new Promise((r) => setTimeout(r, DELAY));
          released += 1;
          await route.continue();
        });
        await page.goto(`${base}/#d/${DIR}/latin-ext.yaml`);
        await page
          .locator(`[data-slot="erd-entity"]:visible`)
          .first()
          .waitFor();
        await page.waitForTimeout(2200); // laid out with the fallback face
        await cameraAndCards(page);
        const placed = () =>
          page.evaluate(() =>
            [...document.querySelectorAll(".react-flow__node")]
              .map((n) => n.style.transform)
              .join("|"),
          );
        const placedBefore = await placed();
        const box = await page
          .locator(".react-flow:visible")
          .first()
          .boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        // Ctrl+wheel steps, alternating in and out, until the late layout lands (card widths
        // change in its commit, the first frame of the 260 ms animation); then three more
        // zoom-out steps inside that animation, and stop. The animation's own camera frames must
        // not overwrite them.
        await page.keyboard.down("Control");
        let landed = -1;
        const t0 = Date.now();
        for (let n = 0; landed < 0 && Date.now() - t0 < 9000; n++) {
          await page.mouse.wheel(0, n % 2 === 0 ? 40 : -40);
          await page.waitForTimeout(15);
          // The first frame of the late layout's animation moves a card (flow units, camera-free).
          const p = await placed();
          if (p !== placedBefore) landed = n;
        }
        assert.ok(landed >= 0 && released > 0, "the late layout landed");
        assert.ok(
          landed >= 1,
          "input was already running before the layout landed",
        );
        const landedAt = Date.now();
        const atLanding = await cameraAndCards(page);
        // Two zoom-out steps that end well inside the 260 ms animation, so a camera frame of
        // the animation still follows the last of them (the defect: it reset the camera to the
        // pre-input view on every frame, and the last frame won).
        for (let n = 0; n < 2; n++) await page.mouse.wheel(0, 100);
        const inputs = Date.now() - landedAt;
        await page.keyboard.up("Control");
        assert.ok(
          inputs < 240,
          `input ended inside the animation (${inputs} ms)`,
        );
        // The animation has ended; the camera is where the input left it, not at the old view.
        await page.waitForTimeout(700);
        const settled = await cameraAndCards(page);
        await page.waitForTimeout(500);
        const later = await cameraAndCards(page);
        assert.ok(
          settled.zoom < atLanding.zoom * 0.95,
          `the reader's zoom-out kept: ${atLanding.zoom} -> ${settled.zoom}`,
        );
        assert.deepEqual(
          [later.x, later.y, later.zoom].map((v) => Math.round(v * 10) / 10),
          [settled.x, settled.y, settled.zoom].map(
            (v) => Math.round(v * 10) / 10,
          ),
          "the camera is still",
        );
        assert.deepEqual(problems(), []);
        return `late layout landed at step ${landed}; zoom at landing ${atLanding.zoom.toFixed(3)} -> ${settled.zoom.toFixed(3)} after ${inputs} ms of input, at (${settled.x.toFixed(1)}, ${settled.y.toFixed(1)}), still 500 ms later`;
      } finally {
        await context.close();
      }
    },
  );

// ── (h) Model import and the save/open round trip ─────────────────────────────────────
/** One MCP tool call through the dev server's local /mcp endpoint (the merged code path). */
async function mcpTool(name, args) {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      origin: base,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const body = await response.json();
  assert.equal(body.error, undefined, JSON.stringify(body.error));
  assert.notEqual(body.result?.isError, true, JSON.stringify(body.result));
  const text = body.result?.content?.[0]?.text ?? "{}";
  return JSON.parse(text);
}
let banking = null;
await check(
  `(h) Model import through diagram_create(${MODEL_STARTER})`,
  async () => {
    const model = JSON.parse(
      await readFile(
        new URL(`../${packSample.erd.model}`, import.meta.url),
        "utf8",
      ),
    );
    const created = await mcpTool("diagram_create", {
      path: `${DIR}/banking.yaml`,
      kind: "erd",
      starter: MODEL_STARTER,
      model,
    });
    banking = await readFile(new URL(`${DIR}/banking.yaml`, workspace), "utf8");
    assert.match(banking, /^kind: erd$/m);
    for (const hint of ["synthetic-key", "link-table", "data-island"])
      assert.match(banking, new RegExp(`${hint}: true`), hint);
    return `wrote ${created.path ?? `${DIR}/banking.yaml`} (${banking.split("\n").length} lines), warnings ${JSON.stringify(created.warnings ?? [])}`;
  },
);
const hintModel = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    const cards = [...pane.querySelectorAll(".react-flow__node")].filter((n) =>
      n.querySelector('[data-slot="erd-entity"]'),
    );
    const edges = [...pane.querySelectorAll(".react-flow__edge")];
    return cards
      .map((n) => ({
        id: n.dataset.id,
        hints: [...n.querySelectorAll('[data-slot="erd-hint"]')].map(
          (h) => `${h.dataset.hint}:${h.textContent}`,
        ),
        synthetic: n.querySelector("[data-synthetic-key]") !== null,
        name: n.getAttribute("aria-label"),
        relations: edges.filter((e) =>
          (e.getAttribute("aria-label") ?? "").includes(
            n.querySelector('[data-slot="erd-title"]')?.textContent ?? "\u0000",
          ),
        ).length,
      }))
      .filter((c) => c.hints.length > 0);
  });
for (const theme of ["light", "dark"])
  await check(
    `(h) banking import: synthetic key, link table and data island with their hints ${theme}`,
    async () => {
      assert.ok(banking, "the import ran");
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, "banking", theme);
        const g = await attachment(page);
        assert.deepEqual(g.problems, [], "attachment");
        assert.equal(g.badge, "Data model");
        const cards = await hintModel(page);
        const has = (hint) =>
          cards.filter((c) => c.hints.some((h) => h.startsWith(`${hint}:`)));
        const synthetic = has("synthetic-key");
        const link = has("link-table");
        const island = has("data-island");
        assert.ok(synthetic.length > 0 && synthetic.every((c) => c.synthetic));
        assert.ok(synthetic.every((c) => /synthetic key/.test(c.name)));
        assert.ok(
          link.length > 0 && link.every((c) => /link table/.test(c.name)),
        );
        assert.ok(
          island.length > 0 && island.every((c) => /data island/.test(c.name)),
        );
        assert.ok(
          island.every((c) => c.relations === 0),
          "an island has no relation",
        );
        await page.screenshot({ path: `${out}h-banking-${theme}-1440.png` });
        assert.deepEqual(problems(), []);
        return `${g.entities} cards, ${g.relations} relations attached; synthetic key: ${synthetic.map((c) => c.id).join(", ")} (dashed); link table: ${link.map((c) => c.id).join(", ")}; data island: ${island.map((c) => c.id).join(", ")} (no relation)`;
      } finally {
        await context.close();
      }
    },
  );
await check(
  "(h) banking save/open round trip: byte-identical text, same picture",
  async () => {
    assert.ok(banking, "the import ran");
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "banking", "light");
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await page.locator(".monaco-editor").first().waitFor();
      await page.waitForTimeout(800);
      const before = await pictureModel(page);
      // Saved as it is (the app finds nothing to write), then through the real write path: an
      // edit saved, and the edit taken back and saved, so the app writes the original text.
      const saved = await page.evaluate(async () => {
        const { workspaceActions } =
          await import("/src/workspace/workspace-store.ts");
        const { diagramActions, diagramStore } =
          await import("/src/state/diagram-store.ts");
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const original = diagramStore.get().text;
        const asIs = await workspaceActions.saveNow();
        diagramActions.setText(`${original}# touched\n`);
        await wait(600);
        const edited = await workspaceActions.saveNow();
        diagramActions.setText(original);
        await wait(600);
        const back = await workspaceActions.saveNow();
        return {
          outcome: [asIs, edited, back]
            .map((o) => (o && typeof o === "object" ? o.kind : String(o)))
            .join(" / "),
          text: diagramStore.get().text,
        };
      });
      await page.waitForTimeout(800);
      const disk = await readFile(
        new URL(`${DIR}/banking.yaml`, workspace),
        "utf8",
      );
      assert.equal(
        disk,
        banking,
        "the file on disk is byte-identical after saving",
      );
      assert.equal(saved.text, banking, "the editor holds the file's text");
      await page.reload();
      await page.locator(`[data-slot="erd-entity"]:visible`).first().waitFor();
      await page.waitForTimeout(1500);
      const reopened = await page.evaluate(async () => {
        const { diagramStore } = await import("/src/state/diagram-store.ts");
        return diagramStore.get().text;
      });
      assert.equal(reopened, banking, "reopened text is byte-identical");
      const after = await pictureModel(page);
      assert.deepEqual(after.nodes, before.nodes, "same cards after reopening");
      assert.deepEqual(
        after.edges,
        before.edges,
        "same relations after reopening",
      );
      assert.deepEqual(problems(), []);
      return `saved (${saved.outcome}) and reopened: ${banking.length} bytes unchanged, ${after.nodes.length} nodes and ${after.edges.length} relations equal`;
    } finally {
      await context.close();
    }
  },
);

// ── (i) the shipped starters ─────────────────────────────────────────────────────────
for (const theme of ["light", "dark"]) {
  await check(
    `(i) Star schema starter: fact centred, ring 1 ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, "starter-star", theme);
        const g = await attachment(page);
        assert.deepEqual(g.problems, [], "attachment");
        const s = await starGeometry(page, "fact-sales");
        const note = assertStar(s);
        await page.screenshot({
          path: `${out}i-starter-star-${theme}-1440.png`,
        });
        assert.deepEqual(problems(), []);
        return note;
      } finally {
        await context.close();
      }
    },
  );
  await check(
    `(i) Data model starter: drawn, every relation attached ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, "starter-data-model", theme);
        const g = await attachment(page);
        assert.deepEqual(g.problems, [], "attachment");
        assert.ok(g.schemas > 0, "schema frames drawn");
        await page.screenshot({
          path: `${out}i-starter-data-model-${theme}-1440.png`,
        });
        assert.deepEqual(problems(), []);
        return `${g.entities} cards in ${g.schemas} schemas, ${g.relations} relations: ${g.rowEnds} row ends + ${g.headerEnds} header ends attached; foot >= ${Math.min(...g.feet.filter((f) => !f.self).map((f) => f.foot)).toFixed(1)} px at zoom ${g.zoom.toFixed(3)}`;
      } finally {
        await context.close();
      }
    },
  );
}

await browser.close();
await rm(new URL(`${DIR}/`, workspace), { recursive: true, force: true });
const summary = [
  `# erd-activation: ${passed} passed, ${failures.length} failed`,
  ...results,
  "",
  "## Crow's foot at fit (light, 1440x900)",
  ...footAtFit.map(
    (f) =>
      `${f.mode}: zoom ${f.zoom.toFixed(3)}, smallest foot ${f.minFoot.toFixed(2)} px on screen${f.selfFoot !== null ? `, self relation ${f.selfFoot.toFixed(2)} px (capped)` : ""} (${f.feet.length} many-ends; scale ${Math.min(...f.feet.map((x) => x.scale)).toFixed(3)}..${Math.max(...f.feet.map((x) => x.scale)).toFixed(3)})`,
  ),
].join("\n");
await writeFile(`${out}results.txt`, `${summary}\n`);
console.log(summary);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
