/**
 * DG-609: the "Check this" marks of an imported design system, as its package text holds them
 * (a top-level `checks:` list of `{ part, key, from }`, written by the server and removed only by
 * its confirm). Pure, for the tests: reading them, grouping them under the pages that show the
 * values, and the words around them.
 */
import { parse } from "yaml";

export interface PackageCheck {
  part: string;
  key: string;
  from: string;
}

/** The marks the text holds; none while it is not YAML with a `checks` list. */
export function readPackageChecks(text: string): PackageCheck[] {
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    return [];
  }
  const list =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>).checks
      : null;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const marks: PackageCheck[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const { part, key, from } = entry as Record<string, unknown>;
    if (typeof part !== "string" || typeof key !== "string") continue;
    const id = `${part}\u0000${key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    marks.push({ part, key, from: typeof from === "string" ? from : "" });
  }
  return marks;
}

/** The page of a design system that shows each part's values, in the order the pages go. */
export const CHECK_PAGES = [
  { id: "colours", label: "Colours", parts: ["colours"] },
  { id: "type", label: "Type", parts: ["type", "scale"] },
  { id: "logos", label: "Logos and artwork", parts: ["logos", "artwork"] },
  { id: "slides", label: "Slides", parts: ["layouts"] },
  { id: "overview", label: "Overview", parts: ["brand"] },
] as const;

export interface CheckGroup {
  id: string;
  label: string;
  marks: PackageCheck[];
}

/** The marks under the page that shows them; a part no page names goes under Overview. */
export function groupChecks(marks: readonly PackageCheck[]): CheckGroup[] {
  const known = new Set<string>(CHECK_PAGES.flatMap((page) => page.parts));
  return CHECK_PAGES.map((page) => ({
    id: page.id,
    label: page.label,
    marks: marks.filter(
      (mark) =>
        (page.parts as readonly string[]).includes(mark.part) ||
        (page.id === "overview" && !known.has(mark.part)),
    ),
  })).filter((group) => group.marks.length > 0);
}

/** A value's key as words: `brand.surface` as "Brand surface". */
export function checkTitle(mark: PackageCheck): string {
  const words = mark.key.replace(/[._-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : mark.key;
}

export const CHECK_WORDS = {
  mark: "Check this",
  confirm: "Confirm",
  confirmValue: (title: string) => `Confirm ${title}`,
  confirmAll: "Confirm all",
  heading: "Check this",
  count: (count: number) =>
    count === 1
      ? "1 value read from your file needs checking."
      : `${count} values read from your file need checking.`,
  fromFile: (from: string) => `Read from ${from}`,
  submitReason: (count: number) =>
    count === 1
      ? "Confirm the value marked Check this before you send this system for review."
      : `Confirm the ${count} values marked Check this before you send this system for review.`,
  failed: "The values were not confirmed.",
} as const;
