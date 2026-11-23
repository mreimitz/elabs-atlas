/**
 * The starter text of a design primitive (DG-365; RS-32 operations contract: "inserting a
 * primitive needs a starter body per primitive from the design"). A design's primitive entry may
 * carry its own `starter` (the `starter` key of a story template's primitive, served by
 * `story` (verb contract)); that text wins. A design without one still gets a starter that compiles,
 * built from the primitive's definition: its required attributes and title, its minimum
 * children and a sentence. Pure TypeScript: no React, no DOM, no I/O.
 */

/** The parts of a story template's primitive entry a starter reads. */
export interface StarterPrimitive {
  form?: string;
  starter?: unknown;
  attributes?: Record<
    string,
    {
      type?: string;
      required?: boolean;
      values?: unknown[];
      default?: unknown;
      min?: number;
      max?: number;
    }
  >;
  children?: { of?: string[]; min?: number };
  parents?: string[];
}

export type StarterPrimitives = Record<string, StarterPrimitive>;

/** The neutral words a derived starter fills in. */
export const STARTER_WORDS = {
  text: "Your text",
  body: "Write a sentence here",
} as const;

const capital = (word: string) =>
  word.charAt(0).toUpperCase() + word.slice(1).replace(/-/g, " ");

function attributeText(
  name: string,
  spec: NonNullable<StarterPrimitive["attributes"]>[string],
) {
  switch (spec.type) {
    case "int":
      return `${name}=${spec.min ?? 1}`;
    case "enum":
      return `${name}=${String(spec.default ?? spec.values?.[0] ?? "")}`;
    case "boolean":
      return `${name}=true`;
    case "string": {
      const word = capital(name);
      return `${name}="${spec.max ? word.slice(0, spec.max) : word}"`;
    }
    default:
      return null;
  }
}

function derive(
  primitives: StarterPrimitives,
  id: string,
  colons: number,
  depth: number,
): string | null {
  const p = primitives[id];
  if (!p) return null;
  const attrs = Object.entries(p.attributes ?? {})
    .filter(([name, spec]) => spec.required || name === "title")
    .map(([name, spec]) => attributeText(name, spec))
    .filter((a): a is string => a !== null);
  const head = attrs.length ? `{${attrs.join(" ")}}` : "";
  if (p.form === "leaf") return `::${id}${head}`;
  const fence = ":".repeat(colons);
  const child = p.children?.of?.[0];
  if (child && depth < 3) {
    const count = Math.max(p.children?.min ?? 1, 1);
    const one = derive(primitives, child, colons, depth + 1);
    if (one === null) return null;
    return [`${fence}${id}${head}`, ...Array(count).fill(one), fence].join(
      "\n",
    );
  }
  return [`${fence}${id}${head}`, STARTER_WORDS.body, fence].join("\n");
}

/**
 * The starter built from primitive `id`'s definition alone, ignoring any `starter` it carries;
 * null for a primitive the design does not have.
 */
export function derivedStarter(
  primitives: StarterPrimitives,
  id: string,
): string | null {
  return derive(primitives, id, 3, 0);
}

/**
 * The starter text of primitive `id`: the design's own `starter` when its entry has one, else
 * the derived one; null for a primitive the design does not have.
 */
export function primitiveStarter(
  primitives: StarterPrimitives,
  id: string,
): string | null {
  const own = primitives[id]?.starter;
  if (typeof own === "string" && own.trim()) return own;
  return derivedStarter(primitives, id);
}
