/**
 * DG-474 milestone 3: parity of the live figure with the kit still of the same model.
 *
 *   node scripts/illustration-live-parity.mjs [--out <dir>] [--only <model>]
 *
 * Builds the page in `scripts/illustration-live-parity/` with the Vite API into `.local/parity/`,
 * serves it from a throwaway server on a free loopback port, and opens it in the repo's Playwright
 * Chromium (headless, software WebGL, pixel ratio 2, reduced motion so the live figure is at rest
 * at once). For each line model (`src/illustration/figure/models/line-*.figure.yaml`), theme and
 * hero drawing it shows the still (the kit's SVG, the reference) and the live figure in boxes of the
 * still's plate size, screenshots both, and measures: the drawn box and centroid, the outline
 * agreement both ways within 0.5 to 3 CSS px, and per line tone (every other tone painted as the
 * plate) the contrast of its pixels against the plate and its ink (a line-weight check). Every
 * request the page makes must be a file the build emitted: nothing is fetched from elsewhere.
 *
 * Writes `metrics.json` and one overlay PNG per case (still red, live blue, both black) to the out
 * folder (default `.local/evidence/DG-474-m3`). Prints a table, then checks every case against
 * `TOLERANCE` (each one derived in docs/findings/2026-11-30-live-figure-parity.md); exits 1 when a
 * case is outside one or a request left the build.
 */
import { createServer } from "node:http";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { build } from "vite";
import YAML from "yaml";
import { deriveStill } from "../src/illustration/figure/derive.mjs";
import {
  LINE_THEMES,
  SIDE_THEMES,
  THEMES,
} from "../src/illustration/kit/file-palette.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const out = resolve(root, arg("--out", ".local/evidence/DG-474-m3"));
const only = arg("--only", null);
const MODELS = ["line-compute-store", "line-crate", "line-gauge"].filter(
  (m) => !only || m === only,
);
const THEME_NAMES = ["light", "dark"];
const HEROES = ["accent-line", "solid-accent"];
const RATIO = 2;
const WITHIN = [0.5, 1, 1.5, 2, 3];
const CUT = 16;

/**
 * The recorded tolerances (docs/findings/2026-11-30-live-figure-parity.md says where each comes
 * from). `scale`: the still's plate is a whole 5 px and its bounds carry 1 px of slack each side,
 * so its drawing may be up to 1 % off the live's 0.7 share; `aa` the antialiased pixel at a line's
 * end. Lines 1 px wide are `wide`; the fixtures' creases and marks are 0.5 px (`thin`). A thin
 * tone's ink is noisy (one device pixel lands on a different phase in each renderer), so a thin
 * tone must also lie where the still draws it: its own outline agreement, both ways, at least
 * `agree` within `within`, as the whole figure's.
 */
const TOLERANCE = Object.freeze({
  scale: 0.01,
  aa: 1,
  edge: 3,
  within: 1.5,
  agree: 0.99,
  contrast: 0.01,
  weight: Object.freeze({ wide: 0.05, thin: 0.25 }),
});
const THIN = new Set(["ink-mid", "ink-mark"]);

const dist = join(root, ".local/parity/build");
await build({
  configFile: false,
  logLevel: "warn",
  root: join(root, "scripts/illustration-live-parity"),
  base: "./",
  build: {
    outDir: dist,
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: join(root, "scripts/illustration-live-parity/page.html"),
    },
  },
});
const emitted = new Set();
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else emitted.add(`/${relative(dist, path).split("\\").join("/")}`);
  }
})(dist);

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
};
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path === "/" ? "/page.html" : path;
  if (!emitted.has(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
  });
  res.end(readFileSync(join(dist, file)));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({
  args: [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
  ],
});
const context = await browser.newContext({
  deviceScaleFactor: RATIO,
  reducedMotion: "reduce",
  viewport: { width: 1300, height: 620 },
});
const page = await context.newPage();
const requests = [];
const problems = [];
page.on("request", (r) => requests.push(r.url()));
page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") problems.push(`console: ${m.text()}`);
});
await page.goto(`${origin}/page.html`);
await page.waitForFunction(() => "parity" in window);
const gl = await page.evaluate(() => {
  const g = document.createElement("canvas").getContext("webgl2");
  const info = g?.getExtension("WEBGL_debug_renderer_info");
  return info ? g.getParameter(info.UNMASKED_RENDERER_WEBGL) : String(!!g);
});

const LINE_TONES = ["ink-edge", "ink-mid", "ink-mark", "accent"];
const tokensOf = (theme) => ({
  ...THEMES[theme],
  ...LINE_THEMES[theme],
  ...SIDE_THEMES[theme],
});
/** `tokens` with every colour but the plate and `keep` painted as the plate. */
const isolate = (tokens, keep) =>
  Object.fromEntries(
    Object.entries(tokens).map(([k, v]) => [
      k,
      k === "paper" || k === keep ? v : tokens.paper,
    ]),
  );

mkdirSync(out, { recursive: true });
const results = [];
for (const model of MODELS) {
  const doc = YAML.parse(
    readFileSync(
      join(root, `src/illustration/figure/models/${model}.figure.yaml`),
      "utf8",
    ),
  );
  for (const hero of HEROES) {
    const still = deriveStill(doc.figure, { title: doc.title, hero });
    if (!still.ok)
      throw new Error(`${model}: no still (${JSON.stringify(still.findings)})`);
    const [width, height] = still.meta.line.plate;
    for (const theme of THEME_NAMES) {
      const base = tokensOf(theme);
      const tones =
        hero === "solid-accent" ? [...LINE_TONES, "accent-side"] : LINE_TONES;
      const cases = [
        { tone: null, tokens: base },
        ...tones.map((t) => ({ tone: t, tokens: isolate(base, t) })),
      ];
      const result = { model, hero, theme, plate: [width, height], tones: {} };
      for (const c of cases) {
        await page.evaluate((spec) => window.parity.show(spec), {
          svg: still.svg,
          width,
          height,
          tokens: c.tokens,
          figure: doc.figure,
          hero,
          theme,
        });
        const [a, b] = await Promise.all(
          ["#still", "#live"].map(
            async (sel) =>
              `data:image/png;base64,${(await page.locator(sel).screenshot()).toString("base64")}`,
          ),
        );
        const m = await page.evaluate(
          ([x, y, opts]) => window.parity.measure(x, y, opts),
          [
            a,
            b,
            {
              ratio: RATIO,
              plate: base.paper,
              cut: CUT,
              within: WITHIN,
              tone: c.tone && base[c.tone],
            },
          ],
        );
        const name = `${model}.${hero}.${theme}${c.tone ? `.${c.tone}` : ""}`;
        writeFileSync(
          join(out, `${name}.png`),
          Buffer.from(m.overlay, "base64"),
        );
        delete m.overlay;
        if (c.tone)
          result.tones[c.tone] = {
            ...m.tone,
            stillNearLive: m.stillNearLive,
            liveNearStill: m.liveNearStill,
          };
        else Object.assign(result, m);
      }
      results.push(result);
    }
  }
}
await browser.close();
server.close();

const strays = requests.filter((u) => {
  if (u.startsWith("data:") || u.startsWith("blob:")) return false;
  const url = new URL(u);
  return (
    url.origin !== origin ||
    !emitted.has(url.pathname === "/" ? "/page.html" : url.pathname)
  );
});
writeFileSync(
  join(out, "metrics.json"),
  `${JSON.stringify({ renderer: gl, ratio: RATIO, cut: CUT, within: WITHIN, requests: requests.length, strays, problems, results }, null, 2)}\n`,
);

const f = (v) => (v == null ? "-" : Number(v).toFixed(2));
const at = (list, px) => list.find((e) => e.px === px)?.share;
console.log(
  `renderer ${gl}; ${requests.length} requests, ${strays.length} outside the build`,
);
for (const r of results) {
  const dx = r.live.cx - r.still.cx;
  const dy = r.live.cy - r.still.cy;
  const dw = r.live.x1 - r.live.x0 - (r.still.x1 - r.still.x0);
  const dh = r.live.y1 - r.live.y0 - (r.still.y1 - r.still.y0);
  console.log(
    `${r.model.padEnd(19)} ${r.hero.padEnd(12)} ${r.theme.padEnd(5)} centroid d(${f(dx)}, ${f(dy)}) size d(${f(dw)}, ${f(dh)}) ` +
      `still~live ${WITHIN.map((px) => f(at(r.stillNearLive, px))).join("/")} live~still ${WITHIN.map((px) => f(at(r.liveNearStill, px))).join("/")}`,
  );
  for (const [tone, t] of Object.entries(r.tones))
    console.log(
      `    ${tone.padEnd(11)} nominal ${f(t.nominal)} still p50 ${f(t.still.p50)} p90 ${f(t.still.p90)} ink ${f(t.still.ink)} | live p50 ${f(t.live.p50)} p90 ${f(t.live.p90)} ink ${f(t.live.ink)} | 1px ${f(at(t.stillNearLive, 1))}/${f(at(t.liveNearStill, 1))}`,
    );
}
/** Every way case `r` is outside the tolerances, in words. */
function outside(r) {
  const out = [];
  const T = TOLERANCE;
  const [sw, sh] = [r.still.x1 - r.still.x0, r.still.y1 - r.still.y0];
  const [lw, lh] = [r.live.x1 - r.live.x0, r.live.y1 - r.live.y0];
  for (const k of ["x0", "y0", "x1", "y1"])
    if (Math.abs(r.live[k] - r.still[k]) > T.edge)
      out.push(`edge ${k} ${f(r.live[k] - r.still[k])} px`);
  if (Math.abs(lw - sw) > T.scale * sw + T.aa)
    out.push(`width ${f(lw - sw)} px`);
  if (Math.abs(lh - sh) > T.scale * sh + T.aa)
    out.push(`height ${f(lh - sh)} px`);
  const dc = Math.hypot(r.live.cx - r.still.cx, r.live.cy - r.still.cy);
  if (dc > T.scale * sw + T.aa) out.push(`centroid ${f(dc)} px`);
  for (const [name, list] of [
    ["still near live", r.stillNearLive],
    ["live near still", r.liveNearStill],
  ])
    if (!(at(list, T.within) >= T.agree))
      out.push(`${name} ${at(list, T.within)}`);
  for (const [tone, t] of Object.entries(r.tones)) {
    if ((t.still.max == null) !== (t.live.max == null)) {
      out.push(`${tone}: drawn in one only`);
      continue;
    }
    if (t.live.max == null) continue;
    if (Math.abs(t.live.max / t.nominal - 1) > T.contrast)
      out.push(`${tone}: contrast ${f(t.live.max)} for ${f(t.nominal)}`);
    if (THIN.has(tone))
      for (const [name, list] of [
        ["still near live", t.stillNearLive],
        ["live near still", t.liveNearStill],
      ])
        if (!(at(list, T.within) >= T.agree))
          out.push(`${tone}: ${name} ${at(list, T.within)}`);
    const weight = t.live.ink / t.still.ink - 1;
    if (Math.abs(weight) > T.weight[THIN.has(tone) ? "thin" : "wide"])
      out.push(`${tone}: weight ${f(100 * weight)} %`);
  }
  return out;
}
let failed = 0;
for (const r of results) {
  const out = outside(r);
  if (!out.length) continue;
  failed += 1;
  console.log(`OUTSIDE ${r.model} ${r.hero} ${r.theme}: ${out.join("; ")}`);
}
console.log(
  `${results.length - failed} of ${results.length} cases within the tolerances`,
);
for (const p of problems) console.log(p);
for (const s of strays) console.log(`request outside the build: ${s}`);
process.exit(strays.length || failed || problems.length ? 1 : 0);
