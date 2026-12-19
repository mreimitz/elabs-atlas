// RS-45 probe: do tables stay connected to charts and documents without copies or breakage?
// Run from the repository root:
//   node planning/Research/RS-45-user-tables/outputs/2026-12-17-connected-tables-probe.mjs
// It uses Atlas's real chart reader and writes nothing. `resolveData` and the home rules below are
// drafts of the contract, not shipped code.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const spec = (name) => import(pathToFileURL(`${process.cwd()}/src/spec/${name}`));
const { loadChart, chartSource, dataSource, serializeChart } = await spec('chart-source.mjs');
const { computeChartValues } = await spec('chart-values.mjs');
const { computeRows } = await spec('chart-formula.mjs');
const { CHART_STARTERS, CHART_CARD_STARTERS } = await spec('chart-starters.mjs');

const YAML = createRequire(`${process.cwd()}/package.json`)('yaml');

// ---------------------------------------------------------------- 1. reading a table
const HOLDS = {
  is: (a, b) => a === b,
  not: (a, b) => a !== b,
  above: (a, b) => a !== null && a > b,
  below: (a, b) => a !== null && a < b,
};
/** A chart's `data.table` reference turned into the `columns` and `rows` a chart has today. */
export function resolveData(ref, table) {
  const at = new Map(table.columns.map((column, i) => [column.key, i]));
  const need = (key) => {
    if (!at.has(key)) throw Object.assign(new Error(`The table has no column "${key}".`), { key });
    return at.get(key);
  };
  const stored = table.columns.some((c) => c.formula);
  const full = stored ? computeRows(table.columns, table.rows) : table.rows;
  let rows = (full.rows ?? full).filter((row) =>
    Object.entries(ref.where ?? {}).every(([key, test]) =>
      Object.entries(test).every(([op, value]) => HOLDS[op](row[need(key)], value)),
    ),
  );
  const keys = ref.columns ?? table.columns.map((c) => c.key);
  if (!ref.group) {
    // Nothing is summed: formulas travel as formulas, exactly as a chart stores them today.
    const kept = keys.map((key) => table.columns[need(key)]);
    const plain = kept.filter((c) => !c.formula);
    if (!ref.where && plain.length === table.columns.filter((c) => !c.formula).length)
      return { columns: kept, rows: table.rows };
    return {
      columns: kept.map(({ formula, ...column }) => column),
      rows: rows.map((row) => kept.map((c) => row[need(c.key)])),
    };
  }
  const { by, ...measures } = ref.group;
  const groups = new Map();
  for (const row of rows) {
    const name = row[need(by)];
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  const reduce = {
    sum: (v) => v.reduce((a, b) => a + b, 0),
    average: (v) => v.reduce((a, b) => a + b, 0) / v.length,
    count: (v) => v.length,
  };
  const names = Object.keys(measures);
  let out = [...groups].map(([name, members]) => [
    name,
    ...names.map((key) =>
      reduce[measures[key]](
        measures[key] === 'count' ? members : members.map((r) => r[need(key)]).filter((v) => v !== null),
      ),
    ),
  ]);
  if (ref.sort) {
    const down = ref.sort.startsWith('-');
    const column = [by, ...names].indexOf(ref.sort.replace('-', ''));
    out = out.sort((a, b) => (a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0) * (down ? -1 : 1));
  }
  const bare = (key) => {
    const { formula, ...column } = table.columns[need(key)];
    return { ...column, type: key === by ? column.type : 'number' };
  };
  return { columns: [bare(by), ...names.map(bare)], rows: out };
}

const load = (value) => {
  const text = typeof value === 'string' ? value : YAML.stringify(value);
  const { chart, diagnostics } = loadChart(text);
  assert.ok(chart, JSON.stringify(diagnostics).slice(0, 400));
  return chart;
};

console.log('1. Data moves out of a chart and the chart stays the same');
let same = 0;
let computed = 0;
const MARGIN = `chart: 1
title: Margin
form: line
data:
  columns:
    - { key: month, type: date }
    - { key: revenue, type: number }
    - { key: cost, type: number }
    - { key: margin, type: number, unit: "%", formula: (revenue - cost) / revenue * 100 }
  rows:
    - [2026-01, 120, 90]
    - [2026-02, 150, 96]
encoding: { x: month, y: margin }
parts:
  - { id: chart, kind: chart }
`;
for (const source of Object.values({ ...CHART_STARTERS, ...CHART_CARD_STARTERS, MARGIN })) {
  const before = load(source);
  const table = dataSource(before.data); // what the table would store
  const after = load({ ...chartSource(before), data: resolveData({ table: 'ws/t1' }, table) });
  assert.deepEqual(after, before);
  assert.equal(serializeChart(after), serializeChart(before));
  assert.deepEqual(computeChartValues(after), computeChartValues(before));
  computed += table.columns.filter((c) => c.formula).length;
  same += 1;
}
console.log(`   ${same} of ${same} starting charts: same text, same computed values (${computed} computed columns among them)`);

// ---------------------------------------------------------------- 2. several charts, one table
const POINTS = JSON.parse(process.env.POINTS ?? 'null') ?? [
  ['Agree on one customer number', 'Data', 'Open', 5, 5],
  ['Move the weekly export to the new path', 'Integration', 'Open', 8, 4],
  ['Decide who approves new sources', 'People', 'Open', 2, 4],
  ['Test the restore from backup', 'Operations', 'Open', 3, 5],
  ['Train the first 20 report authors', 'People', 'Open', 6, 2],
  ['Retire the old file server', 'Operations', 'Open', 2, 3],
  ['Connect the trade data source', 'Integration', 'In progress', 5, 3],
  ['Write the access rules', 'Security', 'In progress', 3, 4],
  ['Load two years of history', 'Data', 'In progress', 8, 2],
  ['Set the 8 am freshness target', 'Data', 'In progress', 1, 3],
  ['Review costs after month one', 'Operations', 'In progress', 2, 2],
  ['Choose the table format', 'Data', 'Done', 3, 4],
  ['Sign in with company accounts', 'Security', 'Done', 4, 4],
  ['Pick the pilot team', 'People', 'Done', 1, 2],
];
const readiness = () => ({
  columns: [
    { key: 'point', label: 'Point', type: 'text' },
    { key: 'area', label: 'Area', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'days', label: 'Days', type: 'number' },
    { key: 'risk', label: 'Risk', type: 'number' },
    { key: 'weight', label: 'Weight', type: 'number', formula: 'days * risk' },
  ],
  rows: structuredClone(POINTS),
});
const open = { status: { not: 'Done' } };
const charts = {
  'Weight by area': { table: 'ws/t1', where: open, group: { by: 'area', weight: 'sum' }, sort: '-weight' },
  'Days by status': { table: 'ws/t1', group: { by: 'status', days: 'sum' } },
  'Points by area': { table: 'ws/t1', group: { by: 'area', point: 'count' }, sort: '-point' },
};
const draw = (title, ref, table) => {
  const data = resolveData(ref, table);
  const [x, y] = data.columns.map((c) => c.key);
  return load({ chart: 1, title, form: 'bars', data, encoding: { x, y }, parts: [{ id: 'chart', kind: 'chart' }] });
};
console.log('\n2. Three charts read one table, each in its own way');
const table = readiness();
const show = (chart) => chart.data.rows.map(([a, b]) => `${a} ${b}`).join(', ');
for (const [title, ref] of Object.entries(charts)) console.log(`   ${title}: ${show(draw(title, ref, table))}`);
assert.equal(show(draw('w', charts['Weight by area'], table)), 'Integration 47, Data 44, Operations 25, People 20, Security 12');
table.rows[1][3] = 2; // the weekly export takes 2 days instead of 8
assert.equal(show(draw('w', charts['Weight by area'], table)), 'Data 44, Operations 25, Integration 23, People 20, Security 12');
assert.equal(show(draw('d', charts['Days by status'], table)), 'Open 20, In progress 19, Done 8');
console.log('   One cell changed: weight and days follow, the order too');

console.log('\n3. Changes to the table that would break a chart');
const renamed = readiness();
renamed.columns[5].label = 'Priority';
draw('w', charts['Weight by area'], renamed);
console.log('   Renaming a column: nothing breaks, the key stays');
const without = readiness();
without.columns.splice(5, 1);
const broken = Object.entries(charts).filter(([title, ref]) => {
  try {
    draw(title, ref, without);
    return false;
  } catch (error) {
    assert.equal(error.key, 'weight');
    return true;
  }
});
assert.deepEqual(broken.map(([title]) => title), ['Weight by area']);
console.log(`   Removing "Weight": refused, names the chart that uses it: ${broken[0][0]}`);

// ---------------------------------------------------------------- 4. homes
// An asset lives in a folder or belongs to ONE document, story or whiteboard. What belongs to an
// asset never owns anything itself. A table that belongs to a document is used only inside it.
const HOLDERS = new Set(['doc', 'story', 'whiteboard']);
class Store {
  constructor() {
    this.assets = new Map();
    this.next = 1;
  }
  add(kind, home, extra = {}) {
    const id = `${kind}${this.next++}`;
    this.assets.set(id, { id, kind, home, shows: new Set(), reads: null, ...extra });
    return id;
  }
  get(id) {
    return this.assets.get(id);
  }
  inLibrary(asset) {
    return asset.home.startsWith('folder');
  }
  holder(asset) {
    return this.inLibrary(asset) ? asset.id : asset.home;
  }
  mayUse(user, used) {
    return this.inLibrary(used) || this.holder(user) === used.home;
  }
  users(id) {
    return [...this.assets.values()].filter((a) => a.reads === id || a.shows.has(id));
  }
  newChart(docId) {
    const id = this.add('chart', docId, { own: true });
    this.get(docId).shows.add(id);
  }
  /** "New chart from this data": the chart's own data becomes a table of the same home. */
  chartFromData(chartId, docId) {
    const chart = this.get(chartId);
    if (chart.own) {
      chart.reads = this.add('table', chart.home);
      chart.own = false;
    }
    const used = this.get(chart.reads);
    if (!this.inLibrary(used) && used.home !== docId) this.toLibrary(used.id);
    const id = this.add('chart', docId, { own: false, reads: chart.reads });
    this.get(docId).shows.add(id);
  }
  /** "Move to library": a chart takes its table along, because a library chart may not read a document's table. */
  toLibrary(id) {
    const asset = this.get(id);
    if (this.inLibrary(asset)) return;
    asset.home = this.get(asset.home).home;
    if (asset.reads) this.toLibrary(asset.reads);
  }
  show(docId, id) {
    if (this.mayUse(this.get(docId), this.get(id))) this.get(docId).shows.add(id);
  }
  /** "Make a local copy" of a chart: the copy goes on reading the same table when it may, else it keeps the data itself. */
  localCopy(chartId, docId) {
    const chart = this.get(chartId);
    const copy = this.add('chart', docId, { own: chart.own, reads: chart.reads });
    if (chart.reads && !this.mayUse(this.get(copy), this.get(chart.reads))) Object.assign(this.get(copy), { own: true, reads: null });
    this.get(docId).shows.add(copy);
  }
  /** A holder takes what belongs to it along; anything still used elsewhere is refused by name. */
  trash(id) {
    const asset = this.get(id);
    const gone = new Set([id, ...[...this.assets.values()].filter((a) => a.home === id).map((a) => a.id)]);
    const left = [...gone].flatMap((g) => this.users(g)).filter((u) => !gone.has(u.id));
    if (left.length) return left.length;
    for (const g of gone) this.assets.delete(g);
    return 0;
  }
  check() {
    for (const asset of this.assets.values()) {
      const home = asset.home;
      if (!home.startsWith('folder')) {
        const holder = this.get(home);
        assert.ok(holder, `${asset.id} has no home`);
        assert.ok(HOLDERS.has(holder.kind) && this.inLibrary(holder), 'one level only');
      }
      for (const used of [...asset.shows, ...(asset.reads ? [asset.reads] : [])]) {
        assert.ok(this.get(used), `${asset.id} uses something that is gone`);
        assert.ok(this.mayUse(asset, this.get(used)), `${asset.id} reaches into another document`);
      }
      if (asset.kind === 'chart') assert.notEqual(asset.own, asset.reads !== null, 'a chart has exactly one source of data');
    }
  }
}
let seed = 7;
const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const pick = (list) => list[random(list.length)];
const steps = 200000;
let moves = 0;
let refused = 0;
let store;
for (let i = 0; i < steps; i += 1) {
  if (i % 400 === 0) {
    store = new Store();
    for (const kind of ['doc', 'doc', 'story', 'whiteboard']) store.add(kind, `folder${random(2)}`);
  }
  const all = [...store.assets.values()];
  const holders = all.filter((a) => HOLDERS.has(a.kind));
  const drawn = all.filter((a) => a.kind === 'chart');
  const parts = all.filter((a) => !HOLDERS.has(a.kind));
  if (holders.length < 2) store.add('doc', 'folder0');
  const act = random(7);
  if (act === 0) store.newChart(pick(holders).id);
  else if (act === 1 && drawn.length) store.chartFromData(pick(drawn).id, pick(holders).id);
  else if (act === 2 && parts.length) (store.toLibrary(pick(parts).id), (moves += 1));
  else if (act === 3 && parts.length) store.show(pick(holders).id, pick(parts).id);
  else if (act === 4 && drawn.length) store.localCopy(pick(drawn).id, pick(holders).id);
  else if (act === 5 && random(3) === 0) refused += store.trash(pick(all).id) ? 1 : 0;
  store.check();
}
console.log(`\n4. Homes: ${steps} random actions, ${moves} moves to the library, ${refused} refused deletions`);
console.log('   Always: one home, one level, nothing points into another document, nothing points at nothing');
