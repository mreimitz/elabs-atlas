/**
 * The sign-in screen's art (owner request 2026-10-11, a variation of the brand-ui split sign-in
 * template). Two decorative parts, every mark `aria-hidden` and without pointer events:
 *
 * - `SignInBackdrop`: the page is a drawing sheet in rule ink, as Home's hero is: a dot ground,
 *   a ruled frame with scale rulers along its top and start edges, registration targets on two
 *   corners, hatching out of the top-end corner and the drafting construction growing out of
 *   the bottom-start corner.
 * - `SignInDrawing`: the card's primary panel as a blueprint of what Atlas does. A YAML source
 *   compiles into an architecture (sources, a cloud zone, consumers) with a selected node
 *   being edited, story steps on the nodes, a lens switch, a story card, and the sheet's own
 *   dimension, scale, north arrow and title block. It draws in `currentColor` (the panel's
 *   `primary-foreground`) and cuts out with `--primary`, so both themes follow. Home's welcome
 *   draws it on its own paper instead (owner request 2026-10-17): it sets `--sign-in-cutout`
 *   to that paper's colour and `--sign-in-accent` to the brand colour, which picks out the
 *   cloud zone's thread (its id in the source, the compile line and its dimension).
 *
 * Motion (flowing compile line, particles on the flows, the editor caret) is CSS in
 * `src/index.css` and stays still when the person asks for reduced motion.
 */
import { wording } from "../pack/wording";
import { useId, type CSSProperties, type ReactNode } from "react";
import { DraftingMarks } from "@elabs-ai/components-ui";
import { RegistrationTarget, SheetRuler } from "../home/sheet-marks";

const SHEET_LABEL = wording(
  "signIn.sheetLabel",
  "{product} · Architecture diagrams",
);
/** The drawing's cloud zone: its name (`signIn.zone`), its id in the source and its label. */
const ZONE_NAME = wording("signIn.zone", "Cloud");
const ZONE_ID = ZONE_NAME.toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-|-$/g, "");
const ZONE_LABEL = ZONE_NAME.toUpperCase();

/** The page's drawing sheet, behind the card. */
export function SignInBackdrop() {
  return (
    <div
      aria-hidden="true"
      data-slot="sign-in-backdrop"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden [--sheet-inset:--spacing(3)] sm:[--sheet-inset:--spacing(6)]"
    >
      <span className="bg-dot-grid absolute inset-0" />
      {/* The sheet's frame, inset from the viewport. The hatching streams out of its top-end
          corner; the drafting marks' station point sits on its bottom-start corner. */}
      <div className="absolute inset-(--sheet-inset) border border-rule">
        <span className="bg-hairline-stripes absolute inset-0 [--hairline-stripe-origin:100%_0%] [--hairline-stripe-reach:30rem]" />
        <SheetRuler className="absolute inset-x-0 top-0" />
        <span className="absolute inset-y-0 start-0 block w-3 mask-b-from-20% mask-b-to-75%">
          <span className="hairline-ticks-y block size-full" />
        </span>
        <RegistrationTarget className="absolute -top-[18px] -start-[18px]" />
        <RegistrationTarget className="absolute -end-[18px] -bottom-[18px]" />
        <span className="absolute end-4 bottom-3 hidden text-eyebrow uppercase text-muted-foreground sm:block">
          {SHEET_LABEL}
        </span>
      </div>
      {/* Clipped to the frame, so the construction only grows inward from its corner. */}
      <span className="absolute inset-(--sheet-inset) overflow-hidden">
        <DraftingMarks
          anchor="bottom-start"
          className="[--chart-2:var(--primary)]"
          style={{ left: "-96.5px", bottom: "-96.5px" }}
        />
      </span>
    </div>
  );
}

// ── The blueprint ────────────────────────────────────────────────────────────────────────

/** The paper the blueprint cuts out with: the primary panel's, unless its host sets another. */
const CUTOUT = "var(--sign-in-cutout, var(--primary))";
/** The zone's thread (its id in the source, the compile line, its dimension): the drawing's own
 * ink, unless its host sets an accent, as Home's welcome does (owner request 2026-10-17). */
const ACCENT = "var(--sign-in-accent, currentColor)";

/** A 12 px glyph drawn in a node's icon well. */
const GLYPHS = {
  database: (
    <>
      <ellipse cx="6" cy="2.5" rx="5" ry="2" />
      <path d="M1 2.5v7c0 1.1 2.2 2 5 2s5-.9 5-2v-7M1 6c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </>
  ),
  engine: (
    <>
      <path d="M6 .4 11 3.3v5.8L6 12 1 9.1V3.3Z" />
      <circle cx="6" cy="6.2" r="1.8" />
    </>
  ),
  chart: <path d="M1 11.5h10M3 10.5V7M6 10.5V2.5M9 10.5V5" />,
  people: (
    <>
      <circle cx="6" cy="3.4" r="2.4" />
      <path d="M1.2 11.6c.6-2.6 2.5-4 4.8-4s4.2 1.4 4.8 4" />
    </>
  ),
} as const;

const NODE_HEIGHT = 40;

function Node({
  x,
  y,
  width = 96,
  label,
  glyph,
  selected = false,
}: {
  x: number;
  y: number;
  width?: number;
  label: string;
  glyph: keyof typeof GLYPHS;
  selected?: boolean;
}) {
  // The selected node is cut out: solid ink, its label in the panel's own colour.
  const ink = selected ? CUTOUT : "currentColor";
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        width={width}
        height={NODE_HEIGHT}
        rx={6}
        fill="currentColor"
        fillOpacity={selected ? 1 : 0.1}
        stroke="currentColor"
        strokeOpacity={0.85}
      />
      <rect
        x={8}
        y={10}
        width={20}
        height={20}
        rx={4}
        fill="none"
        stroke={ink}
        strokeOpacity={0.55}
      />
      <g
        transform="translate(12 14)"
        fill="none"
        stroke={ink}
        strokeWidth={1.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {GLYPHS[glyph]}
      </g>
      <text x={36} y={24.5} fontSize={11.5} fontWeight={600} fill={ink}>
        {label}
      </text>
    </g>
  );
}

/** A story step's number, pinned on a node's top-start corner. */
function Step({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={8} fill={CUTOUT} stroke="currentColor" strokeWidth={1.25} />
      <text
        y={3.2}
        textAnchor="middle"
        fontSize={10}
        fontWeight={700}
        fill="currentColor"
      >
        {n}
      </text>
    </g>
  );
}

/** The flows between the nodes; particles travel each one (`src/index.css`). */
const FLOWS = [
  { d: "M120 240H172", delays: ["0s", "1.3s"] },
  { d: "M268 240H332V270", delays: ["0.6s", "1.9s"] },
  { d: "M380 290H420", delays: ["1.1s", "2.4s"] },
] as const;

/** The YAML the drawing is compiled from: key and value per line. */
const SOURCE: readonly (readonly [string, ReactNode])[] = [
  ["title:", " Analytics platform"],
  [
    "zones:",
    <>
      {" ["}
      <tspan fill={ACCENT}>{ZONE_ID}</tspan>]
    </>,
  ],
  ["nodes:", " [sources, engine, apps]"],
  ["flows:", ""],
  ["  - ", "sources → engine"],
  ["  - ", "engine → apps"],
];

function SourceCard() {
  return (
    <g>
      <rect
        x={24}
        y={24}
        width={196}
        height={136}
        rx={6}
        fill="currentColor"
        fillOpacity={0.08}
        stroke="currentColor"
        strokeOpacity={0.55}
      />
      <path d="M24 46.5h196" stroke="currentColor" strokeOpacity={0.35} />
      {[36, 46, 56].map((cx) => (
        <circle
          key={cx}
          cx={cx}
          cy={35.5}
          r={2.5}
          fill="currentColor"
          fillOpacity={0.45}
        />
      ))}
      <text
        x={70}
        y={38.5}
        fontSize={9.5}
        fill="currentColor"
        fillOpacity={0.75}
        className="font-mono"
      >
        platform.yaml
      </text>
      <g fontSize={9} fill="currentColor" className="font-mono">
        {SOURCE.map(([key, value], index) => {
          const y = 64 + index * 15;
          const last = index === SOURCE.length - 1;
          return (
            <text key={index} y={y}>
              <tspan x={32} fillOpacity={0.35}>
                {index + 1}
              </tspan>
              <tspan x={46} fillOpacity={0.6}>
                {key}
              </tspan>
              <tspan>{value}</tspan>
              {last ? <tspan data-slot="sign-in-caret"> ▍</tspan> : null}
            </text>
          );
        })}
      </g>
    </g>
  );
}

/** The lens switch: the same drawing read as a technical map or a visual picture. */
function LensSwitch() {
  return (
    <g>
      <text
        x={336}
        y={20}
        fontSize={8}
        letterSpacing={1.2}
        fill="currentColor"
        fillOpacity={0.7}
      >
        LENS
      </text>
      <rect
        x={336}
        y={26}
        width={160}
        height={24}
        rx={12}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.55}
      />
      <rect x={338} y={28} width={80} height={20} rx={10} fill="currentColor" />
      <text
        x={378}
        y={41.2}
        textAnchor="middle"
        fontSize={10}
        fontWeight={600}
        fill={CUTOUT}
      >
        Technical
      </text>
      <text
        x={457}
        y={41.2}
        textAnchor="middle"
        fontSize={10}
        fill="currentColor"
        fillOpacity={0.85}
      >
        Visual
      </text>
    </g>
  );
}

/** A story's current step, as the story player shows it. */
function StoryCard() {
  return (
    <g>
      <rect
        x={336}
        y={78}
        width={160}
        height={74}
        rx={6}
        fill="currentColor"
        fillOpacity={0.08}
        stroke="currentColor"
        strokeOpacity={0.5}
      />
      <text
        x={348}
        y={96}
        fontSize={8}
        letterSpacing={1.2}
        fill="currentColor"
        fillOpacity={0.7}
      >
        STORY · STEP 2 OF 3
      </text>
      <text
        x={348}
        y={115}
        fontSize={11.5}
        fontWeight={600}
        fill="currentColor"
      >
        Model it in the engine
      </text>
      {[0, 1, 2].map((step) => (
        <rect
          key={step}
          x={348 + step * 46}
          y={133}
          width={42}
          height={3}
          rx={1.5}
          fill="currentColor"
          fillOpacity={step < 2 ? 0.95 : 0.3}
        />
      ))}
    </g>
  );
}

/** The drawing's scale bar and north arrow, bottom start. */
function ScaleAndNorth() {
  return (
    <g fill="currentColor" stroke="currentColor">
      {[0, 1, 2, 3].map((segment) => (
        <rect
          key={segment}
          x={24 + segment * 20}
          y={378}
          width={20}
          height={5}
          fillOpacity={segment % 2 === 0 ? 0.9 : 0}
          strokeOpacity={0.8}
        />
      ))}
      <text
        x={24}
        y={372}
        fontSize={8}
        letterSpacing={1.2}
        stroke="none"
        fillOpacity={0.7}
      >
        SCALE 1:100
      </text>
      <g transform="translate(130 380)">
        <circle r={10} fill="none" strokeOpacity={0.55} />
        <path d="M0-8 4 4 0 1.6-4 4Z" stroke="none" />
        <text
          y={-13}
          textAnchor="middle"
          fontSize={8}
          fontWeight={700}
          stroke="none"
        >
          N
        </text>
      </g>
    </g>
  );
}

/** The sheet's title block, bottom end, as on the canvas. */
function TitleBlock() {
  const cells: readonly (readonly [number, string, string])[] = [
    [336, "PROJECT", "Analytics"],
    [404, "LENS", "Technical"],
    [468, "SHEET", "A-01"],
  ];
  return (
    <g fill="currentColor">
      <rect
        x={330}
        y={360}
        width={166}
        height={32}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.55}
      />
      <path
        d="M398 360v32M462 360v32"
        stroke="currentColor"
        strokeOpacity={0.35}
      />
      {cells.map(([x, label, value]) => (
        <g key={label}>
          <text
            x={x}
            y={372}
            fontSize={7.5}
            letterSpacing={1}
            fillOpacity={0.65}
          >
            {label}
          </text>
          <text x={x} y={385} fontSize={9.5} fontWeight={600}>
            {value}
          </text>
        </g>
      ))}
    </g>
  );
}

/** The blueprint on the card's primary panel. */
export function SignInDrawing({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const arrow = `sign-in-arrow-${id}`;
  const accentArrow = `sign-in-accent-arrow-${id}`;
  return (
    <svg
      aria-hidden="true"
      data-slot="sign-in-drawing"
      viewBox="0 0 520 400"
      fill="none"
      className={className}
    >
      <defs>
        {(
          [
            [arrow, "currentColor"],
            [accentArrow, ACCENT],
          ] as const
        ).map(([markerId, fill]) => (
          <marker
            key={markerId}
            id={markerId}
            viewBox="0 0 8 8"
            refX={7}
            refY={4}
            markerWidth={7}
            markerHeight={7}
            orient="auto-start-reverse"
          >
            <path d="M0 0 8 4 0 8Z" fill={fill} />
          </marker>
        ))}
      </defs>

      <SourceCard />
      <LensSwitch />
      <StoryCard />

      {/* The YAML compiles into the drawing. */}
      <path
        data-flow=""
        d="M222 96C266 96 300 128 300 184"
        stroke={ACCENT}
        strokeOpacity={0.75}
        strokeDasharray="3 4"
        markerEnd={`url(#${accentArrow})`}
      />
      <text
        x={282}
        y={144}
        textAnchor="end"
        fontSize={8}
        letterSpacing={1.2}
        fill="currentColor"
        fillOpacity={0.7}
      >
        COMPILE
      </text>

      {/* The cloud zone. */}
      <rect
        x={156}
        y={190}
        width={240}
        height={140}
        rx={10}
        fill="currentColor"
        fillOpacity={0.05}
        stroke="currentColor"
        strokeOpacity={0.6}
        strokeDasharray="4 4"
      />
      <text
        x={168}
        y={206}
        fontSize={8.5}
        letterSpacing={1.2}
        fill="currentColor"
        fillOpacity={0.8}
      >
        {ZONE_LABEL}
      </text>

      {/* The flows, under the nodes. */}
      <g stroke="currentColor" strokeOpacity={0.85} strokeWidth={1.25}>
        {FLOWS.map((flow) => (
          <path key={flow.d} d={flow.d} markerEnd={`url(#${arrow})`} />
        ))}
      </g>
      {FLOWS.flatMap((flow) =>
        flow.delays.map((delay) => (
          <circle
            key={`${flow.d}-${delay}`}
            data-slot="sign-in-particle"
            r={2.6}
            fill="currentColor"
            style={
              {
                offsetPath: `path("${flow.d}")`,
                "--sign-in-delay": delay,
              } as CSSProperties
            }
          />
        )),
      )}

      {/* Sources stand for many: a stack. */}
      <rect
        x={30}
        y={214}
        width={96}
        height={NODE_HEIGHT}
        rx={6}
        stroke="currentColor"
        strokeOpacity={0.3}
      />
      <rect
        x={27}
        y={217}
        width={96}
        height={NODE_HEIGHT}
        rx={6}
        fill={CUTOUT}
        stroke="currentColor"
        strokeOpacity={0.5}
      />
      <Node x={24} y={220} label="Sources" glyph="database" />
      <Node x={172} y={220} label="Engine" glyph="engine" selected />
      <Node x={284} y={270} label="Apps" glyph="chart" />
      <Node x={420} y={270} width={80} label="People" glyph="people" />

      {/* The selection being edited: a dashed frame with handles, and the pointer. */}
      <rect
        x={166}
        y={214}
        width={108}
        height={52}
        rx={9}
        stroke="currentColor"
        strokeDasharray="3 3"
      />
      {(
        [
          [166, 214],
          [274, 214],
          [166, 266],
          [274, 266],
        ] as const
      ).map(([cx, cy]) => (
        <rect
          key={`${cx}-${cy}`}
          x={cx - 2.5}
          y={cy - 2.5}
          width={5}
          height={5}
          fill={CUTOUT}
          stroke="currentColor"
        />
      ))}
      <path
        d="M262 256v14l3.6-3.3 2.5 5.4 2.3-1-2.5-5.3 5-.3Z"
        fill="currentColor"
        stroke={CUTOUT}
        strokeWidth={0.8}
        strokeLinejoin="round"
      />

      <Step x={24} y={220} n={1} />
      <Step x={172} y={220} n={2} />
      <Step x={420} y={270} n={3} />

      {/* The zone's dimension, named by its id. */}
      <g stroke={ACCENT} strokeOpacity={0.7}>
        <path d="M156.5 340v14M395.5 340v14" />
        <path
          d="M158 347H394"
          markerStart={`url(#${accentArrow})`}
          markerEnd={`url(#${accentArrow})`}
        />
      </g>
      <rect x={240} y={341} width={72} height={12} fill={CUTOUT} />
      <text
        x={276}
        y={350}
        textAnchor="middle"
        fontSize={9}
        fill={ACCENT}
        className="font-mono"
      >
        {ZONE_ID}
      </text>

      <ScaleAndNorth />
      <TitleBlock />
    </svg>
  );
}

/** The panel's ground: blueprint grid paper, fading toward the caption. */
export function BlueprintGrid() {
  const id = useId().replace(/:/g, "");
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full mask-b-from-55% mask-b-to-100%"
    >
      <defs>
        <pattern
          id={`sign-in-minor-${id}`}
          width={12}
          height={12}
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M12 0H0V12"
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.08}
          />
        </pattern>
        <pattern
          id={`sign-in-major-${id}`}
          width={60}
          height={60}
          patternUnits="userSpaceOnUse"
        >
          <rect width={60} height={60} fill={`url(#sign-in-minor-${id})`} />
          <path
            d="M60 0H0V60"
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.16}
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#sign-in-major-${id})`} />
    </svg>
  );
}

/** A registration target re-inked for the primary panel. */
export function PanelTarget({ className }: { className?: string }): ReactNode {
  return (
    <RegistrationTarget
      className={`[--hairline-ink-strong:currentColor] opacity-70 ${className ?? ""}`}
    />
  );
}
