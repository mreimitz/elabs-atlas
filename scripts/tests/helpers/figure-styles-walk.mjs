/**
 * DG-476 milestones 1 to 3: the hosted browser proof of figure styles on screen and in print. One
 * figure model (the line fixture `line-crate`) is saved five times through hosted MCP, as the
 * signed-in person with a personal key made for this step and revoked after it: without a
 * `display` (line) and with `display.style` accent, dots, pencil and walls. On the canvas:
 *
 * 1. each file draws live, in its style (the engine's name for it on the plate); the page loads
 *    the style's own file and no other, and a line or accent figure loads none;
 * 2. in light and dark, each with the theme's accent and a second accent (a page stylesheet that
 *    sets `--accent` on the still, as a theme does): the figure is drawn (its picture is not
 *    blank) and drawn in that accent; the accent stands from the page at 3:1 at least, and the
 *    hero's side tone is a step apart from the accent, in both themes and both accents (measured
 *    on the rendered page and the still's computed tokens);
 * 3. line and accent: the live figure and its still agree (the silhouettes, compared on rendered
 *    pixels); the accent still draws the hero filled (more accent than the line still);
 * 4. under reduced motion, two pictures a second apart are byte for byte the same;
 * 5. print: a dots, pencil or walls figure swaps its drawing for a frame drawn at 300 dpi of its
 *    size on beforeprint (the frame shown under print media, the still and the engine's canvas
 *    not); the frame is not blank and agrees with the screen (silhouettes); afterprint takes it
 *    away. A line or accent figure prints its still, with no frame.
 *
 * 6. slice 2 (lead calls 2026-12-19): a document embeds the dots, pencil and walls files. Its
 *    reading view shows each in its style: the engine's frame drawn into the embed's picture,
 *    one picture at a time: at most two WebGL contexts on the page at once (the engine's stage
 *    and its export renderer, counted by an init script), at most two made per picture and none
 *    left once drawn, and nothing drawn again on scroll; no note on screen. The PDF's pages hold the
 *    frames at paper density (300/96 against the screen's), with no note. With WebGL turned
 *    off, the pictures are the line stills, with no note on screen; on the PDF's pages each
 *    figure has the quiet note naming its style.
 * 7. slice 3 (lead decision 2026-12-19, option A): the offline page. The dots file published as
 *    Interactive HTML and opened offline with WebGL off shows the frame drawn at publish time over
 *    its still, 3.13 times the figure's size, with no note and no network request. The line and
 *    accent files add nothing (no frames element, no frame, no note). Published from a page with
 *    WebGL off, the dots frame cannot be drawn: the author's message names the count and the
 *    reason, and the offline page shows the quiet note naming the style. (The 20 MB page budget
 *    is proven by `scripts/tests/offline-figure-frames.test.mjs`: one figure per figure file
 *    cannot reach it here.)
 * 8. slice 5 (the proof, with `--render`): the render service draws a story whose illustration
 *    scene shows the dots file. Its PDF holds the engine's frame as a picture at paper density
 *    (at least 1400 px wide, the plate's 5:4); the same story with the line file holds no such
 *    picture. The scene's thumbnail (the image export) differs from the line story's. Without a
 *    render service the step says it skipped this part, in its output and `report.skipped`.
 *
 * Pixels are read in a page of the step's own (a canvas over the PNG), as `painted-frames.mjs`
 * does. The thresholds are recorded with each value in `report.measurements`.
 *
 * Called from managed-e2e-browser.mjs with the walk's own helpers in `deps`.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";
import { expect } from "@playwright/test";
import { parse as parseYaml } from "yaml";

const FIXTURE = new URL(
  "../../../src/illustration/figure/models/line-crate.figure.yaml",
  import.meta.url,
);
const VIEWPORT = { width: 1440, height: 900 };
/** The figure node's host element; `data-live` is the runtime's state on it. */
const HOST = '[data-slot="illustration-figure"]';
/** The style ids, the engine's name for each on the plate, and the file each loads. */
const STYLES = [
  { id: "line", engine: "lineart", file: null },
  // the solid accent hero is Atlas's own style object (`SOLID_ACCENT_STYLE` in the adapter), which
  // the engine names "custom"
  { id: "accent", engine: "custom", file: null },
  { id: "dots", engine: "dots", file: /(?:vendor\/|assets\/)linejig-pro[.-]/ },
  { id: "pencil", engine: "pencil", file: /(?:styles\/|assets\/)pencil[.-]/ },
  { id: "walls", engine: "readout", file: /(?:styles\/|assets\/)readout[.-]/ },
];
const STYLE_FILES = STYLES.filter((s) => s.file);
/** A second accent, set the way a theme sets one: `--accent` on the still. */
const SECOND_ACCENT = "#c026d3";
/** Share of the figure's pixels near the accent below which the accent counts as absent. */
const ACCENT_FLOOR = 0.001;
/** Silhouette agreement (intersection over union) the live figure keeps with its still or print. */
const SILHOUETTE_FLOOR = 0.7;
/** Share of a picture's 100 by 80 cells that are ink, below which a figure counts as blank. */
const INK_FLOOR = 0.03;
/**
 * The print frame against the screen: the figure's bounding box agrees (the same framing), and its
 * silhouette overlaps at least this much. Lower than on screen: a shader style's texture (the dots'
 * grid, the pencil's grain) is drawn per device pixel, so at 300 dpi it is finer than on screen and
 * fewer of its light cells clear the background in a 100 by 80 reading (dots measured 0.63).
 */
const PRINT_BOX_FLOOR = 0.9;
const PRINT_SILHOUETTE_FLOOR = 0.5;

/** Init script: a stylesheet that sets the still's `--accent` (and so its side tone) to `color`. */
function accentSheet(color) {
  const add = () => {
    const sheet = document.createElement("style");
    sheet.textContent = `svg[data-atlas-illustration]{--accent:${color} !important}`;
    document.head.append(sheet);
  };
  if (document.head) add();
  else document.addEventListener("DOMContentLoaded", add, { once: true });
}

/**
 * In the page: the host's facts, and the still's tones as sRGB triples. Each tone is read as the
 * still paints it (a probe shape inside the still, so `var(--accent)` in the side tone's mix is the
 * still's), then drawn to a canvas pixel; its CSS text is kept too.
 */
function hostLook(selector) {
  const host = document.querySelector(selector);
  if (!host) return { found: false };
  const still = host.querySelector("svg[data-atlas-illustration]");
  const paint = document.createElement("canvas").getContext("2d", {
    willReadFrequently: true,
  });
  const tone = (name) => {
    if (!still) return { css: null, rgb: null };
    const probe = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "rect",
    );
    probe.style.fill = `var(--${name})`;
    still.append(probe);
    const css = getComputedStyle(probe).fill;
    probe.remove();
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = "#010203";
    paint.fillStyle = css;
    const taken =
      paint.fillStyle !== "#010203" || /^#010203$|rgb\(1, 2, 3\)/.test(css);
    paint.fillRect(0, 0, 1, 1);
    const rgb = taken
      ? [...paint.getImageData(0, 0, 1, 1).data.slice(0, 3)]
      : null;
    return { css, rgb };
  };
  const computed = still ? getComputedStyle(still) : null;
  const accent = tone("accent");
  const side = tone("accent-side");
  return {
    found: true,
    live: host.dataset.live ?? null,
    style: host.dataset.style ?? null,
    accent: accent.rgb,
    side: side.rgb,
    css: {
      accent: computed?.getPropertyValue("--accent").trim() ?? null,
      side: computed?.getPropertyValue("--accent-side").trim() ?? null,
      accentPaint: accent.css,
      sidePaint: side.css,
    },
    size: [host.clientWidth, host.clientHeight],
    stillOpacity: still ? computed.opacity : null,
  };
}

/** In the page: the host's print state, with the frame read back at most 400 px wide. */
function printLook(selector) {
  const host = document.querySelector(selector);
  const still = host?.querySelector("svg[data-atlas-illustration]");
  const frame = host?.querySelector("canvas[data-print-frame]");
  const engine = [...(host?.querySelectorAll("canvas") ?? [])].filter(
    (c) => !c.hasAttribute("data-print-frame"),
  );
  let picture = null;
  if (frame && frame.width > 0) {
    const small = document.createElement("canvas");
    small.width = Math.min(400, frame.width);
    small.height = Math.round((small.width * frame.height) / frame.width);
    small.getContext("2d").drawImage(frame, 0, 0, small.width, small.height);
    picture = small.toDataURL("image/png");
  }
  return {
    state: host?.dataset.printFrame ?? null,
    frame: frame
      ? {
          width: frame.width,
          height: frame.height,
          display: getComputedStyle(frame).display,
          hidden: frame.getAttribute("aria-hidden"),
        }
      : null,
    size: host ? [host.clientWidth, host.clientHeight] : null,
    stillOpacity: still ? getComputedStyle(still).opacity : null,
    engineShown: engine.some((c) => getComputedStyle(c).display !== "none"),
    picture,
  };
}

/** WCAG contrast of two sRGB triples. */
function contrast(a, b) {
  const lum = ([r, g, b]) => {
    const lin = (v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Intersection over union of two silhouettes (strings of 0 and 1 of one length). */
function overlap(a, b) {
  let both = 0;
  let either = 0;
  for (let at = 0; at < a.length; at += 1) {
    if (a[at] === "1" && b[at] === "1") both += 1;
    if (a[at] === "1" || b[at] === "1") either += 1;
  }
  return either ? both / either : 0;
}

/** Intersection over union of two boxes `[left, top, right, bottom]`. */
function boxOverlap(a, b) {
  if (!a || !b) return 0;
  const area = ([l, t, r, btm]) => Math.max(0, r - l) * Math.max(0, btm - t);
  const both = area([
    Math.max(a[0], b[0]),
    Math.max(a[1], b[1]),
    Math.min(a[2], b[2]),
    Math.min(a[3], b[3]),
  ]);
  return both / (area(a) + area(b) - both);
}

/**
 * Init script: counts the WebGL contexts the page holds at once (`__glWatch`: made, live, max).
 * A context counts as gone when it is lost, or at once when the page asks for that
 * (`WEBGL_lose_context.loseContext`), so a stage let go and the next one made are not overlapping.
 */
function glWatch() {
  const watch = (window.__glWatch = { made: 0, live: 0, max: 0 });
  const seen = new WeakSet();
  const lost = new WeakSet();
  const drop = (gl) => {
    if (!gl || !seen.has(gl) || lost.has(gl)) return;
    lost.add(gl);
    watch.live -= 1;
  };
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const gl = original.call(this, kind, ...rest);
    if (!gl || !/webgl/i.test(String(kind)) || seen.has(gl)) return gl;
    seen.add(gl);
    watch.made += 1;
    watch.live += 1;
    watch.max = Math.max(watch.max, watch.live);
    this.addEventListener("webglcontextlost", () => drop(gl));
    const getExtension = gl.getExtension.bind(gl);
    gl.getExtension = (name) => {
      const extension = getExtension(name);
      if (extension && name === "WEBGL_lose_context" && !extension.__watched) {
        const loseContext = extension.loseContext.bind(extension);
        extension.loseContext = () => {
          drop(gl);
          return loseContext();
        };
        extension.__watched = true;
      }
      return extension;
    };
    return gl;
  };
}

/** Init script: no WebGL of any kind (a GPU blocklisted or turned off). */
function noWebGl() {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    if (/webgl/i.test(String(kind))) return null;
    return original.call(this, kind, ...rest);
  };
}

/**
 * In the page: for each picture under `selector` (an embed's `img`, an SVG object URL), whether
 * it loaded, the styles of the engine frames in it and each frame's PNG width in pixels (read
 * from the PNG's header).
 */
async function pictureFrames(selector) {
  const out = [];
  for (const img of document.querySelectorAll(selector)) {
    let text = "";
    try {
      text = await (await fetch(img.src)).text();
    } catch {
      text = "";
    }
    const frames = [...text.matchAll(/<img\b[^>]*>/g)]
      .map((match) => match[0])
      .filter((tag) => tag.includes("data-engine-frame"))
      .map((tag) => {
        const style = /data-engine-frame="([a-z]+)"/.exec(tag)?.[1] ?? null;
        const body = /data:image\/png;base64,([A-Za-z0-9+/]{32})/.exec(
          tag,
        )?.[1];
        let width = null;
        if (body) {
          const bytes = atob(body);
          width =
            ((bytes.charCodeAt(16) << 24) |
              (bytes.charCodeAt(17) << 16) |
              (bytes.charCodeAt(18) << 8) |
              bytes.charCodeAt(19)) >>>
            0;
        }
        return { style, width };
      });
    out.push({
      loaded: img.complete && img.naturalWidth > 0 && img.naturalHeight > 0,
      svg: text.startsWith("<svg") || text.includes("<svg"),
      frames,
    });
  }
  return out;
}

const round = (n, places = 3) =>
  n === null || n === undefined
    ? n
    : Math.round(n * 10 ** places) / 10 ** places;
const hex = (rgb) =>
  rgb ? `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}` : null;

/**
 * Reads pictures in `reader`. Each is a data URL, or `{ src, against, ground }`: `against` is a
 * second picture to compare it with, `ground` the picture whose background its ink is read from
 * (its own without one). For each: its background (the commonest border colour), its grey spread (0 to
 * 255), its silhouette on a 100 by 80 grid (pixels apart from the background) and, with `against`,
 * the share of its pixels that differ from that picture's (drawn at the same size).
 */
async function readPictures(reader, pictures) {
  return reader.evaluate(async (pictures) => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const grid = document.createElement("canvas");
    grid.width = 100;
    grid.height = 80;
    const gctx = grid.getContext("2d", { willReadFrequently: true });
    const distance = (data, at, [r, g, b]) =>
      Math.hypot(data[at] - r, data[at + 1] - g, data[at + 2] - b);
    const decode = async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image;
    };
    /** A picture's pixels, and its background: the commonest colour of its border. */
    const readBackground = (image) => {
      const [w, h] = [image.naturalWidth, image.naturalHeight];
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, w, h);
      const counts = new Map();
      const border = (x, y) => {
        const at = (y * w + x) * 4;
        const key = `${data[at] >> 3},${data[at + 1] >> 3},${data[at + 2] >> 3}`;
        const seen = counts.get(key) ?? { n: 0, at };
        seen.n += 1;
        counts.set(key, seen);
      };
      for (let x = 0; x < w; x += 1) [0, h - 1].forEach((y) => border(x, y));
      for (let y = 0; y < h; y += 1) [0, w - 1].forEach((x) => border(x, y));
      const top = [...counts.values()].sort((a, b) => b.n - a.n)[0];
      return {
        w,
        h,
        data,
        background: [data[top.at], data[top.at + 1], data[top.at + 2]],
      };
    };
    const out = [];
    for (const item of pictures) {
      const { src, against, ground } =
        typeof item === "string" ? { src: item } : item;
      const inkGround = ground
        ? readBackground(await decode(ground)).background
        : null;
      const image = await decode(src);
      const { w, h, data, background } = readBackground(image);
      const inkBackground = inkGround ?? background;
      let sum = 0;
      let squares = 0;
      for (let at = 0; at < data.length; at += 4) {
        const l =
          0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2];
        sum += l;
        squares += l * l;
      }
      const n = data.length / 4;
      let changed = null;
      if (against) {
        const other = await decode(against);
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(other, 0, 0, w, h);
        const second = ctx.getImageData(0, 0, w, h).data;
        let differ = 0;
        for (let at = 0; at < data.length; at += 4)
          if (
            distance(data, at, [second[at], second[at + 1], second[at + 2]]) >
            24
          )
            differ += 1;
        changed = differ / n;
      }
      gctx.imageSmoothingEnabled = true;
      gctx.clearRect(0, 0, 100, 80);
      gctx.drawImage(image, 0, 0, 100, 80);
      const small = gctx.getImageData(0, 0, 100, 80).data;
      let silhouette = "";
      for (let at = 0; at < small.length; at += 4)
        silhouette += distance(small, at, background) > 24 ? "1" : "0";
      // the ink: grid cells whose average stands from the background towards the lines (darker on
      // a light background, lighter on a dark one), or is coloured, past a margin; averaged over
      // each cell's own pixels, so a plate's fine grid, or white faces on a grey plate, are not
      // ink and a hairline is
      const cells = Array.from({ length: 8000 }, () => [0, 0, 0]);
      const lumOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      for (let y = 0; y < h; y += 1)
        for (let x = 0; x < w; x += 1) {
          const at = (y * w + x) * 4;
          const cell =
            cells[
              Math.min(79, Math.floor((y * 80) / h)) * 100 +
                Math.min(99, Math.floor((x * 100) / w))
            ];
          cell[0] += lumOf(data[at], data[at + 1], data[at + 2]);
          cell[1] +=
            Math.max(data[at], data[at + 1], data[at + 2]) -
            Math.min(data[at], data[at + 1], data[at + 2]);
          cell[2] += 1;
        }
      const backgroundLum = lumOf(...inkBackground);
      const towards = backgroundLum > 128 ? 1 : -1;
      const backgroundChroma =
        Math.max(...inkBackground) - Math.min(...inkBackground);
      const ink = cells
        .map(([lum, chroma, count]) =>
          count &&
          (towards * (backgroundLum - lum / count) > 8 ||
            chroma / count - backgroundChroma > 12)
            ? "1"
            : "0",
        )
        .join("");
      // the silhouette's bounding box, in grid cells: [left, top, right, bottom] (exclusive)
      let box = null;
      for (let at = 0; at < silhouette.length; at += 1) {
        if (silhouette[at] !== "1") continue;
        const [x, y] = [at % 100, Math.floor(at / 100)];
        box = box
          ? [
              Math.min(box[0], x),
              Math.min(box[1], y),
              Math.max(box[2], x + 1),
              Math.max(box[3], y + 1),
            ]
          : [x, y, x + 1, y + 1];
      }
      out.push({
        size: [w, h],
        background,
        box,
        ink,
        spread: Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)),
        changed,
        silhouette,
      });
    }
    return out;
  }, pictures);
}

/**
 * The pictures a PDF holds, as `{ width, height }`: every image XObject's dictionary, read from
 * the file and from its compressed streams (object streams hold dictionaries too).
 */
export function pdfImageSizes(pdf) {
  const raw = pdf.toString("latin1");
  const texts = [raw];
  for (const match of raw.matchAll(/stream\r?\n/g)) {
    const from = match.index + match[0].length;
    const to = raw.indexOf("endstream", from);
    if (raw.slice(match.index - 3, match.index) === "end" || to < 0) continue;
    try {
      texts.push(inflateSync(pdf.subarray(from, to)).toString("latin1"));
    } catch {
      // Not a compressed stream, or a picture of another filter.
    }
  }
  const sizes = [];
  for (const text of texts)
    for (const found of text.matchAll(/\/Subtype\s*\/Image\b/g)) {
      const open = text.lastIndexOf("<<", found.index);
      const close = text.indexOf(">>", found.index);
      const dict = text.slice(open, close);
      const width = Number(dict.match(/\/Width\s+(\d+)/)?.[1]);
      const height = Number(dict.match(/\/Height\s+(\d+)/)?.[1]);
      if (width > 0 && height > 0) sizes.push({ width, height });
    }
  return sizes;
}

/** A frame at paper density: at least 1400 px wide and the plate's 5:4 (within 3%). */
const FRAME_MIN_WIDTH = 1400;
const isPaperFrame = ({ width, height }) =>
  width >= FRAME_MIN_WIDTH && Math.abs(width / height / 1.25 - 1) <= 0.03;
/** The share of a thumbnail's pixels that must differ between the dots and the line story. */
// The dots texture against the line still, in the figure's band of a 960 px
// thumbnail (measured 2026-12-19: 0.026 in the band, 0.014 over the whole
// slide, where the figure is a small part).
const THUMBNAIL_DIFFERENCE_FLOOR = 0.01;

export async function runFigureStylesWalk(origin, { admin, adminName }, deps) {
  const {
    api,
    check,
    verify,
    shot,
    mcpClient,
    preferTheme,
    keepTheme,
    restoreTheme,
    appliedTheme,
    openDocumentEditor,
    LIGHT,
    DARK,
    report,
    out,
    renderService = false,
    personalRootId,
  } = deps;
  const who = `${adminName}: figure styles (DG-476)`;
  const suffix = randomUUID().slice(0, 8);
  const themeBefore = await keepTheme(admin);
  const context = admin.context();
  const opened = [];
  const openPage = async (init = []) => {
    const page = await context.newPage();
    opened.push(page);
    page.styleErrors = [];
    page.styleRequests = [];
    page.on("pageerror", (error) => page.styleErrors.push(error.message));
    page.on("request", (request) => page.styleRequests.push(request.url()));
    for (const [script, arg] of init) await page.addInitScript(script, arg);
    await page.setViewportSize(VIEWPORT);
    await page.emulateMedia({ reducedMotion: "reduce" });
    return page;
  };
  const close = async (page) => {
    await page.close().catch(() => undefined);
    opened.splice(opened.indexOf(page), 1);
  };
  const noErrors = (page, where) =>
    check(
      `${who} (${where}): no page error`,
      page.styleErrors.length === 0,
      page.styleErrors.join(" | "),
    );
  const measure = (label, value) =>
    report.measurements.push({ label: `figure style ${label}`, ...value });
  /** Saves a picture (a PNG data URL) to the evidence, under `figure-styles/`. */
  const keep = async (name, src) => {
    const folder = join(out, "figure-styles");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, `${name}.png`),
      Buffer.from(src.slice(src.indexOf(",") + 1), "base64"),
    );
  };
  const reader = await context.newPage();
  opened.push(reader);

  const key = await api(admin, "POST", "/api/v1/me/api-keys", {
    name: `Figure styles ${suffix}`,
    validity: "7d",
  });
  check(
    `Setup: ${who}: a personal key for MCP is made`,
    key.status === 201 && typeof key.body?.secret === "string",
    String(key.status),
  );
  try {
    const mcp = mcpClient(origin, key.body.secret);
    await mcp.initialize();
    await mcp.initialized();

    // The five files: the fixture without a display (line), and with each other style.
    const source = readFileSync(FIXTURE, "utf8");
    const parsed = parseYaml(source);
    const files = {};
    for (const style of STYLES) {
      const title = `${parsed.title} ${style.id} ${suffix}`;
      let yaml = source.replace(/^title: .*$/m, `title: ${title}`);
      if (style.id !== "line")
        yaml = yaml.replace(
          /^figure:/m,
          `display:\n  style: ${style.id}\nfigure:`,
        );
      const created = await mcp.call("diagram_create", {
        title,
        yaml,
        schemaVersion: "2",
      });
      const id = created.value?.document?.id;
      check(
        `Setup: ${who}: the figure is saved with the style ${style.id}`,
        !created.isError &&
          Boolean(id) &&
          !(created.value.diagnostics ?? []).some(
            (one) => one.severity === "error",
          ),
        JSON.stringify(created.value).slice(0, 300),
      );
      files[style.id] = id;
    }

    const openCanvas = async (page, id) => {
      await page.goto(`${origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(`${HOST}[data-live="drawn"]`)).toHaveCount(1, {
        timeout: 120000,
      });
      // a shader style's file arrives after the line drawing: the plate names the asked style
      await page.waitForTimeout(500);
    };
    const picture = async (page) =>
      `data:image/png;base64,${(await page.locator(HOST).screenshot()).toString("base64")}`;
    /** The still as the page draws it, the live canvas set aside for the picture. */
    const stillPicture = async (page) => {
      const sheet = await page.addStyleTag({
        content: `${HOST} canvas{visibility:hidden!important}${HOST} svg[data-atlas-illustration]{opacity:1!important}`,
      });
      await page.waitForTimeout(100);
      const taken = await picture(page);
      await sheet.evaluate((el) => el.remove());
      await page.waitForTimeout(100);
      return taken;
    };

    const looks = {};
    const taken = {};
    for (const theme of [LIGHT, DARK]) {
      await preferTheme(admin, theme);
      for (const accent of ["theme", "second"]) {
        for (const style of STYLES) {
          const where = `${style.id}, ${theme}, ${accent} accent`;
          const page = await openPage(
            accent === "second" ? [[accentSheet, SECOND_ACCENT]] : [],
          );
          await verify(`${who} (${where}): the figure draws live`, () =>
            openCanvas(page, files[style.id]),
          );
          const look = await page.evaluate(hostLook, HOST);
          if (theme === LIGHT && accent === "theme") {
            check(
              `${who} (${where}): the page applies the theme ${theme}`,
              (await appliedTheme(page)) === theme,
              await appliedTheme(page),
            );
            // 1. drawn in its style, with its own file only
            const fetched = STYLE_FILES.filter((s) =>
              page.styleRequests.some((url) => s.file.test(url)),
            ).map((s) => s.id);
            check(
              `${who} (${where}): the plate is drawn in the engine's ${style.engine} and the page loads ${style.file ? `the ${style.id} file only` : "no style file"}`,
              look.style === style.engine &&
                JSON.stringify(fetched) ===
                  JSON.stringify(style.file ? [style.id] : []),
              JSON.stringify({ style: look.style, fetched }),
            );
          } else
            check(
              `${who} (${where}): the plate is drawn in the engine's ${style.engine}`,
              look.style === style.engine,
              String(look.style),
            );
          // 2. drawn, and in the accent: the second accent changes the picture
          const live = await picture(page);
          // 4. reduced motion: a second later, the same bytes
          await page.waitForTimeout(1000);
          const later = await picture(page);
          const still =
            style.id === "line" || style.id === "accent"
              ? await stillPicture(page)
              : null;
          const before = taken[`${style.id}|${theme}|theme`];
          // The live figure lies on white with one line of the still's grey plate at its top and
          // left edge: its border is half one, half the other, and a few of the plate's dots there
          // decide which is commoner. Both inks are read from the still's background, so the same
          // two drawings always give the same overlap.
          const items = [
            {
              src: live,
              ...(before ? { against: before.live } : {}),
              ...(still ? { ground: still } : {}),
            },
            ...(still
              ? [before?.still ? { src: still, against: before.still } : still]
              : []),
          ];
          const [screen, stillRead] = await readPictures(reader, items);
          taken[`${style.id}|${theme}|${accent}`] = { live, still };
          await keep(`${style.id}-${theme}-${accent}`, live);
          if (still) await keep(`${style.id}-${theme}-${accent}-still`, still);
          const facts = {
            accent: hex(look.accent),
            side: hex(look.side),
            css: look.css,
            background: hex(screen.background),
            spread: round(screen.spread, 1),
            accentVsPage:
              look.accent && look.side
                ? round(contrast(look.accent, screen.background), 2)
                : null,
            sideVsAccent:
              look.accent && look.side
                ? round(contrast(look.side, look.accent), 2)
                : null,
          };
          facts.ink = round(
            [...screen.ink].filter((c) => c === "1").length / screen.ink.length,
          );
          check(
            `${who} (${where}): the figure is drawn (not blank: ink in ${INK_FLOOR * 100} % of its picture at least)`,
            facts.ink >= INK_FLOOR,
            JSON.stringify(facts),
          );
          if (accent === "second") {
            facts.changedByAccent = round(screen.changed, 4);
            check(
              `${who} (${where}): the page's accent is the second one, and the figure draws in it (${ACCENT_FLOOR * 100} % of its picture at least changes from the theme's accent)`,
              hex(look.accent) === SECOND_ACCENT &&
                screen.changed !== null &&
                screen.changed >= ACCENT_FLOOR,
              JSON.stringify(facts),
            );
          }
          check(
            `${who} (${where}): the accent stands from the page at 3:1 at least, and the side tone is a step apart from the accent`,
            facts.accentVsPage >= 3 && facts.sideVsAccent >= 1.15,
            JSON.stringify(facts),
          );
          check(
            `${who} (${where}): under reduced motion, two pictures a second apart are byte for byte the same`,
            live === later,
            `${live.length} and ${later.length} characters`,
          );
          // 3. line and accent: the live figure agrees with its still
          if (stillRead) {
            facts.liveVsStill = round(overlap(screen.ink, stillRead.ink));
            if (accent === "second")
              facts.stillChangedByAccent = round(stillRead.changed, 4);
            check(
              `${who} (${where}): the live figure and its still agree (their ink overlaps ${SILHOUETTE_FLOOR} at least)`,
              facts.liveVsStill >= SILHOUETTE_FLOOR,
              JSON.stringify(facts),
            );
          }
          looks[`${style.id}|${theme}|${accent}`] = { ...look, facts };
          measure(where, facts);
          if (accent === "theme")
            await shot(page, `figure-style-${style.id}-${theme}`);

          // 5. print, in the light theme with its accent
          if (theme === LIGHT && accent === "theme") {
            // the still with a slow fade of its own: printing shows it at once all the same (a fade,
            // even the reduced-motion rule's tiny one, would start from the live figure's hidden
            // still, and the page could be printed before it ends)
            await page.evaluate((selector) => {
              const still = document.querySelector(
                `${selector} svg[data-atlas-illustration]`,
              );
              if (still) still.style.transition = "opacity 10s linear";
            }, HOST);
            await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
            await page.emulateMedia({ media: "print" });
            const printed = await page.evaluate(printLook, HOST);
            await page.emulateMedia({ media: null });
            if (style.file) {
              const [w, h] = printed.size ?? [0, 0];
              const scale = Math.min(300 / 96, 8192 / Math.max(w, h));
              const frame = printed.picture
                ? (await readPictures(reader, [printed.picture]))[0]
                : null;
              if (printed.picture)
                await keep(`${style.id}-print`, printed.picture);
              const facts = {
                state: printed.state,
                frame: printed.frame,
                plate: printed.size,
                expected: [Math.floor(w * scale), Math.floor(h * scale)],
                stillOpacity: printed.stillOpacity,
                engineShown: printed.engineShown,
                spread: round(frame?.spread, 1),
                printVsScreen: frame
                  ? round(overlap(frame.silhouette, screen.silhouette))
                  : null,
                printBoxVsScreen: frame
                  ? round(boxOverlap(frame.box, screen.box))
                  : null,
                boxes: { print: frame?.box ?? null, screen: screen.box },
              };
              measure(`${style.id} print`, facts);
              check(
                `${who} (${style.id}, print): before printing, the drawing is swapped for its frame at 300 dpi of the plate (shown under print media; the still and the engine's canvas not)`,
                printed.state === "drawn" &&
                  printed.frame?.display === "block" &&
                  printed.frame.hidden === "true" &&
                  Math.abs(printed.frame.width - facts.expected[0]) <= 2 &&
                  Math.abs(printed.frame.height - facts.expected[1]) <= 2 &&
                  printed.stillOpacity === "0" &&
                  !printed.engineShown,
                JSON.stringify(facts),
              );
              check(
                `${who} (${style.id}, print): the frame is drawn (not blank) and framed as on screen (bounding boxes overlap ${PRINT_BOX_FLOOR}, silhouettes ${PRINT_SILHOUETTE_FLOOR} at least)`,
                frame !== null &&
                  frame.spread > 8 &&
                  facts.printBoxVsScreen >= PRINT_BOX_FLOOR &&
                  facts.printVsScreen >= PRINT_SILHOUETTE_FLOOR,
                JSON.stringify(facts),
              );
            } else
              check(
                `${who} (${style.id}, print): the figure prints its still, shown at once though it has a slow fade of its own, with no frame`,
                printed.state === null &&
                  printed.frame === null &&
                  printed.stillOpacity === "1",
                JSON.stringify({ ...printed, picture: undefined }),
              );
            await page.evaluate(() => dispatchEvent(new Event("afterprint")));
            const after = await page.evaluate(printLook, HOST);
            check(
              `${who} (${style.id}, print): after printing, no frame is left`,
              after.state === null && after.frame === null,
              JSON.stringify({ ...after, picture: undefined }),
            );
          }
          noErrors(page, where);
          await close(page);
        }
      }
      // the accent still draws the hero filled: the second accent changes more of it than of the
      // line still
      const line = looks[`line|${theme}|second`]?.facts;
      const solid = looks[`accent|${theme}|second`]?.facts;
      check(
        `${who} (accent, ${theme}): the accent still draws the hero filled (the accent changes over twice as much of it as of the line still)`,
        Boolean(line && solid) &&
          solid.stillChangedByAccent > 2 * line.stillChangedByAccent,
        JSON.stringify({
          line: line?.stillChangedByAccent,
          accent: solid?.stillChangedByAccent,
        }),
      );
    }

    // 6. Slice 2: the three shader styles embedded in a document, on screen and on paper.
    await preferTheme(admin, LIGHT);
    const shaders = STYLES.filter((style) => style.file).map(
      (style) => style.id,
    );
    const made = await mcp.call("document_create", {
      title: `E2E figure styles embedded ${suffix}`,
      from: {
        kind: "text",
        text: `# Figure styles ${suffix}\n\n${shaders
          .map((id) => `The ${id} crate.\n\n::diagram{ref="ws/${files[id]}"}\n`)
          .join("\n")}`,
      },
    });
    const docId = made.value?.document?.id;
    check(
      `Setup: ${who}: a document embeds the dots, pencil and walls files`,
      !made.isError && Boolean(docId),
      JSON.stringify(made.value).slice(0, 300),
    );
    const embedOf = (id) =>
      `[data-slot="document-embed"][data-embed-directive="diagram"][data-embed-document="${files[id]}"]`;
    const ready = '[data-slot="document-figure"][data-figure="ready"]';
    const NOTE = '[data-slot="document-figure-style-note"]';
    /** Opens the document's reading view and brings each embed into view until all are drawn. */
    const openEmbeds = async (page) => {
      await page.goto(`${origin}/#m/doc/${docId}`, {
        waitUntil: "domcontentloaded",
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      for (const id of shaders) {
        const figure = page.locator(`${ready}:has(${embedOf(id)})`);
        const placed = page.locator(embedOf(id)).first();
        await expect(placed).toBeAttached({ timeout: 120000 });
        await placed.scrollIntoViewIfNeeded();
        await expect(figure).toHaveCount(1, { timeout: 120000 });
        await expect
          .poll(() =>
            figure
              .locator("img")
              .first()
              .evaluate((img) => img.complete && img.naturalWidth > 0),
          )
          .toBe(true);
      }
    };
    const framesOf = (page, prefix = "") =>
      Promise.all(
        shaders.map(async (id) => ({
          id,
          ...((
            await page.evaluate(
              pictureFrames,
              `${prefix}${ready} ${embedOf(id)} img`,
            )
          )[0] ?? { loaded: false, frames: [] }),
        })),
      );
    /** The PDF export with the print dialog stubbed, read under print media; `read` runs then. */
    const onPaper = async (page, where, read) => {
      await openDocumentEditor(page);
      const choice = page
        .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
        .first();
      await expect(choice).toBeVisible({ timeout: 60000 });
      if ((await choice.getAttribute("aria-checked")) !== "true")
        await choice.click();
      const split = page
        .locator('[data-slot="document-view-controls"] [data-layout="split"]')
        .first();
      if ((await split.getAttribute("aria-checked")) !== "true")
        await split.click();
      await page.evaluate(() => {
        window.__e2eStylePrint = { printBefore: window.print, paper: null };
        window.print = () => {
          window.__e2eStylePrint.paper = "asked";
        };
      });
      try {
        const exportButton = page
          .locator('[data-slot="diagram-toolbar"]')
          .getByRole("button", { name: "Export", exact: true });
        if (await exportButton.isVisible()) await exportButton.click();
        else {
          await page.getByRole("button", { name: "Document options" }).click();
          await page
            .getByRole("menuitem", { name: "Export", exact: true })
            .click();
        }
        const pdf = page.getByRole("menuitem", { name: "PDF", exact: true });
        await expect(pdf).toBeEnabled({ timeout: 60000 });
        await pdf.click();
        await verify(
          `${who} (${where}): the PDF export asks for the print dialog`,
          () =>
            page.waitForFunction(
              () => window.__e2eStylePrint.paper === "asked",
              null,
              { timeout: 180000 },
            ),
        );
        await page.emulateMedia({ media: "print" });
        return await read();
      } finally {
        await page.emulateMedia({ media: null });
        await page.evaluate(() => {
          window.dispatchEvent(new Event("afterprint"));
          if (window.__e2eStylePrint)
            window.print = window.__e2eStylePrint.printBefore;
          delete window.__e2eStylePrint;
        });
      }
    };
    const PAPER = '[data-slot="document-print-surface"] .pagedjs_page ';

    // WebGL on: each embed shows its frame, one context at a time, nothing redrawn on scroll.
    {
      const where = "document, WebGL";
      const page = await openPage([[glWatch]]);
      await verify(
        `${who} (${where}): the three embeds draw as loaded pictures`,
        () => openEmbeds(page),
      );
      const screen = await framesOf(page);
      const watched = await page.evaluate(() => ({ ...window.__glWatch }));
      const density = await page.evaluate(
        () =>
          Math.round(
            Math.min(4, Math.max(1, Math.min(3, devicePixelRatio))) * 100,
          ) / 100,
      );
      measure(where, { screen, watched, density });
      check(
        `${who} (${where}): each embed's picture holds the engine's frame in its own style`,
        screen.every(
          (one) =>
            one.loaded &&
            one.svg &&
            one.frames.length === 1 &&
            one.frames[0].style === one.id &&
            one.frames[0].width > 0,
        ),
        JSON.stringify(screen),
      );
      check(
        `${who} (${where}): at most two WebGL contexts at a time (stage and export, three pictures in turn), at most two made per picture, none left`,
        watched.max <= 2 &&
          watched.made >= 1 &&
          watched.made <= 2 * shaders.length &&
          watched.live === 0,
        JSON.stringify(watched),
      );
      check(
        `${who} (${where}): no style note on screen`,
        (await page.locator(NOTE).count()) === 0,
      );
      // scrolling away and back draws nothing again
      await page.evaluate(() => window.scrollTo(0, 0));
      for (const id of [...shaders].reverse())
        await page.locator(embedOf(id)).first().scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(1500);
      const after = await page.evaluate(() => ({ ...window.__glWatch }));
      check(
        `${who} (${where}): scrolling away and back draws no frame again (no new WebGL context)`,
        after.made === watched.made && after.max <= 2,
        JSON.stringify({ before: watched, after }),
      );
      await shot(page, "figure-styles-document");
      const paper = await onPaper(page, "PDF, WebGL", async () => {
        const figures = await framesOf(page, PAPER);
        const notes = await page.locator(`${PAPER}${NOTE}`).count();
        return { figures, notes };
      });
      const ratios = paper.figures.map((one, i) =>
        one.frames[0]?.width && screen[i].frames[0]?.width
          ? round(one.frames[0].width / screen[i].frames[0].width)
          : null,
      );
      const want = round(3.13 / density);
      measure("PDF, WebGL", { paper, ratios, want });
      check(
        `${who} (PDF, WebGL): the pages hold each frame at paper density (300/96 of the screen's, within 3%), with no note`,
        paper.figures.every(
          (one, i) => one.loaded && one.frames[0]?.style === shaders[i],
        ) &&
          ratios.every(
            (ratio) => ratio !== null && Math.abs(ratio / want - 1) <= 0.03,
          ) &&
          paper.notes === 0,
        JSON.stringify({ paper, ratios, want }),
      );
      const total = await page.evaluate(() => ({ ...window.__glWatch }));
      check(
        `${who} (PDF, WebGL): still at most two WebGL contexts at a time, none left`,
        total.max <= 2 && total.live === 0,
        JSON.stringify(total),
      );
      noErrors(page, where);
      await close(page);
    }

    // WebGL off: the line stills, no note on screen; on paper, the note naming each style.
    {
      const where = "document, no WebGL";
      const page = await openPage([[noWebGl]]);
      await verify(
        `${who} (${where}): the three embeds draw as loaded pictures`,
        () => openEmbeds(page),
      );
      const screen = await framesOf(page);
      check(
        `${who} (${where}): each picture is the line still (no frame) and no note is on screen`,
        screen.every(
          (one) => one.loaded && one.svg && one.frames.length === 0,
        ) && (await page.locator(NOTE).count()) === 0,
        JSON.stringify(screen),
      );
      const paper = await onPaper(page, "PDF, no WebGL", async () => {
        await expect(page.locator(`${PAPER}${NOTE}`)).toHaveCount(3, {
          timeout: 120000,
        });
        return Promise.all(
          shaders.map(async (id) => ({
            id,
            note: (
              await page
                .locator(
                  `${PAPER}[data-slot="document-figure"]:has(${embedOf(id)}) ${NOTE}`,
                )
                .first()
                .textContent()
            )?.trim(),
            caption: await page
              .locator(
                `${PAPER}[data-slot="document-figure"]:has(${embedOf(id)}) ${NOTE}`,
              )
              .first()
              .evaluate((el) => el.classList.contains("text-caption")),
          })),
        );
      });
      measure("PDF, no WebGL", { paper });
      const name = { dots: "Dots", pencil: "Pencil", walls: "Walls" };
      check(
        `${who} (PDF, no WebGL): under each figure the quiet caption-style note names its style`,
        paper.every(
          (one) =>
            one.caption &&
            one.note ===
              `Shown as a line drawing instead of the ${name[one.id]} style.`,
        ),
        JSON.stringify(paper),
      );
      noErrors(page, where);
      await close(page);
    }

    // 7. Slice 3: the offline page carries each shader figure's frame, drawn at publish time.
    {
      const FRAME = "img[data-published-frame]";
      const PAGE_NOTE = '[data-slot="figure-frame-note"]';
      /** The toolbar's Export menu, then Interactive HTML; answers the saved file and its text. */
      const publish = async (page, name) => {
        const toolbar = page.locator('[data-slot="diagram-toolbar"]');
        await expect(toolbar).toHaveAttribute("aria-busy", "false", {
          timeout: 60000,
        });
        const wide = toolbar.getByRole("button", {
          name: "Export",
          exact: true,
        });
        await expect(wide).toBeEnabled({ timeout: 60000 });
        await wide.click();
        const item = page.getByRole("menuitem", {
          name: "Interactive HTML",
          exact: true,
        });
        await expect(item).toBeEnabled({ timeout: 60000 });
        const downloaded = page.waitForEvent("download", { timeout: 300000 });
        await item.click();
        const file = join(out, `figure-styles-offline-${name}.html`);
        await (await downloaded).saveAs(file);
        return { file, text: readFileSync(file, "utf8") };
      };
      /** Opens a published file offline, WebGL off; records page errors and network requests. */
      const openOfflinePage = async (file) => {
        const offline = await context
          .browser()
          .newContext({ offline: true, viewport: VIEWPORT });
        const page = await offline.newPage();
        page.styleErrors = [];
        page.network = [];
        page.on("pageerror", (error) => page.styleErrors.push(error.message));
        page.on("request", (request) => {
          if (!/^(file|data|blob):/.test(request.url()))
            page.network.push(request.url());
        });
        await page.addInitScript(noWebGl);
        await page.goto(pathToFileURL(file).href);
        await expect(page.locator(`${HOST}[data-live="still"]`)).toHaveCount(
          1,
          { timeout: 120000 },
        );
        return {
          page,
          close: () => offline.close().catch(() => undefined),
        };
      };
      const FRAMES_ELEMENT = 'id="atlas-figure-frames"';
      const framesIn = (text) =>
        Object.keys(
          JSON.parse(
            text.match(
              /<script id="atlas-figure-frames" type="application\/json">([^<]*)<\/script>/,
            )?.[1] ?? "{}",
          ),
        ).length;

      // dots, published with WebGL on: the frame, at paper density, with WebGL off
      {
        const where = "offline page, dots";
        const app = await openPage();
        await verify(`${who} (${where}): the dots file draws live`, () =>
          openCanvas(app, files.dots),
        );
        const published = await publish(app, "dots");
        noErrors(app, `${where}, publishing`);
        await close(app);
        const { page, close: closeOffline } = await openOfflinePage(
          published.file,
        );
        await verify(`${who} (${where}): the frame shows`, () =>
          expect(page.locator(FRAME)).toBeVisible({ timeout: 60000 }),
        );
        const facts = await page.evaluate(
          ({ host, frame, note }) => {
            const box = document.querySelector(host);
            const img = document.querySelector(frame);
            return {
              style: img?.dataset.publishedFrame ?? null,
              loaded: Boolean(img?.complete && img.naturalWidth > 0),
              natural: img ? [img.naturalWidth, img.naturalHeight] : null,
              host: box ? [box.offsetWidth, box.offsetHeight] : null,
              notes: document.querySelectorAll(note).length,
              still: Boolean(
                box?.querySelector("svg[data-atlas-illustration]"),
              ),
            };
          },
          { host: HOST, frame: FRAME, note: PAGE_NOTE },
        );
        const want = 300 / 96;
        const ratio =
          facts.natural && facts.host?.[0]
            ? round(facts.natural[0] / facts.host[0], 3)
            : null;
        const fileBytes = Buffer.byteLength(published.text);
        measure(where, {
          ...facts,
          ratio,
          want,
          frames: framesIn(published.text),
          fileBytes,
          network: page.network,
        });
        if (facts.loaded)
          await keep(
            "offline-dots",
            await page.locator(FRAME).evaluate((img) => img.src),
          );
        check(
          `${who} (${where}): with WebGL off, the page shows the dots frame over the still, with no note`,
          facts.style === "dots" &&
            facts.loaded &&
            facts.still &&
            facts.notes === 0 &&
            framesIn(published.text) === 1,
          JSON.stringify(facts),
        );
        check(
          `${who} (${where}): the frame is ${round(want, 2)} times the figure's size (within 3%)`,
          ratio !== null && Math.abs(ratio / want - 1) <= 0.03,
          JSON.stringify({ ratio, want, ...facts }),
        );
        check(
          `${who} (${where}): the offline page makes no network request`,
          page.network.length === 0,
          page.network.join(" | "),
        );
        await shot(page, "figure-style-offline-dots");
        noErrors(page, where);
        await closeOffline();
      }

      // line and accent: nothing added
      for (const id of ["line", "accent"]) {
        const where = `offline page, ${id}`;
        const app = await openPage();
        await verify(`${who} (${where}): the ${id} file draws live`, () =>
          openCanvas(app, files[id]),
        );
        const published = await publish(app, id);
        await close(app);
        const { page, close: closeOffline } = await openOfflinePage(
          published.file,
        );
        const facts = {
          element: published.text.includes(FRAMES_ELEMENT),
          frames: await page.locator(FRAME).count(),
          notes: await page.locator(PAGE_NOTE).count(),
        };
        measure(where, facts);
        check(
          `${who} (${where}): a ${id} figure adds nothing (no frames element, no frame, no note)`,
          !facts.element && facts.frames === 0 && facts.notes === 0,
          JSON.stringify(facts),
        );
        noErrors(page, where);
        await closeOffline();
      }

      // dots, published with WebGL off: the frame fails; the author is told, the page has the note
      {
        const where = "offline page, dots, frame failed";
        const app = await openPage([[noWebGl]]);
        await app.goto(`${origin}/#m/doc/${files.dots}`, {
          waitUntil: "domcontentloaded",
        });
        await app.reload({ waitUntil: "domcontentloaded" });
        await verify(`${who} (${where}): the dots file draws its still`, () =>
          expect(app.locator(`${HOST}[data-live="still"]`)).toHaveCount(1, {
            timeout: 120000,
          }),
        );
        const published = await publish(app, "dots-failed");
        const told =
          "1 figure shows a line drawing without WebGL: the style could not be drawn (1).";
        await verify(
          `${who} (${where}): the author's message names the count and the reason`,
          () =>
            expect(app.getByText(told, { exact: false })).toBeVisible({
              timeout: 30000,
            }),
        );
        await close(app);
        const { page, close: closeOffline } = await openOfflinePage(
          published.file,
        );
        await verify(`${who} (${where}): the note shows`, () =>
          expect(page.locator(PAGE_NOTE)).toHaveCount(1, { timeout: 60000 }),
        );
        const note = await page.locator(PAGE_NOTE).evaluate((el) => ({
          text: el.textContent?.trim(),
          caption: el.classList.contains("text-caption"),
        }));
        const facts = {
          ...note,
          element: published.text.includes(FRAMES_ELEMENT),
          frames: await page.locator(FRAME).count(),
        };
        measure(where, facts);
        check(
          `${who} (${where}): the page keeps the line still with the quiet note naming the style`,
          facts.caption &&
            facts.text ===
              "Shown as a line drawing instead of the Dots style." &&
            !facts.element &&
            facts.frames === 0,
          JSON.stringify(facts),
        );
        noErrors(page, where);
        await closeOffline();
      }
    }

    // 8. Slice 5: the render service draws a dots figure's frame into the story PDF and thumbnail.
    if (!renderService) {
      const skipped = `${who}: the render service's story PDF and thumbnail of a dots figure (DG-476 slice 5): the walk's server has no render service; run this step with --render`;
      report.skipped.push(skipped);
      console.log(`SKIP ${skipped}`);
    } else {
      const folderId = await personalRootId(admin);
      /** The story's draft PDF and its figure scene's thumbnail, as the person asks for them. */
      const story = async (style) => {
        const title = `Figure style story ${style} ${suffix}`;
        const created = await api(admin, "POST", "/api/v1/stories", {
          folderId,
          title,
          yaml: `---
kind: customer-pitch
template: corporate
title: ${title}
customer: Figure proof
story:
  scenes:
    - { id: s-open, type: slide }
    - type: illustration
      id: sc-figure
      title: The crate in ${style}
      ref: ws/${files[style]}
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-open, sc-figure]
---

--- {#s-open layout=cover}
# ${title}
`,
        });
        const id = created.body?.id;
        const head = id
          ? await api(admin, "GET", `/api/v1/documents/${id}`)
          : { body: null };
        const fetched = (path, body) =>
          admin.evaluate(
            async ({ path, body }) => {
              const csrf = body
                ? (
                    await (
                      await fetch("/api/auth/csrf", { cache: "no-store" })
                    ).json()
                  ).token
                : null;
              const response = await fetch(path, {
                cache: "no-store",
                ...(body
                  ? {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        "X-CSRF-Token": csrf,
                      },
                      body: JSON.stringify(body),
                    }
                  : {}),
              });
              const bytes = new Uint8Array(await response.arrayBuffer());
              let binary = "";
              for (let at = 0; at < bytes.length; at += 0x8000)
                binary += String.fromCharCode(
                  ...bytes.subarray(at, at + 0x8000),
                );
              return {
                status: response.status,
                type: response.headers.get("content-type") ?? "",
                base64: btoa(binary),
              };
            },
            { path, body },
          );
        const started = Date.now();
        const pdf = id
          ? await fetched(`/api/v1/stories/${id}/pdf`, {
              acknowledgeUngoverned: true,
              revisionId: head.body?.headRevisionId,
            })
          : { status: 0, type: "", base64: "" };
        const pdfMs = Date.now() - started;
        // A draft has no publication: the thumbnail names its revision,
        // as the PDF does.
        const thumbnail = id
          ? await fetched(
              `/api/v1/stories/${id}/thumbnail?scene=sc-figure&width=960&revision=${head.body?.headRevisionId}`,
            )
          : { status: 0, type: "", base64: "" };
        const file = Buffer.from(pdf.base64, "base64");
        if (pdf.status === 200)
          writeFileSync(join(out, `figure-styles-story-${style}.pdf`), file);
        return {
          created: created.status,
          error: created.body?.error ?? null,
          pdf: {
            status: pdf.status,
            type: pdf.type,
            bytes: file.length,
            ms: pdfMs,
            images: pdf.status === 200 ? pdfImageSizes(file) : [],
          },
          thumbnail: {
            status: thumbnail.status,
            type: thumbnail.type,
            src: `data:image/png;base64,${thumbnail.base64}`,
          },
        };
      };
      const dots = await story("dots");
      const line = await story("line");
      for (const [style, told] of [
        ["dots", dots],
        ["line", line],
      ])
        measure(`story PDF through the render service, ${style}`, {
          created: told.created,
          ...told.pdf,
          thumbnail: told.thumbnail.status,
        });
      const frames = dots.pdf.images.filter(isPaperFrame);
      check(
        `${who} (story PDF, render service): the dots scene's page holds the engine's frame at paper density`,
        dots.created === 201 &&
          dots.pdf.status === 200 &&
          dots.pdf.type.startsWith("application/pdf") &&
          frames.length >= 1,
        JSON.stringify({
          created: dots.created,
          error: dots.error,
          ...dots.pdf,
        }),
      );
      check(
        `${who} (story PDF, render service): the line scene's page holds no such picture (its still stays a drawing)`,
        line.created === 201 &&
          line.pdf.status === 200 &&
          line.pdf.images.filter(isPaperFrame).length === 0,
        JSON.stringify({
          created: line.created,
          error: line.error,
          ...line.pdf,
        }),
      );
      const shown = [dots, line].every(
        (one) =>
          one.thumbnail.status === 200 &&
          one.thumbnail.type.startsWith("image/png"),
      );
      const difference = shown
        ? await reader.evaluate(
            async ([a, b]) => {
              const read = async (src) => {
                const image = new Image();
                image.src = src;
                await image.decode();
                const canvas = document.createElement("canvas");
                canvas.width = image.naturalWidth;
                canvas.height = image.naturalHeight;
                const ctx = canvas.getContext("2d", {
                  willReadFrequently: true,
                });
                ctx.drawImage(image, 0, 0);
                return ctx.getImageData(0, 0, canvas.width, canvas.height);
              };
              const [one, two] = [await read(a), await read(b)];
              if (one.width !== two.width || one.height !== two.height)
                return { share: 1, size: false };
              // Only the figure's band (rows 35 % to 83 %): the slide's
              // title, the panel label and the caption name the style
              // and differ anyway.
              const top = Math.round(one.height * 0.35);
              const bottom = Math.round(one.height * 0.83);
              let differ = 0;
              for (
                let at = top * one.width * 4;
                at < bottom * one.width * 4;
                at += 4
              )
                if (
                  Math.max(
                    Math.abs(one.data[at] - two.data[at]),
                    Math.abs(one.data[at + 1] - two.data[at + 1]),
                    Math.abs(one.data[at + 2] - two.data[at + 2]),
                  ) > 32
                )
                  differ += 1;
              return {
                share: differ / (one.width * (bottom - top)),
                size: true,
              };
            },
            [dots.thumbnail.src, line.thumbnail.src],
          )
        : null;
      if (shown) {
        await keep("story-thumbnail-dots", dots.thumbnail.src);
        await keep("story-thumbnail-line", line.thumbnail.src);
      }
      measure("story thumbnail, dots against line", {
        ...difference,
        floor: THUMBNAIL_DIFFERENCE_FLOOR,
      });
      check(
        `${who} (story thumbnail, render service): the dots scene's image is drawn in its style, not as the line still`,
        shown &&
          difference?.size === true &&
          difference.share >= THUMBNAIL_DIFFERENCE_FLOOR,
        JSON.stringify({
          dots: dots.thumbnail.status,
          line: line.thumbnail.status,
          ...difference,
        }),
      );
    }
  } finally {
    for (const one of [...opened]) await one.close().catch(() => undefined);
    await restoreTheme(admin, themeBefore);
    if (key.body?.key?.id)
      await api(admin, "DELETE", `/api/v1/me/api-keys/${key.body.key.id}`);
  }
}
