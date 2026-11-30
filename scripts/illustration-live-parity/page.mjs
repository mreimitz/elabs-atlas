/**
 * DG-474 milestone 3: the browser half of the parity harness (`../illustration-live-parity.mjs`).
 * It shows one case at a time: the kit still of a figure model (inline SVG, its tokens set as CSS
 * variables on its box, on the paper plate) beside the live figure mounted through the app's own
 * loader (`load.mjs`), each in a box of the still's drawn size. The driver screenshots both boxes
 * and hands the pictures back to `measure`, which compares them pixel by pixel.
 *
 * Only the loader is imported: the engine arrives through the same dynamic import the app uses.
 */
import { loadLiveFigures } from "../../src/illustration/live/load.mjs";

let current = null;

const row = () => /** @type {HTMLElement} */ (document.getElementById("row"));

/** Shows one case: `{ svg, width, height, tokens, figure, hero, theme }`. Resolves once drawn. */
async function show(spec) {
  if (current) current.dispose();
  current = null;
  row().replaceChildren();
  const still = document.createElement("div");
  const live = document.createElement("div");
  for (const [box, id] of [
    [still, "still"],
    [live, "live"],
  ]) {
    box.id = id;
    box.style.width = `${spec.width}px`;
    box.style.height = `${spec.height}px`;
    for (const [name, value] of Object.entries(spec.tokens))
      box.style.setProperty(`--${name}`, value);
    box.style.background = spec.tokens.paper;
    row().append(box);
  }
  still.innerHTML = spec.svg;
  const { mountLiveFigure } = await loadLiveFigures();
  const made = mountLiveFigure(live, spec.figure, {
    tokens: spec.tokens,
    hero: spec.hero,
    theme: spec.theme,
    name: "parity",
  });
  if (!made.ok) throw new Error(JSON.stringify(made.findings));
  current = made;
  const t0 = performance.now();
  while (!live.querySelector("canvas[data-drawn]")) {
    if (performance.now() - t0 > 20000)
      throw new Error("the live figure never drew");
    await new Promise((r) => setTimeout(r, 50));
  }
  // Reduced motion puts every part at rest at once; a few frames more let the stage settle.
  await new Promise((r) => setTimeout(r, 700));
  return { width: spec.width, height: spec.height };
}

async function pixels(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = /** @type {OffscreenCanvasRenderingContext2D} */ (
    c.getContext("2d")
  );
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, bmp.width, bmp.height);
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lin = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** The drawn mask (a pixel off the plate by more than `cut` on any channel) and its darkness. */
function maskOf(img, plate, cut) {
  const n = img.width * img.height;
  const mask = new Uint8Array(n);
  const dark = new Float32Array(n);
  const d = img.data;
  for (let i = 0; i < n; i += 1) {
    const off = Math.max(
      Math.abs(d[4 * i] - plate[0]),
      Math.abs(d[4 * i + 1] - plate[1]),
      Math.abs(d[4 * i + 2] - plate[2]),
    );
    dark[i] = Math.min(1, off / 160);
    if (off > cut) mask[i] = 1;
  }
  return { mask, dark };
}

/** Chamfer (3-4) distance from every pixel to the nearest masked pixel, in pixels. */
function distance(mask, w, h) {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i += 1) d[i] = mask[i] ? 0 : INF;
  const at = (x, y) =>
    x < 0 || y < 0 || x >= w || y >= h ? INF : d[y * w + x];
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      d[i] = Math.min(
        d[i],
        at(x - 1, y) + 3,
        at(x, y - 1) + 3,
        at(x - 1, y - 1) + 4,
        at(x + 1, y - 1) + 4,
      );
    }
  for (let y = h - 1; y >= 0; y -= 1)
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = y * w + x;
      d[i] = Math.min(
        d[i],
        at(x + 1, y) + 3,
        at(x, y + 1) + 3,
        at(x + 1, y + 1) + 4,
        at(x - 1, y + 1) + 4,
      );
    }
  for (let i = 0; i < d.length; i += 1) d[i] /= 3;
  return d;
}

function box(mask, w, h, ratio) {
  let [x0, y0, x1, y1, sx, sy, n] = [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
    0,
    0,
    0,
  ];
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1)
      if (mask[y * w + x]) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
        sx += x;
        sy += y;
        n += 1;
      }
  const r = (v) => Math.round((v / ratio) * 100) / 100;
  return {
    x0: r(x0),
    y0: r(y0),
    x1: r(x1 + 1),
    y1: r(y1 + 1),
    cx: r(sx / n + 0.5),
    cy: r(sy / n + 0.5),
    pixels: n,
  };
}

/**
 * Compares a still picture and a live picture of one case (data URLs, device pixels).
 * `opts`: `{ ratio, plate, cut, within: [css px...], tone }` (`tone`: the isolated token's
 * colour, for a tone case). Returns the boxes, the outline agreement both ways at each distance,
 * the tone contrasts, and an overlay picture (still red, live blue, both black).
 */
async function measure(stillUrl, liveUrl, opts) {
  const A = await pixels(stillUrl);
  const B = await pixels(liveUrl);
  if (A.width !== B.width || A.height !== B.height)
    throw new Error(
      `sizes differ: ${A.width}x${A.height} and ${B.width}x${B.height}`,
    );
  const [w, h] = [A.width, A.height];
  const plate = hex(opts.plate);
  const a = maskOf(A, plate, opts.cut);
  const b = maskOf(B, plate, opts.cut);
  const out = {
    still: box(a.mask, w, h, opts.ratio),
    live: box(b.mask, w, h, opts.ratio),
  };
  const da = distance(a.mask, w, h);
  const db = distance(b.mask, w, h);
  const share = (from, to) =>
    opts.within.map((px) => {
      let [n, hit] = [0, 0];
      for (let i = 0; i < from.length; i += 1)
        if (from[i]) {
          n += 1;
          if (to[i] <= px * opts.ratio + 1e-6) hit += 1;
        }
      return { px, share: n ? Math.round((hit / n) * 10000) / 10000 : null };
    });
  out.stillNearLive = share(a.mask, db);
  out.liveNearStill = share(b.mask, da);
  if (opts.tone) {
    const tone = hex(opts.tone);
    const tones = (img, mask) => {
      const cs = [];
      let ink = 0;
      const full = Math.max(...tone.map((v, i) => Math.abs(v - plate[i]))) || 1;
      for (let i = 0; i < mask.length; i += 1)
        if (mask[i]) {
          const px = [
            img.data[4 * i],
            img.data[4 * i + 1],
            img.data[4 * i + 2],
          ];
          cs.push(contrast(px, plate));
          ink += Math.max(...px.map((v, k) => Math.abs(v - plate[k]))) / full;
        }
      cs.sort((x, y) => x - y);
      const q = (p) =>
        cs.length
          ? Math.round(
              cs[Math.min(cs.length - 1, Math.floor(p * cs.length))] * 1000,
            ) / 1000
          : null;
      return {
        p50: q(0.5),
        p90: q(0.9),
        max: q(1),
        ink: Math.round((ink / opts.ratio ** 2) * 10) / 10,
      };
    };
    out.tone = {
      nominal: Math.round(contrast(tone, plate) * 1000) / 1000,
      still: tones(A, a.mask),
      live: tones(B, b.mask),
    };
  }
  const c = new OffscreenCanvas(w, h);
  const g = /** @type {OffscreenCanvasRenderingContext2D} */ (
    c.getContext("2d")
  );
  const o = g.createImageData(w, h);
  for (let i = 0; i < w * h; i += 1) {
    const [sd, ld] = [a.dark[i], b.dark[i]];
    o.data[4 * i] = 255 * (1 - ld);
    o.data[4 * i + 1] = 255 * (1 - Math.max(sd, ld));
    o.data[4 * i + 2] = 255 * (1 - sd);
    o.data[4 * i + 3] = 255;
  }
  g.putImageData(o, 0, 0);
  const blob = await c.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  out.overlay = btoa(bin);
  return out;
}

Object.assign(window, { parity: { show, measure } });
