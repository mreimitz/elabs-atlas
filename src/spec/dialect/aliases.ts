/**
 * DG-354 — the dialect alias tables of the active organization pack (docs/organization-pack.md,
 * "Dialect aliases"). The dialect is written in neutral canonical names (an ERD entity's `hints`
 * mapping, the issue code `bad-hint`, the theme `base`); a pack names the spellings its stored
 * documents use, and these helpers apply them without rewriting any source text:
 *
 * - `keys` (pack spelling → canonical key): accepted wherever the canonical key is defined, read
 *   as that key, and offered in its place by the editor and the pack's schema.
 * - `issueCodes` (canonical code → reported code) and `labels` (message words): issues read the
 *   same as before the rename with the pack active.
 * - `themes` (theme name → canonical theme): read by src/spec/theme-resolution.mjs.
 * - `styles` (style profile name → canonical profile): a diagram's `style:`, the workspace
 *   `styles:` and the profile ids read and emit the pack's spelling (`styleSpelling`); the
 *   canonical name reads as that spelling too.
 *
 * The tables come from the build-provided src/themes/base-theme-data.mjs (never from the pack's
 * virtual modules); every reader also takes a table as a parameter, so a caller or a test can use
 * another pack's table (`NO_DIALECT_ALIASES` is the neutral pack's).
 */
import { dialectAliases } from "../../themes/base-theme-data.mjs";

export interface DialectAliases {
  /** The pack's spelling of a key → its canonical key. */
  readonly keys: Readonly<Record<string, string>>;
  /** A theme name → the canonical theme it means. */
  readonly themes: Readonly<Record<string, string>>;
  /** A canonical issue code → the code reported with the pack active. */
  readonly issueCodes: Readonly<Record<string, string>>;
  /** Message words by key, over `DEFAULT_LABELS`. */
  readonly labels: Readonly<Record<string, string>>;
  /** A style profile name → the canonical profile it means. */
  readonly styles: Readonly<Record<string, string>>;
}

/** The neutral pack's tables: no aliases. */
export const NO_DIALECT_ALIASES: DialectAliases = Object.freeze({
  keys: Object.freeze({}),
  themes: Object.freeze({}),
  issueCodes: Object.freeze({}),
  labels: Object.freeze({}),
  styles: Object.freeze({}),
});

/** The core's message words; a pack's `labels` override them by key. */
export const DEFAULT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  /** At the start of a sentence: "Model hints belong to an entity or a view …". */
  hints: "Model hints",
  /** Inside a sentence: `"x" is not a model hint`. */
  hint: "model hint",
  /** The editor's name of the visual drawing profile `marketecture`. */
  marketecture: "Marketecture",
  /** Schema help of an ERD's `entities`. */
  "erd-entities":
    "The tables: a name, columns and optional schema and model hints each.",
  /** Schema help of the hint `role`. */
  "hints-role": "fact or dimension: the table's role in the source model.",
  /** Schema help of the hint `source`. */
  "hints-source":
    "Where the table loads from: a file path (lib://…/x.qvd) or a connection name.",
  /** Schema help of the hint `synthetic-key`. */
  "hints-synthetic-key":
    "A synthetic key table the source model built from shared fields.",
  /** Schema help of a zone's or node's `provider` (dialect v0 to v2). */
  "vendor-key": "Vendor key, e.g. aws, azure, gcp.",
  /** Schema help of an illustration element's `icon` (tile, screen, hexagon). */
  "illustration-icon":
    "tile, screen or hexagon: icon name vendor/name (the illustration icon set draws in the brand line style); a hexagon draws it above its title.",
  /** Schema help of an isometric face detail's `icon`. */
  "illustration-face-icon": "An icon name vendor/name, drawn on the face.",
  /** An example icon name in illustration messages: `{ icon: <this>, at: [u, v] }`. */
  "illustration-icon-name": "vendor/<name>",
  /** The message of an icon face detail without its icon. */
  "illustration-detail-icon": "An icon detail names its icon, vendor/name.",
});

/**
 * The labels that are schema help (a `description`): the definitions carry the core's default
 * text and `spellSchema` puts the pack's text of the same key in its place.
 */
export const DESCRIPTION_LABELS: readonly string[] = Object.freeze([
  "erd-entities",
  "hints-role",
  "hints-source",
  "hints-synthetic-key",
  "vendor-key",
  "illustration-icon",
  "illustration-face-icon",
]);

const own = (table: Readonly<Record<string, string>> | undefined) =>
  Object.freeze({ ...(table ?? {}) });

/** A table as given, with every map present. */
export function dialectAliasTables(
  table: Partial<DialectAliases> | undefined,
): DialectAliases {
  return Object.freeze({
    keys: own(table?.keys),
    themes: own(table?.themes),
    issueCodes: own(table?.issueCodes),
    labels: own(table?.labels),
    styles: own(table?.styles),
  });
}

/** The active pack's tables. */
export const ACTIVE_DIALECT_ALIASES: DialectAliases =
  dialectAliasTables(dialectAliases);

/** The pack spellings of `canonical`, in table order. */
export function keyAliasesOf(
  canonical: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string[] {
  return Object.keys(aliases.keys).filter(
    (alias) => aliases.keys[alias] === canonical && alias !== canonical,
  );
}

/** How the pack spells `canonical` (its first alias), else `canonical`. */
export function keySpelling(
  canonical: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return keyAliasesOf(canonical, aliases)[0] ?? canonical;
}

/**
 * The key `rec` writes for `canonical`: `canonical` itself when written, else the first written
 * pack spelling; undefined when neither is.
 */
export function writtenKey(
  rec: Readonly<Record<string, unknown>>,
  canonical: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string | undefined {
  if (Object.hasOwn(rec, canonical)) return canonical;
  return keyAliasesOf(canonical, aliases).find((alias) =>
    Object.hasOwn(rec, alias),
  );
}

/**
 * `rec` with each pack spelling of a key in `canonicalKeys` read as that key (a spelling is left
 * alone when the canonical key is also written: it stays an unknown key). Returns the record to
 * check and the renames (canonical → written), so issue paths can name the key as written.
 */
export function readAliasedKeys(
  rec: Readonly<Record<string, unknown>>,
  canonicalKeys: ReadonlySet<string>,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): { rec: Record<string, unknown>; renamed: Map<string, string> } {
  const renamed = new Map<string, string>();
  for (const key of Object.keys(rec)) {
    const canonical = aliases.keys[key];
    if (
      canonical === undefined ||
      canonical === key ||
      !canonicalKeys.has(canonical) ||
      Object.hasOwn(rec, canonical) ||
      renamed.has(canonical)
    )
      continue;
    renamed.set(canonical, key);
  }
  if (renamed.size === 0)
    return { rec: rec as Record<string, unknown>, renamed };
  const written = new Map([...renamed].map(([c, w]) => [w, c]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rec))
    out[written.get(key) ?? key] = value;
  return { rec: out, renamed };
}

/** The code reported for the canonical issue code `code`. */
export function reportedIssueCode(
  code: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return aliases.issueCodes[code] ?? code;
}

/** The canonical code of a reported issue code (the reverse of `reportedIssueCode`). */
export function canonicalIssueCode(
  code: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return (
    Object.keys(aliases.issueCodes).find(
      (canonical) => aliases.issueCodes[canonical] === code,
    ) ?? code
  );
}

/** The message word `key` (the pack's, else the core's). */
export function dialectLabel(
  key: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return aliases.labels[key] ?? DEFAULT_LABELS[key] ?? key;
}

/** How the pack spells the canonical style profile `canonical` (its first alias), else `canonical`. */
export function styleSpelling(
  canonical: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return (
    Object.keys(aliases.styles).find(
      (alias) => aliases.styles[alias] === canonical && alias !== canonical,
    ) ?? canonical
  );
}

/** The canonical style profile a written name means (itself when the pack spells it no other way). */
export function canonicalStyle(
  value: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return Object.hasOwn(aliases.styles, value) ? aliases.styles[value]! : value;
}

/** A written style profile name in the pack's spelling: the canonical name and every spelling of it read alike. */
export function spelledStyle(
  value: string,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return styleSpelling(canonicalStyle(value, aliases), aliases);
}

/**
 * A style selection (`{ technical?, visual? }`, a diagram's `style:` or the workspace `styles:`)
 * with every string value in the pack's spelling (`spelledStyle`); anything else is returned
 * as given, and a selection that needs no change is returned itself.
 */
export function readStyleSelection<T>(
  selection: T,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): T {
  if (selection === null || typeof selection !== "object") return selection;
  if (Array.isArray(selection)) return selection;
  let out: Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(selection)) {
    // DG-416: `canvas` names a ground, never a profile.
    if (typeof value !== "string" || key === "canvas") continue;
    const spelled = spelledStyle(value, aliases);
    if (spelled === value) continue;
    out ??= { ...(selection as Record<string, unknown>) };
    out[key] = spelled;
  }
  return (out ?? selection) as T;
}

/**
 * The style profile names of a schema built from the dialect definitions (which list the
 * active pack's spelling) in the spelling of `aliases`: every `enum` of the root `style`
 * selection (`properties.style`, or `$defs.rootStyle` in dialect v2). Other enums never change,
 * so a kind or a value that happens to share a profile's name keeps it.
 */
function respellStyleSchema(schema: unknown, aliases: DialectAliases): unknown {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema))
    return schema;
  const { properties } = schema as { properties?: unknown };
  if (
    properties === null ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  )
    return schema;
  const respelled: Record<string, unknown> = {};
  for (const [lens, rule] of Object.entries(properties)) {
    const values = (rule as { enum?: unknown } | null)?.enum;
    respelled[lens] =
      Array.isArray(values) && lens !== "canvas"
        ? {
            ...(rule as object),
            enum: values.map((value: unknown) =>
              typeof value === "string"
                ? styleSpelling(
                    canonicalStyle(value, ACTIVE_DIALECT_ALIASES),
                    aliases,
                  )
                : value,
            ),
          }
        : rule;
  }
  return { ...schema, properties: respelled };
}

/** A plain object (not an array). */
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const capitalized = (word: string) =>
  word.charAt(0).toUpperCase() + word.slice(1);
const DEF_REF = "#/$defs/";

/**
 * The `$defs` a key spelling renames: a property spelled otherwise that is a `$ref` to a
 * definition named after its canonical key (`<prefix><Key>`, as `erdHints` for `hints`) gives
 * that definition the spelling's name (`<prefix><Spelling>`).
 */
function renamedDefs(
  schema: unknown,
  aliases: DialectAliases,
): Map<string, string> {
  const renamed = new Map<string, string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isObject(value)) return;
    for (const [key, inner] of Object.entries(value)) {
      if (key === "properties" && isObject(inner))
        for (const [name, prop] of Object.entries(inner)) {
          const spelled = keySpelling(name, aliases);
          const ref = isObject(prop) ? prop.$ref : undefined;
          if (spelled === name || typeof ref !== "string") continue;
          const def = ref.slice(DEF_REF.length);
          if (ref.startsWith(DEF_REF) && def.endsWith(capitalized(name)))
            renamed.set(
              def,
              `${def.slice(0, def.length - name.length)}${capitalized(spelled)}`,
            );
        }
      visit(inner);
    }
  };
  visit(schema);
  return renamed;
}

/**
 * A JSON Schema in the pack's spelling (the editor's completions and the schema the pack ships;
 * `NO_DIALECT_ALIASES` gives the neutral, canonical spelling):
 *
 * - in every `properties` map a canonical key with a pack spelling is replaced by it, in place,
 *   or in sorted position when the map's keys are sorted; a definition named after that key
 *   takes the spelling's name, and every `$ref` to it follows (`renamedDefs`);
 * - the root style selection lists the style profiles in the pack's spelling
 *   (`respellStyleSchema`);
 * - a `description` that is the core's text of a `DESCRIPTION_LABELS` key is the pack's label
 *   of that key.
 */
export function spellSchema<T>(
  schema: T,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): T {
  const described = new Map(
    DESCRIPTION_LABELS.filter((key) => Object.hasOwn(aliases.labels, key)).map(
      (key) => [DEFAULT_LABELS[key]!, aliases.labels[key]!],
    ),
  );
  if (
    Object.keys(aliases.keys).length === 0 &&
    Object.keys(aliases.styles).length === 0 &&
    Object.keys(ACTIVE_DIALECT_ALIASES.styles).length === 0 &&
    described.size === 0
  )
    return schema;
  const defs = renamedDefs(schema, aliases);
  const isSorted = (keys: string[]) =>
    keys.every((key, i) => i === 0 || keys[i - 1]! < key);
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!isObject(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (key === "properties" && isObject(inner)) {
        const entries = Object.entries(inner).map(
          ([name, prop]): [string, unknown] => [
            keySpelling(name, aliases),
            walk(name === "style" ? respellStyleSchema(prop, aliases) : prop),
          ],
        );
        const names = Object.keys(inner);
        if (entries.some(([name], i) => name !== names[i]) && isSorted(names))
          entries.sort(([a], [b]) => (a < b ? -1 : 1));
        out[key] = Object.fromEntries(entries);
      } else if (key === "$defs" && isObject(inner)) {
        const spelled: Record<string, unknown> = {};
        for (const [name, def] of Object.entries(inner))
          spelled[defs.get(name) ?? name] = walk(
            name === "rootStyle" ? respellStyleSchema(def, aliases) : def,
          );
        out[key] = spelled;
      } else if (
        key === "$ref" &&
        typeof inner === "string" &&
        inner.startsWith(DEF_REF) &&
        defs.has(inner.slice(DEF_REF.length))
      )
        out[key] = `${DEF_REF}${defs.get(inner.slice(DEF_REF.length))}`;
      else if (
        key === "description" &&
        typeof inner === "string" &&
        described.has(inner)
      )
        out[key] = described.get(inner);
      else out[key] = walk(inner);
    }
    return out;
  };
  return walk(schema) as T;
}
