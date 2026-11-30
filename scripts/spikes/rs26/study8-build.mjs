#!/usr/bin/env node
// RS-26 study 8: generates the synthetic large story and the page that plays it.
//   node scripts/spikes/rs26/study8-build.mjs [outDir]
// Writes tests/fixtures/stories/synthetic-large-story.json (the story's structure, deterministic)
// and, under outDir (default .local/review/story/study-8/site, git-ignored): inline.html, fetch.html,
// scenes/<id>.html, assets/photo.png. Slide scenes are drawn by the shipped static renderer
// (server/managed/story-render.mjs) from the pilot deck; the other scene types are
// stand-ins (see the study note): the story player does not exist yet.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../../server/managed/story-render.mjs";
import { parseTemplate } from "../../../server/managed/story-template.mjs";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";
import { layeredStarterContent } from "../../../server/organization-pack-starters.mjs";
import { packFixturesPath } from "../../tests/helpers/dialect-fixtures.mjs";

// The pilot deck is the organization's own: it and the contract it compiles under (the icon set
// its badges name) live in the active pack's checks (pack/<id>/checks/fixtures/).
const { default: contract } = await import(
  pathToFileURL(packFixturesPath("presentation-contract/corporate.mjs")).href
);

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
// DG-348: a starter file as the release ships it, from the base or the active organization pack.
const starterFile = (key) => {
  const root = at("../../../");
  const entry = layeredStarterContent({
    root,
    pack: loadOrganizationPack({ root }),
  }).find((file) => file.key === key);
  if (!entry) throw new Error(`no starter file ${key}`);
  return entry.file;
};
const outDir =
  process.argv[2] ?? at("../../../.local/review/story/study-8/site");
mkdirSync(`${outDir}/scenes`, { recursive: true });
mkdirSync(`${outDir}/assets`, { recursive: true });

// ---- seeded random numbers (the fixture must be repeatable) ------------------------------
let seed = 26;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const pick = (list) => list[Math.floor(rnd() * list.length)];
const WORDS =
  "data platform analytics governed trusted pipeline lineage model query semantic cloud tenant catalog quality insight decision agent context retrieval metric dashboard source stream batch cost value risk owner".split(
    " ",
  );
const sentence = (n) => {
  const w = Array.from({ length: n }, () => pick(WORDS));
  return `${w[0][0].toUpperCase()}${w[0].slice(1)} ${w.slice(1).join(" ")}.`;
};

// ---- slide scenes: the pilot deck, visible slides cycled to 24 unique ids -----------------
const pilotText = readFileSync(
  packFixturesPath("presentations/pilot-ai-analysis.md"),
  "utf8",
);
const resolver = {
  self: "ws/synthetic",
  resolve: () => ({
    kind: "diagram",
    status: "published",
    stories: [{ name: "How it works", steps: 3 }],
  }),
};
const pilot = compilePresentation(pilotText, contract, resolver);
const visible = pilot.tree.slides.filter((s) => !s.hidden);
const manifest = (() => {
  const { manifest: m, diagnostics } = parseTemplate(
    readFileSync(
      starterFile("templates/corporate.story-template.yaml"),
      "utf8",
    ),
  );
  if (!m) throw new Error(JSON.stringify(diagnostics));
  return m;
})();
const badgeRefs = [
  ...new Set([...pilotText.matchAll(/(?:icon=)(\S+?)[\s}]/g)].map((m) => m[1])),
];
const svgs = new Map();
for (const ref of badgeRefs) {
  try {
    svgs.set(ref, readFileSync(at(`../../../public/icons/${ref}.svg`), "utf8"));
  } catch {
    /* ref is not a catalog icon */
  }
}
const iconCache = new Map();
const firstStep = (reveal) =>
  Number.parseInt(String(reveal).match(/\d+/)?.[0] ?? "0", 10);
const renderOne = (slide, n) =>
  renderSlide(slide, manifest, {
    iconCache,
    icon: (ref) => svgs.get(ref) ?? null,
    resolve: () => "/assets/photo.png",
    number: String(n),
    confidentiality: "Confidential",
    annotate: (node) =>
      node.build?.reveal ? { "data-from": firstStep(node.build.reveal) } : null,
  });

// ---- stand-in scenes -----------------------------------------------------------------------
function diagramSvg(nodeCount, id) {
  // A tree of `nodeCount` nodes (the shape of the largest diagram in workspace/: starters/tree/
  // capability-tree.yaml, 60 nodes, 59 parent links), drawn as plain SVG at 1920x1080.
  const perLevel = [1, 4, 10, 45];
  const levels = [];
  let left = nodeCount;
  for (const size of perLevel) {
    const take = Math.min(size, left);
    if (take) levels.push(take);
    left -= take;
  }
  if (left) levels[levels.length - 1] += left;
  const nodes = [];
  const edges = [];
  levels.forEach((count, depth) => {
    for (let i = 0; i < count; i += 1) {
      const x = 80 + (i + 0.5) * (1760 / count);
      const y = 150 + depth * 270;
      const index = nodes.length;
      nodes.push({ x, y, index, depth });
      if (depth) {
        const parents = nodes.filter((n) => n.depth === depth - 1);
        edges.push([
          parents[
            Math.min(
              parents.length - 1,
              Math.floor((i * parents.length) / count),
            )
          ].index,
          index,
        ]);
      }
    }
  });
  const w = Math.min(150, 1760 / Math.max(...levels) - 8);
  const lines = edges
    .map(
      ([a, b]) =>
        `<path data-e="${a}-${b}" d="M${nodes[a].x} ${nodes[a].y + 28}C${nodes[a].x} ${nodes[a].y + 130} ${nodes[b].x} ${nodes[b].y - 100} ${nodes[b].x} ${nodes[b].y - 28}" fill="none" stroke="#A9B3B6" stroke-width="2"/>`,
    )
    .join("");
  const boxes = nodes
    .map(
      (n) =>
        `<g data-n="${n.index}" transform="translate(${n.x - w / 2} ${n.y - 28})"><rect width="${w}" height="56" rx="8" fill="#fff" stroke="#19416C" stroke-width="2"/><text x="${w / 2}" y="34" text-anchor="middle" font-size="${w < 60 ? 11 : 18}" fill="#19416C">${pick(WORDS)} ${n.index}</text></g>`,
    )
    .join("");
  return `<div class="sc sc-diagram" data-beats="6"><h2>${sentence(4)}</h2><svg viewBox="0 0 1920 1080" width="1920" height="1080" data-camera><g data-world>${lines}${boxes}</g></svg></div>`;
}
const illustrationSvg = () => {
  const paths = Array.from(
    { length: 140 },
    () =>
      `<path d="M${Math.floor(rnd() * 1800)} ${Math.floor(rnd() * 1000)}c${Math.floor(rnd() * 300)} ${Math.floor(rnd() * 300)} ${Math.floor(rnd() * 300)} ${Math.floor(rnd() * 300)} ${Math.floor(rnd() * 300)} ${Math.floor(rnd() * 300)}" fill="none" stroke="${pick(["#009845", "#19416C", "#006580", "#10CFC9", "#93579C"])}" stroke-width="${2 + Math.floor(rnd() * 6)}"/>`,
  ).join("");
  return `<div class="sc sc-illustration"><svg viewBox="0 0 1920 1080" width="1920" height="1080">${paths}</svg></div>`;
};
const documentHtml = () =>
  `<div class="sc sc-document"><h2>${sentence(5)}</h2>${Array.from({ length: 7 }, () => `<p>${Array.from({ length: 5 }, () => sentence(14)).join(" ")}</p>`).join("")}</div>`;
const imageHtml = () =>
  `<div class="sc sc-image"><img src="/assets/photo.png" alt="" width="1920" height="1080"></div>`;
const demoHtml = () =>
  `<div class="sc sc-demo"><h2>External demo</h2><p>${sentence(12)}</p><p class="fallback">Open the demo in a new tab. Static fallback shown; the frame is not loaded.</p></div>`;
const videoHtml = () =>
  `<div class="sc sc-video"><img src="/assets/photo.png" alt="" width="1920" height="1080"><button>Play</button></div>`;

// ---- the story: scenes, sections (instances), routes -----------------------------------------
const types = [];
const add = (type, count) => {
  for (let i = 0; i < count; i += 1) types.push(type);
};
const scenes = [];
let slideNo = 0;
const mk = (type, extra = {}) => {
  const count = scenes.filter((s) => s.type === type).length + 1;
  const id = `${type === "slide" ? "s" : type[0] + type[1]}-${String(scenes.length + 1).padStart(2, "0")}`;
  const scene = {
    id,
    type,
    title: `${type} ${count}`,
    notes: sentence(30),
    explanation: sentence(18),
    ...extra,
  };
  scenes.push(scene);
  return id;
};
const slide = () => mk("slide", { slideIndex: slideNo++ % visible.length });
const diagram = (nodes) => mk("diagram", { nodes, edges: nodes - 1, beats: 6 });
const sections = {
  A: [
    "owned",
    [...Array.from({ length: 8 }, slide), mk("image"), mk("document")],
  ],
  B: [
    "owned",
    [
      ...Array.from({ length: 6 }, slide),
      diagram(60),
      diagram(60),
      mk("illustration"),
      mk("demo"),
    ],
  ],
  C: ["owned", [...Array.from({ length: 4 }, slide), mk("video"), mk("image")]],
  L1: [
    "linked",
    [
      ...Array.from({ length: 3 }, slide),
      diagram(60),
      mk("illustration"),
      mk("document"),
    ],
  ],
  L2: [
    "linked",
    [...Array.from({ length: 2 }, slide), diagram(60), mk("illustration")],
  ],
  L3: ["linked", [slide(), diagram(23), diagram(23), mk("illustration")]],
};
if (scenes.length !== 40)
  throw new Error(`expected 40 scenes, got ${scenes.length}`);
// instance order: A (L1 nested after its last scene), B (L2 nested), C (L1 again), L3
const instances = [];
const place = (name, parent = null, tag = "") => {
  const inst = {
    id: `${name}${tag}`,
    section: name,
    kind: sections[name][0],
    parent,
    scenes: [...sections[name][1]],
  };
  instances.push(inst);
  return inst;
};
const iA = place("A");
place("L1", iA.id, "@1");
const iB = place("B");
place("L2", iB.id);
const iC = place("C");
place("L1", iC.id, "@2");
place("L3");
const order = [];
const walk = (inst) => {
  for (const sceneId of inst.scenes)
    order.push({ inst: inst.id, scene: sceneId });
  for (const child of instances.filter((i) => i.parent === inst.id))
    walk(child);
};
for (const top of instances.filter((i) => !i.parent)) walk(top);
const stops = order.map((o, n) => ({ n, ...o, key: `${o.inst}/${o.scene}` }));
const connections = [];
stops.forEach((s, n) => {
  if (n)
    connections.push({
      from: stops[n - 1].key,
      to: s.key,
      meaning: "continue",
    });
});
for (let n = 4; n < stops.length - 6; n += 5)
  connections.push({
    from: stops[n].key,
    to: stops[n + 4].key,
    meaning: n % 2 ? "explore" : "goto",
    label: sentence(3),
  });
const typeOf = Object.fromEntries(scenes.map((s) => [s.id, s.type]));
const routes = [
  {
    id: "full",
    name: "Full story",
    default: true,
    stops: stops.map((s) => s.key),
  },
  {
    id: "executive",
    name: "Executive",
    stops: stops
      .filter(
        (s) =>
          ["slide", "image", "video"].includes(typeOf[s.scene]) &&
          s.n % 3 === 0,
      )
      .map((s) => s.key)
      .slice(0, 12),
  },
  {
    id: "technical",
    name: "Technical",
    stops: stops
      .filter(
        (s) =>
          ["diagram", "illustration", "demo", "document"].includes(
            typeOf[s.scene],
          ) || s.n % 4 === 0,
      )
      .map((s) => s.key),
  },
];
const story = {
  note: "RS-26 study 8 synthetic fixture; generated by scripts/spikes/rs26/study8-build.mjs, do not edit",
  counts: {
    scenes: scenes.length,
    sceneInstances: stops.length,
    sections: Object.keys(sections).length,
    sectionInstances: instances.length,
    connections: connections.length,
    routes: routes.length,
  },
  types: Object.fromEntries(
    [
      "slide",
      "diagram",
      "illustration",
      "document",
      "image",
      "demo",
      "video",
    ].map((t) => [t, scenes.filter((s) => s.type === t).length]),
  ),
  scenes: scenes.map(({ slideIndex, ...rest }) => ({
    ...rest,
    ...(slideIndex !== undefined ? { slide: visible[slideIndex].id } : {}),
  })),
  sections: instances.map((i) => ({
    id: i.id,
    section: i.section,
    kind: i.kind,
    parent: i.parent,
    scenes: i.scenes,
  })),
  connections,
  routes,
};
writeFileSync(
  at("../../../tests/fixtures/stories/synthetic-large-story.json"),
  `${JSON.stringify(story, null, 2)}\n`,
);

// ---- scene bodies ----------------------------------------------------------------------------
const bodies = {};
const steps = {};
for (const s of scenes) {
  if (s.type === "slide") {
    const node = visible[s.slideIndex];
    bodies[s.id] =
      `<div class="sc sc-slide">${renderOne({ ...node, id: `${node.id}-${s.id}` }, s.id)}</div>`;
    steps[s.id] = Math.max(0, (node.steps ?? 1) - 1);
  } else if (s.type === "diagram") {
    bodies[s.id] = diagramSvg(s.nodes, s.id);
    steps[s.id] = s.beats;
  } else
    bodies[s.id] = {
      illustration: illustrationSvg,
      document: documentHtml,
      image: imageHtml,
      demo: demoHtml,
      video: videoHtml,
    }[s.type]();
}
for (const [id, html] of Object.entries(bodies))
  writeFileSync(`${outDir}/scenes/${id}.html`, html);

// ---- the photo (a smooth 1920x1080 PNG with sparse noise) ------------------------------------
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};
const W = 1920,
  H = 1080;
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y += 1) {
  const row = y * (W * 3 + 1);
  raw[row] = 0;
  for (let x = 0; x < W; x += 1) {
    const noise = rnd() < 0.02 ? Math.floor(rnd() * 12) : 0;
    raw[row + 1 + x * 3] = (25 + (x >> 4) + noise) & 255;
    raw[row + 2 + x * 3] = (65 + (y >> 3) + noise) & 255;
    raw[row + 3 + x * 3] = (108 + ((x + y) >> 5) + noise) & 255;
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 6 })),
  chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(`${outDir}/assets/photo.png`, png);

// ---- the page --------------------------------------------------------------------------------
const css = presentationStylesheet(manifest).replace(/<\/style/gi, "<\\/style");
const shellCss = `
html,body{margin:0;height:100%;background:#0F2D4F;overflow:hidden}
#stage{position:absolute;left:0;top:0;width:1920px;height:1080px;transform-origin:0 0}
.sc{position:absolute;inset:0;background:#fff;overflow:hidden}
.sc h2{margin:48px;font:600 56px system-ui;color:#19416C}
.sc-diagram svg{position:absolute;left:0;top:0}
.sc-diagram h2{position:relative;z-index:1}
.sc-document{padding:0 220px;font:32px/1.5 system-ui;color:#545659}
.sc-image img,.sc-video img{width:100%;height:100%;object-fit:cover}
.sc-video button{position:absolute;left:880px;top:490px;width:160px;height:100px;font-size:36px}
.sc-demo{font:36px system-ui;padding:48px}
[data-from]{transition:opacity .3s}
.hide-frag{opacity:0}
#map{position:fixed;inset:0;background:#fff;display:none}
#map.open{display:block}
#bar{position:fixed;left:0;right:0;bottom:0;height:40px;background:#fff;display:flex;gap:8px;padding:4px 8px;z-index:5;font:14px system-ui}
`;
const player = String.raw`
(() => {
  const M = JSON.parse(document.getElementById("story").textContent);
  const mode = document.body.dataset.mode;
  const inline = mode === "inline" ? JSON.parse(document.getElementById("bodies").textContent) : null;
  const stage = document.getElementById("stage"), map = document.getElementById("map");
  const byKey = new Map(), sceneBy = new Map(M.scenes.map(s => [s.id, s]));
  let route = M.routes.find(r => r.default), pos = 0, step = 0, mapOpen = false;
  const cache = new Map();
  const stepsOf = id => { const s = sceneBy.get(id); return s.type === "slide" ? M.steps[id] : s.type === "diagram" ? s.beats : 0; };
  const fit = () => { const k = Math.min(innerWidth / 1920, (innerHeight - 40) / 1080); stage.style.transform = "scale(" + k + ")"; };
  const body = async id => {
    if (inline) return inline[id];
    if (!cache.has(id)) cache.set(id, fetch("/scenes/" + id + ".html").then(r => r.text()));
    return cache.get(id);
  };
  const applyStep = () => {
    const root = stage.firstElementChild; if (!root) return;
    root.querySelectorAll("[data-from]").forEach(el => el.classList.toggle("hide-frag", Number(el.dataset.from) > step));
    const cam = root.querySelector("[data-camera]");
    if (cam) {
      const w = root.querySelector("[data-world]"), b = step;
      w.setAttribute("transform", b ? "translate(" + (-b * 60) + " " + (-b * 20) + ") scale(" + (1 + b * 0.1) + ")" : "");
      root.querySelectorAll("[data-n]").forEach(n => n.setAttribute("opacity", b && Number(n.dataset.n) % 6 !== b % 6 ? "0.45" : "1"));
    }
  };
  const show = async () => {
    const key = route.stops[pos], id = key.split("/")[1];
    stage.innerHTML = await body(id);
    applyStep(); sync();
    const next = route.stops[pos + 1]; if (next && !inline) body(next.split("/")[1]);
    return id;
  };
  const sync = () => { stage.offsetWidth; map.offsetWidth; window.__syncAt = performance.now(); };
  const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const api = window.story = {
    async go(i) { pos = Math.max(0, Math.min(route.stops.length - 1, i)); step = 0; const id = await show(); await frames(); return id; },
    async next() { if (step < stepsOf(route.stops[pos].split("/")[1])) { step += 1; applyStep(); sync(); await frames(); return "beat"; } return api.go(pos + 1); },
    async prev() { return api.go(pos - 1); },
    async route(id) { route = M.routes.find(r => r.id === id); return api.go(0); },
    async openMap() { mapOpen = true; map.classList.add("open"); drawMap(); sync(); await frames(); },
    closeMap() { mapOpen = false; map.classList.remove("open"); map.textContent = ""; },
    beatsLeft: () => stepsOf(route.stops[pos].split("/")[1]) - step,
    get pos() { return pos; }, get length() { return route.stops.length; },
    sceneAt: i => route.stops[i].split("/")[1],
    typeAt: i => sceneBy.get(route.stops[i].split("/")[1]).type,
  };
  function drawMap() {
    const stops = M.routes[0].stops, W = innerWidth, H = innerHeight - 40;
    const cols = 12, cw = W / cols, rows = Math.ceil(stops.length / cols), rh = H / (rows + 1);
    const at = new Map(stops.map((k, n) => [k, [(n % cols + 0.5) * cw, (Math.floor(n / cols) + 0.7) * rh]]));
    let svg = '<svg width="' + W + '" height="' + H + '">';
    for (const inst of M.sections) { const ks = stops.filter(k => k.startsWith(inst.id + "/")); if (!ks.length) continue; const p = ks.map(k => at.get(k)); const x0 = Math.min(...p.map(a => a[0])) - cw / 2 + 4, x1 = Math.max(...p.map(a => a[0])) + cw / 2 - 4, y0 = Math.min(...p.map(a => a[1])) - rh / 2 + 4, y1 = Math.max(...p.map(a => a[1])) + rh / 2 - 4; svg += '<rect x="' + x0 + '" y="' + y0 + '" width="' + (x1 - x0) + '" height="' + (y1 - y0) + '" rx="10" fill="none" stroke="#A9B3B6"/><text x="' + (x0 + 8) + '" y="' + (y0 + 14) + '" font-size="12">' + inst.id + "</text>"; }
    for (const c of M.connections) { const a = at.get(c.from), b = at.get(c.to); if (a && b) svg += '<path d="M' + a[0] + " " + a[1] + "C" + (a[0] + 30) + " " + (a[1] - 30) + " " + (b[0] - 30) + " " + (b[1] - 30) + " " + b[0] + " " + b[1] + '" fill="none" stroke="' + (c.meaning === "continue" ? "#A9B3B6" : "#009845") + '"/>'; }
    for (const k of stops) { const [x, y] = at.get(k), s = sceneBy.get(k.split("/")[1]); svg += '<g data-k="' + k + '" transform="translate(' + (x - cw / 2 + 10) + " " + (y - 14) + ')"><rect width="' + (cw - 20) + '" height="28" rx="6" fill="#fff" stroke="#19416C"/><text x="8" y="18" font-size="12">' + s.type + " " + s.id + "</text></g>"; }
    map.innerHTML = svg + "</svg>";
  }
  addEventListener("resize", fit); fit();
  addEventListener("keydown", e => { if (e.key === "ArrowRight") api.next(); else if (e.key === "ArrowLeft") api.prev(); else if (e.key === "m") (mapOpen ? api.closeMap() : api.openMap()); });
  api.go(0).then(() => { window.__ready = performance.now(); });
})();
`;
const storyJson = JSON.stringify({ ...story, steps }).replace(/</g, "\\u003c");
const page = (mode) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RS-26 study 8 ${mode}</title><style>${css}</style><style>${shellCss}</style></head><body data-mode="${mode}"><div id="stage"></div><div id="map"></div><div id="bar">Story player stand-in</div><script type="application/json" id="story">${storyJson}</script>${mode === "inline" ? `<script type="application/json" id="bodies">${JSON.stringify(bodies).replace(/</g, "\\u003c")}</script>` : ""}<script>${player}</script></body></html>`;
writeFileSync(`${outDir}/inline.html`, page("inline"));
writeFileSync(`${outDir}/fetch.html`, page("fetch"));
const size = (s) => Buffer.byteLength(s);
console.log(
  JSON.stringify(
    {
      counts: story.counts,
      types: story.types,
      inlineBytes: size(page("inline")),
      fetchBytes: size(page("fetch")),
      cssBytes: size(css),
      pngBytes: png.length,
      slideBytes: Math.round(
        scenes
          .filter((s) => s.type === "slide")
          .reduce((n, s) => n + size(bodies[s.id]), 0) / 24,
      ),
      diagramBytes: size(bodies[scenes.find((s) => s.type === "diagram").id]),
    },
    null,
    1,
  ),
);
