/**
 * DG-474: the post-build check (`scripts/check-live-build.mjs`, run by `pnpm build`) on small
 * builds written here, never on `dist/`: it passes a build whose figure code waits in chunks of
 * its own and a viewer template without it, and names each violation otherwise.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  ENGINE,
  STYLE_MARKERS,
  THREE,
  checkLiveBuild,
} from "../check-live-build.mjs";

const LIVE = `${THREE};"${ENGINE}"`;
/** DG-476: the shader styles' chunks, each loaded by the figure chunk when it is used. */
const [DOTS, PENCIL, WALLS] = STYLE_MARKERS.map(([, marker]) => `"${marker}"`);
const STYLE_CHUNKS = {
  "dots.js": `export const s=${JSON.stringify(DOTS)};`,
  "pencil.js": `export const s=${JSON.stringify(PENCIL)};`,
  "walls.js": `export const s=${JSON.stringify(WALLS)};`,
};
const VIEWER_LIVE = `${LIVE};${DOTS};${PENCIL};${WALLS}`;

/** A build: the page, its chunks (name to text) and the three viewer files. */
async function build({
  chunks = {
    "index.js": 'import "./shared.js";const f=()=>import("./figure.js");',
    "shared.js": "export const a=1;",
    "figure.js": `export const live=${JSON.stringify(LIVE)};const d=()=>import("./dots.js");`,
    ...STYLE_CHUNKS,
  },
  template = { code: "viewer()", css: "body{}" },
  live = { code: VIEWER_LIVE },
  chart = { code: "chart()", css: "body{}" },
  table = { code: "table()", css: "body{}" },
} = {}) {
  const dist = await mkdtemp(join(tmpdir(), "atlas-live-build-"));
  await mkdir(join(dist, "assets"));
  await writeFile(
    join(dist, "index.html"),
    '<script type="module" src="/assets/index.js"></script><link rel="modulepreload" href="/assets/shared.js">',
  );
  for (const [name, text] of Object.entries(chunks))
    await writeFile(join(dist, "assets", name), text);
  if (template)
    await writeFile(
      join(dist, "viewer.template.json"),
      JSON.stringify(template),
    );
  if (live)
    await writeFile(join(dist, "viewer.live.json"), JSON.stringify(live));
  if (chart)
    await writeFile(join(dist, "viewer.chart.json"), JSON.stringify(chart));
  if (table)
    await writeFile(join(dist, "viewer.table.json"), JSON.stringify(table));
  return dist;
}

async function check(options) {
  const dist = await build(options);
  try {
    return checkLiveBuild(dist);
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
}

test("a build whose figure code waits in chunks of its own passes, with its sizes", async () => {
  const { errors, sizes } = await check();
  assert.deepEqual(errors, []);
  assert.ok(
    sizes.some((line) => /^app entry closure: 2 chunks, \d+ B raw/.test(line)),
  );
  assert.ok(
    sizes.some((line) => line.startsWith("app three: assets/figure.js")),
  );
  assert.ok(sizes.some((line) => line.startsWith("viewer live figure code: ")));
});

test("figure code in the entry closure fails", async () => {
  const { errors } = await check({
    chunks: {
      "index.js": 'import "./shared.js";import "./figure.js";',
      "shared.js": "export const a=1;",
      "figure.js": `export const live=${JSON.stringify(LIVE)};`,
    },
  });
  assert.ok(
    errors.includes(
      "assets/figure.js is loaded by every page and carries three",
    ),
  );
  assert.ok(
    errors.includes(
      "the app carries the reference engine in no chunk of its own",
    ),
  );
});

test("a viewer template carrying the live code, or a live file without it, fails", async () => {
  const carried = await check({
    template: { code: `viewer();${LIVE}`, css: "", live: LIVE },
  });
  assert.ok(
    carried.errors.includes(
      "viewer.template.json has code,css,live, not just code,css",
    ),
  );
  assert.ok(carried.errors.includes("the viewer's own code carries three"));
  const empty = await check({ live: { code: "nothing" } });
  assert.ok(
    empty.errors.includes(
      "the viewer's live figure code lacks the reference engine",
    ),
  );
  const missing = await check({ live: null });
  assert.ok(missing.errors.includes("viewer.live.json is missing"));
});

test("DG-560: the page of a chart is there, with its own code only", async () => {
  const missing = await check({ chart: null });
  assert.deepEqual(missing.errors, ["viewer.chart.json is missing"]);
  const carried = await check({ chart: { code: LIVE, css: "", live: LIVE } });
  assert.ok(
    carried.errors.includes(
      "viewer.chart.json has code,css,live, not just code,css",
    ),
  );
  assert.ok(carried.errors.includes("the chart page's code carries three"));
});

test("DG-591: the page of a table is there, with its own code only", async () => {
  const missing = await check({ table: null });
  assert.deepEqual(missing.errors, ["viewer.table.json is missing"]);
  const carried = await check({ table: { code: LIVE, css: "", live: LIVE } });
  assert.ok(
    carried.errors.includes(
      "viewer.table.json has code,css,live, not just code,css",
    ),
  );
  assert.ok(carried.errors.includes("the table page's code carries three"));
});

test("DG-476: a shader style in the entry closure, in the engine's chunk or missing fails", async () => {
  const eager = await check({
    chunks: {
      "index.js":
        'import "./shared.js";import "./dots.js";const f=()=>import("./figure.js");',
      "shared.js": "export const a=1;",
      "figure.js": `export const live=${JSON.stringify(LIVE)};`,
      ...STYLE_CHUNKS,
    },
  });
  assert.ok(
    eager.errors.includes(
      "assets/dots.js is loaded by every page and carries the dots style",
    ),
  );
  assert.ok(
    eager.errors.includes(
      "the app carries the dots style in no chunk of its own",
    ),
  );
  const merged = await check({
    chunks: {
      "index.js": 'import "./shared.js";const f=()=>import("./figure.js");',
      "shared.js": "export const a=1;",
      "figure.js": `export const live=${JSON.stringify(LIVE + PENCIL)};`,
      "dots.js": STYLE_CHUNKS["dots.js"],
      "walls.js": `export const s=${JSON.stringify(WALLS + DOTS)};`,
    },
  });
  assert.ok(
    merged.errors.includes(
      "assets/figure.js carries the pencil style together with three and the reference engine",
    ),
  );
  assert.ok(
    merged.errors.includes(
      "assets/walls.js carries the walls style together with the dots style",
    ),
  );
  const missing = await check({ live: { code: LIVE } });
  for (const [what] of STYLE_MARKERS)
    assert.ok(
      missing.errors.includes(`the viewer's live figure code lacks ${what}`),
      what,
    );
});
