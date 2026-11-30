/**
 * DG-471 milestone 5 (RS-15 line look, acceptance evidence): the contact sheet of the three line
 * fixtures and the contrast of each line role measured on rendered pixels.
 *
 * Run from the repository root (needs the repository's Playwright Chromium):
 *   node planning/Research/RS-15-illustration-assets/outputs/2026-11-29-line-fixtures-sheet.mjs
 *
 * Writes beside this file:
 *  - 2026-11-29-line-fixtures-320.png and -960.png: the three fixtures at plate widths 320 and 960,
 *    in both registered themes (corporate, event) and both schemes (light, dark), device pixel
 *    ratio 1, on the theme's paper;
 *  - 2026-11-29-line-fixtures-junctions-<fixture>.png: every listed junction (where solids meet,
 *    where a crease meets an outline, where a mark meets a face edge) cropped at 4 times (the same
 *    page rendered at device pixel ratio 4), in the four theme schemes at both plate widths;
 *  - 2026-11-29-line-fixtures-contrast.json: the measurements.
 *
 * With `--print-only` it measures the print rows alone and replaces them in the JSON file, keeping
 * its screen rows, and draws no sheet (DG-471 milestone 5b, the line print accent).
 *
 * Contrast is measured on the rendered line pixels, not on swatches: for each line role the
 * fixture is drawn with every face, seam and line of another role painted paper, so the only
 * pixels that differ from the paper are that role's lines. Each such pixel's WCAG contrast against
 * the measured paper pixel is taken; the table reports the peak (the line's core) and the median
 * of the line's pixels, at device pixel ratio 1 and 2; the summary takes the lowest over the fixtures. On screen the drawing takes the screen tokens
 * of `src/illustration/inline/tokens.ts` for its theme and scheme; in print the tokens of
 * `print-tokens.ts` for the plain and the whitepaper designs (print is always the light scheme).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import YAML from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../../../");
const OUT = (name) => join(here, `2026-11-29-line-fixtures-${name}`);

const { SHIPPED_BASE } = await import(`${root}src/spec/theme-resolution.mjs`);
const content = await import(`${root}src/themes/content-root.mjs`);
const { dimetric } = await import(`${root}src/illustration/kit/camera.mjs`);
const tokensTs = (
  await runnerImport(`${root}src/illustration/inline/tokens.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const EVENT = YAML.parse(
  readFileSync(`${root}tests/fixtures/design/event.theme.yaml`, "utf8"),
);
// A saved theme that writes its own illustration accent ("#009845"): measured in print only.
const OWN_ACCENT = YAML.parse(
  readFileSync(`${root}tests/fixtures/design/corporate.theme.yaml`, "utf8"),
);
const fixture = (name) =>
  import(
    pathToFileURL(`${root}.claude/skills/atlas-illustration/fixtures/${name}.mjs`)
      .href
  );

const PRINT_ONLY = process.argv.includes("--print-only");
const S = 2.4;
/** Junctions per fixture, in model units (world pixels / 2.4), with a name. */
const JUNCTIONS = {
  "line-compute-store": [
    ["block on base", [-6, 40, 0]],
    ["plate on block", [-14, 32, 47]],
    ["keys on plate", [-20, 24, 51]],
    ["pipe into block", [-6, -6, 12]],
    ["pipe into store", [15.8, -6, 12]],
    ["store discs", [60.4, 12.4, 11.5]],
    ["lid over store", [60.4, 12.4, 37.5]],
    ["store on base", [60.4, 12.4, 0]],
    ["base crease, corner", [74, 48, 0]],
    ["lid crease", [60.4, 12.4, 49]],
    ["plate crease, corner", [-15, 31, 50]],
  ],
  "line-crate": [
    ["foot under body", [56, 36, 0]],
    ["latch on body", [-32, 43, 44]],
    ["latch under lid", [38, 43, 46]],
    ["grip on side", [63, 14, 38]],
    ["lid over body", [60, 40, 48]],
    ["handle on lid", [22, 5, 57]],
    ["lid crease, corner", [59, 39, 57]],
    ["label mark", [24, 40, 16]],
  ],
  "line-gauge": [
    ["housing on base", [8 + 26.9, -4 + 26.9, 0]],
    ["housing crease, near side", [8 + 25, -4 + 25, 14]],
    ["pointer tip on face", [30.1, -19.5, 14.5]],
    ["hub on pointer", [10.5, -1.5, 17.5]],
    ["knobs on base", [-33.5, 43.5, 0]],
    ["terminal on base", [-50, -34, 0]],
    ["lug on base", [57, 6, 0]],
    ["base crease, corner", [55, 45, 0]],
    ["tick at the crease", [8 + 30.1, -4 - 10.9, 14]],
  ],
};
const FIXTURE_NAMES = Object.keys(JUNCTIONS);
const WIDTHS = [320, 960];
const THEMES = [
  ["corporate", undefined],
  ["event", EVENT],
];
const PRINT_THEMES = [...THEMES, ["saved-own-accent", OWN_ACCENT]];
const SCHEMES = ["light", "dark"];
const DESIGNS = ["plain", "whitepaper"];
/** The line roles: token, and rule 3's target (min, max) as a line on the ground. */
const ROLES = {
  "ink-edge": [5, 8],
  "ink-mid": [3, 4.5],
  "ink-mark": [2, 2.5],
  accent: [4.5, Infinity],
  ink: [9, Infinity],
  "accent-side": [4.5, Infinity],
};

const css = (vars) =>
  Object.entries(vars)
    .map(([k, v]) => `${k}: ${v};`)
    .join(" ");

/** The variables a drawing reads: the app's base, the content root's, the drawing's tokens. */
function context({ theme, scheme, design }) {
  const page = {
    ...SHIPPED_BASE.tokens[scheme],
    ...content.contentThemeRoot(scheme, theme).style,
  };
  if (design === "whitepaper")
    Object.assign(page, {
      "--atlas-brand-green": "var(--atlas-brand-document-heading-2)",
      "--atlas-brand-navy": "var(--atlas-brand-document-band)",
      "--atlas-brand-teal-ink": "var(--atlas-brand-brand-accent-2-ink)",
      "--wp-green": "var(--atlas-brand-green)",
      "--wp-teal": "var(--atlas-brand-teal-ink)",
      "--wp-ink": "var(--foreground)",
      "--wp-muted": "var(--muted-foreground)",
    });
  const tokens = design
    ? tokensTs.resolvePrintTokens(design, "atlas-line/1", theme)
    : tokensTs.resolveIllustrationTokens(scheme === "dark", "atlas-line/1", theme);
  const drawing = Object.fromEntries(
    Object.entries(tokens).map(([k, v]) => [`--${k}`, v]),
  );
  return { page, drawing };
}

/** A figure in its context: a box filled with the drawing's paper, holding the SVG. */
const cell = (svg, ctx, id) =>
  `<div class="cell" id="${id}" style="${css(ctx.drawing)} background: var(--paper);">${svg.replace(/^<\?xml[^>]*>\s*/, "")}</div>`;

const doc = (body, pageVars) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>
:root { ${css(pageVars)} }
html, body { margin: 0; background: #7f7f7f; font: 12px/1.3 Arial, sans-serif; }
.cell { display: inline-block; padding: 12px; vertical-align: top; }
.cell svg { display: block; }
.grid { display: grid; gap: 8px; padding: 8px; }
.head { color: #fff; padding: 2px 4px; }
img { display: block; image-rendering: pixelated; }
</style></head><body>${body}</body></html>`;

/** The elements that paint a shape; any other element carrying a paint stops the measurement. */
const SHAPES = "path|circle|ellipse|rect|line|polyline|polygon";
const SHAPE_TAG = new RegExp(`<(?:${SHAPES})\\b[^>]*>`, "g");

/** `svg` with every paint other than `role`'s lines turned paper: only that role's lines show. */
function isolate(svg, role) {
  // Any paint the rewrite below cannot turn paper would leak into the role's pixels: refuse it.
  if (/<style\b[^>]*>[^<]*(?:fill|stroke)/.test(svg))
    throw new Error("isolate: a style element that paints");
  for (const [tag] of svg.matchAll(/<([a-zA-Z]+)\b[^>]*>/g)) {
    const shape = new RegExp(`^<(?:${SHAPES})\\b`).test(tag);
    if (!shape && / (?:fill|stroke)="(?!none")/.test(tag))
      throw new Error(`isolate: a paint outside a shape element: ${tag}`);
    if (/ (?:fill|stroke)="(?!none"|var\()/.test(tag))
      throw new Error(`isolate: a paint that is not a var() or none: ${tag}`);
    if (/ style="[^"]*(?:fill|stroke)/.test(tag))
      throw new Error(`isolate: a style attribute that paints: ${tag}`);
    if (shape && !/ fill="/.test(tag))
      throw new Error(`isolate: a shape with no fill attribute: ${tag}`);
  }
  return svg.replace(SHAPE_TAG, (tag) => {
    const fill = tag.match(/ fill="([^"]*)"/)?.[1];
    const stroke = tag.match(/ stroke="var\(--([a-z0-9-]+),/)?.[1];
    if (fill !== "none" || stroke !== role)
      return tag
        .replace(/ fill="var\([^"]*\)"/, ' fill="var(--paper)"')
        .replace(/ stroke="var\([^"]*\)"/, ' stroke="var(--paper)"');
    return tag;
  });
}

const require = createRequire(`${root}package.json`);
const playwright = await import(
  pathToFileURL(require.resolve("@playwright/test")).href
);
const chromium = playwright.chromium ?? playwright.default?.chromium;
const browser = await chromium.launch();

/**
 * Decode a screenshot and measure it in the browser (no decoder package in the repository): every
 * pixel that differs from the paper (the top-left pixel) by more than 1 in a channel is a line
 * pixel; its WCAG contrast against the paper is taken. Only the summary crosses back.
 */
const decoder = await browser.newPage();
const stats = (png) =>
  decoder.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, img.width, img.height).data;
    const f = (v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const lum = (r, gr, b) => 0.2126 * f(r) + 0.7152 * f(gr) + 0.0722 * f(b);
    const paper = [data[0], data[1], data[2]];
    const lp = lum(...paper);
    const values = [];
    for (let i = 0; i < data.length; i += 4) {
      if (
        Math.abs(data[i] - paper[0]) <= 1 &&
        Math.abs(data[i + 1] - paper[1]) <= 1 &&
        Math.abs(data[i + 2] - paper[2]) <= 1
      )
        continue;
      const l = lum(data[i], data[i + 1], data[i + 2]);
      values.push((Math.max(l, lp) + 0.05) / (Math.min(l, lp) + 0.05));
    }
    values.sort((a, b) => a - b);
    const r2 = (v) => Math.round(v * 100) / 100;
    if (!values.length) return null;
    return {
      pixels: values.length,
      peak: r2(values.at(-1)),
      median: r2(values[Math.floor(values.length / 2)]),
      paper: `rgb(${paper.join(",")})`,
      imageWidth: img.width,
    };
  }, png.toString("base64"));

/** One measuring page per device pixel ratio, reused for every measurement. */
const measurers = {};
async function measure(svg, ctx, role, dpr) {
  measurers[dpr] ??= await browser.newPage({ deviceScaleFactor: dpr });
  const page = measurers[dpr];
  await page.setContent(doc(cell(isolate(svg, role), ctx, "m"), ctx.page));
  return stats(await page.locator("#m").screenshot());
}

/** The line roles a built fixture paints. */
const rolesOf = (svg) =>
  Object.keys(ROLES).filter((role) =>
    [...svg.matchAll(SHAPE_TAG)].some(
      ([tag]) =>
        / fill="none"/.test(tag) && tag.includes(`stroke="var(--${role},`),
    ),
  );

const built = {};
for (const name of FIXTURE_NAMES) {
  const mod = await fixture(name);
  built[name] = {};
  for (const w of WIDTHS) built[name][w] = mod.build({ plateWidth: w });
}

// ------------------------------------------------------------------ the measurements
const report = { screen: [], print: [] };
for (const name of FIXTURE_NAMES)
  for (const w of WIDTHS) {
    const { svg } = built[name][w];
    const roles = rolesOf(svg);
    for (const [themeName, theme] of PRINT_THEMES) {
      const screened = THEMES.some(([t]) => t === themeName);
      for (const scheme of PRINT_ONLY || !screened ? [] : SCHEMES) {
        const ctx = context({ theme, scheme });
        for (const role of roles)
          for (const dpr of [1, 2])
            report.screen.push({
              fixture: name,
              width: w,
              theme: themeName,
              scheme,
              role,
              dpr,
              target: ROLES[role],
              ...(await measure(svg, ctx, role, dpr)),
            });
      }
      for (const design of DESIGNS) {
        const ctx = context({ theme, scheme: "light", design });
        for (const role of roles)
          for (const dpr of [1, 2])
            report.print.push({
              fixture: name,
              width: w,
              theme: themeName,
              design,
              role,
              dpr,
              target: ROLES[role],
              ...(await measure(svg, ctx, role, dpr)),
            });
      }
    }
  }
if (PRINT_ONLY)
  report.screen = JSON.parse(readFileSync(OUT("contrast.json"), "utf8")).screen;
writeFileSync(OUT("contrast.json"), `${JSON.stringify(report, null, 1)}\n`);

// ------------------------------------------------------------------ the sheets
const COLUMNS = THEMES.flatMap(([t, theme]) =>
  SCHEMES.map((scheme) => ({ label: `${t} ${scheme}`, theme, scheme })),
);
for (const w of PRINT_ONLY ? [] : WIDTHS) {
  let body = `<div class="grid" style="grid-template-columns: repeat(${w > 500 ? 2 : 4}, max-content)">`;
  for (const name of FIXTURE_NAMES)
    for (const col of COLUMNS) {
      const ctx = context(col);
      // Each cell carries its own page variables, so one sheet shows every theme scheme.
      body += `<div><div class="head">${name}, ${col.label}, ${w} px</div><div style="${css(ctx.page)}">${cell(built[name][w].svg, ctx, `${name}-${col.label.replace(" ", "-")}`)}</div></div>`;
    }
  body += "</div>";
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent(doc(body, {}));
  await page.screenshot({ path: OUT(`${w}.png`), fullPage: true });
  await page.close();
}

// ------------------------------------------------------------------ the junction crops
const CROP = { w: 36, h: 28 }; // CSS pixels around each junction; drawn 4 times
for (const name of PRINT_ONLY ? [] : FIXTURE_NAMES) {
  const cam = dimetric();
  const crops = [];
  for (const w of WIDTHS)
    for (const col of COLUMNS) {
      const ctx = context(col);
      // A viewport that holds the whole 960 px plate: a clip outside it is not drawn.
      const page = await browser.newPage({
        deviceScaleFactor: 4,
        viewport: { width: 1040, height: 840 },
      });
      await page.setContent(
        doc(cell(built[name][w].svg, ctx, "c"), { ...ctx.page }),
      );
      for (const [label, p] of JUNCTIONS[name]) {
        const [x, y] = cam.project(p.map((v) => v * S));
        const at = await page.evaluate(
          ([x, y]) => {
            const svg = document.querySelector("#c svg");
            const pt = svg.createSVGPoint();
            pt.x = x;
            pt.y = y;
            const s = pt.matrixTransform(svg.getScreenCTM());
            return [s.x, s.y];
          },
          [x, y],
        );
        const png = await page.screenshot({
          clip: {
            x: at[0] - CROP.w / 2,
            y: at[1] - CROP.h / 2,
            width: CROP.w,
            height: CROP.h,
          },
        });
        crops.push({ label, col: `${col.label} ${w}`, png });
      }
      await page.close();
    }
  const cols = WIDTHS.length * COLUMNS.length;
  let body = `<div class="grid" style="grid-template-columns: 120px repeat(${cols}, max-content)"><div></div>`;
  for (let c = 0; c < cols; c += 1)
    body += `<div class="head">${crops[c * JUNCTIONS[name].length].col}</div>`;
  JUNCTIONS[name].forEach(([label], j) => {
    body += `<div class="head">${label}</div>`;
    for (let c = 0; c < cols; c += 1)
      body += `<img src="data:image/png;base64,${crops[c * JUNCTIONS[name].length + j].png.toString("base64")}" width="${CROP.w * 4}" height="${CROP.h * 4}">`;
  });
  body += "</div>";
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent(doc(body, {}));
  await page.screenshot({ path: OUT(`junctions-${name}.png`), fullPage: true });
  await page.close();
}
await browser.close();

// ------------------------------------------------------------------ a summary
const fmt = (rows, key) => {
  const out = new Map();
  for (const r of rows) {
    const k = `${r.role} | ${r.theme} ${key(r)} | ${r.width} | dpr ${r.dpr}`;
    const prev = out.get(k);
    out.set(
      k,
      prev
        ? {
            ...r,
            peak: Math.min(prev.peak, r.peak),
            median: Math.min(prev.median, r.median),
          }
        : r,
    );
  }
  return [...out.entries()].map(
    ([k, r]) =>
      `${k} | peak ${r.peak} median ${r.median} | target ${r.target[0]}${r.target[1] === Infinity ? "+" : ` to ${r.target[1]}`}`,
  );
};
if (!PRINT_ONLY) console.log(fmt(report.screen, (r) => r.scheme).join("\n"));
console.log(fmt(report.print, (r) => r.design).join("\n"));
