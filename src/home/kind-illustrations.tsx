/**
 * DG-91 D4 — the six kind illustrations of the Create dialog, ported 1:1 from the owner-approved
 * mock (`docs/findings/2026-10-04-create-dialog-mock.html`). Two stroke classes: nouns (ink,
 * `currentColor`) and verbs (the brand accent). No hex, no oklch: the colours are the brand
 * tokens (`stroke-primary`, `fill-card`, `currentColor`), so both themes follow. Decorative:
 * the card's text names the kind.
 */
import type { ReactNode, SVGProps } from "react";
import type { DiagramKind } from "../spec/dialect/types";

type Paint = Pick<
  SVGProps<SVGElement>,
  | "className"
  | "strokeWidth"
  | "strokeLinecap"
  | "strokeLinejoin"
  | "strokeDasharray"
>;

const round = { strokeLinecap: "round", strokeLinejoin: "round" } as const;
const DASH = "3 3";

/** noun: ink line */
const n: Paint = {
  className: "fill-none stroke-current",
  strokeWidth: 1.5,
  ...round,
};
/** noun, quieter (containers, rules) */
const nSoft: Paint = {
  className: "fill-none stroke-current/45",
  strokeWidth: 1.5,
  ...round,
};
/** noun filled with the card surface */
const nf: Paint = {
  className: "fill-card stroke-current",
  strokeWidth: 1.5,
  strokeLinejoin: "round",
};
/** noun line drawn on an accent header */
const nOnPrimary: Paint = {
  className: "fill-none stroke-primary-foreground",
  strokeWidth: 1.5,
  ...round,
};
/** verb: accent line */
const v: Paint = {
  className: "fill-none stroke-primary",
  strokeWidth: 1.75,
  ...round,
};
/** verb: a ring that hides the line beneath it */
const vHollow: Paint = {
  className: "fill-card stroke-primary",
  strokeWidth: 1.75,
  ...round,
};
/** verb: filled arrowhead or tile */
const vf: Paint = { className: "fill-primary stroke-none" };
const dashed = (paint: Paint): Paint => ({ ...paint, strokeDasharray: DASH });
const nSoftDash = dashed(nSoft);
const vDash = dashed(v);

const ARCHITECTURE = (
  <>
    <rect {...nSoftDash} x="6" y="10" width="52" height="60" rx="2" />
    <rect {...nf} x="6" y="10" width="26" height="6" rx="1" />
    <rect {...nSoftDash} x="68" y="18" width="46" height="44" rx="2" />
    <rect {...nf} x="68" y="18" width="22" height="6" rx="1" />
    <rect {...nSoft} x="12" y="24" width="40" height="40" rx="2" />
    <rect {...nf} x="18" y="30" width="12" height="12" rx="2" />
    <path {...n} d="M21 36h6M24 33v6" />
    <rect {...nf} x="36" y="30" width="12" height="12" rx="2" />
    <path {...n} d="M39 34h6M39 38h6" />
    <path {...nf} d="M22 50h12v8a6 2 0 0 1-12 0z" />
    <ellipse {...nf} cx="28" cy="50" rx="6" ry="2" />
    <rect {...nf} x="78" y="30" width="12" height="12" rx="2" />
    <path {...n} d="M81 36h6" />
    <circle {...nf} cx="104" cy="36" r="5" />
    <path {...n} d="M101 44a3 3 0 0 1 6 0" />
    <rect {...nf} x="80" y="48" width="12" height="10" rx="2" />
    <path {...n} d="M83 51h6M83 54h6" />
    <path {...v} d="M30 36h5M48 36h28" />
    <path {...vf} d="M35 33l5 3-5 3z" />
    <path {...vf} d="M75 33l5 3-5 3z" />
    <path {...v} d="M42 42v8h-8" />
    <path {...vf} d="M39 47l-5 3 5 3z" />
    <path {...vDash} d="M92 36h6" />
    <path {...v} d="M86 42v5" />
    <path {...vf} d="M83 46l3 4 3-4z" />
  </>
);

const MARKETECTURE = (
  <>
    <rect {...nSoft} x="4" y="6" width="112" height="68" rx="3" />
    <rect {...nf} x="8" y="10" width="14" height="60" rx="2" />
    <path {...nSoft} d="M15 18v44" />
    <rect {...nSoft} x="26" y="10" width="86" height="40" rx="2" />
    <rect {...nf} x="26" y="10" width="86" height="7" rx="2" />
    <path {...vf} d="M30 22h6l4 7-4 7h-6l4-7z" />
    <rect {...nf} x="44" y="21" width="20" height="14" rx="1.5" />
    <rect {...nf} x="68" y="21" width="20" height="14" rx="1.5" />
    <rect {...nf} x="92" y="21" width="16" height="14" rx="1.5" />
    <path {...vf} d="M64 25l4 3-4 3z" />
    <path {...vf} d="M88 25l4 3-4 3z" />
    <path
      {...nSoft}
      d="M46 40h14M46 44h11M70 40h14M70 44h10M94 40h12M94 44h9"
    />
    <rect {...vf} x="46" y="30" width="4" height="2" />
    <rect {...vf} x="70" y="30" width="4" height="2" />
    <rect {...vf} x="94" y="30" width="4" height="2" />
    <rect {...nf} x="26" y="54" width="86" height="16" rx="2" />
    <rect {...vf} x="31" y="58" width="8" height="8" rx="1" />
    <rect {...vf} x="46" y="58" width="8" height="8" rx="1" />
    <rect {...vf} x="61" y="58" width="8" height="8" rx="1" />
    <rect {...vf} x="76" y="58" width="8" height="8" rx="1" />
    <rect {...vf} x="91" y="58" width="8" height="8" rx="1" />
  </>
);

const PROCESS = (
  <>
    <rect {...nSoft} x="4" y="4" width="112" height="72" rx="2" />
    <path {...nSoft} d="M4 12h112M41 4v72M79 4v72" />
    <path {...nSoft} d="M12 8h14M50 8h18M88 8h16" />
    <rect {...nf} x="12" y="18" width="20" height="9" rx="4.5" />
    <path {...nf} d="M60 20l12 9-12 9-12-9z" />
    <rect {...nf} x="12" y="50" width="20" height="10" rx="1.5" />
    <rect {...nf} x="88" y="50" width="20" height="10" rx="1.5" />
    <path {...nf} d="M50 64h20v6a10 2 0 0 1-20 0z" />
    <ellipse {...nf} cx="60" cy="64" rx="10" ry="2" />
    <path
      {...v}
      d="M32 22.5h28v-2M48 29H22v16M72 29h26v16M22 60v8h26M98 60v8H74"
    />
    <path {...vf} d="M57 20l3-4 3 4z" />
    <path {...vf} d="M19 44l3 4 3-4z" />
    <path {...vf} d="M95 44l3 4 3-4z" />
    <path {...vf} d="M48 65l4 3-4 3z" />
    <path {...vf} d="M76 65l-4 3 4 3z" />
    <rect {...vf} x="28" y="31" width="9" height="5" rx="1" />
    <rect {...vf} x="82" y="31" width="9" height="5" rx="1" />
  </>
);

const SEQUENCE = (
  <>
    <rect {...nf} x="8" y="5" width="24" height="10" rx="1.5" />
    <rect {...nf} x="48" y="5" width="24" height="10" rx="1.5" />
    <rect {...nf} x="88" y="5" width="24" height="10" rx="1.5" />
    <path {...nSoft} d="M12 10h16M52 10h16M92 10h16" />
    <path {...nSoftDash} d="M20 15v62M60 15v62M100 15v62" />
    <rect {...nf} x="17" y="22" width="6" height="46" />
    <rect {...nf} x="57" y="28" width="6" height="34" />
    <rect {...nf} x="97" y="38" width="6" height="12" />
    <path {...v} d="M23 28h33" />
    <path {...vf} d="M55 25l4 3-4 3z" />
    <path {...v} d="M63 36h33" />
    <path {...vf} d="M95 33l4 3-4 3z" />
    <path {...vDash} d="M97 48H64" />
    <path {...vf} d="M66 45l-4 3 4 3z" />
    <path {...v} d="M63 56l6 0v4l-6 0" />
    <path {...vf} d="M65 58l-3 2 3 2z" />
    <path {...vDash} d="M57 66H24" />
    <path {...vf} d="M26 63l-4 3 4 3z" />
    <path {...nSoft} d="M10 32h100v22H10z" />
    <path {...nf} d="M10 32h14v5h-2l-2 2H10z" />
    <path {...nSoftDash} d="M10 43h100" />
  </>
);

const ERD = (
  <>
    <rect {...nf} x="8" y="10" width="42" height="56" rx="1.5" />
    <rect {...vf} x="8" y="10" width="42" height="10" rx="1.5" />
    <path {...nOnPrimary} d="M12 15h14" />
    <path {...nSoft} d="M8 31h42M8 42h42M8 53h42" />
    <path {...n} d="M18 25.5h16M18 36.5h22M18 47.5h12M18 58.5h20" />
    <circle {...vf} cx="12.5" cy="25.5" r="1.8" />
    <circle {...n} cx="12.5" cy="36.5" r="1.8" />
    <rect {...nf} x="72" y="22" width="40" height="44" rx="1.5" />
    <rect {...vf} x="72" y="22" width="40" height="10" rx="1.5" />
    <path {...nOnPrimary} d="M76 27h12" />
    <path {...nSoft} d="M72 43h40M72 54h40" />
    <path {...n} d="M82 37.5h16M82 48.5h20M82 59.5h10" />
    <circle {...vf} cx="76.5" cy="37.5" r="1.8" />
    <path {...v} d="M50 36.5h22" />
    <path {...v} d="M55 32v9M58 32v9" />
    <path {...v} d="M68 36.5l-5-4M68 36.5l-5 4M68 36.5h-5" />
    <circle {...vHollow} cx="60" cy="36.5" r="2" />
  </>
);

const TREE = (
  <>
    <rect {...nf} x="48" y="6" width="24" height="11" rx="1.5" />
    <path {...nSoft} d="M52 11.5h16" />
    <rect {...nf} x="14" y="34" width="24" height="11" rx="1.5" />
    <rect {...nf} x="48" y="34" width="24" height="11" rx="1.5" />
    <rect {...nf} x="82" y="34" width="24" height="11" rx="1.5" />
    <path {...nSoft} d="M18 39.5h16M52 39.5h16M86 39.5h16" />
    <rect {...nf} x="6" y="62" width="18" height="10" rx="1.5" />
    <rect {...nf} x="28" y="62" width="18" height="10" rx="1.5" />
    <rect {...nf} x="74" y="62" width="18" height="10" rx="1.5" />
    <rect {...nf} x="96" y="62" width="18" height="10" rx="1.5" />
    <path
      {...v}
      d="M60 17v8M26 25h68M26 25v9M60 25v9M94 25v9M26 45v8M15 53h22M15 53v9M37 53v9M94 45v8M83 53h22M83 53v9M105 53v9"
    />
    <path {...vDash} d="M46 67h28" />
  </>
);

// DG-174: a whitepaper figure: a stacked slab on the left, a ring on the right, one accent arrow.
const ILLUSTRATION = (
  <>
    <rect {...nf} x="12" y="46" width="44" height="14" rx="1.5" />
    <rect {...nf} x="12" y="32" width="44" height="14" rx="1.5" />
    <rect {...vf} x="12" y="18" width="44" height="14" rx="1.5" />
    <circle {...n} cx="90" cy="40" r="20" />
    <circle {...nSoft} cx="90" cy="40" r="11" />
    <path {...v} d="M56 40h12M68 40l-4-3M68 40l-4 3" />
  </>
);

const ILLUSTRATIONS: Record<DiagramKind, ReactNode> = {
  architecture: ARCHITECTURE,
  marketecture: MARKETECTURE,
  process: PROCESS,
  sequence: SEQUENCE,
  erd: ERD,
  tree: TREE,
  illustration: ILLUSTRATION,
};

/** The kind's picture, drawn in `currentColor` (set the ink with a text colour class). */
export function KindIllustration({
  kind,
  className,
}: {
  kind: DiagramKind;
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
