/**
 * DG-222 hardened check 7 in Chromium: the template preview of the `corporate` starter manifest,
 * rendered by the static slide renderer from the generated stylesheet stack. Checks that every
 * layout appears on every surface it allows and every primitive on every surface that can hold
 * primitives, all visible; no console error; no element outside its 1920 × 1080 slide and no
 * region or box overflowing; the fixed zones at the template contract §4 positions within 2 px;
 * artwork placed by its anchor and flip. Saves one screenshot per slide (layout × surface and
 * primitive × surface). Static page, no dev server; writes only under .local/evidence.
 * Run: node scripts/tests/presentation-preview-browser.mjs
 */
import assert from "node:assert/strict";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  previewDocument,
  primitiveSurfaces,
} from "../../server/managed/story-preview.mjs";
import {
  catalogIcon,
  corporate,
  iconSetOf,
  pilotBadgeIcons,
} from "./helpers/presentation-brand.mjs";

const out =
  process.env.ATLAS_EVIDENCE ??
  ".local/evidence/playwright/presentation-preview";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

// Template contract §4: the master's fixed zones in canvas px (independent of the manifest).
const CONTRACT_ZONES = {
  contrail: { x: 345, y: 0, w: 1575, h: 119 },
  logo: { x: 61, y: 991, w: 126, h: 70 },
  footnote: { x: 241, y: 1018, w: 1122, h: 31 },
  "page-number": { x: 1417, y: 1003, w: 432, h: 57 },
  confidentiality: { x: 241, y: 1049, w: 1122, h: 24 },
};
// DG-340: a layout's own change to a zone, the design's `layouts.<id>.fixed`, each a deviation from
// the contract the item's log records. The agenda's footers start past its band; cover and end carry
// the §5 large logo, moved so its ink stands on the title's edge, and their footers start on that
// edge; cover, section and end leave the contrail out (null), their art runs the top edge.
const LAYOUT_ZONES = {
  agenda: {
    footnote: { x: 496, w: 867 },
    confidentiality: { x: 496, w: 867 },
  },
  cover: {
    contrail: null,
    logo: { x: 36, y: 45, w: 274, h: 152 },
    footnote: { x: 71, w: 1292 },
    confidentiality: { x: 71, w: 1292 },
  },
  section: { contrail: null },
  end: {
    contrail: null,
    logo: { x: 64, y: 173, w: 524, h: 291 },
    footnote: { x: 133, w: 1230 },
    confidentiality: { x: 133, w: 1230 },
  },
};
const layoutZones = (slideId) =>
  LAYOUT_ZONES[
    Object.keys(LAYOUT_ZONES).find((id) =>
      slideId.startsWith(`s-layout-${id}-`),
    )
  ] ?? {};
const TOLERANCE = 2; // px, the check's stated tolerance

const manifest = await corporate();
const { width: W, height: H } = manifest.canvas;
for (const [zone, at] of Object.entries(CONTRACT_ZONES))
  for (const key of ["x", "y", "w", "h"])
    assert.equal(manifest.fixed[zone]?.[key], at[key], `${zone}.${key}`);

// Icons: the pilot's badge icons from the catalog (read only).
const set = iconSetOf(manifest);
const pilot = await pilotBadgeIcons();
const icons = { [set]: pilot.map((ref) => ref.split("/")[1]) };
const svgs = new Map();
for (const ref of pilot) svgs.set(ref, await catalogIcon(ref));

// Test art: an asymmetric wedge (dense end on the left of the file) at the size the manifest
// gives the piece, so placement and mirroring are measurable. No colour: the default fill.
const sizeOf = (id) => {
  const zone = Object.values(manifest.fixed).find(
    (z) => z.artwork === id || Object.values(z.logo ?? {}).includes(id),
  );
  if (zone) return [zone.w, zone.h];
  return manifest.artwork[id].anchor === "full" ? [W, H] : [W / 4, H];
};
const svgUrl = (w, h) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="0,0 100,45 100,55 0,100" fill-opacity="0.3"/></svg>`)}`;
const urls = new Map(
  Object.entries(manifest.artwork).map(([id, piece]) => [
    piece.ref,
    svgUrl(...sizeOf(id)),
  ]),
);
const resolve = (ref) =>
  urls.get(ref) ?? (ref.startsWith("asset:") ? svgUrl(400, 300) : null);

const { html, preview } = previewDocument(manifest, {
  icons,
  icon: (ref) => svgs.get(ref) ?? null,
  resolve,
  confidentiality: "Confidential",
  footnote: "Sample footnote",
});
assert.deepEqual(
  preview.diagnostics.filter((d) => d.severity === "error"),
  [],
  "the sample content compiles without errors",
);
await writeFile(`${out}/preview.html`, html);

const browser = await chromium.launch();
const report = { slides: 0, screenshots: 0, layouts: {}, primitives: {} };
try {
  const page = await browser.newPage({
    viewport: { width: W + 80, height: H + 80 },
  });
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  // The page has no app around it: its small text weighs what the player's stage draws.
  assert.equal(
    await page
      .locator(".pr-slide [data-zone=footnote]")
      .first()
      .evaluate((node) => getComputedStyle(node).webkitFontSmoothing),
    "antialiased",
    "the preview smooths its text as the stage does",
  );

  // ---- Every layout on every allowed surface, every primitive on every primitive surface ----
  for (const [id, layout] of Object.entries(manifest.layouts))
    for (const surface of layout.surfaces ?? [layout.surface]) {
      const slide = page.locator(
        `.pr-slide[data-preview="layout"][data-layout="${id}"][data-surface="${surface}"]`,
      );
      assert.equal(await slide.count(), 1, `layout ${id} on ${surface}`);
      assert.ok(await slide.isVisible(), `layout ${id} on ${surface} visible`);
      for (const region of Object.keys(layout.regions)) {
        const el = slide.locator(`[data-region="${region}"]`);
        assert.equal(await el.count(), 1, `${id}/${surface} region ${region}`);
        assert.ok(await el.isVisible(), `${id}/${surface} ${region} visible`);
      }
      (report.layouts[id] ??= []).push(surface);
    }
  const surfaces = primitiveSurfaces(manifest);
  assert.ok(surfaces.length >= 2, "primitives show on at least two surfaces");
  for (const id of Object.keys(manifest.primitives))
    for (const surface of surfaces) {
      const els = page.locator(
        `.pr-slide[data-surface="${surface}"] [data-primitive="${id}"]`,
      );
      const count = await els.count();
      assert.ok(count > 0, `primitive ${id} on ${surface}`);
      let visible = 0;
      for (let i = 0; i < count; i += 1)
        if (await els.nth(i).isVisible()) visible += 1;
      assert.equal(visible, count, `every ${id} on ${surface} is visible`);
      (report.primitives[id] ??= []).push(surface);
    }

  // ---- Geometry: containment, overflow, fixed zones, artwork ---------------------------------
  const geometry = await page.evaluate(() => {
    const slides = [];
    for (const slide of document.querySelectorAll(".pr-slide")) {
      const s = slide.getBoundingClientRect();
      const rel = (el) => {
        const r = el.getBoundingClientRect();
        return {
          x: r.left - s.left,
          y: r.top - s.top,
          w: r.width,
          h: r.height,
        };
      };
      const outside = [];
      for (const el of slide.querySelectorAll("*")) {
        if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
        const r = rel(el);
        if (!r.w && !r.h) continue;
        if (
          r.x < -0.5 ||
          r.y < -0.5 ||
          r.x + r.w > s.width + 0.5 ||
          r.y + r.h > s.height + 0.5
        )
          outside.push(
            `${el.tagName.toLowerCase()}${[...el.attributes]
              .filter((a) => a.name.startsWith("data-"))
              .map((a) => `[${a.name}=${a.value}]`)
              .join("")} ${JSON.stringify(r)}`,
          );
      }
      const overflowing = [];
      for (const el of slide.querySelectorAll("[data-region], [data-box]"))
        if (
          el.scrollHeight > el.clientHeight + 1 ||
          el.scrollWidth > el.clientWidth + 1
        )
          overflowing.push(
            `${el.dataset.region ?? "box"} ${el.scrollWidth}x${el.scrollHeight} > ${el.clientWidth}x${el.clientHeight}`,
          );
      const zones = Object.fromEntries(
        [...slide.querySelectorAll("[data-zone]")].map((z) => [
          z.dataset.zone,
          rel(z),
        ]),
      );
      const artwork = [...slide.querySelectorAll("img[data-artwork]")].map(
        (img) => ({
          id: img.dataset.artwork,
          anchor: img.dataset.anchor,
          flip: img.dataset.flip,
          transform: getComputedStyle(img).transform,
          complete: img.complete && img.naturalWidth > 0,
          ...rel(img),
        }),
      );
      const missing = slide.querySelectorAll("[data-missing]").length;
      slides.push({
        id: slide.dataset.slide,
        width: s.width,
        height: s.height,
        outside,
        overflowing,
        zones,
        artwork,
        missing,
      });
    }
    return slides;
  });
  assert.equal(geometry.length, preview.slides.length, "every slide rendered");
  for (const slide of geometry) {
    assert.equal(slide.width, W, `${slide.id} width`);
    assert.equal(slide.height, H, `${slide.id} height`);
    assert.deepEqual(
      slide.outside,
      [],
      `${slide.id}: nothing outside the slide`,
    );
    assert.deepEqual(
      slide.overflowing,
      [],
      `${slide.id}: no region or box overflows`,
    );
    assert.equal(
      slide.missing,
      0,
      `${slide.id}: every image, icon and artwork resolved`,
    );
    for (const [zone, contract] of Object.entries(CONTRACT_ZONES)) {
      const got = slide.zones[zone];
      const own = layoutZones(slide.id)[zone];
      if (own === null) {
        assert.equal(got, undefined, `${slide.id}: no zone ${zone}`);
        continue;
      }
      assert.ok(got, `${slide.id}: zone ${zone}`);
      const at = { ...contract, ...own };
      for (const key of ["x", "y", "w", "h"])
        assert.ok(
          Math.abs(got[key] - at[key]) <= TOLERANCE,
          `${slide.id}: zone ${zone} ${key} ${got[key]} vs ${at[key]}`,
        );
    }
    assert.ok(
      slide.artwork.length >= 2,
      `${slide.id}: logo art and either the contrail or art of its own`,
    );
    for (const art of slide.artwork) {
      assert.ok(art.complete, `${slide.id}: ${art.id} loaded`);
      const piece = manifest.artwork[art.id];
      assert.equal(art.anchor, piece.anchor, `${slide.id}: ${art.id} anchor`);
      assert.equal(art.flip, String(piece.flip), `${slide.id}: ${art.id} flip`);
      assert.equal(
        art.transform,
        piece.flip ? "matrix(-1, 0, 0, 1, 0, 0)" : "none",
        `${slide.id}: ${art.id} mirrored only when flip`,
      );
      const zone = Object.entries(manifest.fixed).find(
        ([, z]) =>
          z.artwork === art.id || Object.values(z.logo ?? {}).includes(art.id),
      );
      const box = zone
        ? { ...zone[1], ...layoutZones(slide.id)[zone[0]] }
        : { x: 0, y: 0, w: W, h: H };
      if (piece.anchor === "right")
        assert.ok(
          Math.abs(art.x + art.w - (box.x + box.w)) <= TOLERANCE,
          `${slide.id}: ${art.id} flush on the right edge`,
        );
      if (piece.anchor === "left")
        assert.ok(
          Math.abs(art.x - box.x) <= TOLERANCE,
          `${slide.id}: ${art.id} flush on the left edge`,
        );
      if (piece.anchor === "full")
        for (const key of ["x", "y", "w", "h"])
          assert.ok(
            Math.abs(art[key] - box[key]) <= TOLERANCE,
            `${slide.id}: ${art.id} full-bleed ${key}`,
          );
    }
  }
  assert.deepEqual(errors, [], "no console error");

  // ---- Screenshots for the owner review --------------------------------------------------------
  for (const slide of preview.slides) {
    const name =
      slide.kind === "layout"
        ? `layout-${slide.layout}-${slide.surface}`
        : `primitive-${slide.primitive}-${slide.surface}`;
    await page
      .locator(`.pr-slide[data-slide="${slide.id}"]`)
      .screenshot({ path: `${out}/${name}.png` });
  }
  report.slides = geometry.length;

  // ---- A customer logo, and a piece that moves down for it (DG-340) -------------------------
  // The design's own art list decides what a preview shows, so a design opening on cover-e shows it.
  const moving = structuredClone(manifest);
  moving.layouts.cover.artwork = ["cover-e"];
  const movingPage = await browser.newPage();
  await movingPage.setContent(
    previewDocument(moving, {
      icons,
      icon: (ref) => svgs.get(ref) ?? null,
      resolve,
      confidentiality: "Confidential",
      footnote: "Sample footnote",
    }).html,
  );
  const shift = moving.artwork["cover-e"].clearOfCustomerLogo.shift;
  const covers = await movingPage.evaluate(() =>
    [...document.querySelectorAll('.pr-slide[data-layout="cover"]')].map(
      (slide) => {
        const s = slide.getBoundingClientRect();
        const art = slide.querySelector('img[data-artwork="cover-e"]');
        const logo = slide.querySelector('[data-region="customer-logo"] img');
        const fit = getComputedStyle(logo);
        return {
          artTop: art.getBoundingClientRect().top - s.top,
          artBottom: art.getBoundingClientRect().bottom - s.top,
          faded: slide.querySelectorAll("[data-artwork-cover]").length,
          fit: `${fit.objectFit} ${fit.objectPosition}`,
        };
      },
    ),
  );
  assert.ok(covers.length >= 2, "the cover on each of its surfaces");
  for (const cover of covers) {
    assert.equal(cover.artTop, shift, "cover-e moved down by what it says");
    assert.equal(cover.artBottom, H + shift, "with its height unchanged");
    assert.equal(cover.faded, 0, "cover-e moves instead of fading");
    assert.equal(cover.fit, "contain 100% 50%", "the logo shows whole");
  }
  await movingPage.close();
  report.screenshots = (await readdir(out)).filter((f) =>
    f.endsWith(".png"),
  ).length;
  assert.equal(
    report.screenshots,
    preview.slides.length,
    "one screenshot per slide",
  );
} finally {
  await browser.close();
}
await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
console.log(
  `presentation-preview-browser: ok (${report.screenshots} screenshots in ${fileURLToPath(new URL(out, `file://${process.cwd()}/`))})`,
);
