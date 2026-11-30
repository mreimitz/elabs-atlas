/**
 * DG-222 hardened checks 3 and 4 in Chromium: the layer order protects the fixed chrome, and
 * inlined icons take their colours from the surface. Renders static pages built from the stack;
 * needs no dev server and writes nothing outside .local/evidence. Run: node scripts/tests/presentation-stack-browser.mjs
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { buildStylesheet } from "../../server/managed/story-stylesheet.mjs";
import { inlineIcon } from "../../server/managed/story-icons.mjs";
import { templateVocabulary } from "../../server/managed/story-template.mjs";
import {
  catalogIcon,
  corporate,
  iconSetOf,
  pilotBadgeIcons,
} from "./helpers/presentation-brand.mjs";

const out =
  process.env.ATLAS_EVIDENCE ?? ".local/evidence/playwright/presentation-stack";
await mkdir(out, { recursive: true });
const manifest = await corporate();
const vocabulary = templateVocabulary(manifest).css;
const setId = iconSetOf(manifest);
const PILOT_BADGE_ICONS = await pilotBadgeIcons();
const hex = (value) => {
  const n = Number.parseInt(value.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const browser = await chromium.launch();
const report = [];
try {
  // ---- Check 3: layer order -------------------------------------------------------------
  // Reveal's reset, and a content-layer rule aimed at the fixed logo (class chosen by the author).
  const reveal = "* { font: inherit; margin: 0; padding: 0; }";
  const aimed =
    ".pr-fixed-logo { width: 7px; height: 9px; left: 3px; font-size: 71px; }";
  const probe = ["position", "left", "top", "width", "height", "font-size"];
  const logoStyle = async (css) => {
    const page = await browser.newPage();
    await page.setContent(
      `<style>${css}</style><div class="pr-slide"><div class="pr-fixed-logo" id="logo">logo</div></div>`,
    );
    const style = await page.evaluate((props) => {
      const computed = getComputedStyle(document.getElementById("logo"));
      return Object.fromEntries(
        props.map((p) => [p, computed.getPropertyValue(p)]),
      );
    }, probe);
    await page.close();
    return style;
  };
  const stack = (extra) => buildStylesheet(manifest, { vocabulary, ...extra });
  const baseline = await logoStyle(stack({ engine: [{ css: reveal }] }));
  const withContent = await logoStyle(
    stack({ engine: [{ css: reveal }], layouts: "" }).replace(
      "@layer content {",
      `@layer content {\n  ${aimed}`,
    ),
  );
  assert.deepEqual(
    withContent,
    baseline,
    "layered content rule leaves the fixed logo unchanged",
  );
  const zone = manifest.fixed.logo;
  assert.equal(baseline.width, `${zone.w}px`);
  assert.equal(baseline.height, `${zone.h}px`);
  assert.equal(baseline.left, `${zone.x}px`);
  assert.equal(
    baseline["font-size"],
    `${manifest.scale.micro}px`,
    "engine reset does not touch it",
  );
  // Controls: the same rule unlayered restyles it, and so does the reset when unlayered.
  const control = await logoStyle(
    `${stack({ engine: [{ css: reveal }] })}\n${aimed}`,
  );
  assert.notDeepEqual(
    control,
    baseline,
    "control: the unlayered rule restyles the logo",
  );
  assert.equal(control.width, "7px");
  assert.equal(control["font-size"], "71px");
  const unlayeredReset = await logoStyle(`${stack({})}\n${reveal}`);
  assert.notEqual(
    unlayeredReset["font-size"],
    baseline["font-size"],
    "control: an unlayered reset restyles it",
  );
  report.push({
    check: 3,
    baseline,
    control: { width: control.width, "font-size": control["font-size"] },
  });

  // ---- Check 4: icons on both surfaces ---------------------------------------------------
  const tolerance = 3; // per channel, for anti-aliasing at stroke centres
  const size = 480;
  const icons = {};
  for (const id of PILOT_BADGE_ICONS) {
    const inlined = inlineIcon(await catalogIcon(id), manifest, setId);
    assert.ok(inlined.svg, id);
    icons[id] = inlined.svg;
  }
  const sheet = stack({
    base: `.cell { display: inline-block; width: ${size}px; height: ${size}px; } .cell svg { width: 100%; height: 100%; }`,
  });
  for (const surface of ["dark", "light"]) {
    const page = await browser.newPage({
      viewport: { width: size * 3, height: size },
    });
    await page.setContent(
      `<style>${sheet} body { margin: 0; }</style><div class="pr-surface-${surface}" style="display:flex">${PILOT_BADGE_ICONS.map((id) => `<div class="cell" data-icon="${id}">${icons[id]}</div>`).join("")}</div>`,
    );
    const roles = manifest.surfaces[surface];
    const expectBase = hex(manifest.tokens[roles.iconBase]);
    const expectAccent = hex(manifest.tokens[roles.iconAccent]);
    const png = await page.screenshot({ path: `${out}/icons-${surface}.png` });
    // Stroke centres: points along each shape, kept when that shape is the topmost hit there.
    const samples = await page.evaluate(() => {
      const found = { base: [], accent: [] };
      for (const el of document.querySelectorAll("svg *")) {
        const kind = {
          "var(--pr-icon-base)": "base",
          "var(--pr-icon-accent)": "accent",
        }[el.getAttribute("stroke")];
        if (!kind || !el.getTotalLength) continue;
        const length = el.getTotalLength();
        for (let i = 1; i < 12; i += 1) {
          const p = el.getPointAtLength((length * i) / 12);
          const m = el.getScreenCTM();
          const x = m.a * p.x + m.c * p.y + m.e;
          const y = m.b * p.x + m.d * p.y + m.f;
          if (document.elementFromPoint(x, y) === el)
            found[kind].push([Math.round(x), Math.round(y)]);
        }
      }
      return found;
    });
    const pixels = await page.evaluate(
      async ({ b64, points }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return Object.fromEntries(
          Object.entries(points).map(([kind, list]) => [
            kind,
            list.map(([x, y]) => [
              ...ctx.getImageData(x, y, 1, 1).data.slice(0, 3),
            ]),
          ]),
        );
      },
      { b64: png.toString("base64"), points: samples },
    );
    const close = (got, want) =>
      got.every((v, i) => Math.abs(v - want[i]) <= tolerance);
    for (const [kind, want] of [
      ["base", expectBase],
      ["accent", expectAccent],
    ]) {
      assert.ok(
        pixels[kind].length >= 20,
        `${surface}: enough ${kind} samples (${pixels[kind].length})`,
      );
      const bad = pixels[kind].filter((px) => !close(px, want));
      assert.equal(
        bad.length,
        0,
        `${surface} ${kind}: ${bad.length}/${pixels[kind].length} off, e.g. ${JSON.stringify(bad[0])} wanted ${JSON.stringify(want)}`,
      );
    }
    report.push({
      check: 4,
      surface,
      base: [pixels.base.length, expectBase],
      accent: [pixels.accent.length, expectAccent],
    });
    await page.close();
  }
} finally {
  await browser.close();
}
await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
console.log("presentation-stack-browser: ok");
