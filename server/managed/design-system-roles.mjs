/**
 * DG-603 / DG-604: the pure colour-role and font-stack helpers the design system read model
 * (`design-systems.mjs`) and its Colours and Type parts (`design-system-colours-type.mjs`) share.
 * A leaf module: it imports only the shared colour parser, so neither of those two modules has to
 * import the other at load time. `design-systems.mjs` re-exports every name here.
 */
import { parseColour } from "../../src/spec/colour-contrast.mjs";

const GROUP_WORDS = Object.freeze([
  ["surfaces", ["surface", "paper", "ground", "band", "wash", "zone"]],
  ["text", ["ink", "muted", "typography", "heading", "title", "link"]],
  [
    "accents",
    [
      "accent",
      "highlight",
      "hero",
      "contrast",
      "bullet",
      "other",
      "pill",
      "shade",
      "infra",
      "rule",
      "table-header",
    ],
  ],
  ["status", ["success", "warning", "danger", "error", "info"]],
]);
const WORD_LABEL = Object.freeze({ infra: "Infrastructure" });

/** `text` with its first letter in capitals. */
export const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const roleName = (role) => String(role).split(".").slice(1).join(".") || role;

/** `brand.surface-dark` → "Surface dark"; `diagram.infra` → "Infrastructure". */
export function roleLabel(role) {
  const name = roleName(role);
  return WORD_LABEL[name] ?? capital(name.replace(/[-_.]+/g, " "));
}

/** The swatch group of a colour role, by the words its name starts with. */
export function roleGroup(role) {
  const name = roleName(role);
  for (const [group, words] of GROUP_WORDS)
    if (words.some((w) => name === w || name.startsWith(`${w}-`))) return group;
  return "other";
}

const byte = (unit) =>
  Math.round(Math.min(1, Math.max(0, unit)) * 255)
    .toString(16)
    .padStart(2, "0");

/** An opaque colour as `#rrggbb`; anything else (alpha, a variable, a word) as authored. */
export function hexOf(text) {
  const parsed = parseColour(text);
  if (!parsed || parsed.alpha < 1) return String(text ?? "");
  return `#${byte(parsed.r)}${byte(parsed.g)}${byte(parsed.b)}`;
}

/** The first family of a CSS font stack, unquoted, or null. */
export function firstFamily(stack) {
  const first = String(stack ?? "")
    .split(",")[0]
    .trim()
    .replace(/^["']|["']$/g, "");
  return first || null;
}
