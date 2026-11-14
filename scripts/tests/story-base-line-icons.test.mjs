/**
 * DG-357: a story design that declares the base line icon set (`lucide`) draws its icons on
 * slides, under every organization pack. The base line icons have no catalog files, so before
 * this seam every `lucide/<name>` slide icon was read from a file that does not exist and drew
 * as `data-missing`. One helper (`src/managed/story-icon-text.ts`) gives the studio, the
 * presenter and the template preview the same SVG text; the slide renderer inlines it against
 * the design's declared strokes. Fail-without-fix: with `baseLineIconText` returning null (the
 * file-only read) and the preview inventory listing files only, tests 1-3 and 6 fail. Tests 4
 * and 5 are regression guards (an undeclared set draws nothing, a catalog icon keeps its file)
 * and pass either way.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { buildPreview } from "../../server/managed/story-preview.mjs";
import { inlineIcon } from "../../server/managed/story-icons.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [atlasPack()],
    })
  ).module;
const { storyIconText, baseLineIconText } = await load(
  "src/managed/story-icon-text.ts",
);
const model = await load("src/managed/template-preview-model.ts");
const { LUCIDE_NAMES } = await load("src/icons/lucide-names.ts");

const BASE = "#414853";
const ACCENT = "#4f5a00";
const sample = await sampleDesign();
/** The core sample design with the base line icons declared, as the neutral design does. */
const lined = {
  ...sample,
  icons: {
    ...sample.icons,
    sets: {
      ...sample.icons.sets,
      lucide: { strokes: { base: BASE, accent: ACCENT } },
    },
  },
};
const noRead = async () => {
  throw new Error("a base line icon is not read from a file");
};

test("a base line slide icon yields SVG text stroked with the design's base stroke", async () => {
  const svg = await storyIconText("lucide/zap", lined, noRead);
  assert.equal(typeof svg, "string");
  assert.match(svg, /^<svg [^>]*viewBox="0 0 24 24"/);
  assert.match(svg, new RegExp(`stroke="${BASE}"`));
  assert.match(svg, /<path d="M4 14a1 1 0 0 1-\.78-1\.63/);
  assert.doesNotMatch(svg, /\bkey=/, "React keys are not SVG attributes");
  const inlined = inlineIcon(svg, lined, "lucide");
  assert.ok(inlined.svg, inlined.diagnostics.join("; "));
  assert.ok(inlined.replaced.base >= 1, "the base stroke maps to the surface");
  assert.match(inlined.svg, /stroke="var\(--pr-icon-base\)"/);
  assert.deepEqual(inlined.diagnostics, []);
});

test("every base line icon name builds an icon the slide renderer inlines", () => {
  const broken = LUCIDE_NAMES.filter((name) => {
    const svg = baseLineIconText(`lucide/${name}`, lined);
    return !svg || !inlineIcon(svg, lined, "lucide").svg;
  });
  assert.deepEqual(broken, []);
});

test("a slide draws a base line icon, not a missing mark", async () => {
  const icons = { lucide: ["zap", "sparkles", "bot"] };
  const refs = icons.lucide.map((name) => `lucide/${name}`);
  const texts = new Map();
  for (const ref of refs)
    texts.set(ref, await storyIconText(ref, lined, noRead));
  const preview = buildPreview(lined, {
    icons,
    icon: (ref) => texts.get(ref) ?? null,
    resolve: () => null,
  });
  const html = preview.slides.map((slide) => slide.html).join("\n");
  const drawn = [
    ...html.matchAll(/<span[^>]*data-icon="(lucide\/[^"]+)"[^>]*>/g),
  ];
  assert.ok(drawn.length > 0, "the sample deck shows a base line icon");
  for (const [tag, ref] of drawn)
    assert.doesNotMatch(tag, /data-missing/, `${ref} is drawn`);
});

test("a design that does not declare the base line set draws no base line icon", async () => {
  assert.equal(baseLineIconText("lucide/zap", sample), null);
  assert.equal(await storyIconText("lucide/zap", sample, noRead), null);
  assert.equal(baseLineIconText("lucide/not-an-icon", lined), null);
  assert.equal(baseLineIconText("lucide/zap/extra", lined), null);
});

test("a catalog icon is still read from its file", async () => {
  const [ref, entry] = Object.entries(
    (await load("src/icons/icon-index.ts")).default,
  ).find(([key]) => !key.startsWith("lucide/"));
  const read = [];
  const text = await storyIconText(ref, lined, async (url) => {
    read.push(url);
    return "<svg/>";
  });
  assert.equal(text, "<svg/>");
  assert.deepEqual(read, [entry.path]);
});

test("the template preview samples a base line icon of a design that declares the set", () => {
  const inventory = model.templateIconInventory(lined);
  assert.deepEqual(inventory.lucide, [...LUCIDE_NAMES].sort());
  assert.equal(
    model.templateIconInventory(sample).lucide,
    undefined,
    "a design without the set lists none",
  );
});
