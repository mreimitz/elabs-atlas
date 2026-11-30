/**
 * RS-36 contract B6 in Chromium: the issued story classes as the browser draws them from the
 * real stylesheet stack (`presentationStylesheet`). An ink class on a filled element wins over the
 * fill's implied ink. Static pages built from the sample design; needs no dev server and writes
 * nothing outside .local/evidence. Run: node scripts/tests/story-design-classes-browser.mjs
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { presentationStylesheet } from "../../server/managed/story-render.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

const out =
  process.env.ATLAS_EVIDENCE ??
  ".local/evidence/playwright/story-design-classes";
await mkdir(out, { recursive: true });
const manifest = await sampleDesign();
const rgb = (hex) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const token = (name) => rgb(manifest.tokens[name]);

const browser = await chromium.launch();
const report = [];
try {
  const page = await browser.newPage();
  await page.setContent(
    `<style>${presentationStylesheet(manifest)}</style>
<div class="pr-slide pr-surface-light" data-surface="light">
  <div id="written" class="pr-card pr-fill-highlight u-ink-ink-strong">Data pipelines <span id="below">below</span></div>
  <div id="reversed" class="u-ink-ink-strong pr-fill-highlight">Reversed</div>
  <div id="implied" class="pr-card pr-fill-highlight">Implied</div>
  <div class="pr-fill-highlight"><span id="child" class="u-ink-ink-strong">Child</span></div>
</div>`,
  );
  const colour = (id) =>
    page.evaluate(
      (target) => getComputedStyle(document.getElementById(target)).color,
      id,
    );
  const background = (id) =>
    page.evaluate(
      (target) =>
        getComputedStyle(document.getElementById(target)).backgroundColor,
      id,
    );
  const ink = {
    written: await colour("written"),
    below: await colour("below"),
    reversed: await colour("reversed"),
    implied: await colour("implied"),
    child: await colour("child"),
  };
  report.push({ check: "ink on fill", ink });
  assert.equal(await background("written"), token("highlight"));
  assert.equal(
    ink.written,
    token("ink-strong"),
    "ink class wins on the element",
  );
  assert.equal(ink.below, token("ink-strong"), "and below it");
  assert.equal(ink.reversed, token("ink-strong"), "in either class order");
  assert.equal(ink.child, token("ink-strong"), "on a descendant");
  assert.equal(
    ink.implied,
    token(manifest.vocabulary.fills.highlight),
    "without an ink class the fill's ink holds",
  );
  await page.screenshot({ path: `${out}/ink-on-fill.png` });
  await page.close();
} finally {
  await browser.close();
  await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2));
}
console.log("story-design-classes-browser: ok");
