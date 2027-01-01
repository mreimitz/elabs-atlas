/**
 * DG-652: the slide layouts of a design system started from a PowerPoint. Pure: no I/O, no clock.
 *
 * `slideLayoutsOf(result, options)` reduces what the template reader answers (story-import.mjs
 * `importPresentation`) to plain boxes, colours and names. `withSlideLayouts(story, slides,
 * options)` writes them into the story design every new system starts with
 * (story-template-start.mjs), and answers what was taken and what was not, each with its reason.
 *
 * THE RULE, when several PowerPoint layouts fit one Atlas layout. The reader suggests one Atlas
 * layout for each PowerPoint layout. Then:
 *
 * - The layout listed first in the slide master (the lowest `index`, never the order of an array)
 *   fills the Atlas layout.
 * - `title-content` and `title-content-light` are the exception. The first of their layouts that
 *   carries both a picture along the top edge and a logo at the bottom left goes before an
 *   earlier one without them, because the reader takes the master's footers from it.
 * - A deck with a content layout on a light ground only fills both `title-content` and
 *   `title-content-light` with it. So an Atlas layout takes at most one PowerPoint layout, and
 *   one PowerPoint layout may fill these two.
 * - The reader answers regions for the layout it picked and no other. When that one cannot be
 *   used, the next one does not step in: the Atlas layout stays the starter's.
 *
 * What a taken layout changes: the box of each region it has a placeholder for, and its surface.
 * A region the starter calls optional and the deck has no placeholder for goes; the character
 * budgets, the description and the density stay the starter's. A box is trimmed to the slide.
 *
 * The deck's slide colours go into `tokens` whatever the slide's shape. Layouts, footers and logo
 * go in only from a 16:9 master, which the reader has already scaled to 1920 by 1080. A height
 * up to two pixels off counts as 16:9 (1366 by 768 becomes 1920 by 1079); boxes are trimmed.
 *
 * Deck text is data: names appear only in reasons, cleaned and capped (`cleanText`). The story
 * text is changed through a parsed YAML document and only by numbers, `#rrggbb` values and names
 * this module or the starter defines, so no name of a deck reaches it. Every change is validated
 * by the story design validator (`parseTemplate`); one that fails stays out and the rest go in.
 */
import { isAlias, isMap, parseDocument } from "yaml";
import { cleanText, MAX_IMPORT_LAYOUTS } from "./design-import-common.mjs";
import { parseTemplate } from "./story-template.mjs";

const WIDTH = 1920;
const HEIGHT = 1080;
/** How far a 16:9 slide's height may be off after whole-number slide sizes are scaled. */
const HEIGHT_SLACK = 2;
/** The space a footer line keeps from the logo, and the least width it may be left with. */
const LOGO_GAP = 24;
const MIN_FOOTER_WIDTH = 60;
const HEX = /^#[0-9A-Fa-f]{6}$/;
const FOOTERS = Object.freeze(["footnote", "confidentiality", "page-number"]);
const CONTENT_LAYOUTS = Object.freeze(["title-content", "title-content-light"]);
/** Per ground: the artwork id in the story design, and the surface whose logo it is. */
const LOGOS = Object.freeze([
  ["light", "logo"],
  ["dark", "logo-inverse"],
]);

const own = (object, key) =>
  object && typeof object === "object" && Object.hasOwn(object, key)
    ? object[key]
    : undefined;
const quoted = (text) => `"${text}"`;
const boxOf = (at) =>
  at && ["x", "y", "w", "h"].every((k) => Number.isFinite(at[k]))
    ? { x: at.x, y: at.y, w: at.w, h: at.h }
    : null;

/**
 * The reader's `result` as `{ fits, size, tokens, layouts, footers, logo, leftOut, omitted,
 * pictures }`: `layouts` `[{ layout, name, index, surface, regions }]` the ones picked by the
 * rule above, in the order of the slide master; `leftOut` `[{ key, reason }]`; `pictures` the same
 * with the `index` of the layout each belongs to (null: the slide master); `omitted` how many
 * left-out layouts are past `MAX_IMPORT_LAYOUTS`. `options.logoAt` is the box of the logo the
 * import took, used when the reader found no logo zone; `options.logoParts` the files it took as
 * logos.
 */
export function slideLayoutsOf(result, { logoAt = null, logoParts = [] } = {}) {
  const width = result?.canvas?.width;
  const height = result?.canvas?.height;
  const manifest = result?.manifest ?? {};
  const tokens = Object.fromEntries(
    Object.entries(manifest.tokens ?? {}).filter(([, v]) => HEX.test(v)),
  );
  const slides = {
    fits: width === WIDTH && Math.abs(height - HEIGHT) <= HEIGHT_SLACK,
    size: `${width} by ${height}`,
    tokens,
    layouts: [],
    footers: {},
    logo: null,
    leftOut: [],
    omitted: 0,
    pictures: [],
  };
  if (!slides.fits) return slides;

  const used = new Set();
  const read = [...(result.layouts ?? [])]
    .sort((a, b) => a.index - b.index)
    .map((layout) => {
      const name = cleanText(layout.name) ?? `Layout ${layout.index}`;
      const label = used.has(name) ? `${name} (${layout.index})` : name;
      used.add(label);
      return { ...layout, label };
    });
  // The reader names its pick by the raw layout name; the master's order settles a double name.
  const pickOf = (atlas) => {
    const source = own(result.draftSources, atlas);
    if (typeof source !== "string") return null;
    const named = read.filter((l) => l.name === source);
    return (
      named.find((l) => l.suggested === atlas) ??
      (CONTENT_LAYOUTS.includes(atlas)
        ? named.find((l) => CONTENT_LAYOUTS.includes(l.suggested))
        : null) ??
      null
    );
  };
  const picks = new Map();
  for (const atlas of Object.keys(manifest.layouts ?? {})) {
    const pick = pickOf(atlas);
    const draft = own(manifest.layouts, atlas);
    if (!pick || !draft) continue;
    picks.set(atlas, pick);
    slides.layouts.push({
      layout: atlas,
      name: pick.label,
      index: pick.index,
      surface: draft.surface,
      regions: Object.fromEntries(
        Object.entries(draft.regions ?? {}).map(([region, def]) => [
          region,
          boxOf(def?.at),
        ]),
      ),
    });
  }
  slides.layouts.sort(
    (a, b) => a.index - b.index || (a.layout < b.layout ? -1 : 1),
  );

  const taken = new Set([...picks.values()].map((l) => l.index));
  const rest = read.filter((l) => !taken.has(l.index));
  slides.omitted = Math.max(0, rest.length - MAX_IMPORT_LAYOUTS);
  for (const layout of rest.slice(0, MAX_IMPORT_LAYOUTS)) {
    const pick = picks.get(layout.suggested);
    slides.leftOut.push({
      key: layout.label,
      reason: pick
        ? `The slide layout ${layout.suggested} is already filled from ${quoted(pick.label)}.`
        : `It was read as the slide layout ${layout.suggested}, but the first layout of that kind has no placeholder for its main area.`,
    });
  }

  for (const zone of FOOTERS) {
    const at = boxOf(own(result.zones, zone));
    if (at) slides.footers[zone] = at;
  }
  slides.logo = boxOf(own(result.zones, "logo")) ?? boxOf(logoAt);

  // What the picked layouts and the master carry besides placeholders. Each layout brings its own
  // list, so one with the same name is never mixed up with it. The layouts left out are named whole.
  const carried = (source, index, label, where) => {
    const add = (shape, reason) =>
      slides.pictures.push({
        index,
        key: `${label}: ${cleanText(shape) ?? "picture"}`,
        reason,
      });
    const finding = (row) =>
      add(
        row.shape,
        `Not taken ${index === null ? "from the slide master" : "into the slide layout"}: ${cleanText(row.reason) ?? "not supported"}.${row.detail ? ` ${cleanText(row.detail)}` : ""}`,
      );
    for (const { name, part, top, notes } of source?.unplaced ?? [])
      if (part === null)
        add(
          name,
          `Filled shapes ${where} are not placed on the slides. Add the shape to the layout in the story design.`,
        );
      else if (logoParts.includes(part) && !top) notes.forEach(finding);
      else
        add(
          name,
          `Pictures ${where} are not placed on the slides. Add the picture to the layout in the story design.`,
        );
    for (const row of source?.notImported ?? []) finding(row);
  };
  for (const layout of new Set(picks.values()))
    carried(layout, layout.index, layout.label, "inside a slide layout");
  carried(result.master, null, "Slide master", "on the slide master");
  return slides;
}

/** `at` trimmed to the slide in whole pixels, or null when nothing of it is on the slide. */
function onSlide(at) {
  if (!boxOf(at)) return null;
  const x = Math.max(0, Math.round(at.x));
  const y = Math.max(0, Math.round(at.y));
  const w = Math.min(WIDTH, Math.round(at.x + at.w)) - x;
  const h = Math.min(HEIGHT, Math.round(at.y + at.h)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

const overlap = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Footer box `at` moved clear of the logo, sideways; null when too little of it is left. */
function besideLogo(at, logo) {
  if (!overlap(at, logo)) return at;
  const right = at.x + at.w;
  const next =
    logo.x + logo.w / 2 <= at.x + at.w / 2
      ? { ...at, x: logo.x + logo.w + LOGO_GAP }
      : { ...at };
  next.w =
    (next.x === at.x ? Math.min(right, logo.x - LOGO_GAP) : right) - next.x;
  return next.w >= MIN_FOOTER_WIDTH ? next : null;
}

function writeBox(map, at) {
  for (const key of ["x", "y", "w", "h"]) map.set(key, at[key]);
}

/**
 * Gives each layout regions of its own: the starter writes `title-content-light` as an alias of
 * `title-content`'s, and one box must not move the other.
 */
function detachRegions(doc) {
  const layouts = doc.get("layouts").items.map((pair) => pair.value);
  for (const layout of layouts) {
    const regions = layout.get("regions", true);
    if (isAlias(regions)) layout.set("regions", regions.resolve(doc).clone());
  }
  for (const layout of layouts) delete layout.get("regions", true).anchor;
}

/** What keeps `taken` out of `start` (the starter's manifest), in plain words, or null. */
function problemOf(taken, start) {
  const layout = own(start.layouts, taken.layout);
  if (!layout) return "The story design has no slide layout of this kind.";
  for (const [name, region] of Object.entries(layout.regions)) {
    const has = Object.hasOwn(taken.regions, name);
    if (!has && (region.required || layout.main === name))
      return `The slide layout ${taken.layout} needs an area for ${name}, and this layout has no placeholder for it.`;
    if (has && !onSlide(taken.regions[name]))
      return `Its area for ${name} lies outside the slide.`;
  }
  return null;
}

function writeLayout(doc, taken, start) {
  detachRegions(doc);
  const layout = doc.getIn(["layouts", taken.layout]);
  const regions = layout.get("regions");
  const starter = start.layouts[taken.layout];
  for (const name of Object.keys(starter.regions))
    if (Object.hasOwn(taken.regions, name))
      writeBox(regions.get(name).get("at"), onSlide(taken.regions[name]));
    else regions.delete(name);
  if (!Object.hasOwn(start.surfaces, taken.surface)) return;
  layout.set("surface", taken.surface);
  layout.set(
    "surfaces",
    doc.createNode([...new Set([taken.surface, ...starter.surfaces])], {
      flow: true,
    }),
  );
}

/**
 * Story design text `story` with `slides` (`slideLayoutsOf`) written in. `logos` `{ light, dark }`
 * are the slugs of the theme's own logo pictures; a story design draws a picture of its theme by
 * `design/<slug>`, so the logo needs no copy.
 *
 * Answers `{ text, taken, leftOut }`: `taken` `[{ layout, name, index }]` the Atlas layouts
 * filled, `leftOut` `[{ key, reason }]`. `text` validates whenever `story` does; when nothing
 * goes in it is `story`, unchanged.
 */
export function withSlideLayouts(story, slides, { logos = {} } = {}) {
  const leftOut = [];
  const out = (key, reason) => leftOut.push({ key, reason });
  const start = parseTemplate(story).manifest;
  if (!start || !slides) return { text: story, taken: [], leftOut };

  let text = story;
  const attempt = (changes) => {
    try {
      const doc = parseDocument(text);
      for (const { write } of changes) write(doc);
      const next = doc.toString({ lineWidth: 0 });
      if (!parseTemplate(next).manifest) return false;
      text = next;
      return true;
    } catch {
      return false;
    }
  };

  const changes = [];
  const tokens = Object.entries(slides.tokens ?? {}).filter(
    ([role, value]) => Object.hasOwn(start.tokens, role) && HEX.test(value),
  );
  if (tokens.length)
    changes.push({
      key: "Slide colours",
      write: (doc) => {
        for (const [role, value] of tokens) doc.setIn(["tokens", role], value);
      },
    });

  if (!slides.fits)
    out(
      "Slide size",
      `The slides of this file are not 16:9 (${slides.size} at Atlas's width), so the story design keeps its starter layouts.`,
    );
  else {
    const footers = {};
    for (const zone of FOOTERS) {
      const at = onSlide(own(slides.footers, zone)) ?? own(start.fixed, zone);
      if (at) footers[zone] = { x: at.x, y: at.y, w: at.w, h: at.h };
    }
    const pieces = LOGOS.filter(([ground]) => logos[ground]);
    const logo = pieces.length ? onSlide(slides.logo) : null;
    const beside = logo
      ? Object.entries(footers).map(([z, at]) => [z, besideLogo(at, logo)])
      : [];
    const placed = logo !== null && beside.every(([, at]) => at);
    if (placed) {
      Object.assign(footers, Object.fromEntries(beside));
      if (!logos.light)
        out(
          "Logo",
          "The file only has a logo made for dark slides, and light slides show it too. Check that it can be seen on them, or add a logo for light slides.",
        );
    } else if (pieces.length)
      out(
        "Logo",
        logo
          ? "The logo would cover a footer line, so it is in the theme but not on the slides."
          : "The file gives the logo no place on the slide, so it is in the theme but not on the slides.",
      );
    changes.push({
      key: "Footers and logo",
      write: (doc) => {
        for (const [zone, at] of Object.entries(footers)) {
          const node = doc.getIn(["fixed", zone]);
          if (isMap(node)) writeBox(node, at);
        }
        if (!placed) return;
        for (const [ground, id] of pieces)
          doc.setIn(
            ["artwork", id],
            doc.createNode(
              {
                ref: `design/${logos[ground]}`,
                anchor: logo.x + logo.w / 2 > WIDTH / 2 ? "right" : "left",
                flip: false,
              },
              { flow: true },
            ),
          );
        doc.setIn(
          ["fixed", "logo"],
          doc.createNode(
            { ...logo, logo: Object.fromEntries(pieces) },
            { flow: true },
          ),
        );
      },
    });
  }

  for (const layout of slides.fits ? slides.layouts : []) {
    const problem = problemOf(layout, start);
    if (problem) out(layout.name, problem);
    else
      changes.push({
        key: layout.name,
        layout,
        write: (doc) => writeLayout(doc, layout, start),
      });
  }

  // All at once; only when that does not validate, one at a time to find what does not fit.
  const good =
    !changes.length || attempt(changes)
      ? changes
      : changes.filter((change) => {
          if (attempt([change])) return true;
          out(change.key, "The story design would not be valid with it.");
          return false;
        });
  for (const row of slides.leftOut ?? []) out(row.key, row.reason);
  const taken = good
    .filter((change) => change.layout)
    .map(({ layout: { layout, name, index } }) => ({ layout, name, index }));
  const indexes = new Set(taken.map((t) => t.index));
  for (const row of slides.pictures ?? [])
    if (row.index === null || indexes.has(row.index)) out(row.key, row.reason);
  return { text, taken, leftOut };
}
