/**
 * DG-325: how a slide's look follows from its stored design: which type step a region takes, its
 * leading, weight and colour role, how artwork sits on the slide and which logo a surface takes.
 * Pure and import-free, so the slide engine (`story-render.mjs`) and the Design area's canvas
 * (`src/design/`) read one set of rules without the canvas pulling in the engine.
 */

/** Line height of titles; a divider title takes `display` when two such lines fit its region. */
export const TITLE_LEADING = 1.15;

/** Line heights: the slide's own, an `inline` region's and a fixed zone's. */
export const LEADING = Object.freeze({ slide: 1.25, inline: 1.1, fixed: 1.2 });

/**
 * The type-scale step of a region by its name. The title of a layout with artwork variants (cover,
 * divider) uses `display` when two lines of it fit the region's height, else `title`. The manifest
 * carries the steps' sizes (`scale`) and each region's geometry, but no step per region, so this
 * engine default stays here, keyed by the contract's generic region names; a region it does not
 * list takes the surrounding size.
 */
export const REGION_SCALE = Object.freeze({
  title: "title",
  subtitle: "subtitle",
  kicker: "lead",
  presenter: "card-title",
  date: "small",
  items: "lead",
  quote: "lead",
  attribution: "card-title",
  cta: "title",
  contact: "body",
});

/** The type-scale step a layout's region takes: its own `scale` (DG-429), else `REGION_SCALE`. */
export function regionStep(name, def, layout, scale = {}) {
  if (typeof def.scale === "string" && Object.hasOwn(scale, def.scale))
    return def.scale;
  return name === "title" &&
    (layout?.artwork ?? []).length &&
    def.at.h >= 2 * TITLE_LEADING * (scale.display ?? Infinity)
    ? "display"
    : REGION_SCALE[name];
}

/**
 * Artwork on a slide, as CSS declarations: the layer over the whole slide, the box every anchored
 * piece shares, each anchor (an edge at full height and natural width, or full-bleed), and flip.
 */
export const ARTWORK_PLACEMENT = Object.freeze({
  layer:
    "position: absolute; inset: 0; overflow: hidden; pointer-events: none;",
  anchored: "position: absolute; top: 0; height: 100%; display: block;",
  left: "left: 0; width: auto; max-width: none;",
  right: "right: 0; width: auto; max-width: none;",
  full: "left: 0; width: 100%; object-fit: cover;",
  flip: "transform: scaleX(-1);",
});

/** How far above the footer band a piece clear of it has faded out, canvas px. */
const FOOTER_FADE = 64;

/** Where the footer band starts: the top of the fixed logo and text zones, or null with none. */
export function footerBandTop(manifest) {
  const tops = Object.values(manifest.fixed ?? {})
    .filter((zone) => zone.logo || zone.text)
    .map((zone) => zone.y)
    .filter(Number.isFinite);
  return tops.length ? Math.min(...tops) : null;
}

/**
 * What a stored piece's own entry adds to its place, as CSS declarations: its width. A panel's file
 * says only `preserveAspectRatio="none"`, so an image with no width takes the browser's 300 px.
 */
export function artworkShape(piece) {
  return Number.isFinite(piece?.width) ? `width: ${piece.width}px;` : "";
}

/** The custom property a footer cover takes its ground from: the surface's background. */
export const COVER_GROUND = "--pr-r-ground";

/**
 * A piece clear of the footers fades into the slide's ground where the footer band starts, as the
 * CSS declarations of a cover painted over the art and under everything else. A cover and not a
 * mask, because Chromium's PDF output drops `mask-image`: the art would run through the footers in
 * every exported deck. A piece not asking for it, or a design without a footer band, gets "". A
 * number says where the fade ends instead of the band's top, for art with a solid shape the band's
 * own edge would cut through.
 */
export function footerCover(manifest, piece) {
  const clear = piece?.clearOfFooter;
  const top = !clear
    ? null
    : Number.isFinite(clear)
      ? clear
      : footerBandTop(manifest);
  if (top === null) return "";
  return `position: absolute; left: 0; right: 0; top: ${top - FOOTER_FADE}px; bottom: 0; background-image: linear-gradient(to bottom, transparent, var(${COVER_GROUND}) ${FOOTER_FADE}px);`;
}

/** The region a customer's logo fills, where a layout has one. */
export const CUSTOMER_LOGO = "customer-logo";

/**
 * A piece clear of a customer logo fades into the slide's ground from the top edge, solid down to
 * the bottom of the logo's region, as the CSS declarations of a cover over the art: a cover for the
 * same reason as `footerCover`. The engine draws it only on a slide that has a customer logo, so a
 * slide without one keeps its art whole. A layout without the region, or a piece not asking for the
 * fade, gets "".
 */
export function customerLogoCover(layout, piece) {
  const box = layout?.regions?.[CUSTOMER_LOGO]?.at;
  if (piece?.clearOfCustomerLogo !== true || !box) return "";
  const solid = box.y + box.h;
  return `position: absolute; left: 0; right: 0; top: 0; height: ${solid + FOOTER_FADE}px; background-image: linear-gradient(to bottom, var(${COVER_GROUND}) ${solid}px, transparent);`;
}

/**
 * A piece whose crisp edges a fade would cut along a flat line moves down instead, on the same
 * condition as the cover: `clearOfCustomerLogo: { shift }`, in canvas px. The declarations move the
 * picture by `top`, because its mirroring is a `transform`; the art layer clips what leaves the
 * canvas and its footer fade stays where it is. A layout without the region, or a piece not asking
 * for the move, gets "".
 */
export function customerLogoShift(layout, piece) {
  const shift = piece?.clearOfCustomerLogo?.shift;
  if (!Number.isInteger(shift) || !layout?.regions?.[CUSTOMER_LOGO]?.at)
    return "";
  return `top: ${shift}px;`;
}

const LOGO_REGION = /(?:^|-)logo$/;

/**
 * An image region named for a logo shows the whole mark, whatever its shape, where decoration
 * crops to fill: the CSS declarations for its picture, or "" for any other region. A mark narrower
 * or flatter than its box stands on the box's outer edge, the right edge for a box in the canvas's
 * right half and the left edge otherwise, and centred on the box's height.
 */
export function logoRegionFit(name, region, canvasWidth) {
  if (region?.type !== "image" || !LOGO_REGION.test(name)) return "";
  const box = region.at;
  const side = box && box.x + box.w / 2 > canvasWidth / 2 ? "right" : "left";
  return `object-fit: contain; object-position: ${side} center;`;
}

/**
 * The fixed zones as a layout draws them: `fixed`, with what `layouts.<id>.fixed` says for this
 * layout over it, and without a zone it sets to `false`. The agenda's band is why it may move one:
 * its logo and footers sit on another ground. Cover, section and end leave out the contrail because
 * their art runs the top edge: Atlas's decision until it is confirmed against the master.
 */
export function fixedFor(manifest, layoutId) {
  const own = manifest.layouts?.[layoutId]?.fixed ?? {};
  return Object.fromEntries(
    Object.entries(manifest.fixed ?? {})
      .filter(([name]) => !Object.hasOwn(own, name) || own[name] !== false)
      .map(([name, zone]) => {
        const change = Object.hasOwn(own, name) ? own[name] : null;
        if (!change) return [name, zone];
        return [
          name,
          {
            ...zone,
            ...change,
            ...(change.logo ? { logo: { ...zone.logo, ...change.logo } } : {}),
          },
        ];
      }),
  );
}

/** A list on a slide, as CSS declarations: indented, its items a spacing step apart. */
export function listRule(manifest) {
  const steps = Object.values(manifest.vocabulary?.spacing ?? {})
    .filter(Number.isFinite)
    .sort((x, y) => x - y);
  return `padding-left: 1.2em; display: flex; flex-direction: column; gap: ${steps[0] ?? 8}px;`;
}

/** The surface roles of the manifest, filled in for surfaces that declare only some. */
export function surfaceRoles(manifest, surface) {
  const surfaces = manifest.surfaces ?? {};
  const own = surfaces[surface] ?? surfaces[manifest.defaultSurface] ?? {};
  const ink = own.ink;
  return {
    background: own.background,
    ink,
    title: own.title ?? ink,
    subtitle: own.subtitle ?? ink,
    iconBase: own.iconBase ?? ink,
    iconAccent: own.iconAccent ?? ink,
    keyPhrase: own.keyPhrase ?? manifest.title?.keyPhrase ?? "accent",
  };
}

/** Whether the manifest's `contrast.forbidden` rules out this ink on this surface's background. */
function forbiddenOn(manifest, ink, surface) {
  const background = surfaceRoles(manifest, surface).background;
  return (manifest.contrast?.forbidden ?? []).some(
    (pair) => pair.ink?.includes(ink) && pair.on?.includes(background),
  );
}

/** The logo variant for a surface; surfaces without one take the variant of a surface with the same ink. */
export function logoFor(zone, manifest, surface) {
  const logos = zone.logo ?? {};
  if (logos[surface]) return logos[surface];
  const ink = surfaceRoles(manifest, surface).ink;
  const match = Object.keys(logos).find(
    (other) => surfaceRoles(manifest, other).ink === ink,
  );
  return logos[match ?? manifest.defaultSurface] ?? Object.values(logos)[0];
}

/**
 * What a layout's part CSS (`parts.<layout>.css`) writes for one region: its weight, its leading,
 * and its colour when that is a role. Only the plain declarations the Design area's canvas can
 * follow.
 */
function partLook(css, name) {
  if (typeof css !== "string") return {};
  const look = {};
  const rules = [];
  // One pass over the text, so a stored stylesheet's length never costs more than its reading.
  // A selector is the text since the last brace; a rule ends at the next `}` with no brace
  // between.
  let selector = null;
  let start = 0;
  for (let at = 0; at < css.length; at += 1) {
    const brace = css[at];
    if (brace !== "{" && brace !== "}") continue;
    const text = css.slice(start, at);
    if (brace === "{") selector = text;
    else {
      if (selector) rules.push([selector, text]);
      selector = null;
    }
    start = at + 1;
  }
  for (const [ruleSelector, body] of rules) {
    if (!ruleSelector.includes(`[data-region="${name}"]`)) continue;
    const weight = /font-weight:\s*(\d+)/.exec(body)?.[1];
    if (weight) look.weight = Number(weight);
    const leading = /line-height:\s*([\d.]+)/.exec(body)?.[1];
    if (leading) look.leading = Number(leading);
    const colour = /(?:^|[;\s])color:\s*var\(--pr-([a-z0-9-]+)\)/.exec(
      body,
    )?.[1];
    if (colour) look.colour = colour;
  }
  return look;
}

/**
 * The weight a title or subtitle shows. The compiler makes them `h1` and `h2`, and a heading keeps
 * the browser's own bold: the weight the stylesheet sets on their regions does not reach them.
 */
const HEADING_WEIGHT = 700;

/**
 * DG-429 (RS-37 F2): the weight a region's `weight` key names, as a number, or null when the region
 * sets none (or names a weight the fonts lack).
 */
export function regionWeight(manifest, def) {
  const weight = def?.weight;
  if (Number.isInteger(weight)) return weight;
  const named = manifest.fonts?.weights?.[weight];
  return typeof weight === "string" && Number.isInteger(named) ? named : null;
}

const ALIGN = { start: "left", center: "center", end: "right" };
const VALIGN = { top: "flex-start", middle: "center", bottom: "flex-end" };

/**
 * DG-429 (RS-37 F2): the CSS declarations of a region's `weight`, `ink`, `align` and `valign`
 * keys, or "" for a region that sets none of them.
 */
export function regionTypeCss(manifest, def) {
  const weight = regionWeight(manifest, def);
  const ink =
    typeof def?.ink === "string" && /^[a-z][a-z0-9-]*$/.test(def.ink)
      ? def.ink
      : null;
  return [
    weight === null ? "" : `font-weight: ${weight};`,
    ink ? `color: var(--pr-${ink});` : "",
    ALIGN[def?.align] ? `text-align: ${ALIGN[def.align]};` : "",
    VALIGN[def?.valign] ? `justify-content: ${VALIGN[def.valign]};` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** A part's `var(--pr-r-title)`: the surface's own title role, whichever surface it is on. */
const SURFACE_TITLE = "r-title";

/**
 * The type a layout's region shows on a slide: size (absent when the region takes the surrounding
 * size), leading, weight, and the colour's role.
 */
export function regionLook(manifest, layoutId, name, def) {
  const layout = manifest.layouts?.[layoutId];
  const scale = manifest.scale ?? {};
  const roles = surfaceRoles(
    manifest,
    layout?.surface ?? manifest.defaultSurface,
  );
  const step = regionStep(name, def, layout, scale);
  const size = step
    ? scale[step]
    : def.type === "blocks"
      ? scale.body
      : undefined;
  const part = partLook(manifest.parts?.[layoutId]?.css, name);
  const heading = name === "title" || name === "subtitle";
  return {
    ...(Number.isFinite(size) ? { size } : {}),
    leading: heading
      ? TITLE_LEADING
      : (part.leading ??
        (def.type === "inline" ? LEADING.inline : LEADING.slide)),
    weight:
      regionWeight(manifest, def) ??
      (heading
        ? HEADING_WEIGHT
        : (part.weight ?? manifest.fonts?.weights?.regular ?? 400)),
    colour:
      typeof def.ink === "string"
        ? def.ink
        : name === "title"
          ? roles.title
          : name === "subtitle"
            ? roles.subtitle
            : part.colour === SURFACE_TITLE
              ? roles.title
              : (part.colour ?? roles.ink),
    ...(def.type === "list"
      ? { list: "decimal", listRule: listRule(manifest) }
      : def.type === "blocks"
        ? { list: "disc", listRule: listRule(manifest) }
        : {}),
  };
}

/**
 * The type a fixed text zone (footnote, page number, confidentiality) is drawn in: muted, or the
 * surface's ink where the manifest forbids muted on that surface.
 */
export function fixedLook(manifest, def, surface) {
  const size = manifest.scale?.micro;
  return {
    ...(Number.isFinite(size) ? { size } : {}),
    leading: LEADING.fixed,
    weight: manifest.fonts?.weights?.regular ?? 400,
    colour:
      surface !== undefined && forbiddenOn(manifest, "muted", surface)
        ? surfaceRoles(manifest, surface).ink
        : "muted",
    ...(def.text === "page-number" ? { align: "right" } : {}),
  };
}
