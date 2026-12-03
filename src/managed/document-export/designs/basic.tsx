/** A coverless A4 family. Brand colours and fonts come from the document design's theme. */
import type { CoverFields } from "../cover-fields";
import type { DocumentDesign } from "./types";
import css from "./basic.css?raw";
/** The optional descriptor is editable front matter; the title remains editable body text. */
function BasicOpening({ fields }: { fields: CoverFields }) {
  return fields.type ? (
    <span data-slot="document-basic-descriptor">{fields.type}</span>
  ) : null;
}
export const BASIC_DESIGN: DocumentDesign = Object.freeze({
  id: "basic",
  label: "Basic",
  css,
  variables: Object.freeze({}),
  Cover: BasicOpening,
  cover: false,
  contents: false,
  frame: {
    margin: { top: 20, right: 20, bottom: 20, left: 20 },
    "page-number-offset": 0,
    "running-start-page": 2 as const,
  },
  running: Object.freeze([
    {
      box: "bottom-left",
      content: "title",
      size: "var(--basic-footer-title-size, 9pt)",
      color: "var(--atlas-brand-document-heading-3)",
    },
    {
      box: "bottom-right",
      content: "page",
      size: "var(--basic-footer-page-size, 9pt)",
      color: "var(--atlas-brand-brand-accent)",
    },
  ] as const),
  placements: Object.freeze([]),
});
