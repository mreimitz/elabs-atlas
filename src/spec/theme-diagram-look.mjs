// DG-550: the diagram look a theme carries. A theme's `diagram` group may hold `technical` and
// `visual`, each a partial style profile (src/style/profiles/) merged key by key over the shipped
// profile of that lens, nearest layer first. Only what a diagram draws is writable: the cards
// (`roles`, `boxes`), the lines (`flows`), the regions and spacing (`zones`), the ground and the
// label inks (`ground.fill`, `typography`) and the pills' look (`pills`). A profile's identity,
// its vocabulary and its layout rules stay the edition's. Pure data, no DOM: the server validates
// with it, the browser, the PDF and the published viewer merge with it.

/** The two looks a theme's `diagram` group may hold, one per lens. */
export const DIAGRAM_LOOK_LENSES = Object.freeze(["technical", "visual"]);

const choice = (...values) => ({ enum: values });
const object = (fields) => ({ fields });
const paint = object({ fill: "color", text: "color", stroke: "color" });
const flow = object({
  stroke: "color",
  width: { min: 0.5, max: 8 },
  dash: choice("none", "6 4", "6 5"),
  marker: choice("arrow", "none"),
});

/** The writable part of a style profile, in the profile's own rule terms (profile-schema.ts). */
export const DIAGRAM_LOOK_RULES = object({
  ground: object({ fill: "color" }),
  typography: object({ text: "color", muted: "color" }),
  roles: object(
    Object.fromEntries(
      ["hero", "other", "generic", "sub", "zone"].map((key) => [key, paint]),
    ),
  ),
  zones: object({
    radius: { min: 0, max: 32 },
    accentHeight: { min: 0, max: 12 },
    accents: object(
      Object.fromEntries(
        [
          "vendor-cloud",
          "sources",
          "customer-managed",
          "customer-vpc",
          "targets",
        ].map((key) => [key, "color"]),
      ),
    ),
  }),
  boxes: object({
    title: object({
      weight: choice(400, 500, 600, 700),
      align: choice("left", "center"),
    }),
    items: object({
      icon: choice("mono", "brand", "semantic"),
      bullet: choice("ring", "none"),
    }),
  }),
  pills: object({ enabled: "boolean", fill: "color", text: "color" }),
  flows: object({
    data: flow,
    control: flow,
    arrowheads: choice("target-only", "both-when-bidirectional", "none"),
  }),
});

/**
 * A look colour: hex, a semantic token, none, transparent or currentColor, as a style profile
 * takes them (profile-schema.ts), spelt without a case flag so JSON Schema uses it as is.
 */
export const LOOK_COLOUR_PATTERN =
  "^(?:#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})|var\\(--[a-z][a-z0-9-]*\\)|none|transparent|currentColor)$";
export const LOOK_COLOUR = new RegExp(LOOK_COLOUR_PATTERN);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

/**
 * The problems of one lens's look (`value`) as `[{ path, message }]`, `path` from `path`. Every
 * field is optional; an object holds at least one field.
 */
export function diagramLookIssues(value, path = []) {
  const issues = [];
  const fail = (at, message) => issues.push({ path: at, message });
  const visit = (item, rule, at) => {
    if (rule === "color") {
      if (
        typeof item !== "string" ||
        item.length > 512 ||
        !LOOK_COLOUR.test(item)
      )
        fail(
          at,
          "Expected a colour: #hex, var(--token), none, transparent or currentColor.",
        );
    } else if (rule === "boolean") {
      if (typeof item !== "boolean") fail(at, "Expected true or false.");
    } else if (rule.enum) {
      if (!rule.enum.includes(item))
        fail(at, `Expected one of ${rule.enum.join(", ")}.`);
    } else if ("min" in rule) {
      if (
        typeof item !== "number" ||
        !Number.isFinite(item) ||
        item < rule.min ||
        item > rule.max
      )
        fail(at, `Expected a number from ${rule.min} to ${rule.max}.`);
    } else if (!isObject(item)) fail(at, "Expected an object.");
    else {
      const entries = Object.entries(item);
      if (!entries.length) fail(at, "Expected at least one field.");
      for (const [key, child] of entries) {
        if (UNSAFE.has(key) || !Object.hasOwn(rule.fields, key))
          fail([...at, key], "Not part of a theme's diagram look.");
        else visit(child, rule.fields[key], [...at, key]);
      }
    }
  };
  visit(value, DIAGRAM_LOOK_RULES, path);
  return issues;
}

/** `look` with only the fields `diagramLookIssues` accepts; null when none is left. */
export function cleanDiagramLook(look) {
  const keep = (item, rule) => {
    if (typeof rule === "string" || rule.enum || "min" in rule)
      return leafOk(item, rule) ? item : undefined;
    if (!isObject(item)) return undefined;
    const out = {};
    for (const [key, child] of Object.entries(item)) {
      if (UNSAFE.has(key) || !Object.hasOwn(rule.fields, key)) continue;
      const value = keep(child, rule.fields[key]);
      if (value !== undefined) out[key] = value;
    }
    return Object.keys(out).length ? out : undefined;
  };
  return keep(look, DIAGRAM_LOOK_RULES) ?? null;
}
/** Whether `item` meets the leaf rule `rule` (a colour, a boolean, a choice or a range). */
function leafOk(item, rule) {
  if (rule === "color")
    return (
      typeof item === "string" && item.length <= 512 && LOOK_COLOUR.test(item)
    );
  if (rule === "boolean") return typeof item === "boolean";
  if (rule.enum) return rule.enum.includes(item);
  return (
    typeof item === "number" &&
    Number.isFinite(item) &&
    item >= rule.min &&
    item <= rule.max
  );
}

/** `base` with `patch` merged in, key by key; neither is changed. */
function merge(base, patch) {
  if (!isObject(patch)) return structuredClone(patch);
  const out = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch))
    if (!UNSAFE.has(key)) out[key] = merge(out[key], value);
  return out;
}

/**
 * The looks of `layers` (nearest first, each `{ technical?, visual? }` or undefined) merged into
 * one `{ technical?, visual? }`, each lens's fields nearest first; null when no layer writes one.
 */
export function mergeDiagramLooks(layers) {
  const out = {};
  for (const layer of [...(Array.isArray(layers) ? layers : [])].reverse())
    for (const lens of DIAGRAM_LOOK_LENSES) {
      const clean = isObject(layer) ? cleanDiagramLook(layer[lens]) : null;
      if (clean) out[lens] = merge(out[lens], clean);
    }
  return Object.keys(out).length ? out : null;
}

/** `profile` with `look` (one lens's) merged over it; `profile` itself when `look` is empty. */
export function applyDiagramLook(profile, look) {
  const clean = cleanDiagramLook(look);
  return clean ? merge(profile, clean) : profile;
}

/**
 * DG-550: an edition's own style profiles (the pack's `dialect.profiles`) as its base package's
 * diagram look. `base` and `edition` map a canonical profile id to the parsed profile; each
 * look field the edition's profile draws differently from the base profile of that id goes into
 * the look of the base profile's lens. `leftOut` lists, as `<id>.<path>`, the look fields that
 * differ but a look cannot hold (a colour outside the look's grammar), so a pack check can refuse
 * them rather than lose them.
 */
export function lookFromProfiles(base, edition) {
  const out = {};
  const leftOut = [];
  const differ = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const walk = (was, now, rule, path) => {
    if (typeof rule === "string" || rule.enum || "min" in rule) {
      if (now === undefined || !differ(was, now)) return undefined;
      if (leafOk(now, rule)) return now;
      leftOut.push(path.join("."));
      return undefined;
    }
    if (!isObject(now)) return undefined;
    const kept = {};
    for (const [key, child] of Object.entries(rule.fields)) {
      const value = walk(
        isObject(was) ? was[key] : undefined,
        now[key],
        child,
        [...path, key],
      );
      if (value !== undefined) kept[key] = value;
    }
    return Object.keys(kept).length ? kept : undefined;
  };
  for (const [id, profile] of Object.entries(
    isObject(edition) ? edition : {},
  )) {
    const shipped = isObject(base) ? base[id] : undefined;
    if (!isObject(shipped) || !DIAGRAM_LOOK_LENSES.includes(shipped.lens))
      continue;
    const look = walk(shipped, profile, DIAGRAM_LOOK_RULES, [id]);
    if (look) out[shipped.lens] = merge(out[shipped.lens], look);
  }
  return { look: Object.keys(out).length ? out : null, leftOut };
}
