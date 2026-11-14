/**
 * DG-26 (1b.3) — a line-for-line port of `server/catalog-fs.mjs` `readAll` that runs in the
 * browser: the index, the vendor files and the parts files are handed in as text (Vite's
 * `import.meta.glob` in catalog-bundle.ts, eager and `?raw`), never read from disk. Keep this
 * in step with `readAll` — every problem string, every precedence rule. React-free.
 */
import { isMap, parseDocument } from "yaml";
import type { ArchNodeType } from "../spec/dialect";
import { DIAGRAM_KINDS, type DiagramKind } from "../spec/dialect/types";
import type { CatalogEntry, CatalogTile } from "./catalog-entry";
import { SHELFLESS_ICON_SETS } from "../icons/illustration-icon-set";

/** The dialect's node types; a catalog `kind` is one of them (server/catalog-fs.mjs KINDS). */
const KINDS: readonly string[] = [
  "service",
  "actor",
  "datastore",
  "queue",
  "external",
  "note",
];
/**
 * A catalog file may also say `kind: protocol` (DG-92); placed as a node it reads as the node type
 * `service` (DG-115, owner 2026-10-27: a protocol node is a normal node, its card says "Protocol").
 */
const CATALOG_KINDS: readonly string[] = [...KINDS, "protocol"];
const nodeType = (kind: string): string =>
  kind === "protocol" ? "service" : kind;
const KIND_ICONS: Record<string, string> = {
  service: "lucide/box",
  actor: "lucide/user",
  datastore: "lucide/database",
  queue: "lucide/layers",
  external: "lucide/globe",
  note: "lucide/file",
};
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export interface IndexIcon {
  path: string;
  label: string;
  pack: string;
}

export interface MergeCatalogInput {
  /** `public/icons/index.json`, parsed. */
  index: Readonly<Record<string, IndexIcon>>;
  /** Every icon name the app can draw (index names plus `lucide/*`). */
  iconNames: ReadonlySet<string>;
  /** Optional exact known names to allocate; existence/collision still uses iconNames. */
  normalizedIconNames?: ReadonlySet<string>;
  /** vendor (file stem, e.g. "aws") → `catalog/<vendor>.yaml` text. */
  vendors: Readonly<Record<string, string>>;
  /** vendor (file stem) → `catalog/parts/<vendor>.yaml` text. */
  parts: Readonly<Record<string, string>>;
}

export interface MergeCatalogResult {
  entries: CatalogEntry[];
  problems: string[];
  diagnostics: CatalogDiagnostic[];
}

export interface CatalogDiagnostic {
  code: string;
  role: "vendor" | "parts";
  vendor: string;
  slug?: string;
  severity: "error" | "warning";
  skipped: boolean;
  message: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** A parsed file, or `{ problem }` when it does not parse or is not a map at the top. */
export function parseCatalogSource(
  text: string,
  label: string,
): { problem: string; code: string } | { data: Record<string, unknown> } {
  try {
    const doc = parseDocument(text);
    if (doc.errors.length > 0) {
      return {
        problem: `${label}: ${doc.errors[0]?.message.split("\n")[0]}`,
        code: "catalog-yaml-invalid",
      };
    }
    if (
      doc.contents !== null &&
      doc.contents !== undefined &&
      !isMap(doc.contents)
    ) {
      return {
        problem: `${label}: the top level must be a map (slug: fields).`,
        code: "catalog-map-required",
      };
    }
    return {
      data:
        (doc.toJS({ maxAliasCount: 100 }) as Record<string, unknown> | null) ??
        {},
    };
  } catch {
    return {
      problem: `${label}: YAML could not be read within the alias expansion limit.`,
      code: "catalog-yaml-unreadable",
    };
  }
}

/** Additional managed validation; local projections deliberately keep their historical defaults. */
function invalidFields(fields: Record<string, unknown>): boolean {
  const text = [
    "name",
    "capability",
    "description",
    "documentation",
    "docs",
    "subtitle",
  ];
  return (
    text.some(
      (key) => fields[key] != null && typeof fields[key] !== "string",
    ) ||
    ["tags", "aliases", "badges"].some(
      (key) =>
        fields[key] != null &&
        (!Array.isArray(fields[key]) ||
          !(fields[key] as unknown[]).every(
            (item) => typeof item === "string",
          )),
    ) ||
    ["curated", "docs_unverified", "generic"].some(
      (key) => fields[key] != null && typeof fields[key] !== "boolean",
    ) ||
    (fields.kind != null && !CATALOG_KINDS.includes(fields.kind as string)) ||
    (fields.layoutRole != null &&
      !["auto", "source", "process", "consumer", "support"].includes(
        fields.layoutRole as string,
      ))
  );
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s) => typeof s === "string") : [];

/**
 * `usableIn` (DG-93): a non-empty list of diagram kinds. `undefined` for an absent or invalid
 * value, so the entry stays usable everywhere; `fieldProblems` says why a present value is refused.
 */
function usableInOf(value: unknown): DiagramKind[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  if (!value.every((v) => (DIAGRAM_KINDS as readonly unknown[]).includes(v)))
    return undefined;
  return [...new Set(value as DiagramKind[])];
}

/** `tile` (DG-93): `{ short, caption? }`, both strings. */
function tileOf(value: unknown): CatalogTile | undefined {
  if (!isPlainObject(value) || !str(value.short)) return undefined;
  if (value.caption != null && typeof value.caption !== "string")
    return undefined;
  const caption = str(value.caption);
  return { short: str(value.short)!, ...(caption ? { caption } : {}) };
}

/**
 * DG-240: a part's default `artifacts`, a list of 1 to 8 `{ name, version }`, both non-empty
 * text of at most 128 characters (the node key's own rule, dialect-v0.md). `undefined` for an
 * absent or invalid value; `fieldProblems` says why a present value is refused.
 */
function artifactsOf(
  value: unknown,
): { name: string; version: string }[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8)
    return undefined;
  const text = (v: unknown) =>
    typeof v === "string" && v.trim() !== "" && v.length <= 128;
  if (
    !value.every(
      (a) =>
        isPlainObject(a) &&
        Object.keys(a).every((k) => k === "name" || k === "version") &&
        text(a.name) &&
        text(a.version),
    )
  )
    return undefined;
  return value.map((a) => ({ name: a.name, version: a.version }));
}

/** DG-240: a part's default `replicas`, a whole number from 1 to 999. */
function replicasOf(value: unknown): number | undefined {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 999
    ? (value as number)
    : undefined;
}

/** The problems with a present `usableIn` / `tile` value; empty when absent or valid. */
function fieldProblems(
  fields: Record<string, unknown>,
): { code: string; what: string }[] {
  const out: { code: string; what: string }[] = [];
  if (fields.usableIn != null && usableInOf(fields.usableIn) === undefined)
    out.push({
      code: "catalog-usablein-invalid",
      what: `an invalid usableIn (${JSON.stringify(fields.usableIn)}); use a non-empty list of ${DIAGRAM_KINDS.join(", ")}. The entry stays usable in every kind`,
    });
  if (fields.tile != null && tileOf(fields.tile) === undefined)
    out.push({
      code: "catalog-tile-invalid",
      what: "an invalid tile; use { short: <text>, caption: <text> }. The tile is ignored",
    });
  if (fields.artifacts != null && artifactsOf(fields.artifacts) === undefined)
    out.push({
      code: "catalog-artifacts-invalid",
      what: "invalid artifacts; use a list of 1 to 8 { name: <text>, version: <text> }. The artifacts are ignored",
    });
  if (fields.replicas != null && replicasOf(fields.replicas) === undefined)
    out.push({
      code: "catalog-replicas-invalid",
      what: "an invalid replicas; use a whole number from 1 to 999. The replicas are ignored",
    });
  return out;
}

/**
 * DG-97: the replacement a vendor-file entry names for its own shipped image, `{ icon }`, or
 * `{ problem }` (the entry keeps its own image), or `{}` — a port of the server's `replacementOf`.
 * A leftover `generic: true` entry's `icon:` is never a replacement, and a glyph never is one.
 */
export function replacementOf(
  fields: Record<string, unknown>,
  name: string,
  iconNames: ReadonlySet<string>,
): { icon?: string; problem?: string } {
  if (fields.generic === true || fields.icon == null) return {};
  const icon = typeof fields.icon === "string" ? fields.icon.trim() : null;
  if (icon === "" || icon === name) return {};
  if (icon === null || !iconNames.has(icon))
    return { problem: "has an unknown icon; using its own image." };
  if (icon.startsWith("lucide/"))
    return {
      problem:
        "replaces its image with a glyph; only an image can replace one. Using its own image.",
    };
  return { icon };
}

const LOOP_PROBLEM =
  "has a replacement that leads back to its own image; using its own image.";

/** DG-97: icon name → the image its entry names instead, for every replaced shipped icon. */
function replacementsOf(entries: Iterable<CatalogEntry>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of entries) {
    const own = `${e.vendor}/${e.slug}`;
    if (!e.part && !e.generic && e.icon !== own) out[own] = e.icon;
  }
  return out;
}

/** DG-97: the names whose replacement chain comes back to themselves (server `replacementLoops`). */
export function replacementLoops(replaced: Readonly<Record<string, string>>): Set<string> {
  const looped = new Set<string>();
  for (const start of Object.keys(replaced)) {
    const seen = new Set([start]);
    for (let at = replaced[start]; at !== undefined; at = replaced[at]) {
      if (at === start) {
        looped.add(start);
        break;
      }
      if (seen.has(at)) break;
      seen.add(at);
    }
  }
  return looped;
}

/** The metadata fields a catalog file adds to an icon entry. */
function metadata(fields: Record<string, unknown>) {
  const kind =
    typeof fields.kind === "string" && CATALOG_KINDS.includes(fields.kind)
      ? nodeType(fields.kind)
      : undefined;
  return {
    ...(str(fields.name) ? { label: str(fields.name) } : {}),
    ...(["auto", "source", "process", "consumer", "support"].includes(
      fields.layoutRole as string,
    )
      ? {
          layoutRole:
            fields.layoutRole as import("../spec/dialect/types").LayoutRole,
        }
      : {}),
    ...(str(fields.capability) ? { capability: str(fields.capability) } : {}),
    ...(str(fields.description)
      ? { description: str(fields.description) }
      : {}),
    ...(typeof fields.documentation === "string" && fields.documentation.trim()
      ? { documentation: fields.documentation }
      : {}),
    ...(str(fields.docs) ? { docs: str(fields.docs) } : {}),
    ...(kind ? { kind: kind as ArchNodeType } : {}),
    ...(usableInOf(fields.usableIn)
      ? { usableIn: usableInOf(fields.usableIn)! }
      : {}),
    ...(tileOf(fields.tile) ? { tile: tileOf(fields.tile)! } : {}),
    tags: strings(fields.tags),
    aliases: strings(fields.aliases),
    ...(fields.docs_unverified === true ? { docsUnverified: true } : {}),
  };
}

/**
 * Every catalog entry: one per icon name, overlaid with each vendor file, plus every part. A
 * file that does not parse, an entry without a valid kind, or a bad part is skipped and
 * reported in `problems` — one broken file never hides the rest of the catalog. Vendors and
 * parts are read in sorted key order (`yamlFiles` sorts by file name; the input's key order is
 * whatever Vite's glob gives, so this sorts explicitly).
 */
export function mergeCatalog({
  index,
  iconNames,
  normalizedIconNames = iconNames,
  vendors,
  parts,
}: MergeCatalogInput): MergeCatalogResult {
  const problems: string[] = [];
  const diagnostics: CatalogDiagnostic[] = [];
  const report = (
    role: "vendor" | "parts",
    vendor: string,
    code: string,
    message: string,
    slug?: string,
    severity: "error" | "warning" = "error",
    skipped = true,
  ) => {
    problems.push(message);
    diagnostics.push({
      code,
      role,
      vendor,
      ...(slug === undefined ? {} : { slug }),
      severity,
      skipped,
      message,
    });
  };
  const validateFields = (
    role: "vendor" | "parts",
    vendor: string,
    slug: string,
    fields: Record<string, unknown>,
  ) => {
    if (invalidFields(fields))
      diagnostics.push({
        code: "catalog-fields-invalid",
        role,
        vendor,
        slug,
        severity: "error",
        skipped: false,
        message: `catalog/${role === "parts" ? "parts/" : ""}${vendor}.yaml: "${slug}" has invalid metadata fields.`,
      });
    for (const { code, what } of fieldProblems(fields))
      report(
        role,
        vendor,
        code,
        `catalog/${role === "parts" ? "parts/" : ""}${vendor}.yaml: "${slug}" has ${what}.`,
        slug,
        "error",
        false,
      );
  };
  const entries = new Map<string, CatalogEntry>();
  for (const name of normalizedIconNames)
    if (!iconNames.has(name))
      throw new TypeError("Unknown normalized icon name.");
  const addIcon = (name: string) => {
    const [vendor = "", slug = ""] = name.split("/");
    // A pack icon set the image picker lists without a shelf (manifest `picker`) is artwork for
    // existing parts, not a second catalog/vendor shelf.
    if (SHELFLESS_ICON_SETS.has(vendor)) return;
    const icon = index[name];
    entries.set(name, {
      name,
      vendor,
      slug,
      label: icon?.label ?? slug,
      tags: [],
      aliases: [],
      icon: name,
      curated: false,
      ...(icon ? { iconPath: icon.path } : {}),
    });
  };
  for (const name of [...normalizedIconNames].sort()) addIcon(name);
  for (const vendor of Object.keys(vendors).sort()) {
    const label = `catalog/${vendor}.yaml`;
    const parsed = parseCatalogSource(vendors[vendor] ?? "", label);
    if ("problem" in parsed) {
      report("vendor", vendor, parsed.code, parsed.problem);
      continue;
    }
    for (const [slug, rawFields] of Object.entries(parsed.data)) {
      const name = `${vendor}/${slug}`;
      const base = entries.get(name);
      if (
        !isPlainObject(rawFields) ||
        !SLUG.test(vendor) ||
        !SLUG.test(slug) ||
        vendor === "lucide"
      ) {
        report(
          "vendor",
          vendor,
          "catalog-entry-invalid",
          `${label}: "${slug}" needs a valid vendor, slug and fields map.`,
          slug,
        );
        continue;
      }
      validateFields("vendor", vendor, slug, rawFields);
      if (base) {
        // DG-97: `icon:` names a replacement for the shipped image (server `replacementOf`).
        const replacement = replacementOf(rawFields, name, iconNames);
        if (replacement.problem)
          report(
            "vendor",
            vendor,
            "catalog-icon-fallback",
            `${label}: "${slug}" ${replacement.problem}`,
            slug,
            "warning",
            false,
          );
        const target = replacement.icon ? index[replacement.icon] : undefined;
        entries.set(name, {
          ...base,
          ...metadata(rawFields),
          ...(replacement.icon
            ? {
                icon: replacement.icon,
                ...(target ? { iconPath: target.path } : {}),
              }
            : {}),
          curated: rawFields.curated === true,
        });
        continue;
      }
      const fields = rawFields;
      let icon = str(fields.icon);
      if (typeof fields.kind !== "string" || !CATALOG_KINDS.includes(fields.kind)) {
        report(
          "vendor",
          vendor,
          "catalog-kind-invalid",
          `${label}: "${slug}" needs a valid kind.`,
          slug,
        );
        continue;
      }
      if (
        (icon && !iconNames.has(icon)) ||
        (fields.icon != null && typeof fields.icon !== "string")
      ) {
        report(
          "vendor",
          vendor,
          "catalog-icon-fallback",
          `${label}: "${slug}" has an unknown icon; using the kind glyph.`,
          slug,
          "warning",
          false,
        );
        icon = undefined;
      }
      entries.set(name, {
        name,
        vendor,
        slug,
        label: slug,
        ...metadata(fields),
        icon: icon ?? KIND_ICONS[nodeType(fields.kind)]!,
        generic: true,
        curated: fields.curated === true,
      });
    }
  }
  // DG-97: a replacement chain that leads back to its start is dropped for every member.
  for (const name of replacementLoops(replacementsOf(entries.values()))) {
    const { iconPath: _drop, ...entry } = entries.get(name)!;
    const own = index[name];
    entries.set(name, {
      ...entry,
      icon: name,
      ...(own ? { iconPath: own.path } : {}),
    });
    report(
      "vendor",
      entry.vendor,
      "catalog-icon-fallback",
      `catalog/${entry.vendor}.yaml: "${entry.slug}" ${LOOP_PROBLEM}`,
      entry.slug,
      "warning",
      false,
    );
  }
  for (const vendor of Object.keys(parts).sort()) {
    const label = `catalog/parts/${vendor}.yaml`;
    const parsed = parseCatalogSource(parts[vendor] ?? "", label);
    if ("problem" in parsed) {
      report("parts", vendor, parsed.code, parsed.problem);
      continue;
    }
    for (const [slug, rawFields] of Object.entries(parsed.data)) {
      const name = `${vendor}/${slug}`;
      const fields = isPlainObject(rawFields) ? rawFields : {};
      const icon = str(fields.icon);
      if (
        !isPlainObject(rawFields) ||
        !SLUG.test(vendor) ||
        vendor === "lucide"
      ) {
        diagnostics.push({
          code: "catalog-entry-invalid",
          role: "parts",
          vendor,
          slug,
          severity: "error",
          skipped: false,
          message: `${label}: "${slug}" needs a valid vendor and fields map.`,
        });
      }
      validateFields("parts", vendor, slug, fields);
      if (entries.has(name) || iconNames.has(name)) {
        report(
          "parts",
          vendor,
          "catalog-entry-collision",
          `${label}: "${slug}" is also an icon name (${name}); rename the part.`,
          slug,
        );
      } else if (!SLUG.test(slug) || !icon || !iconNames.has(icon)) {
        report(
          "parts",
          vendor,
          "catalog-icon-required",
          `${label}: "${slug}" needs an icon: that is a known icon name.`,
          slug,
        );
      } else {
        // Scoped managed enumeration needs exact implicit-icon metadata/defaults too.
        if (!entries.has(icon)) addIcon(icon);
        const badges = strings(fields.badges);
        const artifacts = artifactsOf(fields.artifacts);
        const replicas = replicasOf(fields.replicas);
        entries.set(name, {
          name,
          vendor,
          slug,
          label: slug,
          ...metadata(fields),
          icon,
          curated: fields.curated === true,
          part: {
            ...(str(fields.subtitle) ? { subtitle: str(fields.subtitle) } : {}),
            ...(badges.length > 0 ? { badges } : {}),
            ...(artifacts ? { artifacts } : {}),
            ...(replicas !== undefined ? { replicas } : {}),
          },
        });
      }
    }
  }
  return { entries: [...entries.values()], problems, diagnostics };
}
