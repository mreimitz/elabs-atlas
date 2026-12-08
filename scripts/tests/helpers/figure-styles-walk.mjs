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
 * Pixels are read in a page of the step's own (a canvas over the PNG), as `painted-frames.mjs`
 * does. The thresholds are recorded with each value in `report.measurements`.
 *
 * Called from managed-e2e-browser.mjs with the walk's own helpers in `deps`.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
    LIGHT,
    DARK,
    report,
    out,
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
  } finally {
    for (const one of [...opened]) await one.close().catch(() => undefined);
    await restoreTheme(admin, themeBefore);
    if (key.body?.key?.id)
      await api(admin, "DELETE", `/api/v1/me/api-keys/${key.body.key.id}`);
  }
}
