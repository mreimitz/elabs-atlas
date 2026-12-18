// RS-44 probe: can a page described with the elabs component catalog leave the theme?
// Run from the repository root: node planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-theme-lock-probe.mjs
// It reads the installed library and writes nothing. It is a probe, not the check Atlas should ship:
// the shipped check is an allow list per component (see the paper), this one is a deny list.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const core = await import(
  pathToFileURL(`${root}/node_modules/@elabs-ai/components-ai/dist/a2ui/core/index.js`)
);
const charts = await import(
  pathToFileURL(`${root}/node_modules/@elabs-ai/components-charts/dist/a2ui/catalog.generated.js`)
);
const catalog = { ...core.A2UI_CATALOG_SCHEMA, ...charts.CHARTS_A2UI_CATALOG_SCHEMA };

const PAINT_KEY =
  /^(style|class(name)?|css|font(family|size|weight)?|fill|stroke|.*colou?r|.*(fill|stroke)|thumbprops|background|filter|gradient)$/i;
const PAINT_VALUE = /^\s*(#[0-9a-f]{3,8}\b|(rgb|hsl|oklch|oklab|lab|lch|hwb|color|color-mix|var|url)\()/i;
export function themeLock(surface) {
  const found = [];
  (function walk(value, path) {
    if (typeof value === 'string') {
      if (/\.props\./.test(path) && PAINT_VALUE.test(value)) found.push(path);
    } else if (Array.isArray(value)) value.forEach((item, i) => walk(item, `${path}[${i}]`));
    else if (value && typeof value === 'object')
      for (const [key, item] of Object.entries(value)) {
        if (key === 'data') continue; // rows are content, never paint
        if (PAINT_KEY.test(key) && typeof item !== 'boolean') found.push(`${path}.${key}`);
        else walk(item, `${path}.${key}`);
      }
  })(surface.root, 'root');
  return found;
}

const PINK = '#ff00aa';
const page = (root) => ({ a2ui: '1', root });
const el = (type, props = {}, children = []) => ({ type, props, children });
const rows = [{ m: 'a', v: 1 }, { m: 'b', v: 2 }];
const spec = (extra) => ({ type: 'AutoChart', props: { spec: { data: rows, x: 'm', series: ['v'], ...extra } } });
const attacks = {
  'inline style': el('Card', { style: { background: PINK } }, ['x']),
  'class name': el('Card', { className: 'bg-[#ff00aa]' }, ['x']),
  'raw HTML element': { type: 'div', children: ['x'] },
  'inner HTML': el('Card', { dangerouslySetInnerHTML: { __html: '<style>*{color:red}</style>' } }),
  'slider thumb style': { type: 'Slider', props: { 'aria-label': 'a', defaultValue: [4], thumbProps: [{ style: { background: PINK } }] } },
  'gauge fill': { type: 'Gauge', props: { value: 40, centerValue: 40, activeFill: PINK } },
  'chart note colour': spec({ type: 'line', annotations: [{ kind: 'text', x: 'b', y: 1, text: 'n', color: PINK }] }),
  'chart series colour': spec({ type: 'bar', series: [{ key: 'v', color: PINK }] }),
  'chart shape stroke': spec({ type: 'scatter', shapes: [{ kind: 'line', stroke: PINK }] }),
};

console.log('attack'.padEnd(24), 'library'.padEnd(10), 'library + lock');
let open = 0;
for (const [name, node] of Object.entries(attacks)) {
  const library = core.validateA2uiSurface(page(node), catalog).ok;
  const locked = library && themeLock(page(node)).length === 0;
  if (library) open += 1;
  console.log(name.padEnd(24), (library ? 'ACCEPTS' : 'refuses').padEnd(10), locked ? 'ACCEPTS' : 'refuses');
  assert.equal(locked, false, name);
}
assert.deepEqual(themeLock(page(spec({ type: 'bar', labels: { slices: { matchColor: true } } }))), []);
console.log('\nA plain chart page passes the lock. Attacks that need the lock:', open);
