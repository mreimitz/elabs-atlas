/**
 * DG-257: what the product page's edit mode works from, without React. `readProductDraft` reads
 * the edited text (the text store's, so every keystroke and every Form change shows at once)
 * tolerantly: every key that reads well, the rest empty. The page still draws titles, pictures
 * and display names from the server's resolved product; the draft gives the values and their
 * order. Writes go through `server/managed/product-text.mjs`, which keeps comments and key order.
 *
 * The pickers' rules follow RS-22 contract §3: every default and gallery picture must be below the
 * product folder (so the picker is locked to it, a sub-product's documents shown but not offered,
 * `reference-picker/model.ts`); a sub-product brought here is any product the person can read.
 */
import { parseDocument } from "yaml";
import { PRODUCT_ICON_CATALOG } from "../guards";
import { wsId, type AttributeValue } from "../project/project-descriptor";
import type { PickRequest } from "../profile/use-pick-document";
import {
  PRODUCT_DEFAULT_SLOTS,
  type ProductDefaultSlot,
} from "./product-guards";

/** RS-22 contract §1 limits the edit mode keeps to. */
export const PRODUCT_LIMITS = Object.freeze({
  name: 200,
  summary: 1_000,
  gallery: 64,
  children: 256,
  categoryPeople: 64,
  attributes: 64,
  attributeValue: 2_000,
});

/** What the edited text says. Unknown or malformed values read as empty. */
export interface ProductDraft {
  /** Why the text is not a YAML mapping (the page keeps the last good reading), else null. */
  problem: string | null;
  name: string;
  summary: string;
  defaults: Record<ProductDefaultSlot, string | null>;
  /** DG-311: `defaults.icon` when it names a catalog entry (`catalog/<vendor>/<key>`), else null. */
  iconCatalog: string | null;
  gallery: string[];
  children: string[];
  /** People by category in the file's order: the subjects as written. */
  people: [string, string[]][];
  /** Attributes in the file's order. */
  attributes: [string, AttributeValue][];
}

const NO_DEFAULTS = Object.freeze({
  icon: null,
  illustration: null,
  documentation: null,
  presentation: null,
});

export const EMPTY_PRODUCT_DRAFT: ProductDraft = Object.freeze({
  problem: null,
  name: "",
  summary: "",
  defaults: NO_DEFAULTS,
  iconCatalog: null,
  gallery: [],
  children: [],
  people: [],
  attributes: [],
}) as ProductDraft;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function scalar(value: unknown): value is string | number | boolean {
  return (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const id = wsId(entry);
    if (id !== null && !out.includes(id)) out.push(id);
  }
  return out;
}

function plainData(source: string): { data: unknown; problem: string | null } {
  try {
    const doc = parseDocument(source, {
      schema: "core",
      uniqueKeys: false,
      prettyErrors: false,
    });
    if (doc.errors.length > 0)
      return {
        data: null,
        problem: doc.errors[0]?.message ?? "Unreadable YAML",
      };
    return { data: doc.toJS({ maxAliasCount: 0 }), problem: null };
  } catch (error) {
    return {
      data: null,
      problem: error instanceof Error ? error.message : "Unreadable YAML",
    };
  }
}

/** What `source` says, tolerantly. An empty text is an empty product. */
export function readProductDraft(source: string): ProductDraft {
  const { data, problem } = plainData(source);
  if (problem === null && (data === null || data === undefined))
    return EMPTY_PRODUCT_DRAFT;
  const v = record(data);
  if (v === null)
    return {
      ...EMPTY_PRODUCT_DRAFT,
      problem: problem ?? "The product file is not a YAML mapping.",
    };
  const given = record(v.defaults);
  const defaults = { ...NO_DEFAULTS } as Record<
    ProductDefaultSlot,
    string | null
  >;
  for (const slot of PRODUCT_DEFAULT_SLOTS)
    defaults[slot] = given ? wsId(given[slot]) : null;
  const icon = given?.icon;
  const iconCatalog =
    typeof icon === "string" && PRODUCT_ICON_CATALOG.test(icon) ? icon : null;
  const people: [string, string[]][] = [];
  const groups = record(v.people);
  if (groups)
    for (const [category, list] of Object.entries(groups)) {
      const subjects: string[] = [];
      if (Array.isArray(list))
        for (const entry of list) {
          const subject = text(record(entry)?.subject);
          if (subject && !subjects.includes(subject)) subjects.push(subject);
        }
      people.push([category, subjects]);
    }
  const attributes: [string, AttributeValue][] = [];
  const attrs = record(v.attributes);
  if (attrs)
    for (const [key, value] of Object.entries(attrs)) {
      if (scalar(value)) attributes.push([key, value]);
      else if (Array.isArray(value) && value.every(scalar))
        attributes.push([key, value]);
    }
  return {
    problem: null,
    name: text(v.name),
    summary: text(v.summary),
    defaults,
    iconCatalog,
    gallery: ids(v.gallery),
    children: ids(v.children),
    people,
    attributes,
  };
}

/** The two categories every product offers, then each custom one in the file's order. */
export function peopleCategories(
  people: readonly (readonly [string, readonly string[]])[],
): string[] {
  const out = ["product-manager", "specialist"];
  for (const [category] of people)
    if (!out.includes(category)) out.push(category);
  return out;
}

/** The subjects a category holds in the draft. */
export function categorySubjects(
  people: readonly (readonly [string, readonly string[]])[],
  category: string,
): string[] {
  return [...(people.find(([key]) => key === category)?.[1] ?? [])];
}

/**
 * The sub-products in the order the page shows and reorders them: those the file lists, in its
 * order, then the ones it does not list (the server's order, by name). Only the direct
 * sub-products the reader can see take part; the file's other ids are left as the server
 * reports them (a warning at the next save, contract §3).
 */
export function childOrder(
  listed: readonly string[],
  shown: readonly string[],
): string[] {
  const visible = new Set(shown);
  const first = listed.filter((id) => visible.has(id));
  return [...first, ...shown.filter((id) => !first.includes(id))];
}

/** A key for a new attribute that no attribute has yet ("new-fact", "new-fact-2", …). */
export function newAttributeKey(keys: readonly string[]): string {
  const taken = new Set(keys);
  if (!taken.has("new-fact")) return "new-fact";
  let n = 2;
  while (taken.has(`new-fact-${n}`)) n += 1;
  return `new-fact-${n}`;
}

/**
 * DG-311: the key a fact's name field writes. The field shows the name as the page does
 * (`keyLabel`: "Release date"), so its words become the key's (`release-date`).
 */
export function attributeKeyFromLabel(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, "-");
}

/** An attribute key as the contract allows it (§1). */
export function attributeKeyProblem(
  key: string,
  others: readonly string[],
): string | null {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(key))
    return "A fact's name starts with a lower-case letter and holds lower-case letters, digits and hyphens.";
  if (others.includes(key)) return "Another fact has this name.";
  return null;
}

/**
 * The value an attribute input writes: a number stays a number and `true`/`false` stay a
 * boolean while the text still reads as one; anything else is text.
 */
export function attributeFromInput(
  old: AttributeValue,
  input: string,
): AttributeValue {
  if (typeof old === "number" && input.trim() !== "") {
    const n = Number(input);
    if (Number.isFinite(n)) return n;
  }
  if (typeof old === "boolean" && (input === "true" || input === "false"))
    return input === "true";
  return input;
}

export type ProductPickField = ProductDefaultSlot | "gallery" | "child";

/** The kinds each field takes (contract §3; the server checks the exact rule at save). */
export const PRODUCT_PICK_KINDS: Readonly<
  Record<ProductPickField, readonly string[]>
> = {
  icon: ["image"],
  illustration: ["diagram", "image"],
  documentation: ["doc"],
  presentation: ["story"],
  gallery: ["image"],
  child: ["product"],
};

export const PRODUCT_PICK_LABELS = {
  folder: "Product folder",
  icon: "Choose the icon",
  illustration: "Choose the illustration",
  documentation: "Choose the documentation",
  presentation: "Choose the story",
  gallery: "Choose a picture",
  child: "Choose a product to move here",
} as const;

/** The picker request for one field of the product whose folder is `folderId`. */
export function productPickRequest(
  field: ProductPickField,
  folderId: string,
): PickRequest {
  return {
    title: PRODUCT_PICK_LABELS[field],
    kinds: PRODUCT_PICK_KINDS[field],
    ...(field === "child"
      ? {}
      : { scope: { folderId, label: PRODUCT_PICK_LABELS.folder } }),
  };
}
