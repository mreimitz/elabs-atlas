/**
 * DG-591: the interactive page of a table or workbook as a file: its policy, no address, nothing
 * of what was left out, hostile text read back exactly, the 12 MB limit, and the same columns and
 * rows as the CSV and Excel files made from the same plan.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-download-page.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { readXlsx } from "../../src/chart/chart-xlsx.mjs";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";
import {
  customerPlan,
  internalPlan,
  oneTable,
  SECRETS,
} from "./helpers/table-download-fixture.mjs";

const { tableHtml, fetchTableTemplate } = await loadSource(
  "src/viewer/table-html.ts",
);
const { tableSnapshot, readTableSnapshot, tooLargeReason } = await loadSource(
  "src/viewer/table-snapshot.ts",
);
const { buildCsv } = await loadSource("src/managed/table-download/csv-file.ts");
const { buildXlsx } = await loadSource(
  "src/managed/table-download/xlsx-file.ts",
);
const model = await loadSource("src/managed/table-download/download-model.ts");
const { LIGHT_THEME, DARK_THEME } = await loadSource("src/themes/app-theme.ts");

const TEMPLATE = {
  code: 'globalThis.page = "</script>";',
  css: "body { color: red }",
};
const OPTIONS = { timeZone: "UTC" };
const dataOf = (html) =>
  html.match(
    /<script id="atlas-snapshot" type="application\/json">(.*?)<\/script>/s,
  )[1];
const pageOf = ({ plan, rows }, options = OPTIONS) =>
  tableHtml(plan, rows, LIGHT_THEME, TEMPLATE, options);
const read = async (html) => readTableSnapshot(dataOf(await html));

test("the file holds one script its policy names, no address, and says as of when", async () => {
  const { plan, rows } = internalPlan();
  plan.title = 'Delivery "1" <x>';
  const html = await tableHtml(plan, rows, DARK_THEME, TEMPLATE, {
    ...OPTIONS,
    organization: { name: "Example & Co", shortName: "" },
  });
  const scripts = [...html.matchAll(/<script>(.*?)<\/script>/gs)];
  assert.equal(scripts.length, 1);
  const hash = createHash("sha256").update(scripts[0][1]).digest("base64");
  const policy = html.match(/Content-Security-Policy" content="([^"]*)"/)[1];
  assert.ok(policy.includes(`script-src &#39;sha256-${hash}&#39;;`));
  for (const rule of ["default-src", "connect-src", "form-action", "base-uri"])
    assert.ok(policy.includes(`${rule} &#39;none&#39;`), rule);
  assert.doesNotMatch(html, /https?:\/\/|<link|<img|<form/);
  assert.ok(html.includes(`data-theme="${DARK_THEME}"`));
  assert.ok(html.includes("<title>Delivery &quot;1&quot; &lt;x&gt;</title>"));
  const snapshot = await read(html);
  assert.equal(
    snapshot.stamp,
    model.stampSentence(plan.asOf, OPTIONS.timeZone),
  );
  assert.match(snapshot.stamp, /never updated/);
  assert.deepEqual(
    snapshot.tables.map((t) => t.title),
    ["Projects", "Companies"],
  );
});

test("totals, colours, units and links inside the file are in the data", async () => {
  const snapshot = await read(
    pageOf(internalPlan(), {
      ...OPTIONS,
      toneFills: { attention: "#ffe0dc", good: "red;}" },
    }),
  );
  const [projects] = snapshot.tables;
  assert.deepEqual(projects.columns[1].total, { kind: "sum", value: 9.5 });
  assert.equal(projects.columns[1].unit, "days");
  assert.equal(projects.columns[3].type, "number");
  assert.deepEqual(snapshot.toneFills, { attention: "#ffe0dc" });
  assert.ok(projects.tones.some(([r, c, t]) => r === 0 && c === -1 && t));
  assert.ok(projects.tones.some(([, c, t]) => c === 5 && t === "good"));
  assert.equal(projects.columns[7].to, 1);
  assert.deepEqual(projects.rows[0][7], [
    { text: "North, Ltd", row: 0 },
    { text: "South", row: 1 },
  ]);
  // A link to nothing in the file is plain text.
  assert.equal(projects.rows[0][8], "Board");
  const alone = await read(pageOf(oneTable(internalPlan())));
  assert.equal(alone.tables[0].columns[7].to, undefined);
  assert.deepEqual(alone.tables[0].rows[0][7], ["North, Ltd", "South"]);
});

test("what was left out is nowhere in a customer's file", async () => {
  const found = (secret) =>
    new RegExp(`(?<![\\d.])${secret.replace(".", "\\.")}(?![\\d.])`);
  const download = customerPlan();
  download.plan.tables[0].omitted.push({
    label: "Margin note",
    reason: "internal",
  });
  download.plan.tables[0].hidden = [{ label: "Buffer", reason: "hidden" }];
  download.plan.tables[0].namesOnly = ["Reviewer"];
  download.rows.projects[0].cells.rate = 1777;
  const customer = await pageOf(download);
  const internal = await pageOf(internalPlan());
  for (const secret of SECRETS.filter((s) => !["1999", "17770"].includes(s)))
    assert.match(internal, found(secret), `the internal page holds ${secret}`);
  for (const secret of [...SECRETS, "Margin note", "Buffer", "Reviewer"])
    assert.doesNotMatch(customer, found(secret), `${secret} stays out`);
  assert.doesNotMatch(
    dataOf(customer),
    /omitted|hidden|privateAnswers|namesOnly|formula|"id"/,
  );
});

test("hostile words are text in the file and read back exactly", async () => {
  const nasty = [
    "</script><script>alert(1)</script>",
    "<!-- <script>",
    `"double" 'single' \\ &`,
    "line\u2028and\u2029break",
    "__proto__",
    "javascript:alert(1)",
  ];
  const columns = nasty.map((label, i) => ({
    key: i === 4 ? "__proto__" : `k${i}`,
    label,
    type: "text",
    unit: i === 0 ? label : undefined,
    shows: { type: "text", many: false },
  }));
  // Parsed, so that "__proto__" is a key of its own.
  const cells = JSON.parse(
    `{${columns.map((c, i) => `${JSON.stringify(c.key)}:${JSON.stringify(nasty[i])}`).join(",")}}`,
  );
  const { plan } = internalPlan();
  plan.title = nasty[0];
  plan.tables = [
    { ...plan.tables[1], id: "__proto__", title: nasty[0], columns },
  ];
  const rows = Object.fromEntries([["__proto__", [{ id: "r", cells }]]]);
  const html = await tableHtml(plan, rows, LIGHT_THEME, TEMPLATE, OPTIONS);
  assert.equal([...html.matchAll(/<script[\s>]/g)].length, 2);
  assert.equal([...html.matchAll(/<\/script>/g)].length, 2);
  assert.ok(!html.includes("<!-- <script>"));
  assert.ok(!dataOf(html).includes("\u2028"));
  const [table] = (await read(html)).tables;
  assert.deepEqual(
    table.columns.map((c) => c.label),
    nasty,
  );
  assert.deepEqual(table.rows, [nasty]);
  assert.equal(table.title, nasty[0]);
});

test("a page that could not open is refused, with the reason in words", () => {
  const { plan, rows } = internalPlan();
  const good = tableSnapshot(plan, rows, LIGHT_THEME, OPTIONS);
  readTableSnapshot(JSON.stringify(good));
  for (const source of [null, "", " ".repeat(12_000_001)])
    assert.throws(
      () => readTableSnapshot(source),
      /^Error: This downloaded file could not be opened: .*missing or too large/,
    );
  const [first, second] = good.tables;
  for (const change of [
    { version: 2 },
    { kind: "chart" },
    { theme: "no-such-theme" },
    { extra: true },
    { tables: [] },
    { toneFills: { good: "url(x)" } },
    { tables: [{ ...first, omitted: [] }, second] },
    { tables: [{ ...first, rows: [["short"]] }, second] },
    { tables: [{ ...first, tones: [[99, 0, "good"]] }, second] },
    // A link to a row the other table does not have.
    { tables: [first, { ...second, rows: [], tones: [] }] },
  ])
    assert.throws(
      () => readTableSnapshot(JSON.stringify({ ...good, ...change })),
      /downloaded file could not be opened: it uses an unsupported version/,
      JSON.stringify(change).slice(0, 80),
    );
});

const WIDE = [
  ["Name", "text", (i) => `Delivery package ${i}`],
  ["Number", "number", (i) => i],
  ["Days", "number", (i) => (i % 40) + 0.5],
  ["Due", "date", () => "2026-11-30"],
  ["Open", "check", (i) => i % 2 === 0],
  ["State", "choice", () => "In progress"],
  ["Lead", "person", () => "Ada Example"],
  ["Note", "text", () => "Waiting for the second review"],
  ["Start", "date", () => "2026-01-05"],
  ["Budget", "number", (i) => 1000 + i],
];
const wide = (count) => {
  const { plan } = internalPlan();
  plan.tables = [
    {
      ...plan.tables[1],
      columns: WIDE.map(([label, type], c) => ({
        key: `c${c}`,
        label,
        type,
        shows: { type, many: false },
      })),
    },
  ];
  const rows = {
    companies: Array.from({ length: count }, (_, i) => ({
      id: `r${i}`,
      cells: Object.fromEntries(WIDE.map(([, , of], c) => [`c${c}`, of(i)])),
    })),
  };
  return { plan, rows };
};

test("70,000 rows of ten columns fit; 90,000 are refused before a file is made", async () => {
  const fits = wide(70_000);
  const html = await tableHtml(
    fits.plan,
    fits.rows,
    LIGHT_THEME,
    TEMPLATE,
    OPTIONS,
  );
  assert.equal((await read(html)).tables[0].rows.length, 70_000);
  const over = wide(90_000);
  const snapshot = tableSnapshot(over.plan, over.rows, LIGHT_THEME, OPTIONS);
  const reason = tooLargeReason(snapshot);
  assert.match(reason, /^This table is too large for an interactive page/);
  assert.match(reason, /more than 12 MB of data.*Excel or CSV/);
  await assert.rejects(
    async () => tableHtml(over.plan, over.rows, LIGHT_THEME, TEMPLATE, OPTIONS),
    (error) => error.message === reason,
  );
});

test("measuring stops at the limit: a table too large for one string is refused too", () => {
  const row = ["x".repeat(100_000)];
  const rows = Array.from({ length: 200 }, () => row);
  Object.defineProperty(rows, 150, {
    get() {
      throw new Error("read beyond the limit");
    },
  });
  const { plan } = internalPlan();
  const snapshot = {
    ...tableSnapshot(plan, {}, LIGHT_THEME, OPTIONS),
    tables: [
      {
        title: "Big",
        columns: [{ label: "Name", type: "text" }],
        rows,
        tones: [],
      },
    ],
  };
  assert.match(tooLargeReason(snapshot), /more than 12 MB of data/);
});

test("a page of exactly 12,000,000 characters is allowed, one more is refused", async () => {
  const { safeSnapshotJson } = await loadSource("src/viewer/snapshot-json.ts");
  const { plan } = internalPlan();
  const rows = [["<"], ["<"]];
  const snapshot = {
    ...tableSnapshot(plan, {}, LIGHT_THEME, OPTIONS),
    tables: [
      {
        title: "Edge",
        columns: [{ label: "Name", type: "text" }],
        rows,
        tones: [
          [0, 0, "good"],
          [1, 0, "note"],
        ],
      },
    ],
  };
  rows[1][0] += "x".repeat(12_000_000 - safeSnapshotJson(snapshot).length);
  assert.equal(safeSnapshotJson(snapshot).length, 12_000_000);
  assert.equal(tooLargeReason(snapshot), null);
  rows[1][0] += "x";
  assert.match(tooLargeReason(snapshot), /more than 12 MB of data/);
});

test("a column keyed as an object's own word is empty in a row without its cell", () => {
  const { plan } = internalPlan();
  const columns = ["constructor", "__proto__"].map((key) => ({
    key,
    label: key,
    type: "text",
    shows: { type: "text", many: false },
  }));
  plan.tables = [{ ...plan.tables[1], columns }];
  const snapshot = tableSnapshot(
    plan,
    { companies: [{ id: "r", cells: {} }] },
    LIGHT_THEME,
    OPTIONS,
  );
  assert.deepEqual(snapshot.tables[0].rows, [[null, null]]);
});

test("a template that does not come, or is not one, fails the export", async () => {
  const asked = [];
  const answer = (body, ok = true) =>
    fetchTableTemplate(async (url) => {
      asked.push(url);
      return { ok, json: async () => body };
    });
  assert.deepEqual(await answer({ ...TEMPLATE, live: "more" }), TEMPLATE);
  assert.deepEqual(asked, ["/viewer.table.json"]);
  await assert.rejects(answer(TEMPLATE, false), /could not be built/);
  await assert.rejects(answer({ code: "x" }), /could not be built/);
});

test("the page, the CSV file and the Excel file of one plan hold the same columns and rows", async () => {
  for (const make of [internalPlan, customerPlan]) {
    const { plan, rows } = make();
    const page = (await read(pageOf({ plan, rows }))).tables;
    const excel = await readXlsx(
      new Uint8Array(await (await buildXlsx(plan, rows)).arrayBuffer()),
    );
    for (const [i, table] of plan.tables.entries()) {
      const grid = [
        page[i].columns.map((c) => c.label),
        ...page[i].rows.map((row) => row.map((cell) => model.cellText(cell))),
      ];
      const one = oneTable({ plan, rows }, table.id);
      const csv = await (await buildCsv(one.plan, one.rows)).text();
      const lines = [
        ...csv
          .replace(/^\uFEFF/, "")
          .matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/g),
      ].reduce(
        (all, [, quoted, bare, end]) => {
          const value = quoted?.replaceAll('""', '"') ?? bare;
          all.at(-1).push(value.replace(/^'(?==)/, ""));
          if (end === "\r\n") all.push([]);
          return all;
        },
        [[]],
      );
      assert.deepEqual(grid, lines.slice(0, -1), `${table.id}: CSV`);
      assert.deepEqual(
        grid,
        excel.sheets[i].grid
          .slice(0, rows[table.id].length + 1)
          .map((row) => table.columns.map((_, at) => row[at] ?? "")),
        `${table.id}: Excel`,
      );
    }
  }
});
