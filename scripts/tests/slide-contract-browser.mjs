// DG-340: the corporate story design's slides against its contract, in a real browser, on the
// harness tests/slide-contract/ served by a throwaway Vite server (port 5491 + the local testPortOffset,
// ATLAS_SLIDE_CONTRACT_PORT; never a dev server's port). No Docker, no Atlas server, nothing written to
// workspace/ or catalog/. Every layout, surface and artwork variant is drawn twice: by the slide
// engine, and by the Design area's canvas in the app's light and dark schemes.
//
// - Canvas and slide agree: every picture's box, flip, width and fade, every fixed zone's box and
//   colour and the logo's file; and with the text hidden, the same pixels.
// - Widths: a piece that stores a width shows it, on the slide and the canvas; the agenda's band
//   measures 448 of 1920 on pixels; each panel stays inside its box and fills it.
// - Art clear of the footers: section, appendix, end and every piece asking for it show only their
//   ground from the footer band down, with the fixed zones hidden. Their titles keep 3:1 over the
//   art under them, the kicker too, and every section art offered leaves the kicker's lines alone.
//   Divider-d's fade leaves no ghost of its bar above the band. The same holds in the PDF, because Chromium's PDF output keeps what a screen shows only for some
//   CSS (it drops `mask-image`): the PDF is rasterised with macOS `sips`, and on another platform
//   this one part says it did not run.
// - Logo and footers: measured on pixels, against what is really under them, on every surface.
//   What falls short of the bar is named in `KNOWN_SHORT` (the theme's colour values, the owner's
//   call), so a new shortfall fails and one that went away fails too.
// - The emphasis word: its pixels against its ground, 3:1 on every surface (large text).
// - The large logo on cover and end, measured as ink on slide and canvas: its size is the contract's
//   section 5, its place Atlas's, so the ink stands on the title's left edge. The footers on those
//   layouts start on that edge too.
// - Cover, section and end leave out the contrail because their art runs the top edge; the appendix
//   keeps it because its art stays clear; on slide and canvas. That is Atlas's decision until it is
//   confirmed against the master, not a reading of it.
// - A customer logo of any shape, on the slide and in its PDF: whole, undistorted, inside its box,
//   on the box's right edge and centred on its height. Decorative image regions still crop to fill.
// - A piece that moves down for a customer logo clears the box by at least 20 px by moving, with its
//   art whole and its lower ends under the footer fade; without a logo the slide draws every cover's
//   art in place.
// - A fade with its own end leaves no art from that y down, with or without a logo, on the slide and
//   in its PDF.
// - A customer logo's box holds only a flat ground on every cover offered, on the slide and in its
//   PDF, while a cover with no logo keeps its art whole.
// - Small text weighs the same on slide and canvas: the real slide stage takes the app's font
//   smoothing, so the harness's slide does too, and the footers' ink agrees.
// - The end's call to action takes the title's role and weight; quote and kicker lead at 1.25; a
//   paragraph's step into a list is at least the list's own.
// - A stored design at 1.1.2 keeps its art, widths and key phrase on the slide and the canvas, and
//   its footers on accent fills take the surface's ink.
// - Document designs: Whitepaper's chapter art keeps its green at every width, and a cover's logo
//   lines up with the text under it.
// - ATLAS_SLIDE_CONTRACT_ONLY=<text> runs only the layouts whose key contains it, with `document`
//   only the document designs, or with `logo-shapes` only the logo shapes.
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";
import { parse } from "yaml";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { starterDesignContent } from "../build-managed.mjs";
import { designSrc } from "../../server/managed/design-files.mjs";
import { buildPreview } from "../../server/managed/story-preview.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import {
  footerBandTop,
  regionLook,
  surfaceRoles,
} from "../../server/managed/story-look.mjs";
import { testFixturePath } from "./helpers/dialect-fixtures.mjs";
import { testPort, localSettings } from "../../server/local-settings.mjs";
const DEV_SERVER_PORTS = (({
  devPort,
  localModePort,
  previewPort,
  serverPort,
}) => [devPort, localModePort, previewPort, serverPort])(localSettings());
// The frozen 1.1.2 text is the organization's own design: the active pack's checks hold it.
const { CORPORATE_1_1_2 } = await import(
  pathToFileURL(
    testFixturePath("tests/fixtures/presentation-contract/corporate-1.1.2.mjs"),
  ).href
);
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
/** The pack's corporate story design (its starters folder); the scenario needs a pack that ships it. */
const CORPORATE_TEMPLATE = `${ORGANIZATION_PACK.files["starters.folder"]}/templates/corporate.story-template.yaml`;

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_SLIDE_CONTRACT_PORT ?? testPort(5491));
if (DEV_SERVER_PORTS.includes(port))
  throw new Error(
    "That port belongs to a dev server (the pack's local settings); choose another.",
  );
const only = process.env.ATLAS_SLIDE_CONTRACT_ONLY ?? null;
const origin = `http://127.0.0.1:${port}`;

const shipped = await starterDesignContent(root);
const themeText = shipped.get("designs/themes/corporate.yaml");
const storyText = await readFile(CORPORATE_TEMPLATE, "utf8");
const manifestNow = parse(storyText);

/**
 * What the theme's values leave short of the bar, for the owner to rule on (DG-340's log): no role
 * on that surface does better without changing a value. `surface zone` to the contrast it has.
 */
const KNOWN_SHORT = Object.freeze({
  // Muted (#A9B3B6) on white, the 2.1:1 the item's log records for `slide.footer`.
  "light footnote": 2.14,
  "light confidentiality": 2.14,
  "light page-number": 2.14,
  // White on the theme's green: the best any ink has on that fill.
  "accent footnote": 3.76,
  "accent confidentiality": 3.76,
  "accent page-number": 3.76,
});

/**
 * The large logo: size from RS-18's contract, section 5, x moved from its 51 and 78 so the ink
 * stands on the title's left edge (the item's log records the deviation). `ink` is where the logo's
 * own picture, with the margins its file keeps, shows in that box.
 */
const LARGE_LOGO = Object.freeze({
  cover: { x: 36, y: 45, w: 274, h: 152, ink: { x: 72, y: 78, w: 202, h: 86 } },
  end: {
    x: 64,
    y: 173,
    w: 524,
    h: 291,
    ink: { x: 133, y: 237, w: 386, h: 163 },
  },
});

/** The region whose left edge the logo and footers of a large-logo layout stand on. */
const LEFT_EDGE = Object.freeze({ cover: "title", end: "cta" });

/**
 * Cover, section and end leave out the contrail because their art runs the top edge; the appendix
 * keeps it because its art stays clear. Atlas's decision until it is confirmed against the master.
 */
const NO_CONTRAIL = new Set(["cover", "section", "end"]);

// ── Pixels ────────────────────────────────────────────────────────────────────────────────────

/** A Chromium screenshot (8-bit, not interlaced) as `{ width, height, at(x, y) }`. */
function decode(png) {
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const parts = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = { 2: 3, 6: 4 }[body[9]];
      assert.ok(body[8] === 8 && channels && body[12] === 0, "a plain PNG");
    } else if (type === "IDAT") parts.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? out[(y - 1) * stride + x - channels] : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = (raw[from + x] + predicted) & 255;
    }
  }
  return {
    width,
    height,
    at: (x, y) => {
      const start = y * stride + x * channels;
      return [out[start], out[start + 1], out[start + 2]];
    },
  };
}

const linear = (value) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const rgb = (text) =>
  text
    .match(/[\d.]+/g)
    .slice(0, 3)
    .map(Number);
const close = (a, b, by = 2) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const hex = (c) =>
  `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
const clipOf = (rect, image) => {
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  return {
    x,
    y,
    right: Math.min(image.width, Math.ceil(rect.x + rect.w)),
    bottom: Math.min(image.height, Math.ceil(rect.y + rect.h)),
  };
};

/** The colours a part of `shown` has where it differs from `hidden`, commonest first. */
function inkOf(shown, hidden, rect) {
  const clip = clipOf(rect, shown);
  const counts = new Map();
  let changed = 0;
  for (let y = clip.y; y < clip.bottom; y += 1)
    for (let x = clip.x; x < clip.right; x += 1) {
      const [c, g] = [shown.at(x, y), hidden.at(x, y)];
      if (close(c, g, 8)) continue;
      changed += 1;
      const key = `${c}`;
      const entry = counts.get(key) ?? { colour: c, ground: g, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  return {
    changed,
    colours: [...counts.values()].sort((a, b) => b.count - a.count),
  };
}

/** The smallest box around where `shown` differs from `hidden` inside `rect`; null when nowhere. */
function inkBox(shown, hidden, rect) {
  const clip = clipOf(rect, shown);
  let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
  for (let y = clip.y; y < clip.bottom; y += 1)
    for (let x = clip.x; x < clip.right; x += 1) {
      if (close(shown.at(x, y), hidden.at(x, y), 8)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  return right < 0
    ? null
    : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/** How many pixels of `rect` are more than `by` off `ground`. */
function offGround(image, rect, ground, by) {
  const clip = clipOf(rect, image);
  let count = 0;
  for (let y = clip.y; y < clip.bottom; y += 1)
    for (let x = clip.x; x < clip.right; x += 1)
      if (!close(image.at(x, y), ground, by)) count += 1;
  return count;
}

/** The lowest contrast `colour` has over the pixels of `rect`. */
function worstOver(image, rect, colour) {
  const clip = clipOf(rect, image);
  let worst = Infinity;
  for (let y = clip.y; y < clip.bottom; y += 1)
    for (let x = clip.x; x < clip.right; x += 1)
      worst = Math.min(worst, contrast(colour, image.at(x, y)));
  return worst;
}

// ── Drawings ──────────────────────────────────────────────────────────────────────────────────

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: [
      "tests/slide-contract/index.html",
      "tests/story-player/slide-harness/index.html",
    ],
  },
});
await server.listen();
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
});
const pageErrors = [];
const watch = (page) => {
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });
  return page;
};

/** Every layout's every surface and artwork variant, as a manifest that draws just that. */
function combinations(manifest) {
  const out = [];
  for (const [layoutId, layout] of Object.entries(manifest.layouts))
    for (const surface of layout.surfaces ?? [layout.surface])
      for (const variant of layout.artwork?.length ? layout.artwork : [null]) {
        const key = [layoutId, surface, variant].filter(Boolean).join(" ");
        if (only && !key.includes(only)) continue;
        const one = structuredClone(manifest);
        one.layouts[layoutId].surface = surface;
        if (variant) one.layouts[layoutId].artwork = [variant];
        out.push({ key, layoutId, surface, variant, manifest: one });
      }
  return out;
}

const waitForDrawing = async (page) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    [...document.images].every((image) => image.complete),
  );
};

let fontFaces = null;
async function openCanvas(manifest, layoutId, scheme) {
  const page = watch(await context.newPage());
  await page.addInitScript(
    (value) => {
      window.__slideContract = value;
    },
    { manifest, theme: themeText },
  );
  await page.goto(
    `${origin}/tests/slide-contract/index.html?theme=${scheme}&layout=${layoutId}`,
    { timeout: 180000 },
  );
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForSelector(`[data-canvas="${layoutId}"]`);
  await waitForDrawing(page);
  fontFaces ??= await page.evaluate(() =>
    [...document.styleSheets]
      .flatMap((sheet) =>
        [...sheet.cssRules]
          .filter((rule) => rule instanceof CSSFontFaceRule)
          .map((rule) => rule.cssText),
      )
      .join("\n"),
  );
  return page;
}

/**
 * The font smoothing a slide has where it really lives: inside the player's stage, in its shadow
 * root, under a page with the app's token sheet. The stage writes no rule of its own, so it inherits
 * the body's. This harness's slide page has no such sheet, so it takes the same value by hand.
 */
let smoothing = null;
async function stageSmoothing() {
  if (smoothing) return smoothing;
  const page = await context.newPage();
  await page.goto(`${origin}/tests/story-player/slide-harness/index.html`, {
    timeout: 180000,
  });
  smoothing = await page.waitForFunction(() => {
    for (const host of document.querySelectorAll("#stage *")) {
      const slide = host.shadowRoot?.querySelector(".pr-slide");
      if (slide)
        return getComputedStyle(slide.querySelector("[data-zone]") ?? slide)
          .webkitFontSmoothing;
    }
    return null;
  });
  smoothing = await smoothing.jsonValue();
  const body = await page.evaluate(
    () => getComputedStyle(document.body).webkitFontSmoothing,
  );
  await page.close();
  assert.equal(smoothing, body, "the stage takes the page's smoothing");
  return smoothing;
}

/** The design's art from the test server, and `picture` for an image a story chose. */
const resolverWith = (picture) => (ref) =>
  ref.startsWith("design/")
    ? `${origin}${designSrc(ref.slice("design/".length))}`
    : ref.startsWith("asset:")
      ? picture
      : null;

async function openSlideHtml(manifest, html) {
  const page = watch(await context.newPage());
  const stylesheet = `${fontFaces}\n${presentationStylesheet(manifest)}\nbody { margin: 0; -webkit-font-smoothing: ${await stageSmoothing()}; }`;
  const url = `${origin}/__slide`;
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><head><style>${stylesheet}</style></head><body>${html}</body></html>`,
    }),
  );
  await page.goto(url);
  await waitForDrawing(page);
  return page;
}

async function openSlide(manifest, layoutId, surface, picture = null) {
  const { slides } = buildPreview(manifest, {
    resolve: resolverWith(picture),
    footnote: "Q3 business review",
    confidentiality: "Internal",
  });
  const slide = slides.find(
    (one) => one.layout === layoutId && one.surface === surface,
  );
  assert.ok(slide, `the engine has a preview of ${layoutId} on ${surface}`);
  return openSlideHtml(manifest, slide.html);
}

/** What a drawing shows, in slide pixels: its art, logo and fixed zones. */
const look = (slide) => {
  const frame = slide.getBoundingClientRect();
  const scale = frame.width / 1920;
  // A colour as it paints: the engine writes hex, the app's theme may answer in oklch.
  const paint = document.createElement("canvas").getContext("2d", {
    willReadFrequently: true,
  });
  const painted = (colour) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = colour;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  };
  const rectOf = (rect) => ({
    x: (rect.x - frame.x) / scale,
    y: (rect.y - frame.y) / scale,
    w: rect.width / scale,
    h: rect.height / scale,
  });
  const slugOf = (image) =>
    decodeURIComponent(new URL(image.src).pathname.split("/").pop()).replace(
      /\.[a-z]+$/,
      "",
    );
  // The fade over a piece: the art layer's `::after` on a slide, its own element on the canvas.
  const coverOf = (image) => {
    const layer = image.closest('[data-layer="artwork"]');
    const own = layer?.querySelector("[data-layout-art-cover]");
    const cover = own
      ? getComputedStyle(own)
      : layer && getComputedStyle(layer, "::after");
    if (!cover || (!own && cover.content === "none")) return "none";
    return `${cover.top} ${cover.bottom} ${cover.backgroundImage.startsWith("linear-gradient") ? "gradient" : cover.backgroundImage}`;
  };
  const art = {};
  for (const image of slide.querySelectorAll('img[src*="/icons/design/"]')) {
    if (image.closest('[data-zone="logo"], [data-zone-box="logo"]')) continue;
    const style = getComputedStyle(image);
    art[slugOf(image)] = {
      ...rectOf(image.getBoundingClientRect()),
      transform: style.transform,
      cover: coverOf(image),
    };
  }
  const zones = {};
  for (const name of [
    "logo",
    "contrail",
    "footnote",
    "confidentiality",
    "page-number",
  ]) {
    const zone = slide.querySelector(
      `[data-zone="${name}"], [data-zone-box="${name}"]`,
    );
    if (!zone) continue;
    const entry = { box: rectOf(zone.getBoundingClientRect()) };
    const image = zone.querySelector("img");
    if (image) {
      entry.logo = slugOf(image);
      entry.image = rectOf(image.getBoundingClientRect());
    } else {
      const walker = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT);
      let text = walker.nextNode();
      while (text && !text.textContent.trim()) text = walker.nextNode();
      if (text) {
        const range = document.createRange();
        range.selectNodeContents(text);
        entry.colour = painted(getComputedStyle(text.parentElement).color);
        entry.text = rectOf(range.getBoundingClientRect());
      }
    }
    zones[name] = entry;
  }
  const lines = (node) => {
    if (!node) return null;
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()]
      .filter((rect) => rect.width > 0)
      .map(rectOf);
  };
  // The line the layout leads with: the end slide's is its call to action.
  const title = slide.querySelector(
    '[data-region="title"], [data-region="cta"]',
  );
  const phrase = slide.querySelector('[data-mark="key-phrase"]');
  const kicker = slide.querySelector('[data-region="kicker"]');
  // A region's type as it computes: on the slide its region, on the canvas its sample text.
  const typeOf = (name) => {
    const node = slide.querySelector(
      `[data-region="${name}"], [data-zone-text="${name}"]`,
    );
    if (!node) return null;
    const style = getComputedStyle(node);
    return {
      colour: painted(style.color),
      weight: Number(style.fontWeight),
      leading: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
    };
  };
  return {
    art,
    zones,
    ground: painted(
      [slide, ...slide.children]
        .map((node) => getComputedStyle(node).backgroundColor)
        .find((colour) => colour !== "rgba(0, 0, 0, 0)"),
    ),
    title: lines(title),
    titleColour: title ? painted(getComputedStyle(title).color) : null,
    phrase: lines(phrase),
    kicker: lines(kicker),
    kickerColour: kicker ? painted(getComputedStyle(kicker).color) : null,
    type: Object.fromEntries(
      ["cta", "quote", "kicker"].map((name) => [name, typeOf(name)]),
    ),
  };
};

/** The tops of a paragraph's last line and of the first two list items after it, or null. */
const listSteps = (slide) => {
  const list = slide.querySelector("p + ul, p + ol");
  const items = list ? [...list.children] : [];
  if (items.length < 2) return null;
  const linesOf = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter((rect) => rect.width > 0);
  };
  const last = (node) => linesOf(node).at(-1).top;
  const first = (node) => linesOf(node)[0].top;
  return {
    into: first(items[0]) - last(list.previousElementSibling),
    within: first(items[1]) - last(items[0]),
  };
};

/** What a layout's logo shows: the ink box of its logo zone, every other fixed zone hidden. */
async function logoInkBox(page, selector, box) {
  const shown = await shotWith(
    page,
    selector,
    hide(
      "[data-zone]:not([data-zone='logo']), [data-zone-box]:not([data-zone-box='logo'])",
    ),
  );
  const under = await shotWith(
    page,
    selector,
    hide("[data-zone], [data-zone-box]"),
  );
  return inkBox(shown, under, box);
}

const SLIDE = ".pr-slide";
const canvasOf = (layoutId) => `[data-canvas="${layoutId}"]`;
// A slide with no customer logo draws no cover (the unit test holds that), so hiding the sample
// logo's cover too is the slide as a story without one shows it.
const ALL_PARTS =
  "[data-zone], [data-zone-box], [data-region], [data-artwork-cover]";
const ALL_BUT_COVER = "[data-zone], [data-zone-box], [data-region]";
// The same for a piece that moves down for a logo: the sample logo's move undone. A check in the
// customer logo block below holds this against a slide really drawn without one.
const NO_LOGO_ART =
  "[data-clear-of-logo] img[data-artwork] { top: 0 !important; }";

/** A screenshot with `css` on the page for just that long. */
async function shotWith(page, selector, css) {
  const tag = css ? await page.addStyleTag({ content: css }) : null;
  const buffer = await page.locator(selector).screenshot();
  if (tag) await tag.evaluate((node) => node.remove());
  return decode(buffer);
}
const hide = (selector) => `${selector} { visibility: hidden !important; }`;
const ART_ALONE = `${hide(ALL_PARTS)} ${NO_LOGO_ART}`;

/** A slide's PDF with `css` applied, rasterised. */
const pdfFolder = mkdtempSync(join(tmpdir(), "slide-contract-"));
async function pdfPicture(page, css, key) {
  const tag = await page.addStyleTag({ content: css });
  const pdf = join(pdfFolder, `${key.replace(/[^a-z0-9-]/gi, "_")}.pdf`);
  await page.pdf({
    path: pdf,
    width: "1920px",
    height: "1080px",
    printBackground: true,
    pageRanges: "1",
  });
  await tag.evaluate((node) => node.remove());
  const png = `${pdf}.png`;
  execFileSync("sips", ["-s", "format", "png", pdf, "--out", png], {
    stdio: "ignore",
  });
  return decode(await readFile(png));
}

/** How many pixels of a slide's footer band, in its PDF with `css` applied, are not its ground. */
async function artInPdfBand(page, css, key, top) {
  const image = await pdfPicture(page, css, key);
  // One row below the band's edge: the file's own scale puts its edge inside a pixel.
  const from = Math.ceil((top / 1080) * image.height) + 1;
  // PDF colours pass through colour management, so the ground is what the band mostly shows.
  const counts = new Map();
  for (let y = from; y < image.height; y += 1)
    for (let x = 0; x < image.width; x += 1) {
      const at = image.at(x, y).join();
      counts.set(at, (counts.get(at) ?? 0) + 1);
    }
  const most = Math.max(...counts.values());
  const ground = [...counts]
    .find(([, n]) => n === most)[0]
    .split(",")
    .map(Number);
  let touched = 0;
  for (let y = from; y < image.height; y += 1)
    for (let x = 0; x < image.width; x += 1)
      if (!close(image.at(x, y), ground, 2)) touched += 1;
  return touched;
}

/** How many pixels of `rect` differ from the colour it mostly shows: 0 on a flat ground. */
function offFlat(image, rect, by) {
  const clip = clipOf(rect, image);
  const counts = new Map();
  for (let y = clip.y; y < clip.bottom; y += 1)
    for (let x = clip.x; x < clip.right; x += 1) {
      const at = image.at(x, y).join();
      counts.set(at, (counts.get(at) ?? 0) + 1);
    }
  const most = Math.max(...counts.values());
  const flat = [...counts]
    .find(([, n]) => n === most)[0]
    .split(",")
    .map(Number);
  return offGround(image, rect, flat, by);
}

/** How much a part of `shown` differs from `hidden`, summed over its pixels and channels. */
function inkWeight(shown, hidden, rect) {
  const clip = clipOf(rect, shown);
  let weight = 0;
  for (let y = clip.y; y < clip.bottom; y += 1)
    for (let x = clip.x; x < clip.right; x += 1) {
      const [c, g] = [shown.at(x, y), hidden.at(x, y)];
      weight += c.reduce((sum, v, i) => sum + Math.abs(v - g[i]), 0);
    }
  return weight;
}

/** The left edge of what the parts in `show` draw, every other part hidden. */
async function inkLeft(page, selector, show, box) {
  const shown = await shotWith(
    page,
    selector,
    `${ALL_BUT_COVER} { visibility: hidden !important; } ${show} { visibility: visible !important; }`,
  );
  const under = await shotWith(page, selector, hide(ALL_BUT_COVER));
  return inkBox(shown, under, box)?.x ?? null;
}

const failures = new Map();
const fail = (check, line) => {
  if (!failures.has(check)) failures.set(check, []);
  failures.get(check).push(line);
};

/** Canvas against slide, for one combination and one scheme. */
function compareLooks(key, want, got) {
  const near = (a, b) => Math.abs(a - b) <= 2;
  const check = "canvas and slide agree";
  if (want.ground !== got.ground)
    fail(check, `${key}: ground ${want.ground}, canvas ${got.ground}`);
  const names = (art) => Object.keys(art).sort().join();
  if (names(want.art) !== names(got.art))
    fail(
      check,
      `${key}: pictures ${Object.keys(want.art)}, canvas ${Object.keys(got.art)}`,
    );
  for (const [slug, piece] of Object.entries(want.art)) {
    const other = got.art[slug];
    if (!other) continue;
    for (const edge of ["x", "y", "w", "h"])
      if (!near(piece[edge], other[edge]))
        fail(
          check,
          `${key}: ${slug} ${edge}: slide ${piece[edge]}, canvas ${other[edge]}`,
        );
    for (const part of ["transform", "cover"])
      if (piece[part] !== other[part])
        fail(
          check,
          `${key}: ${slug} ${part}: slide ${piece[part]}, canvas ${other[part]}`,
        );
  }
  for (const [name, zone] of Object.entries(want.zones)) {
    const other = got.zones[name];
    if (!other) {
      fail(check, `${key}: the canvas draws no ${name}`);
      continue;
    }
    for (const edge of ["x", "y", "w", "h"])
      if (!near(zone.box[edge], other.box[edge]))
        fail(
          check,
          `${key}: ${name} ${edge}: slide ${zone.box[edge]}, canvas ${other.box[edge]}`,
        );
    if (zone.logo !== other.logo)
      fail(check, `${key}: logo: slide ${zone.logo}, canvas ${other.logo}`);
    if (zone.colour && other.colour && zone.colour !== other.colour)
      fail(
        check,
        `${key}: ${name} colour: slide ${zone.colour}, canvas ${other.colour}`,
      );
  }
}

// ── Every layout, surface and variant ─────────────────────────────────────────────────────────

const bandTop = footerBandTop(manifestNow);
let pdfNotMeasured = false;
const measured = {
  phrase: [],
  logo: [],
  logoBox: [],
  footer: [],
  footerWeight: [],
  leftEdge: [],
  customerBox: [],
  moved: [],
  shapes: [],
  title: [],
  kicker: [],
  steps: [],
};
const shortFound = new Map();
const logoInk = [];
const CLEAR_LAYOUTS = new Set(["section", "appendix", "end"]);
// A logo may fill its box's height, so moved art stays this far under the box.
const LOGO_CLEARANCE = 20;
const documentsOnly = only === "document";
const logoShapesOnly = only === "logo-shapes";
const combos = documentsOnly || logoShapesOnly ? [] : combinations(manifestNow);
assert.ok(
  documentsOnly || logoShapesOnly || combos.length,
  "there is something to draw",
);

for (const combo of combos) {
  const { key, layoutId, surface, variant, manifest } = combo;
  const canvases = {};
  for (const scheme of ["light", "dark"])
    canvases[scheme] = await openCanvas(manifest, layoutId, scheme);
  const slide = await openSlide(manifest, layoutId, surface);
  // What the canvas draws is the art with no logo on it.
  const wholeArt = await slide.addStyleTag({ content: NO_LOGO_ART });
  const want = await slide.locator(SLIDE).evaluate(look);
  await wholeArt.evaluate((node) => node.remove());

  const looks = {};
  for (const [scheme, canvas] of Object.entries(canvases)) {
    looks[scheme] = await canvas.locator(canvasOf(layoutId)).evaluate(look);
    compareLooks(`${key} (${scheme})`, want, looks[scheme]);
  }

  // With every part hidden, ground and art alone: the same pixels on the slide and the canvas.
  const bare = await shotWith(slide, SLIDE, ART_ALONE);
  const bareCanvas = await shotWith(
    canvases.light,
    canvasOf(layoutId),
    hide(ALL_PARTS),
  );
  if (bare.width !== bareCanvas.width || bare.height !== bareCanvas.height)
    fail(
      "canvas and slide agree",
      `${key}: slide ${bare.width}x${bare.height}, canvas ${bareCanvas.width}x${bareCanvas.height}`,
    );
  else {
    let different = 0;
    for (let y = 0; y < bare.height; y += 1)
      for (let x = 0; x < bare.width; x += 1)
        if (!close(bare.at(x, y), bareCanvas.at(x, y), 8)) different += 1;
    if (different > bare.width * bare.height * 0.001)
      fail(
        "canvas and slide agree",
        `${key}: ${different} pixels of ground and art differ`,
      );
  }

  const piece = variant ? manifest.artwork[variant] : null;
  // Where art must have ended: a number on the piece ends its fade there, above the band.
  const artEnd = Number.isFinite(piece?.clearOfFooter)
    ? piece.clearOfFooter
    : bandTop;
  const slug = piece?.ref.replace(/^design\//, "");
  const ground = rgb(want.ground);

  // Widths.
  if (Number.isFinite(piece?.width)) {
    const box = want.art[slug];
    if (!box || Math.abs(box.w - piece.width) > 0.5)
      fail("widths", `${key}: stores ${piece.width}, draws ${box?.w}`);
    else {
      let left = bare.width;
      let right = -1;
      for (let x = 0; x < bare.width; x += 8)
        for (let y = 0; y < bare.height; y += 8)
          if (!close(bare.at(x, y), ground, 8)) {
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
      if (left < box.x - 8 || right > box.x + box.w + 8)
        fail(
          "widths",
          `${key}: art at ${left}-${right}, outside its box ${box.x}-${box.x + box.w}`,
        );
      if (right - left < box.w * 0.5)
        fail("widths", `${key}: art only ${right - left} wide of ${box.w}`);
    }
  }
  if (variant === "agenda-band") {
    const band = bare.at(10, 540);
    let edge = 0;
    while (edge < bare.width && close(bare.at(edge, 540), band, 2)) edge += 1;
    if (edge !== 448)
      fail("widths", `${key}: the band measures ${edge} of 1920`);
  }

  // The contrail: Atlas's decision (`NO_CONTRAIL`), not a reading of the master.
  for (const [where, drawing] of [
    ["slide", want],
    ...Object.entries(looks).map(([scheme, got]) => [`canvas ${scheme}`, got]),
  ]) {
    const drawn = Boolean(drawing.zones.contrail);
    if (drawn === NO_CONTRAIL.has(layoutId))
      fail(
        "contrail left out where the art runs the top edge",
        `${key}: the ${where} ${drawn ? "draws" : "leaves out"} the contrail`,
      );
  }

  // The large logo of the contract, on pixels, on the slide and the canvas.
  const large = LARGE_LOGO[layoutId];
  if (large) {
    const boxes = {
      slide: want.zones.logo?.box,
      canvas: looks.light.zones.logo?.box,
    };
    const inks = {
      slide: await logoInkBox(slide, SLIDE, large),
      canvas: await logoInkBox(canvases.light, canvasOf(layoutId), large),
    };
    for (const where of ["slide", "canvas"]) {
      const box = boxes[where];
      const ink = inks[where];
      measured.logoBox.push(`${key} ${where} ${JSON.stringify(ink)}`);
      if (
        !box ||
        ["x", "y", "w", "h"].some(
          (edge) => Math.abs(box[edge] - large[edge]) > 0.5,
        )
      )
        fail(
          "large logo",
          `${key}: the ${where} places it at ${JSON.stringify(box)}`,
        );
      if (!ink) fail("large logo", `${key}: the ${where} shows no logo`);
      else if (
        ["x", "y", "w", "h"].some(
          (edge) => Math.abs(ink[edge] - large.ink[edge]) > 2,
        )
      )
        fail(
          "large logo",
          `${key}: its ink on the ${where} is ${JSON.stringify(ink)}`,
        );
    }
    if (
      inks.slide &&
      inks.canvas &&
      ["x", "y", "w", "h"].some(
        (edge) => Math.abs(inks.slide[edge] - inks.canvas[edge]) > 2,
      )
    )
      fail(
        "large logo",
        `${key}: ink on the slide ${JSON.stringify(inks.slide)}, canvas ${JSON.stringify(inks.canvas)}`,
      );
  }

  // The logo, the region and the footers of a large-logo layout share one left edge.
  if (LEFT_EDGE[layoutId]) {
    const region = LEFT_EDGE[layoutId];
    const edge = manifest.layouts[layoutId].regions[region].at.x;
    const band = (top, height) => ({ x: 0, y: top, w: 1920, h: height });
    for (const [where, page, selector, regionPart, zonePart] of [
      [
        "slide",
        slide,
        SLIDE,
        `[data-region="${region}"]`,
        (name) => `[data-zone="${name}"]`,
      ],
      [
        "canvas",
        canvases.light,
        canvasOf(layoutId),
        `[data-zone-box="${region}"]`,
        (name) => `[data-zone-box="${name}"]`,
      ],
    ]) {
      const area = manifest.layouts[layoutId].regions[region].at;
      const logoArea = LARGE_LOGO[layoutId];
      // The region's sample words differ by surface, and a large letter's own side bearing moves its
      // ink, so the region is measured where its text starts: the ink of a word it does not fix
      // would say nothing about the edge.
      const textStart = await page.locator(selector).evaluate((root, part) => {
        const range = document.createRange();
        range.selectNodeContents(root.querySelector(part));
        return (
          range.getBoundingClientRect().left - root.getBoundingClientRect().left
        );
      }, regionPart);
      measured.leftEdge.push(
        `${key} ${where} ${region} ink ${await inkLeft(page, selector, regionPart, band(area.y, area.h))} text ${textStart}`,
      );
      if (Math.abs(textStart - edge) > 1)
        fail(
          "one left edge",
          `${key}: ${region} text on the ${where} starts at ${textStart}, the edge at ${edge}`,
        );
      const inks = {
        logo: await inkLeft(
          page,
          selector,
          zonePart("logo"),
          band(logoArea.y, logoArea.h),
        ),
        footnote: await inkLeft(
          page,
          selector,
          zonePart("footnote"),
          band(1018, 31),
        ),
        confidentiality: await inkLeft(
          page,
          selector,
          zonePart("confidentiality"),
          band(1049, 24),
        ),
      };
      measured.leftEdge.push(`${key} ${where} ${JSON.stringify(inks)}`);
      for (const [name, x] of Object.entries(inks))
        if (x === null || Math.abs(x - edge) > 3)
          fail(
            "one left edge",
            `${key}: ${name} ink on the ${where} at ${x}, the edge at ${edge}`,
          );
    }
  }

  // A customer logo's box: a flat ground on the slide and in its PDF. Without a logo the art stays.
  if (layoutId === "cover") {
    const box = manifest.layouts.cover.regions["customer-logo"].at;
    const withLogo = await shotWith(slide, SLIDE, hide(ALL_BUT_COVER));
    const touched = offFlat(withLogo, box, 12);
    const whole = offFlat(bare, box, 12);
    measured.customerBox.push(`${key} with ${touched} without ${whole}`);
    if (touched)
      fail("customer logo", `${key}: ${touched} pixels of art in its box`);
    if (piece?.clearOfCustomerLogo && !whole)
      fail(
        "customer logo",
        `${key}: no art in the box without a logo, so the fade was not needed`,
      );
    if (
      !piece?.clearOfCustomerLogo &&
      (await slide.locator("[data-artwork-cover]").count())
    )
      fail("customer logo", `${key}: a cover nothing asks for`);

    // Really drawn without a logo: no cover, no move, the same art.
    const noLogo = await openSlideHtml(
      manifest,
      renderSlide(
        { layout: layoutId, surface, artwork: variant, regions: [] },
        manifest,
        { resolve: resolverWith(null) },
      ),
    );
    const without = await shotWith(noLogo, SLIDE, hide(ALL_PARTS));
    await noLogo.close();
    let changed = 0;
    for (let y = 0; y < bare.height; y += 1)
      for (let x = 0; x < bare.width; x += 1)
        if (!close(bare.at(x, y), without.at(x, y), 0)) changed += 1;
    if (changed)
      fail("without a logo", `${key}: ${changed} pixels of art change`);

    // The move: the art whole and lower by what the design says, clear of the box and the footers.
    const shift = piece?.clearOfCustomerLogo?.shift;
    const marked = await slide.locator("[data-clear-of-logo]").count();
    if (Boolean(shift) !== Boolean(marked))
      fail("art moves for a logo", `${key}: marked ${marked}, shift ${shift}`);
    if (shift) {
      const moved = await slide.locator(SLIDE).evaluate(look);
      const [from, to] = [want.art[slug], moved.art[slug]];
      if (
        Math.abs(to.y - from.y - shift) > 0.5 ||
        to.x !== from.x ||
        to.w !== from.w ||
        to.h !== from.h ||
        to.transform !== from.transform
      )
        fail(
          "art moves for a logo",
          `${key}: from ${JSON.stringify(from)} to ${JSON.stringify(to)}`,
        );
      if (await slide.locator("[data-artwork-cover]").count())
        fail("art moves for a logo", `${key}: it moved and faded too`);
      const inkTop = (image) => {
        const flat = image.at(image.width - 1, 0);
        for (let y = 0; y < image.height; y += 1)
          for (let x = 0; x < image.width; x += 1)
            if (!close(image.at(x, y), flat, 12)) return y;
        return null;
      };
      const [wholeTop, movedTop] = [inkTop(bare), inkTop(withLogo)];
      measured.moved.push(
        `${key} ink top ${wholeTop} to ${movedTop}, the box ends at ${box.y + box.h}`,
      );
      if (movedTop < box.y + box.h + LOGO_CLEARANCE)
        fail(
          "art moves for a logo",
          `${key}: ink from ${movedTop}, the box ends at ${box.y + box.h}, less than ${LOGO_CLEARANCE} px above it`,
        );
      if (Math.abs(movedTop - wholeTop - shift) > 2)
        fail(
          "art moves for a logo",
          `${key}: ink top ${wholeTop} to ${movedTop}, not by ${shift}`,
        );
      let underFooters = 0;
      for (let y = artEnd; y < withLogo.height; y += 1)
        for (let x = 0; x < withLogo.width; x += 1)
          if (!close(withLogo.at(x, y), ground, 2)) underFooters += 1;
      if (underFooters)
        fail(
          "art moves for a logo",
          `${key}: ${underFooters} pixels of art in the footer band`,
        );
      const titleColour = rgb(want.titleColour);
      const worst = Math.min(
        ...want.title.map((rect) => worstOver(withLogo, rect, titleColour)),
      );
      if (worst < 3)
        fail(
          "art moves for a logo",
          `${key}: the title at ${worst.toFixed(2)}:1 over the moved art`,
        );
      if (process.platform === "darwin") {
        const inPdf = await artInPdfBand(
          slide,
          hide(ALL_BUT_COVER),
          `${key}-moved`,
          artEnd,
        );
        if (inPdf)
          fail(
            "art moves for a logo",
            `${key}: ${inPdf} pixels of art in its PDF footer band`,
          );
        const pdfMoved = await pdfPicture(
          slide,
          hide(ALL_BUT_COVER),
          `${key}-moved-top`,
        );
        const pdfWhole = await pdfPicture(slide, ART_ALONE, `${key}-whole-top`);
        const pdfScale = pdfMoved.height / 1080;
        const [topWhole, topMoved] = [inkTop(pdfWhole), inkTop(pdfMoved)];
        measured.moved.push(`${key} PDF ink top ${topWhole} to ${topMoved}`);
        if (
          topMoved < (box.y + box.h + LOGO_CLEARANCE) * pdfScale ||
          Math.abs(topMoved - topWhole - shift * pdfScale) > 2
        )
          fail(
            "art moves for a logo",
            `${key}: PDF ink top ${topWhole} to ${topMoved}, at scale ${pdfScale}, box and ${LOGO_CLEARANCE} px clear`,
          );
      }
    }

    if (process.platform === "darwin") {
      const pdf = await pdfPicture(slide, hide(ALL_BUT_COVER), `${key}-logo`);
      const scale = pdf.height / 1080;
      const inPdf = offFlat(
        pdf,
        {
          x: box.x * scale,
          y: box.y * scale,
          w: box.w * scale,
          h: box.h * scale,
        },
        12,
      );
      if (inPdf)
        fail("customer logo", `${key}: ${inPdf} pixels of art in its PDF box`);
    } else pdfNotMeasured = true;
  }

  // Small text weighs the same on the slide and the canvas: the footers' ink, on their own ground.
  {
    const smoothed = async (page, selector) =>
      page
        .locator(selector)
        .evaluate((node) => getComputedStyle(node).webkitFontSmoothing);
    const [slideSmooth, canvasSmooth] = [
      await smoothed(slide, `${SLIDE} [data-zone="footnote"]`),
      await smoothed(
        canvases.light,
        `${canvasOf(layoutId)} [data-zone-box="footnote"]`,
      ),
    ];
    if (slideSmooth !== canvasSmooth || slideSmooth !== smoothing)
      fail(
        "small text weight",
        `${key}: smoothing on the slide ${slideSmooth}, canvas ${canvasSmooth}, stage ${smoothing}`,
      );
    const footers = ["footnote", "confidentiality"];
    const showSlide = await shotWith(
      slide,
      SLIDE,
      hide(
        `[data-zone]:not([data-zone="footnote"], [data-zone="confidentiality"])`,
      ),
    );
    const underSlide = await shotWith(slide, SLIDE, hide("[data-zone]"));
    const showCanvas = await shotWith(
      canvases.light,
      canvasOf(layoutId),
      hide(
        `[data-zone-box]:not([data-zone-box="footnote"], [data-zone-box="confidentiality"])`,
      ),
    );
    const underCanvas = await shotWith(
      canvases.light,
      canvasOf(layoutId),
      hide("[data-zone-box]"),
    );
    let [onSlide, onCanvas] = [0, 0];
    for (const name of footers) {
      const box = want.zones[name]?.box;
      if (!box) continue;
      onSlide += inkWeight(showSlide, underSlide, box);
      onCanvas += inkWeight(showCanvas, underCanvas, box);
    }
    if (onCanvas) {
      const ratio = onSlide / onCanvas;
      measured.footerWeight.push(`${key} ${ratio.toFixed(3)}`);
      if (Math.abs(ratio - 1) > 0.03)
        fail(
          "small text weight",
          `${key}: the footers' ink on the slide is ${ratio.toFixed(3)} of the canvas's`,
        );
    }
  }

  // The kicker over its art, and every art the section offers leaves its lines alone.
  if (want.kicker?.length) {
    const colour = rgb(want.kickerColour);
    const worst = Math.min(
      ...want.kicker.map((rect) => worstOver(bare, rect, colour)),
    );
    measured.kicker.push(`${key} ${worst.toFixed(2)}`);
    if (worst < 3)
      fail("kicker legible", `${key}: ${worst.toFixed(2)}:1 over the art`);
    const touched = want.kicker.reduce(
      (sum, rect) => sum + offGround(bare, rect, ground, 12),
      0,
    );
    if (touched)
      fail(
        "kicker legible",
        `${key}: the art has ${touched} pixels in the kicker's lines`,
      );
  }

  // Two marks the artwork files held. A kink in a divider-e line drew a thorn where its stroke
  // mitred; two of cover-f's bars stopped just short of the bottom edge, so a square of ground
  // showed under them. The first is pixels off the line, the second a bar that changes colour
  // over the last rows.
  if (variant === "divider-e" && surface === "light") {
    const touched = offGround(
      bare,
      { x: 1403, y: 566, w: 5, h: 4 },
      ground,
      12,
    );
    if (touched)
      fail("artwork files", `${key}: ${touched} pixels of a thorn on a line`);
  }
  if (variant === "cover-f") {
    for (const x of [1234, 1264]) {
      if (!close(bare.at(x, 1076), bare.at(x, 1046), 12))
        fail(
          "artwork files",
          `${key}: a bar stops short at x ${x}: ${bare.at(x, 1046)} then ${bare.at(x, 1076)}`,
        );
    }
  }

  // The fade of divider-d and cover-d ends above their bars, so no ghost of a bar shows over the
  // band's edge. cover-e's ends above a strand's last stub in the bottom right corner and a node
  // that the band's own edge would leave half-faded.
  const fadeEndsAt = { "divider-d": 960, "cover-d": 960, "cover-e": 948 }[
    variant
  ];
  if (fadeEndsAt) {
    const touched = offGround(
      bare,
      { x: 0, y: fadeEndsAt, w: bare.width, h: 991 - fadeEndsAt },
      ground,
      12,
    );
    if (touched)
      fail(
        "art clear of footers",
        `${key}: ${touched} pixels from ${fadeEndsAt} to 990`,
      );
  }

  // Art clear of the footers.
  if (CLEAR_LAYOUTS.has(layoutId) || piece?.clearOfFooter) {
    let touched = 0;
    for (let y = artEnd; y < bare.height; y += 1)
      for (let x = 0; x < bare.width; x += 1)
        if (!close(bare.at(x, y), ground, 2)) touched += 1;
    if (touched)
      fail("art clear of footers", `${key}: ${touched} pixels of art`);
    if (process.platform === "darwin") {
      const inPdf = await artInPdfBand(slide, ART_ALONE, key, artEnd);
      if (inPdf)
        fail(
          "art clear of footers",
          `${key}: ${inPdf} pixels of art in its PDF`,
        );
    } else pdfNotMeasured = true;
    if (want.title?.length) {
      const colour = rgb(want.titleColour);
      const worst = Math.min(
        ...want.title.map((rect) => worstOver(bare, rect, colour)),
      );
      measured.title.push(`${key} ${worst.toFixed(2)}`);
      if (worst < 3)
        fail("titles legible", `${key}: ${worst.toFixed(2)}:1 over the art`);
    }
  }

  // Logo, on pixels: its colours against what lies under them.
  const logo = want.zones.logo;
  if (logo?.logo) {
    const shown = await shotWith(
      slide,
      SLIDE,
      hide(`[data-zone]:not([data-zone="logo"])`),
    );
    const under = await shotWith(slide, SLIDE, hide("[data-zone]"));
    const ink = inkOf(shown, under, logo.box);
    if (!ink.changed) fail("logo legible", `${key}: no logo drawn`);
    logoInk.push([key, ink.changed, `${logo.box.w}x${logo.box.h}`]);
    const major = ink.colours.filter(
      (entry) => entry.count >= ink.changed * 0.05,
    );
    for (const { colour, ground: below } of major) {
      const ratio = contrast(colour, below);
      measured.logo.push(
        `${key} ${logo.logo} ${hex(colour)} ${ratio.toFixed(2)}`,
      );
      // The logo's green part on navy is the brand's own inverse logo: 2.77:1, the wordmark
      // beside it carries the name (the item's log).
      const brandMark =
        logo.logo === "slide-logo-inverse" && hex(colour) === "#009845";
      if (ratio < (brandMark ? 2.7 : 3))
        fail(
          "logo legible",
          `${key}: ${logo.logo} ${hex(colour)} is ${ratio.toFixed(2)}:1`,
        );
    }
  }

  // Footers, on pixels: their ink over everything under their text.
  const noText = await shotWith(slide, SLIDE, hide(`[data-zone]`));
  for (const name of ["footnote", "confidentiality", "page-number"]) {
    const zone = want.zones[name];
    if (!zone?.text) continue;
    const ratio = worstOver(noText, zone.text, rgb(zone.colour));
    measured.footer.push(`${key} ${name} ${ratio.toFixed(2)}`);
    if (ratio < 4.5) {
      const label = `${surface} ${name}`;
      const known = KNOWN_SHORT[label];
      shortFound.set(label, ratio);
      if (known === undefined || Math.abs(known - ratio) > 0.05)
        fail("footers legible", `${key}: ${name} is ${ratio.toFixed(2)}:1`);
    }
  }

  // The emphasis word, on pixels.
  if (want.phrase?.length) {
    const shown = await shotWith(slide, SLIDE, "");
    const under = await shotWith(
      slide,
      SLIDE,
      hide('[data-mark="key-phrase"]'),
    );
    for (const rect of want.phrase) {
      const ink = inkOf(shown, under, rect);
      const top = ink.colours[0];
      if (!top) {
        fail("emphasis word", `${key}: no pixels`);
        continue;
      }
      const ratio = contrast(top.colour, top.ground);
      measured.phrase.push(
        `${key} ${hex(top.colour)} on ${hex(top.ground)} ${ratio.toFixed(2)}`,
      );
      if (ratio < 3)
        fail(
          "emphasis word",
          `${key}: ${hex(top.colour)} on ${hex(top.ground)} is ${ratio.toFixed(2)}:1`,
        );
    }
  }

  // Type the critic asked for by name, on the slide and the canvas alike.
  const titleLook = (one) =>
    regionLook(one, "title-content", "title", {
      type: "inline",
      at: { x: 0, y: 0, w: 1, h: 1 },
    });
  for (const [where, drawing] of [
    ["slide", want],
    ["canvas", looks.light],
    ["canvas in the dark scheme", looks.dark],
  ]) {
    if (layoutId === "end") {
      const role = surfaceRoles(manifest, surface).title;
      const colour = [1, 3, 5].map((at) =>
        parseInt(manifest.tokens[role].slice(at, at + 2), 16),
      );
      const cta = drawing.type.cta;
      if (!cta || !close(rgb(cta.colour), colour, 0))
        fail("call to action", `${key}: the ${where} draws ${cta?.colour}`);
      if (cta?.weight !== titleLook(manifest).weight)
        fail("call to action", `${key}: the ${where} weighs ${cta?.weight}`);
    }
    for (const name of ["quote", "kicker"]) {
      const type = drawing.type[name];
      if (type && Math.abs(type.leading - 1.25) > 0.001)
        fail("leading", `${key}: ${name} on the ${where} is ${type.leading}`);
    }
  }

  // A paragraph's step into its list.
  const steps = await slide.locator(SLIDE).evaluate(listSteps);
  if (layoutId === "title-content" && !steps)
    fail("paragraph and list", `${key}: no paragraph before a list to measure`);
  if (steps) {
    measured.steps.push(`${key} ${steps.into} then ${steps.within}`);
    if (steps.into < steps.within)
      fail(
        "paragraph and list",
        `${key}: ${steps.into} into the list, ${steps.within} within it`,
      );
  }

  await slide.close();
  for (const canvas of Object.values(canvases)) await canvas.close();
}

if (!only)
  for (const [label, ratio] of Object.entries(KNOWN_SHORT))
    if (!shortFound.has(label))
      fail(
        "footers legible",
        `${label} was ${ratio}:1 and is no longer short: take it off KNOWN_SHORT`,
      );
if (process.env.ATLAS_SLIDE_CONTRACT_MEASURES)
  console.log(
    JSON.stringify({ stageSmoothing: smoothing, ...measured }, null, 1),
  );

// ── A customer logo of any shape ───────────────────────────────────────────────────────────────
// Through the markup a story draws, on a ground with art under it and one with a moved piece. Its
// corners are red so a crop shows: the box's own alignment is the contract's, its right edge and
// the middle of its height.
if (!only || logoShapesOnly) {
  // The canvas brings the fonts, on a run that drew no other slide.
  if (!fontFaces)
    await (await openCanvas(manifestNow, "cover", "light")).close();
  const SHAPES = [
    ["very wide", 800, 100],
    ["3.5:1", 700, 200],
    ["square", 200, 200],
    ["tall", 100, 200],
  ];
  const logoOf = (w, h) => {
    const c = Math.min(w, h) / 4;
    const corners = [
      [0, 0],
      [w - c, 0],
      [0, h - c],
      [w - c, h - c],
    ]
      .map(
        ([x, y]) =>
          `<rect x="${x}" y="${y}" width="${c}" height="${c}" fill="#e01414"/>`,
      )
      .join("");
    return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#1428c8"/>${corners}</svg>`)}`;
  };
  const isRed = ([r, , b]) => r > b * 1.5;
  const box = manifestNow.layouts.cover.regions["customer-logo"].at;
  const whole = { x: 0, y: 0, w: 1920, h: 1080 };
  /** Where the logo draws in `shown` against `hidden`, held to the fit of its shape in the box. */
  const holdShape = (where, shown, hidden, w, h, tolerance) => {
    const scale = shown.height / 1080;
    const ink = inkBox(shown, hidden, {
      x: 0,
      y: 0,
      w: whole.w * scale,
      h: whole.h * scale,
    });
    if (!ink) {
      fail("logo shapes", `${where}: no logo drawn`);
      return;
    }
    const fit = Math.min(box.w / w, box.h / h) * scale;
    const [right, middle] = [
      (box.x + box.w) * scale,
      (box.y + box.h / 2) * scale,
    ];
    measured.shapes.push(
      `${where} ${ink.w}x${ink.h} right ${ink.x + ink.w} middle ${ink.y + ink.h / 2}`,
    );
    const near = (a, b) => Math.abs(a - b) <= tolerance;
    if (!near(ink.w, w * fit) || !near(ink.h, h * fit))
      fail(
        "logo shapes",
        `${where}: draws ${ink.w}x${ink.h}, its shape at this size is ${w * fit}x${h * fit}`,
      );
    if (!near(ink.x + ink.w, right))
      fail(
        "logo shapes",
        `${where}: right edge ${ink.x + ink.w}, the box's ${right}`,
      );
    if (!near(ink.y + ink.h / 2, middle))
      fail(
        "logo shapes",
        `${where}: middle ${ink.y + ink.h / 2}, the box's ${middle}`,
      );
    const inset = Math.max(1, Math.round(2 * scale));
    for (const [x, y] of [
      [ink.x + inset, ink.y + inset],
      [ink.x + ink.w - 1 - inset, ink.y + inset],
      [ink.x + inset, ink.y + ink.h - 1 - inset],
      [ink.x + ink.w - 1 - inset, ink.y + ink.h - 1 - inset],
    ])
      if (!isRed(shown.at(x, y)))
        fail("logo shapes", `${where}: a corner is cut off at ${x},${y}`);
  };
  for (const [surface, variant] of [
    ["light", "cover-a"],
    ["dark", "cover-e"],
  ]) {
    const one = structuredClone(manifestNow);
    one.layouts.cover.surface = surface;
    one.layouts.cover.artwork = [variant];
    for (const [name, w, h] of SHAPES) {
      const slide = await openSlide(one, "cover", surface, logoOf(w, h));
      const where = `${surface} ${variant} ${name}`;
      const gone = hide('[data-region="customer-logo"]');
      holdShape(
        where,
        await shotWith(slide, SLIDE),
        await shotWith(slide, SLIDE, gone),
        w,
        h,
        1.5,
      );
      if (process.platform === "darwin")
        holdShape(
          `${where} PDF`,
          await pdfPicture(slide, "body {}", `${where} shown`),
          await pdfPicture(slide, gone, `${where} hidden`),
          w,
          h,
          2,
        );
      else pdfNotMeasured = true;
      await slide.close();
    }
  }
  // Which fit each image region takes, in every layout that has one.
  const fits = [];
  for (const [layoutId, layout] of Object.entries(manifestNow.layouts)) {
    const regions = Object.entries(layout.regions ?? {}).filter(
      ([, region]) => region.type === "image",
    );
    if (!regions.length) continue;
    const surface = (layout.surfaces ?? [layout.surface])[0];
    const slide = await openSlide(
      manifestNow,
      layoutId,
      surface,
      logoOf(700, 200),
    );
    for (const [name] of regions) {
      const fit = await slide
        .locator(`[data-region="${name}"] img`)
        .evaluate((image) => {
          const style = getComputedStyle(image);
          return `${style.objectFit} ${style.objectPosition}`;
        });
      fits.push(`${layoutId} ${name} ${fit}`);
      const wanted = name.endsWith("logo") ? "contain 100% 50%" : "cover";
      if (!fit.startsWith(wanted))
        fail("logo shapes", `${layoutId} ${name}: ${fit}, not ${wanted}`);
    }
    await slide.close();
  }
  if (!fits.some((one) => one.includes(" contain ")))
    fail("logo shapes", "no region took the logo's fit");
  if (!fits.some((one) => one.includes(" cover ")))
    fail("logo shapes", "no decorative region was measured");
  if (process.env.ATLAS_SLIDE_CONTRACT_MEASURES) {
    console.log(`logo shapes: ${measured.shapes.join("; ")}`);
    console.log(`image regions: ${fits.join("; ")}`);
  }
}

// ── A stored design at 1.1.2 ──────────────────────────────────────────────────────────────────

if (!only) {
  const older = parse(CORPORATE_1_1_2);
  for (const [layoutId, layout] of Object.entries(older.layouts)) {
    const surface = layout.surface ?? older.defaultSurface;
    const canvas = await openCanvas(older, layoutId, "light");
    const slide = await openSlide(older, layoutId, surface);
    const want = await slide.locator(SLIDE).evaluate(look);
    compareLooks(
      `1.1.2 ${layoutId}`,
      want,
      await canvas.locator(canvasOf(layoutId)).evaluate(look),
    );
    for (const [slug, piece] of Object.entries(want.art)) {
      if (piece.cover !== "none")
        fail("1.1.2 keeps its art", `${layoutId}: ${slug} gained a fade`);
      const stored = Object.values(older.artwork).find(
        (entry) => entry.ref === `design/${slug}`,
      );
      if (stored?.anchor !== "full" && slug.endsWith("-c") && piece.w !== 300)
        fail("1.1.2 keeps its art", `${layoutId}: ${slug} is ${piece.w} wide`);
    }
    // The one thing a stored design does gain: footers on an accent fill take the surface's ink.
    if (surface === "accent")
      for (const name of ["footnote", "confidentiality", "page-number"]) {
        const colour = want.zones[name]?.colour;
        if (colour && colour !== "rgb(255, 255, 255)")
          fail(
            "1.1.2 footers on accent fills take surface ink",
            `${layoutId}: ${name} is ${colour}`,
          );
      }
    await slide.close();
    await canvas.close();
  }
}

// ── Document designs ──────────────────────────────────────────────────────────────────────────

async function openDocument(design, page, width, scale) {
  const scaled = await browser.newContext({
    viewport: { width: 900, height: 1000 },
    deviceScaleFactor: scale,
  });
  const tab = watch(await scaled.newPage());
  await tab.addInitScript(
    (value) => {
      window.__slideContract = value;
    },
    { manifest: {}, theme: themeText, document: design },
  );
  await tab.goto(
    `${origin}/tests/slide-contract/index.html?page=${page}&width=${width}`,
    { timeout: 180000 },
  );
  await tab.waitForSelector("html[data-harness=ready]");
  await tab.waitForSelector("[data-document-page]");
  await waitForDrawing(tab);
  return { tab, close: () => scaled.close() };
}

if (!only || documentsOnly) {
  const whitepaper = parse(
    shipped.get("designs/document-designs/whitepaper.yaml"),
  );
  const seen = [];
  // Under 336 px at 1x a stroke is thinner than a device pixel: it can only come out paler.
  const widths = (scale) =>
    [272, 300, 328, 336, 360, 396, 440, 480, 520, 560].filter(
      (width) => width >= 336 / scale,
    );
  for (const scale of [1, 2])
    for (const width of widths(scale)) {
      const { tab, close: done } = await openDocument(
        whitepaper,
        "chapter",
        width,
        scale,
      );
      const image = decode(
        await tab.locator("[data-document-page]").screenshot(),
      );
      const counts = new Map();
      for (let y = 0; y < image.height; y += 1)
        for (let x = 0; x < image.width; x += 1) {
          const colour = image.at(x, y);
          if (close(colour, [255, 255, 255], 12)) continue;
          // Only the art's strokes: greens, not the sample text's neutrals.
          if (colour[1] - colour[0] < 40 || colour[1] - colour[2] < 40)
            continue;
          counts.set(`${colour}`, (counts.get(`${colour}`) ?? 0) + 1);
        }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      const colour = top ? top[0].split(",").map(Number) : null;
      seen.push(`${width}@${scale}x ${colour ? hex(colour) : "none"}`);
      if (!colour || !close(colour, [0, 152, 69], 2))
        fail(
          "chapter art keeps its colour",
          `${width} px at ${scale}x: ${colour ? hex(colour) : "no art"}`,
        );
      await done();
    }
  if (process.env.ATLAS_SLIDE_CONTRACT_MEASURES) console.log(seen.join("\n"));

  for (const [path, text] of shipped) {
    if (!path.startsWith("designs/document-designs/")) continue;
    const { tab, close: done } = await openDocument(
      parse(text),
      "cover",
      440,
      2,
    );
    const info = await tab.locator("[data-document-page]").evaluate((page) => {
      const frame = page.getBoundingClientRect();
      const logo = page.querySelector("[data-document-zone] img[src*='logo']");
      if (!logo) return null;
      const box = logo.getBoundingClientRect();
      const lefts = [
        ...page.querySelectorAll("[data-page-sample='cover'] > span"),
      ].map((line) => {
        const range = document.createRange();
        range.selectNodeContents(line);
        return range.getBoundingClientRect().x - frame.x;
      });
      return {
        logo: {
          x: box.x - frame.x,
          y: box.y - frame.y,
          w: box.width,
          h: box.height,
        },
        text: Math.min(...lefts),
        width: frame.width,
      };
    });
    if (info) {
      const shown = decode(
        await tab.locator("[data-document-page]").screenshot(),
      );
      const hiddenTag = await tab.addStyleTag({
        content:
          "[data-document-page] img[src*='logo'] { visibility: hidden !important; }",
      });
      const under = decode(
        await tab.locator("[data-document-page]").screenshot(),
      );
      await hiddenTag.evaluate((node) => node.remove());
      let ink = Infinity;
      const scaleUp = shown.width / info.width;
      for (let y = 0; y < shown.height; y += 1)
        for (let x = 0; x < shown.width; x += 1)
          if (x < ink && !close(shown.at(x, y), under.at(x, y), 40)) ink = x;
      const logoLeft = ink / scaleUp;
      if (Math.abs(logoLeft - info.text) > info.width * 0.01)
        fail(
          "document logo lines up",
          `${path}: logo ink at ${logoLeft.toFixed(1)}, text at ${info.text.toFixed(1)} of ${info.width}`,
        );
      if (process.env.ATLAS_SLIDE_CONTRACT_MEASURES)
        console.log(
          `${path}: logo ink ${logoLeft.toFixed(1)}, text ${info.text.toFixed(1)}`,
        );
    }
    await done();
  }
}

// A logo part in the surface's own colour shows nothing to measure: the mark's green on the green
// fill leaves only the wordmark. Every surface shows as much of the logo as the fullest one at
// the same size.
for (const size of new Set(logoInk.map(([, , at]) => at))) {
  const same = logoInk.filter(([, , at]) => at === size);
  const fullestLogo = Math.max(0, ...same.map(([, count]) => count));
  for (const [key, count] of same)
    if (count < fullestLogo * 0.8)
      fail(
        "logo legible",
        `${key}: ${count} of ${fullestLogo} logo pixels show`,
      );
}
if (process.env.ATLAS_SLIDE_CONTRACT_MEASURES)
  console.log(`logo pixels: ${logoInk.map((one) => one.join(" ")).join("; ")}`);

if (pageErrors.length)
  fail("no page errors", [...new Set(pageErrors)].slice(0, 5).join(" | "));

await browser.close();
await server.close();

for (const name of [
  "canvas and slide agree",
  "widths",
  "art clear of footers",
  "titles legible",
  "kicker legible",
  "artwork files",
  "contrail left out where the art runs the top edge",
  "large logo",
  "one left edge",
  "customer logo",
  "without a logo",
  "art moves for a logo",
  "logo shapes",
  "small text weight",
  "logo legible",
  "footers legible",
  "emphasis word",
  "call to action",
  "leading",
  "paragraph and list",
  "1.1.2 keeps its art",
  "1.1.2 footers on accent fills take surface ink",
  "chapter art keeps its colour",
  "document logo lines up",
  "no page errors",
]) {
  const lines = failures.get(name) ?? [];
  console.log(`${lines.length ? "not ok" : "ok"} - ${name} (${lines.length})`);
  for (const line of lines.slice(0, 40)) console.log(`  ${line}`);
}
console.log(`${combos.length} drawings`);
if (pdfNotMeasured)
  console.log("The PDF was not measured: this platform has no sips.");
process.exit(failures.size ? 1 : 0);
