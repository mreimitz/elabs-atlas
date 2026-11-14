/**
 * The template preview (DG-222 hardened check 7): from a template manifest alone, a story
 * whose slides show every layout with generated sample content on every surface the layout
 * allows, and every primitive on every surface where a layout lets primitives sit. The sample
 * text is derived from the slot schema and the budgets (about half of each budget, so no budget
 * warning fires) and is deterministic: the same manifest gives byte-identical output.
 *
 * The preview goes through the real path: the generated source is compiled with the contract
 * derived from the manifest (`compilePresentation`) and each compiled slide is rendered by the
 * static renderer (`renderSlide`). Pure and client-safe (no Node built-ins).
 *
 * Every preview slide carries `data-preview` (`layout` or `primitive`), and the renderer's
 * `data-layout`, `data-surface` and `data-primitive` attributes, so a browser walk can check
 * that each id is present and visible.
 */
import { compilePresentation } from "./story-compile.mjs";
import {
  escapeHtml,
  presentationStylesheet,
  renderSlide,
  slideDocument,
} from "./story-render.mjs";
import { contractFromManifest, templateVocabulary } from "./story-template.mjs";

/** Neutral sample words, cycled; no brand or company names. */
const WORDS = [
  "Clear",
  "answers",
  "from",
  "connected",
  "data",
  "for",
  "every",
  "team",
  "with",
  "trusted",
  "insight",
  "and",
  "faster",
  "decisions",
  "across",
  "the",
  "whole",
  "business",
];
const VALUES = ["42%", "3x", "12 min", "98%", "7", "<1 Year"];
export const PREVIEW_IMAGE = "asset:template-preview-image";
/**
 * A neutral stand-in picture for `PREVIEW_IMAGE` (a caller's `resolve` may return it): a
 * translucent frame with a mountain line, no colour of its own, so it reads on every surface.
 */
export const PREVIEW_IMAGE_URL = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300" preserveAspectRatio="none"><rect width="400" height="300" fill-opacity="0.18"/><path d="M0 300 L140 150 L220 230 L290 170 L400 300 Z" fill-opacity="0.3"/></svg>',
)}`;
/** The page around the slides: its padding and the gap between slides, in canvas px. */
const PAGE_GAP = 40;

/** Deterministic words that fill about half of `max` characters (at least one word). */
export function sampleText(max, seed = 0, share = 0.5) {
  const budget = Math.max(4, Math.floor((max ?? 40) * share));
  const words = [];
  let length = 0;
  for (let i = 0; i < WORDS.length * 2; i += 1) {
    const word = WORDS[(seed + i) % WORDS.length];
    const next = length + (words.length ? 1 : 0) + word.length;
    if (next > budget) {
      if (words.length) break;
      continue;
    }
    words.push(word);
    length = next;
  }
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const quoted = (value) => `"${String(value).replace(/"/g, "")}"`;
const humanise = (id) =>
  id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " ");

/** The contract the preview compiles against (icons added when the caller lists them). */
export function previewContract(manifest, { icons } = {}) {
  return contractFromManifest(manifest, icons ? { icons } : {});
}

/** The first catalog icon the caller made available, as `set/name`, or null. */
function firstIcon(icons) {
  for (const [set, names] of Object.entries(icons ?? {}))
    if (Array.isArray(names) && names.length) return `${set}/${names[0]}`;
  return null;
}

/** Sample attribute values of a primitive from its typed schema; `index` varies enum choices. */
function sampleAttributes(def, { index, icon, seed }) {
  const out = [];
  for (const [key, type] of Object.entries(def.attributes ?? {})) {
    switch (type.type) {
      case "string":
        out.push(
          `${key}=${quoted(key === "value" && (type.max ?? 12) <= 12 ? VALUES[index % VALUES.length] : sampleText(type.max ?? 32, seed + key.length))}`,
        );
        break;
      case "enum": {
        const values = type.values ?? [];
        const value =
          index === 0 && type.default !== undefined
            ? type.default
            : values[index % values.length];
        if (value !== undefined) out.push(`${key}=${quoted(value)}`);
        break;
      }
      case "int":
        out.push(`${key}=${type.min ?? 1}`);
        break;
      case "boolean":
        out.push(`${key}=true`);
        break;
      case "icon":
        if (icon) out.push(`${key}=${icon}`);
        break;
      case "image":
        out.push(`${key}=${PREVIEW_IMAGE}`);
        break;
      case "image-list": {
        const cols = def.attributes.cols?.min ?? 3;
        out.push(`${key}=${quoted(Array(cols).fill(PREVIEW_IMAGE).join(","))}`);
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** Markdown body within a primitive's body budget (paragraph or bullets). */
function sampleBody(body, seed) {
  if (body?.bullets)
    return [0, 1, 2]
      .slice(0, Math.min(body.bullets, 2))
      .map(
        (i) =>
          `- ${sampleText(Math.min(body.max ?? 80, 80) / 2, seed + i * 3)}`,
      )
      .join("\n");
  return sampleText(Math.min(body?.max ?? 80, 120), seed);
}

/**
 * The source lines of one sample primitive and its required children. `parents` decides which
 * children are allowed; containers without a body schema get a short paragraph.
 */
function samplePrimitive(manifest, id, options, index = 0, depth = 0) {
  const def = manifest.primitives[id];
  const attributes = sampleAttributes(def, {
    index,
    icon: options.icon,
    seed: index * 5 + id.length,
  });
  const head = `${def.form === "leaf" ? "::" : ":::"}${id}${attributes.length ? `{${attributes.join(" ")}}` : ""}`;
  if (def.form === "leaf") return [head];
  const lines = [head];
  if (def.children && depth < 3) {
    const kinds = def.children.of;
    const count = Math.max(def.children.min ?? 2, kinds.length);
    for (let i = 0; i < count; i += 1)
      lines.push(
        ...samplePrimitive(
          manifest,
          kinds[i % kinds.length],
          options,
          i,
          depth + 1,
        ),
      );
  } else if (def.body) lines.push(sampleBody(def.body, index * 7 + id.length));
  else lines.push(sampleText(60, index * 7 + id.length));
  lines.push(":::");
  return lines;
}

/** A leaf primitive a box may hold, for positionable regions; null when none. */
function boxLeaf(manifest) {
  return (
    Object.entries(manifest.primitives ?? {}).find(
      ([, def]) => def.form === "leaf" && (def.parents ?? []).includes("box"),
    )?.[0] ?? null
  );
}

/** Sample content of one region from its slot schema. */
function sampleRegion(manifest, name, def, options, seed) {
  switch (def.type) {
    case "inline": {
      const text = sampleText(def.max ?? 40, seed);
      if (def.mark === "key-phrase") {
        const words = text.split(" ");
        const at = words.length > 1 ? words.length - 1 : 0;
        words[at] = `==${words[at]}==`;
        return [words.join(" ")];
      }
      return [text];
    }
    case "lines":
      return Array.from({ length: def.max ?? 2 }, (_, i) =>
        sampleText(def.each ?? 30, seed + i * 4),
      );
    case "list": {
      const count = Math.max(def.min ?? 3, Math.min(4, def.max ?? 4));
      return Array.from(
        { length: count },
        (_, i) => `${i + 1}. ${sampleText(40, seed + i * 3)}`,
      );
    }
    case "image":
      return [`::image{ref=${PREVIEW_IMAGE} alt=${quoted(humanise(name))}}`];
    case "blocks": {
      const text = [
        sampleText(80, seed),
        "",
        `- ${sampleText(40, seed + 2)}`,
        `- ${sampleText(40, seed + 5)}`,
        `- ${sampleText(40, seed + 8)}`,
      ];
      const leaf = boxLeaf(manifest);
      if (!def.positionable || !(def.allow ?? []).includes("box") || !leaf)
        return text;
      const attributes = sampleAttributes(manifest.primitives[leaf], {
        index: 0,
        icon: options.icon,
        seed,
      });
      return [
        ":::box{x=0 y=0 w=48 h=100}",
        ...text,
        ":::",
        `:::box{x=52 y=0 w=48 h=100 primitive=${leaf} ${attributes.join(" ")}}`,
        ":::",
      ];
    }
    default:
      return [];
  }
}

/** One slide's source: header, the title/subtitle headings, then each region in a `::slot`. */
function slideSource({ id, layoutId, surface, artwork, regions }) {
  const header = [`#${id}`, `layout=${layoutId}`, `surface=${surface}`];
  if (artwork) header.push(`artwork=${artwork}`);
  const lines = [`--- {${header.join(" ")}}`];
  for (const [name, content] of regions) {
    if (name === "title" || name === "subtitle") {
      lines.push(`${name === "title" ? "#" : "##"} ${content.join(" ")}`);
      continue;
    }
    lines.push(`::slot{name=${name}}`, ...content);
  }
  return lines.join("\n");
}

/** The layout a primitive slide uses on `surface`: the kind's default first, else any with a primitives region. */
function primitiveLayout(manifest, surface) {
  const allows = ([, layout]) =>
    (layout.surfaces ?? [layout.surface]).includes(surface) &&
    Object.values(layout.regions).some(
      (r) => r.type === "blocks" && (r.allow ?? []).includes("primitives"),
    );
  const defaults = Object.values(manifest.kinds ?? {}).map(
    (k) => k.defaultLayout,
  );
  const entries = Object.entries(manifest.layouts ?? {});
  return (
    entries.find((e) => defaults.includes(e[0]) && allows(e)) ??
    entries.find(allows) ??
    null
  );
}

/** The surfaces on which primitives can be shown: those of layouts with a primitives region. */
export function primitiveSurfaces(manifest) {
  const surfaces = [];
  for (const layout of Object.values(manifest.layouts ?? {}))
    for (const surface of layout.surfaces ?? [layout.surface])
      if (!surfaces.includes(surface) && primitiveLayout(manifest, surface))
        surfaces.push(surface);
  return surfaces;
}

/** Primitives that may sit directly in a region (the others appear inside their parents). */
const rootPrimitives = (manifest) =>
  Object.entries(manifest.primitives ?? {})
    .filter(([, def]) => (def.parents ?? []).includes("@region"))
    .map(([id]) => id);

/**
 * The preview presentation's source and the description of each slide:
 * `{ source, slides: [{ id, kind: "layout" | "primitive", layout, surface, primitive? }] }`.
 * `options.icons` `{ [set]: [name, …] }` the catalog icons available (adds icons to the samples).
 */
export function previewSource(manifest, { icons } = {}) {
  const icon = firstIcon(icons);
  const options = { icon };
  const kindId = Object.keys(manifest.kinds ?? {})[0];
  const kind = kindId ? manifest.kinds[kindId] : null;
  const front = [
    "---",
    `kind: ${kindId}`,
    `template: ${manifest.template}`,
    `template-version: ${manifest.version}`,
    "title: Template preview",
    ...(kind?.fields ?? []).map(
      (field) => `${field}: ${quoted(humanise(field))}`,
    ),
    "---",
  ];
  const slides = [];
  const sources = [];
  let seed = 0;
  for (const [layoutId, layout] of Object.entries(manifest.layouts ?? {})) {
    (layout.surfaces ?? [layout.surface]).forEach((surface, i) => {
      const id = `s-layout-${layoutId}-${surface}`;
      const variants = layout.artwork ?? [];
      const regions = Object.entries(layout.regions).map(([name, def]) => [
        name,
        sampleRegion(manifest, name, def, options, (seed += 3)),
      ]);
      sources.push(
        slideSource({
          id,
          layoutId,
          surface,
          artwork: variants.length ? variants[i % variants.length] : null,
          regions,
        }),
      );
      slides.push({ id, kind: "layout", layout: layoutId, surface });
    });
  }
  for (const surface of primitiveSurfaces(manifest)) {
    const [layoutId, layout] = primitiveLayout(manifest, surface);
    for (const primitive of rootPrimitives(manifest)) {
      const id = `s-primitive-${primitive}-${surface}`;
      const main =
        layout.main ??
        Object.entries(layout.regions).find(([, r]) => r.type === "blocks")[0];
      const regions = [];
      for (const [name, def] of Object.entries(layout.regions)) {
        if (name === main)
          regions.push([name, samplePrimitive(manifest, primitive, options)]);
        else if (name === "title") regions.push([name, [humanise(primitive)]]);
        else if (name === "subtitle")
          regions.push([name, [`${humanise(surface)} surface`]]);
        else if (def.required)
          regions.push([
            name,
            sampleRegion(manifest, name, def, options, (seed += 3)),
          ]);
      }
      sources.push(slideSource({ id, layoutId, surface, regions }));
      slides.push({
        id,
        kind: "primitive",
        layout: layoutId,
        surface,
        primitive,
      });
    }
  }
  return { source: `${front.join("\n")}\n\n${sources.join("\n\n")}\n`, slides };
}

/**
 * The preview: the source compiled with the derived contract and each slide rendered.
 * Returns `{ source, contract, diagnostics, slides: [{ id, kind, layout, surface, primitive?,
 * html }] }`; `options` are `previewSource`'s plus `renderSlide`'s (`resolve`, `icon`, …).
 */
export function buildPreview(manifest, options = {}) {
  const contract = previewContract(manifest, options);
  const { source, slides } = previewSource(manifest, options);
  // The generated source embeds no Atlas item, so no resolver is needed; a preview checks as a
  // save does (DG-224: L-301 would warn, never refuse).
  const compiled = compilePresentation(source, contract, null, {
    purpose: "save",
  });
  const vocabulary = templateVocabulary(manifest);
  const iconCache = new Map();
  const nodes = new Map(compiled.tree.slides.map((node) => [node.id, node]));
  return {
    source,
    contract,
    diagnostics: compiled.diagnostics,
    slides: slides.map((slide, index) => {
      const html = renderSlide(nodes.get(slide.id), manifest, {
        ...options,
        vocabulary,
        iconCache,
        number: index + 1,
      }).replace(
        /^<div /,
        `<div data-preview="${slide.kind}"${slide.primitive ? ` data-preview-primitive="${escapeHtml(slide.primitive)}"` : ""} `,
      );
      return { ...slide, html };
    }),
  };
}

/**
 * The preview as one static HTML page (the route serves this; the browser test opens it):
 * `{ html, preview }`. The slides stand one below the other at canvas size.
 */
export function previewDocument(manifest, options = {}) {
  const preview = buildPreview(manifest, options);
  // A page of its own, with no app around it: it takes the font smoothing the player's stage inherits
  // from the app's token sheet, so its small text weighs what the slide's does.
  const stylesheet = presentationStylesheet(manifest, {
    base: `body { margin: 0; -webkit-font-smoothing: antialiased; display: flex; flex-direction: column; gap: ${PAGE_GAP}px; padding: ${PAGE_GAP}px; }`,
  });
  return {
    preview,
    html: slideDocument({
      stylesheet,
      slides: preview.slides.map((slide) => slide.html),
      title: `${manifest.template} ${manifest.version} preview`,
    }),
  };
}

/**
 * The size of the page `previewDocument` draws for `count` slides, in canvas px: the slides one
 * below the other with the page's padding around and its gap between them. A host that shows the
 * page scaled (the template asset's preview) sizes its frame by it.
 */
export function previewPageSize(manifest, count) {
  const { width, height } = manifest.canvas;
  const n = Math.max(0, Math.floor(count));
  return {
    width: width + 2 * PAGE_GAP,
    height: PAGE_GAP + n * (height + PAGE_GAP),
  };
}
