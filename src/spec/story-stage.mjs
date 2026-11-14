/**
 * The reusable Story design's presentation surround. Pure and shared by the design editor and
 * audience player. Authored colours are theme roles; images name existing artwork, resolved by
 * the caller through the same authorised/pinned asset path as the slide itself.
 */
export const STAGE_ROLES = Object.freeze([
  "surface",
  "surface-alt",
  "surface-dark",
  "surface-dark-deep",
  "ink",
  "ink-strong",
  "ink-inverse",
  "accent",
  "accent-2",
  "highlight",
  "contrast",
  "muted",
  "link",
  "link-visited",
]);
export const STAGE_TRANSITIONS = Object.freeze([
  "none",
  "fade",
  "slide",
  "zoom",
]);
const DEFAULT_COLOUR = "surface-dark-deep";
const record = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};
const role = (value, fallback = DEFAULT_COLOUR) =>
  STAGE_ROLES.includes(value) ? value : fallback;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const HEX = /^#[\da-f]{6}$/i;
// The static slide renderer accepts the same URL families; the resolver, not authored text,
// supplies URLs. CSS quoting below additionally escapes slash and quote syntax safely.
const SAFE_URL =
  /^(?:https?:\/\/[^\s"'<>]+|\/(?!\/)[^\s"'<>]*|blob:[^\s"'<>]+|data:image\/(?:png|jpeg|gif|webp|svg\+xml)[;,][^\s"'<>]*)$/i;
const REF =
  /^(?:design\/[a-z0-9][a-z0-9-]{0,63}|asset:[A-Za-z0-9][A-Za-z0-9-]{0,63})$/;

/** Normalized stage settings; missing or incomplete preview data retains a usable surround. */
export function storyStage(manifest) {
  const stage = record(record(manifest).stage);
  const input = record(stage.background);
  let background = { kind: "colour", colour: role(input.colour) };
  if (input.kind === "gradient") {
    background = {
      kind: "gradient",
      from: role(input.from),
      to: role(input.to, "surface-dark"),
      angle:
        typeof input.angle === "number" &&
        Number.isFinite(input.angle) &&
        input.angle >= 0 &&
        input.angle <= 360
          ? input.angle
          : 135,
    };
  } else if (
    input.kind === "image" &&
    typeof input.artwork === "string" &&
    NAME.test(input.artwork)
  ) {
    background = {
      kind: "image",
      artwork: input.artwork,
      colour: role(input.colour),
    };
  }
  return {
    background,
    transition: STAGE_TRANSITIONS.includes(stage.transition)
      ? stage.transition
      : "fade",
  };
}

/**
 * Styles for a surround outside the slide's shadow root. `colour` may map roles to trusted
 * editor theme variables; otherwise validated manifest token values are used. An image paints
 * over backgroundColor, so a failed or refused request automatically leaves the fallback.
 */
export function storyStageStyle(manifest, { resolve, colour } = {}) {
  const value = record(manifest);
  const { background } = storyStage(value);
  const colourOf = (name) => {
    if (colour) return colour(name);
    const token = record(value.tokens)[name];
    return typeof token === "string" && HEX.test(token)
      ? token
      : `var(--atlas-brand-${name}, var(--muted))`;
  };
  const style = {
    backgroundColor: colourOf(
      background.kind === "gradient" ? background.from : background.colour,
    ),
    backgroundImage: "none",
    backgroundSize: "cover",
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  };
  if (background.kind === "gradient") {
    style.backgroundImage = `linear-gradient(${background.angle}deg, ${colourOf(background.from)}, ${colourOf(background.to)})`;
  } else if (background.kind === "image" && resolve) {
    const ref = record(record(value.artwork)[background.artwork]).ref;
    if (typeof ref === "string" && REF.test(ref)) {
      const url = resolve(ref);
      if (typeof url === "string" && SAFE_URL.test(url)) {
        // JSON string escaping protects CSS quotes and backslashes; the URL whitelist excludes
        // controls and HTML delimiters, including SVG strings that have not been URL encoded.
        style.backgroundImage = `url(${JSON.stringify(url)})`;
      }
    }
  }
  return style;
}
