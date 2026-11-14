/**
 * DG-140 D3: the pictures of the Document step's choices, in the style of the diagram kinds'
 * (`kind-illustrations.tsx`): nouns in ink (`currentColor`), verbs in the brand accent, the brand
 * tokens only (no hex), a 120 x 80 viewBox. Decorative: the choice's text names it.
 */
import type { ReactNode, SVGProps } from "react";
import type { DocumentChoiceId } from "../managed/document-kinds";

type Paint = Pick<
  SVGProps<SVGElement>,
  "className" | "strokeWidth" | "strokeLinecap" | "strokeLinejoin"
>;
const round = { strokeLinecap: "round", strokeLinejoin: "round" } as const;
const n: Paint = {
  className: "fill-none stroke-current",
  strokeWidth: 1.5,
  ...round,
};
const nSoft: Paint = {
  className: "fill-none stroke-current/45",
  strokeWidth: 1.5,
  ...round,
};
const nf: Paint = {
  className: "fill-card stroke-current",
  strokeWidth: 1.5,
  strokeLinejoin: "round",
};
const v: Paint = {
  className: "fill-none stroke-primary",
  strokeWidth: 1.75,
  ...round,
};
const vf: Paint = { className: "fill-primary stroke-none" };

/** The sheet every picture draws on, with its title bar. */
const PAGE = (
  <>
    <rect {...nf} x="28" y="5" width="64" height="70" rx="3" />
    <path {...v} d="M36 14h22" />
  </>
);

const BLANK = (
  <>
    {PAGE}
    <path {...nSoft} d="M36 26h48M36 33h48M36 40h34" />
  </>
);

const SOLUTION_DESIGN = (
  <>
    {PAGE}
    <path {...nSoft} d="M36 22h48" />
    <rect {...nf} x="36" y="30" width="16" height="12" rx="2" />
    <rect {...nf} x="68" y="30" width="16" height="12" rx="2" />
    <path {...v} d="M52 36h12" />
    <path {...vf} d="M64 33l4 3-4 3z" />
    <path {...nSoft} d="M36 52h48M36 59h30M36 66h40" />
  </>
);

const REFERENCE_ARCHITECTURE = (
  <>
    {PAGE}
    <rect {...nf} x="36" y="22" width="48" height="9" rx="1.5" />
    <rect {...nf} x="36" y="36" width="22" height="9" rx="1.5" />
    <rect {...nf} x="62" y="36" width="22" height="9" rx="1.5" />
    <path {...v} d="M47 31v5M73 31v5" />
    <path {...vf} d="M44 34l3 4 3-4zM70 34l3 4 3-4z" />
    <path {...n} d="M42 56h36v8H42z" />
    <path {...nSoft} d="M36 52h48" />
  </>
);

const PRODUCT_DESCRIPTION = (
  <>
    {PAGE}
    <path {...nf} d="M36 24l10-5 10 5v11l-10 5-10-5z" />
    <path {...n} d="M36 24l10 5 10-5M46 29v11" />
    <path {...nSoft} d="M62 24h22M62 30h18M62 36h22" />
    <circle {...v} cx="39" cy="53" r="2" />
    <path {...nSoft} d="M46 53h38" />
    <circle {...v} cx="39" cy="62" r="2" />
    <path {...nSoft} d="M46 62h30" />
  </>
);

const RESEARCH = (
  <>
    {PAGE}
    <path {...nSoft} d="M36 22h48M36 29h30" />
    <circle {...nf} cx="56" cy="48" r="10" />
    <path {...v} d="M63 55l9 9" />
    <path {...v} d="M52 46a5 5 0 0 1 6-2" />
    <path {...nSoft} d="M36 68h18" />
  </>
);

/** DG-255: a split opening (text beside a picture), then a row of three figures. */
const CUSTOMER_STORY = (
  <>
    {PAGE}
    <path {...nSoft} d="M36 24h18M36 30h14M36 36h16" />
    <rect {...nf} x="60" y="21" width="24" height="18" rx="2" />
    <path {...v} d="M63 35l6-6 4 4 3-3 5 5" />
    <rect {...nf} x="36" y="47" width="14" height="10" rx="1.5" />
    <rect {...nf} x="53" y="47" width="14" height="10" rx="1.5" />
    <rect {...nf} x="70" y="47" width="14" height="10" rx="1.5" />
    <path {...vf} d="M39 54h3v-3h-3zM56 54h3v-5h-3zM73 54h3v-4h-3z" />
    <path {...nSoft} d="M36 65h48" />
  </>
);

const ILLUSTRATIONS: Record<DocumentChoiceId, ReactNode> = {
  blank: BLANK,
  "solution-design": SOLUTION_DESIGN,
  "reference-architecture": REFERENCE_ARCHITECTURE,
  "product-description": PRODUCT_DESCRIPTION,
  research: RESEARCH,
  "customer-story": CUSTOMER_STORY,
};

/** The choice's picture, drawn in `currentColor` (set the ink with a text colour class). */
export function DocumentKindIllustration({
  kind,
  className,
}: {
  kind: DocumentChoiceId;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 120 80"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {ILLUSTRATIONS[kind]}
    </svg>
  );
}
