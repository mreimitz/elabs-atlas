/**
 * DG-571: the Basic family's optional print roles. Each role a saved design sets adds its own
 * rule to the family's CSS; a design that sets none prints with exactly `basic.css` and its
 * variables (`documentPrintVariables`), byte for byte. Every value the rules read is a bounded
 * variable of `server/managed/document-print-metrics.mjs`: a point metric, a named weight, a
 * colour role of the design's own theme, or the escaped cover line. No manifest text reaches a
 * rule. Scoping follows `basic.css` (`types.ts`: no comma inside parentheses).
 */
import { documentPrintVariables } from "../../../../server/managed/document-print-metrics.mjs";

const ROOT = '[data-slot="document-print"][data-design="basic"]';
const CONTENTS = `${ROOT}[data-native-contents]`;
/**
 * The first page's title: the `#` that opens the body, on the first laid-out page. `:first-child`,
 * not `:first-of-type`: Paged.js rewrites of-type selectors against the unpaged source, where
 * `.pagedjs_first_page` matches nothing.
 */
const COVER_TITLE = `.pagedjs_first_page ${ROOT} [data-slot="document-print-body"] [data-slot="documentation-prose"] > h3:first-child`;

type Layout = Readonly<Record<string, unknown>>;
/** Whether a role is set: its layout value and the variable `documentPrintVariables` gave it. */
type Role = (
  layout: Layout,
  variables: Readonly<Record<string, string>>,
) => boolean;

const set =
  (key: string, value?: string): Role =>
  (layout, variables) =>
    Object.hasOwn(variables, `--basic-${key}`) &&
    (value === undefined || layout[key] === value);

/** The rules, in a fixed order, each with the setting that adds it. */
export const BASIC_ROLE_RULES: readonly (readonly [Role, string])[] = [
  [
    set("descriptor-weight"),
    `${ROOT} [data-slot="document-basic-descriptor"] {\n  font-weight: var(--basic-descriptor-weight);\n}`,
  ],
  [
    set("descriptor-colour"),
    `${ROOT} [data-slot="document-basic-descriptor"] {\n  color: var(--basic-descriptor-colour);\n}`,
  ],
  [
    set("contents-row-weight"),
    `${CONTENTS} [data-slot="document-print-contents-entry"],\n${CONTENTS} [data-print-page-of] {\n  font-weight: var(--basic-contents-row-weight);\n}`,
  ],
  [
    set("contents-row-colour"),
    `${CONTENTS} [data-slot="document-print-contents-entry"],\n${CONTENTS} [data-print-page-of] {\n  color: var(--basic-contents-row-colour);\n}`,
  ],
  [
    // A light aside as a 1 pt border in its stroke role (default: its title colour), no fill.
    set("light-aside", "border"),
    `${ROOT} [data-slot="document-print-body"] [data-slot="atlas-aside"][data-tone="light"] {\n  background: transparent;\n  border: 1pt solid var(--basic-light-aside-stroke, var(--atlas-sidebar-title));\n}`,
  ],
  [
    // The title's top at `cover-title-top` below the body's top, whatever the opening space.
    set("cover-title-top"),
    `${COVER_TITLE} {\n  margin-top: calc(var(--basic-cover-title-top) - var(--basic-opening-space, 0pt));\n}`,
  ],
  [
    // At most `cover-title-width` wide; a longer title wraps, and stops after three lines.
    set("cover-title-width"),
    `${COVER_TITLE} {\n  max-width: var(--basic-cover-title-width);\n  display: -webkit-box;\n  -webkit-box-orient: vertical;\n  -webkit-line-clamp: 3;\n  line-clamp: 3;\n  overflow: hidden;\n}`,
  ],
];

/** The cover line: the first page's bottom-left box, in the running title's size and colour. */
export const COVER_LINE_RULE = `@page :first {\n  @bottom-left {\n    content: var(--basic-cover-line);\n    font-size: var(--basic-footer-title-size, 9pt);\n    color: var(--atlas-brand-document-heading-3);\n  }\n}\n.pagedjs_page.pagedjs_first_page[data-atlas-design="basic"] .pagedjs_margin-bottom-left {\n  text-align: start;\n}`;

/**
 * The role rules `manifest` adds to the Basic family's CSS, or "" when it sets none. The
 * variables they read come from `documentPrintVariables` (numbers in range, named choices, a
 * cover line the schema takes); a role whose variable is missing draws as the family does.
 */
export function basicRoleCss(
  manifest: Readonly<Record<string, unknown>> | null | undefined,
): string {
  const layout =
    manifest?.layout && typeof manifest.layout === "object"
      ? (manifest.layout as Layout)
      : {};
  const variables = documentPrintVariables(manifest);
  const rules = BASIC_ROLE_RULES.filter(([applies]) =>
    applies(layout, variables),
  ).map(([, rule]) => rule);
  if (Object.hasOwn(variables, "--basic-cover-line"))
    rules.push(COVER_LINE_RULE);
  return rules.join("\n");
}
