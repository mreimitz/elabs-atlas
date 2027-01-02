/**
 * DG-610: an asset's brand mode, the colours its text holds and the rules about both
 * (docs/managed-platform-contract.md, "Brand mode and Public").
 *
 * - An asset is on brand unless its front matter (a diagram: its top-level mapping) holds
 *   `brand: off`, next to its design choice (`design:`, a story's `template:`, a diagram's
 *   `theme:`). There is no document column: the mode is part of the exact YAML, so switching
 *   it is an ordinary revision.
 * - `brandReading(kind, text)`: the brand line of a stored text as src/spec/brand-rules.mjs
 *   `readBrand` reads it, one of four states: `on` (no line, or `on`), `off` (exactly `off`),
 *   `invalid` (any other line, with a message) and `unreadable` (YAML that cannot be read).
 *   `invalid` and `unreadable` are neither: they allow no colour and are not on brand for
 *   Public. Null for a kind without a brand mode (`BRAND_KINDS`).
 * - `brandOf(kind, text)`: "on" or "off", and null for every other answer.
 * - `brandSwitch(kind, before, after)`: the audit action a revision that changes the mode
 *   writes (`document.brand-off` or `document.brand-on`), or null when the mode is unchanged.
 *   A new document written off brand counts as a switch from on brand.
 * - `requireColoursGone(kind, before, after)`: refuses a diagram or story going back on brand
 *   with colours left (`brand-colours-left`); `requireBrandLine(kind, text)` a malformed brand
 *   line where the text must be valid (`brand-line-invalid`).
 * - `fillColourProblems(inspection)`: for a diagram refused as invalid content, its errors about a
 *   colour where a fill name belongs, in the dialect's own sentence.
 * - `brandFacts(kind, text)`: what the Public check reads, with the colours the text holds. What
 *   counts depends on the kind:
 *   - a diagram by position (brand-rules.mjs `countedColours`): `fill` and `titleFill` of its
 *     boxes, a colour name too. An illustration's own artwork never counts.
 *   - a document never: no colour written in it is drawn.
 *   - a story by text, by the rule the browser counts with too: story-colour-count.mjs, which
 *     says what counts.
 *   Any one of them makes a redraw impossible (`redraw: false` on the refusal).
 *
 * - `auditBrandSwitch(tx, …)`: appends the audit row of `brandSwitch`, for every writer alike.
 *
 * Nothing here reads the store or decides a permission, and that row is all it writes.
 */
import { parseDocument } from "yaml";
import { RESOLVER_KIND, subjectData } from "./design-resolution.mjs";
import { frontMatterOf } from "./document-inspection.mjs";
import { YAML_WRITE_LIMITS, safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { StoreError } from "./store-errors.mjs";
import { parsePresentation } from "./story-source.mjs";
import { storyColoursIn } from "./story-colour-count.mjs";
import {
  COLOUR_KEYS,
  countedColours,
  isColourLiteral,
  readBrand,
} from "../../src/spec/brand-rules.mjs";
import {
  CHOICE_KEY,
  followsFolder,
  ownChoice,
} from "../../src/spec/theme-resolution.mjs";

/** The front-matter key of the brand mode. */
export const BRAND_KEY = "brand";
/** The value that switches an asset off brand. */
export const BRAND_OFF = "off";
/** The stored kinds that carry a brand mode (those whose design choice is front matter). */
export const BRAND_KINDS = Object.freeze(["story", "doc", "diagram"]);
/** The audit actions of a brand switch, written with the revision that switches. */
export const BRAND_AUDIT = Object.freeze({
  off: "document.brand-off",
  on: "document.brand-on",
});
/** The audit action of a change to the workspace's brand settings. */
export const BRAND_SETTINGS_AUDIT = "admin.brand-settings.update";
/**
 * The rules a Public refusal names (400 `invalid-request` with `rule`, as every placement
 * refusal): an off-brand asset, and an asset drawn with a design system in a folder.
 */
export const OFF_BRAND_PUBLIC_RULE = "off-brand-public";
export const FOLDER_SYSTEM_PUBLIC_RULE = "folder-design-system-public";
/** The rule of a save that goes back on brand while custom colours are left (400). */
export const COLOURS_LEFT_RULE = "brand-colours-left";
/** The rule of a brand line that is neither on nor off, where the text must be valid (400). */
export const BRAND_LINE_RULE = "brand-line-invalid";
/** The setting each rule follows. */
export const RULE_SETTING = Object.freeze({
  [OFF_BRAND_PUBLIC_RULE]: "offBrandPublic",
  [FOLDER_SYSTEM_PUBLIC_RULE]: "folderSystemsPublic",
});
/** The settings before an administrator saves any: both off (owner decision 2026-12-19). */
export const DEFAULT_BRAND_SETTINGS = Object.freeze({
  offBrandPublic: false,
  folderSystemsPublic: false,
});

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A diagram's top level with its YAML aliases read, or null. The design resolver refuses an alias;
 * the dialect accepts one, so a valid diagram may hold it and its brand line still counts. The
 * write bounds hold first: they limit what the aliases may add and refuse one inside itself.
 */
function aliasedDiagram(text) {
  if (yamlWriteProblem(text) !== null) return null;
  try {
    const document = parseDocument(text, {
      uniqueKeys: true,
      prettyErrors: false,
    });
    if (document.errors.length) return null;
    const data = document.toJS({ maxAliasCount: YAML_WRITE_LIMITS.aliases });
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/** Whether `yaml` is readable and holds nothing (blank, or comments alone). */
function holdsNothing(yaml) {
  if (yamlWriteProblem(yaml) !== null) return false;
  try {
    const read = safeYaml(yaml);
    return read.ok && read.value === null;
  } catch {
    return false;
  }
}

/**
 * What the brand line and the colours of a text are read from: the design resolver's own reading
 * (`subjectData`). Where that has none, `{}` for a text without front matter (on brand) and
 * null for one that cannot be read.
 */
function brandData(kind, text, data = subjectData(kind, text)) {
  if (data !== null) return data;
  if (kind === "diagram") return aliasedDiagram(text);
  if (kind === "story")
    return parsePresentation(text).frontMatter === null ? {} : null;
  const front = frontMatterOf(text);
  if (front === null) return {};
  return front.closed && holdsNothing(front.yaml) ? {} : null;
}

const carriesBrand = (kind, text) =>
  BRAND_KINDS.includes(kind) && typeof text === "string";

/**
 * `readBrand`'s answer for a stored text of `kind`, or null for a kind without a brand mode. A
 * caller that has `subjectData(kind, text)` in hand passes it as `data`, so it is read once.
 */
export const brandReading = (kind, text, data) =>
  carriesBrand(kind, text) ? readBrand(brandData(kind, text, data)) : null;

/** "on" or "off", or null: a kind without a brand mode, or a line that says neither. */
export function brandOf(kind, text, data) {
  const state = brandReading(kind, text, data)?.state;
  return state === "on" || state === "off" ? state : null;
}

/**
 * The audit action of a revision of `kind` from text `before` (null: new) to `after`. A broken
 * line is no switch. Going off brand from one is written, and going on brand from one is not:
 * the mode before is not known then.
 */
export function brandSwitch(kind, before, after) {
  const now = brandOf(kind, after);
  if (now === null) return null;
  const was = before === null ? "on" : brandOf(kind, before);
  if (was === now || (was === null && now === "on")) return null;
  return BRAND_AUDIT[now];
}

/**
 * Audits the revision just written as `document` when it switches the brand mode (front matter
 * `brand: off` added or removed), by the actor, in this transaction. `before` is the text it
 * follows, or null for a new document, copy or import: one written off brand is one such row. An
 * import of several versions calls it once, with the last.
 */
export async function auditBrandSwitch(
  tx,
  { actor, kind, before, after, document, requestId },
) {
  const action = brandSwitch(kind, before, after);
  if (!action) return;
  await tx.audit.append({
    actorId: actor.id,
    action,
    resourceId: document.id,
    resourceVersion: String(document.version),
    requestId,
    details: { revisionId: document.headRevisionId },
  });
}

/** Said after the colour sentence when the colours are not all that is wrong. */
export const OTHER_ERRORS = "The diagram has other errors as well.";

/** What stands at an issue's `path` (`nodes[0].children[1].fill`) in parsed text. */
function valueAt(data, path) {
  let value = data;
  for (const [, key, index] of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    const at = key ?? index;
    if (
      value === null ||
      typeof value !== "object" ||
      !Object.hasOwn(value, at)
    )
      return undefined;
    value = value[at];
  }
  return value;
}

/**
 * Why a diagram's text was refused, where that is a colour in `fill` or `titleFill`: problems as
 * `storySaveProblems` gives a story's, each sentence once, at the line of its first colour. The
 * sentence is the dialect's (src/spec/dialect/fill-names.ts `refineFillIssue`): for a colour it
 * holds fill names and how to go on, never the value or the path. Anything else that is wrong is
 * only said to be there, in a fixed sentence; an embedded diagram's errors are such. Empty without
 * a colour error. `errors`: how many errors the refusal counts, those outside the inspection too.
 */
export function fillColourProblems(inspection, errors = 0) {
  const text = inspection?.yamlText;
  const issues = (inspection?.issues ?? []).filter(
    (issue) => issue?.severity === "error",
  );
  const maybe = issues.filter(
    (issue) =>
      issue.stage === "dialect" &&
      issue.code === "not-in-enum" &&
      COLOUR_KEYS.includes(String(issue.path).split(".").at(-1)),
  );
  if (!maybe.length || typeof text !== "string") return [];
  const data = brandData("diagram", text);
  const colours = maybe.filter(({ path }) =>
    isColourLiteral(valueAt(data, path)),
  );
  if (!colours.length) return [];
  const lines = new Map();
  for (const { message, range } of colours)
    if (!lines.has(message)) lines.set(message, range?.start?.line ?? null);
  if (Math.max(issues.length, errors) > colours.length)
    lines.set(OTHER_ERRORS, null);
  return [...lines].map(([message, line]) => ({
    message,
    sceneId: null,
    line,
  }));
}

/** The most colour values a refusal lists. */
export const MAX_COLOUR_VALUES = 20;
export { MAX_COLOUR_VALUE_LENGTH } from "./story-colour-count.mjs";

/** Every colour that counts in a text of `kind` (see above), in order; `data` is `brandData`'s. */
function* coloursIn(kind, text, data) {
  if (kind === "diagram") yield* countedColours(data);
  else if (kind === "story") yield* storyColoursIn(text, data);
}

/** The first `MAX_COLOUR_VALUES` of `colours`, distinct without case, and whether there are `more`. */
function listed(colours) {
  const found = new Map();
  for (const value of colours) {
    const key = value.toLowerCase();
    if (found.has(key)) continue;
    if (found.size === MAX_COLOUR_VALUES)
      return { values: [...found.values()], more: true };
    found.set(key, value);
  }
  return { values: [...found.values()], more: false };
}

/** The front-matter keys that pin the version of the design a text names. */
const CHOICE_PINS = Object.freeze([
  "template-version",
  "design-version",
  "package-version",
]);
/**
 * The design a text names itself (`own`, its front matter), as the design resolver takes it: the
 * stored kind and only the keys that decide the design, `{ kind, data }`. Null when it names none.
 */
function choiceOf(kind, own) {
  if (ownChoice(RESOLVER_KIND[kind], own) === null) return null;
  const keys = [CHOICE_KEY[RESOLVER_KIND[kind]], ...CHOICE_PINS];
  return Object.freeze({
    kind,
    data: Object.freeze(
      Object.fromEntries(
        keys.filter((key) => Object.hasOwn(own, key)).map((k) => [k, own[k]]),
      ),
    ),
  });
}

/**
 * What the Public check reads of a text of `kind`: whether it is `off` brand, how its brand line
 * is `broken` (`"invalid"`, `"unreadable"` or false), whether it `follows` the nearest folder's design
 * system (it names no design of its own), the `choice` it makes when it does (`choiceOf`, else
 * null), and its `colourValues`: the distinct colours that count
 * (compared without case) in order of appearance, at most `MAX_COLOUR_VALUES`, each as written (a
 * function with its arguments) up to `MAX_COLOUR_VALUE_LENGTH`. Null for a kind without a brand
 * mode.
 */
export function brandFacts(kind, text) {
  if (!carriesBrand(kind, text)) return null;
  const own = subjectData(kind, text),
    data = brandData(kind, text, own),
    { state } = readBrand(data);
  return Object.freeze({
    off: state === "off",
    broken: state === "off" || state === "on" ? false : state,
    follows: followsFolder(RESOLVER_KIND[kind], own),
    choice: choiceOf(kind, own),
    colourValues: Object.freeze(listed(coloursIn(kind, text, data)).values),
  });
}

/**
 * Refuses text `after` of `kind` when it is on brand, the text `before` it was not, and colours
 * that only an off-brand asset may hold are left in it (`coloursIn`): `invalid-input`, rule
 * `brand-colours-left`, with `brandColours: { values, more }`. A `before` whose line is broken
 * counts as off brand, so breaking it first is no way round. `after` is the text the caller just
 * sent: the values come from it alone, and nothing of `before` is told. A document takes no custom
 * colour, so none is ever left in one.
 */
export function requireColoursGone(kind, before, after) {
  if (!carriesBrand(kind, after)) return;
  const data = brandData(kind, after);
  if (readBrand(data).state !== "on") return;
  const brandColours = listed(coloursIn(kind, after, data));
  if (!brandColours.values.length) return;
  if (brandReading(kind, before)?.state === "on") return;
  throw refusal(COLOURS_LEFT_RULE, { brandColours });
}

/**
 * Refuses `text` of `kind` when its brand line says neither on nor off: `invalid-input`, rule
 * `brand-line-invalid`, with `readBrand`'s message as `brandLine`. YAML that cannot be read at all
 * is the content check's to refuse.
 */
export function requireBrandLine(kind, text) {
  const reading = brandReading(kind, text);
  if (reading?.state === "invalid")
    throw refusal(BRAND_LINE_RULE, { brandLine: reading.message });
}

/**
 * The refusal of `rule` with its `details`. The route layers hand a brand refusal's details on as
 * `brandRefusal`, unread; http.mjs `brandAnswer` writes the answer by the rule, field by field.
 */
const refusal = (rule, details) =>
  Object.assign(new StoreError("invalid-input"), {
    rule,
    ...details,
    brandRefusal: Object.freeze({ ...details }),
  });
