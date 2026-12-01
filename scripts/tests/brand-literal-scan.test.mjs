/**
 * DG-323 deliverable A (RS-27 concept §7): no colour literal in the document export, the
 * document blocks or the story renderer (all of `src/story-player`, the print route among it). Their colours come from the theme
 * (`var(--atlas-brand-*)`, the emitter's properties) so a tenant theme recolours them. The scan
 * fails on a planted `#009845` and passes on the tree; the allowed literals below are the
 * printed page's paper and neutral text, which DG-179 fixes to white and near-black whatever the
 * theme (not brand colours).
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** DG-489: Home's frame, its slots and the hero's parts. */
function HOME_SCANNED() {
  return [
    "src/managed/home",
    "src/managed/managed-home.tsx",
    "src/home/landing-parts.tsx",
  ];
}

/** What the scan reads: directories (recursively) and single files, relative to the root. */
export const SCANNED = Object.freeze([
  "src/managed/document-export",
  "src/managed/blocks",
  "src/story-player",
  "server/managed/story-render.mjs",
  "server/managed/story-stylesheet.mjs",
  "server/managed/story-html.mjs",
  // DG-490: the covers draw in the asset's design, never a literal.
  "src/home/asset-cover.tsx",
  "src/home/asset-cover-model.ts",
  "src/home/document-cover.tsx",
  // DG-489: Home draws only in theme tokens and the ui parts (RS-39 build specification).
  ...HOME_SCANNED(),
]);

/** Literals allowed by file, each with its reason. Never add a brand colour here. */
const ALLOWED = Object.freeze({
  "src/managed/document-export/print.css": {
    // DG-179: every printed page is white paper with near-black text, whatever the theme.
    "oklch(1 0 0)": "printed paper",
    "oklch(0.261 0.03 265)": "printed default text",
  },
});

const SOURCE = /\.(?:css|mjs|js|ts|tsx)$/;
const TEST_FILE = /\.test\.|\.d\.mts$/;
const COLOUR =
  /(?<![\w&/-])#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3,4})(?![\w-])|\b(?:oklch|oklab|lab|lch|rgba?|hsla?|hwb|color)\([^)]*\)/g;

/** The colour literals in `text` (comments included: a literal in a comment is still copied). */
export function colourLiterals(text) {
  const found = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    for (const match of line.matchAll(COLOUR))
      found.push({ line: index + 1, literal: match[0] });
  });
  return found;
}

/**
 * DG-489: an arbitrary Tailwind value on a colour or type utility (`bg-[…]`, `text-[13px]`).
 * Allowed: a theme token (`var(--…)`) and a bare number (a stroke width, not a colour).
 */
const ARBITRARY =
  /(?<![\w-])(?:[\w-]+:)*(?:text|bg|border(?:-[trblxyse])?|fill|stroke|ring|outline|decoration|divide|from|via|to|shadow|caret|accent|placeholder)-\[(?!var\(--[\w-]+\)\]|[\d.]+\])[^\]\s]*\]/g;

/** The arbitrary colour or type values in `text`. */
export function arbitraryValues(text) {
  const found = [];
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(ARBITRARY))
      found.push({ line: index + 1, value: match[0] });
  });
  return found;
}

/** Every Home file's arbitrary colour or type value. */
export function scanHome(files) {
  const offences = [];
  for (const [path, text] of files)
    if (
      HOME_SCANNED().some(
        (home) => path === home || path.startsWith(`${home}/`),
      )
    )
      for (const hit of arbitraryValues(text))
        offences.push(`${path}:${hit.line} ${hit.value}`);
  return offences;
}

/** Every offending literal of `files` (path to text), the allowed ones left out. */
export function scanFiles(files) {
  const offences = [];
  for (const [path, text] of files) {
    const allowed = ALLOWED[path] ?? {};
    for (const hit of colourLiterals(text))
      if (!Object.hasOwn(allowed, hit.literal))
        offences.push(`${path}:${hit.line} ${hit.literal}`);
  }
  return offences;
}

function treeFiles() {
  const files = new Map();
  const visit = (path) => {
    const absolute = join(ROOT, path);
    if (statSync(absolute).isDirectory()) {
      for (const entry of readdirSync(absolute)) visit(join(path, entry));
      return;
    }
    if (SOURCE.test(path) && !TEST_FILE.test(path))
      files.set(relative(ROOT, absolute), readFileSync(absolute, "utf8"));
  };
  for (const path of SCANNED) visit(path);
  return files;
}

test("DG-323: the scan reads every scanned path", () => {
  const files = treeFiles();
  for (const path of SCANNED)
    assert.ok(
      [...files.keys()].some(
        (file) => file === path || file.startsWith(`${path}/`),
      ),
      path,
    );
  assert.ok(files.has("src/managed/blocks/whitepaper-blocks.css"));
  assert.ok(files.has("src/managed/document-export/designs/whitepaper.tsx"));
  // The story's print route is part of the renderer, not only the slide.
  assert.ok(files.has("src/story-player/print/print-route.tsx"));
  // DG-489: Home's frame and every slot file.
  assert.ok(files.has("src/managed/managed-home.tsx"));
  assert.ok(files.has("src/managed/home/needs-slot.tsx"));
  assert.ok(files.has("src/home/landing-parts.tsx"));
});

test("DG-323: the document export, the blocks and the story renderer carry no colour literal", () => {
  assert.deepEqual(scanFiles(treeFiles()), []);
});

test("DG-323: a planted brand literal fails the scan, in CSS and in code", () => {
  const files = treeFiles();
  files.set(
    "src/managed/blocks/whitepaper-blocks.css",
    `${files.get("src/managed/blocks/whitepaper-blocks.css")}\n.planted { color: #009845; }\n`,
  );
  files.set(
    "src/story-player/slide/planted.ts",
    'export const GREEN = "#009845";\n',
  );
  files.set(
    "src/story-player/print/planted.tsx",
    'export const GREEN = "#009845";\n',
  );
  files.set(
    "src/managed/document-export/print.css",
    `${files.get("src/managed/document-export/print.css")}\na { color: oklch(0.594 0.163 150); }\n`,
  );
  // DG-489: a literal in a Home slot fails the same way.
  files.set(
    "src/managed/home/needs-slot.tsx",
    `${files.get("src/managed/home/needs-slot.tsx")}\nexport const PLANTED = "rgb(0 152 69)";\n`,
  );
  const offences = scanFiles(files);
  assert.equal(offences.length, 5, offences.join("\n"));
  assert.ok(
    offences.some(
      (o) =>
        o.startsWith("src/managed/home/needs-slot.tsx:") &&
        o.endsWith(" rgb(0 152 69)"),
    ),
  );
  assert.ok(
    offences.some(
      (o) =>
        o.startsWith("src/managed/blocks/whitepaper-blocks.css:") &&
        o.endsWith(" #009845"),
    ),
  );
  assert.ok(offences.includes("src/story-player/slide/planted.ts:1 #009845"));
  assert.ok(offences.includes("src/story-player/print/planted.tsx:1 #009845"));
  assert.ok(offences.some((o) => o.endsWith(" oklch(0.594 0.163 150)")));
});

test("DG-489: Home carries no arbitrary colour or type value", () => {
  assert.deepEqual(scanHome(treeFiles()), []);
});

test("DG-489: a planted arbitrary colour or type value on Home fails the scan", () => {
  const files = treeFiles();
  files.set(
    "src/managed/home/since-slot.tsx",
    `${files.get("src/managed/home/since-slot.tsx")}\nconst A = "bg-[#009845] hover:text-[13px]";\n`,
  );
  files.set(
    "src/managed/managed-home.tsx",
    `${files.get("src/managed/managed-home.tsx")}\nconst B = "border-t-[color:var(--primary)]";\n`,
  );
  const offences = scanHome(files);
  assert.equal(offences.length, 3, offences.join("\n"));
  assert.ok(offences.some((o) => o.endsWith(" bg-[#009845]")));
  assert.ok(offences.some((o) => o.endsWith(" hover:text-[13px]")));
  assert.ok(
    offences.some((o) => o.endsWith(" border-t-[color:var(--primary)]")),
  );
  // A theme token and a stroke width stay allowed; a file outside Home is not read.
  assert.deepEqual(
    arbitraryValues("text-[var(--primary)] stroke-[1.25] h-[98%]"),
    [],
  );
  assert.deepEqual(
    scanHome(new Map([["src/explorer/x.tsx", "bg-[#009845]"]])),
    [],
  );
});

test("DG-323: the scan tells colours from look-alikes", () => {
  assert.deepEqual(
    colourLiterals("a { color: #fff; background: #0E2340AA }").map(
      (h) => h.literal,
    ),
    ["#fff", "#0E2340AA"],
  );
  assert.deepEqual(
    colourLiterals(
      'href="#overview" id="#section-2" &#123; var(--x) issue #1234567',
    ),
    [],
  );
  assert.deepEqual(
    colourLiterals("rgb(0 0 0) hsl(1 2% 3%) color(srgb 1 0 0)").length,
    3,
  );
});
