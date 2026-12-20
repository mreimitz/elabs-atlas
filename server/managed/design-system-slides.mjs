/**
 * DG-606 (phase A): the `slides` part of one design system, pure. The system's story designs
 * (the package's `story-template` members) with their layouts, each layout's slots, type and
 * usage, plus each design's master, presenting and waiting-screen settings. The caller reads the
 * stored manifests and (optionally) the per-layout use counts; nothing here reads a store.
 *
 * Shape (`SystemSlides`):
 *   { layoutCount, designs: [{ documentId, name, label, version, layoutCount, layouts, master,
 *     presenting, waitingScreen }] }
 * A layout: { id, title, description, surface: "dark"|"light", surfaces, density, artwork,
 *   main, slots: [{ id, type, required, max, rect, type: ... }], type: [...], usage }.
 */
import { regionLook, TITLE_LEADING } from "./story-look.mjs";
import { waitingScreenSource } from "./story-waiting.mjs";
import { storyStage } from "../../src/spec/story-stage.mjs";

/** Bounds so one hostile manifest cannot make an unbounded answer. */
export const MAX_DESIGNS = 20;
export const MAX_LAYOUTS = 100;
export const MAX_SLOTS = 40;
/** Text caps, as the Artwork part's (DG-605): a label 80 characters, a description 280. */
export const MAX_LABEL = 80;
export const MAX_DESCRIPTION = 280;
/** The most words one list of a layout or design carries (surfaces, density, artwork, motion). */
export const MAX_LIST = 20;
/** The most fixed master zones one design lists. */
export const MAX_MASTER_ZONES = 40;
/** The longest layout, slot or zone key a part carries; a longer one is left out, never cut. */
export const MAX_ID = 128;
const shortKey = ([id]) => id.length >= 1 && id.length <= MAX_ID;

const record = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : null);
const number = (value) => (Number.isFinite(value) ? value : null);
const clip = (text, max) => [...String(text)].slice(0, max).join("");
/** The strings of a list, each clipped to a label, at most `MAX_LIST` of them. */
const strings = (value) =>
  Array.isArray(value)
    ? value
        .filter((v) => typeof v === "string")
        .slice(0, MAX_LIST)
        .map((v) => clip(v, MAX_LABEL))
    : [];
const words = (key) =>
  String(key)
    .split("-")
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");

const rectOf = (value) => {
  const r = record(value);
  const rect = { x: r.x, y: r.y, w: r.w, h: r.h };
  return Object.values(rect).every(Number.isFinite) ? rect : null;
};

/** The leading in canvas px of a step: `round(size * ratio)`. */
const leadingPx = (size, ratio) =>
  Number.isFinite(size) && Number.isFinite(ratio)
    ? Math.round(size * ratio)
    : null;

/** One region as a slot: its kind, limits, place and the type it draws in. */
export function slotOf(manifest, layoutId, id, region) {
  const def = record(region);
  const rect = rectOf(def.at);
  const look = regionLook(manifest, layoutId, id, { ...def, at: rect ?? {} });
  const size = number(look.size);
  return {
    id,
    type:
      typeof def.type === "string" && def.type
        ? clip(def.type, MAX_LABEL)
        : "inline",
    required: def.required === true,
    max: number(def.max),
    min: number(def.min),
    lines: number(def.lines),
    positionable: def.positionable === true,
    rect,
    size,
    leading: leadingPx(size, look.leading ?? TITLE_LEADING),
  };
}

/** "title 44/52 · body 20/28": the slots that carry text, one entry per distinct size. */
export function typeOf(slots) {
  return slots
    .filter((s) => s.size !== null && s.type !== "image")
    .map((s) => ({ slot: s.id, size: s.size, leading: s.leading }));
}

/** One layout of a manifest. `uses` is its use count, or null when the read does not know. */
export function layoutOf(manifest, id, layout, uses) {
  const def = record(layout);
  const slots = Object.entries(record(def.regions))
    .filter(shortKey)
    .slice(0, MAX_SLOTS)
    .map(([slot, region]) => slotOf(manifest, id, slot, region));
  const surface =
    typeof def.surface === "string" ? def.surface : manifest.defaultSurface;
  const surfaces = Array.isArray(def.surfaces)
    ? strings(def.surfaces)
    : typeof surface === "string"
      ? [clip(surface, MAX_LABEL)]
      : [];
  return {
    id,
    title: clip(words(id), MAX_LABEL),
    description:
      typeof def.description === "string"
        ? clip(def.description, MAX_DESCRIPTION)
        : "",
    // The two schemes the gallery filters by: a surface named dark is dark, anything else light.
    surface: surface === "dark" ? "dark" : "light",
    surfaces,
    density: strings(def.density),
    artwork: strings(def.artwork),
    main: typeof def.main === "string" ? clip(def.main, MAX_LABEL) : null,
    slots,
    type: typeOf(slots),
    usage: count(uses),
  };
}

/** The master's fixed zones: id and place only (the page draws them from the design itself). */
export function masterOf(manifest) {
  return Object.entries(record(manifest.fixed))
    .filter(shortKey)
    .map(([id, zone]) => ({ id, rect: rectOf(zone) }))
    .filter((zone) => zone.rect !== null)
    .slice(0, MAX_MASTER_ZONES);
}

/** The presenting surround and the named transitions of a manifest. */
export function presentingOf(manifest) {
  const stage = storyStage(manifest);
  const motion = record(manifest.motion);
  return {
    background: stage.background,
    transition: stage.transition,
    transitions: strings(motion.transitions),
    meaning: Object.fromEntries(
      Object.entries(record(motion.meaning))
        .filter(([, t]) => typeof t === "string")
        .slice(0, MAX_LIST)
        .map(([key, t]) => [clip(key, MAX_LABEL), clip(t, MAX_LABEL)]),
    ),
  };
}

/**
 * One design: `member` is the package member (`documentId`, `name`, `label`, `version`),
 * `manifest` its stored story-template text parsed, `layoutUses` its use counts by layout id
 * (absent: usage is unknown, never zero).
 */
export function designOf(member, manifest, layoutUses = null) {
  const m = record(manifest);
  const uses = layoutUses ? record(layoutUses) : null;
  const layouts = Object.entries(record(m.layouts))
    .filter(shortKey)
    .slice(0, MAX_LAYOUTS)
    .map(([id, layout]) =>
      layoutOf(m, id, layout, uses ? (uses[id] ?? 0) : null),
    );
  return {
    documentId: member.documentId,
    name: member.name,
    label: clip(member.label ?? member.name, MAX_LABEL),
    version: member.version,
    layoutCount: layouts.length,
    layouts,
    master: masterOf(m),
    presenting: presentingOf(m),
    // Present when the design carries its own valid waiting screen; else Atlas's built-in one.
    waitingScreen: { present: waitingScreenSource(m.waitingScreen) !== null },
  };
}

/**
 * The `slides` part. `designs` is `[{ member, manifest, layoutUses? }]` for the system's
 * story-template members in the package's order; a member whose manifest is unreadable (null) is
 * left out rather than shown empty.
 */
export function slidesPart(designs) {
  const out = designs
    .slice(0, MAX_DESIGNS)
    .filter((d) => d && record(d.manifest) === d.manifest)
    .map((d) => designOf(d.member, d.manifest, d.layoutUses ?? null));
  return {
    layoutCount: out.reduce((sum, d) => sum + d.layoutCount, 0),
    designs: out,
  };
}
