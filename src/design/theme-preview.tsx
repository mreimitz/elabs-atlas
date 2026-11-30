/**
 * DG-322: the theme editor's live preview (concept §5.1): a slide, a document page, a diagram and
 * an illustration, drawn only from `var(--atlas-brand-*)`. The editor writes those variables on
 * this component's root (`applyThemeVariables`), so a colour edit repaints without rendering
 * React again (§6 latency: under 100 ms). The component is memoised and takes no colour props.
 *
 * STAND-INS. Every drawing here is a hand-made sample, not Atlas's real renderer: the story
 * slide renderer, document pages, compiled diagrams and illustrations do not read the theme
 * role variables yet (DG-321, DG-323, DG-324 wire them). Each sample root carries
 * `data-stand-in="<kind>"`; the browser harness lists those regions in `reference-set.json`
 * beside its screenshots so no visual reference is taken from them. Replace each sample with
 * the real renderer when its item lands.
 */
import { cn } from "@elabs-ai/components-ui";
import { forwardRef, memo, type CSSProperties, type ReactNode } from "react";
import { designLogoSrc } from "../../server/managed/design-files.mjs";

/** Writes every variable on the root; called from an input handler, never from render. */
export function applyThemeVariables(
  root: HTMLElement | null,
  variables: Record<string, string>,
) {
  if (!root) return;
  for (const [name, value] of Object.entries(variables))
    root.style.setProperty(name, value);
}

const v = (name: string) => `var(--atlas-brand-${name})`;
const fill = (name: string): CSSProperties => ({ fill: v(name) });
const stroke = (name: string, width = 2): CSSProperties => ({
  fill: "none",
  stroke: v(name),
  strokeWidth: width,
});

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-1.5">
      <figcaption className="text-caption text-muted-foreground">
        {label}
      </figcaption>
      <div className="overflow-hidden rounded-sm border border-border">
        {children}
      </div>
    </figure>
  );
}

function SlideSample() {
  return (
    <svg
      viewBox="0 0 320 180"
      role="img"
      aria-label="Sample slide"
      className="block h-auto w-full"
      data-preview="slide"
      data-stand-in="slide"
    >
      <rect width="320" height="180" style={fill("slide-background")} />
      <rect width="112" height="180" style={fill("slide-dark-background")} />
      <path
        d="M0 150 C 40 128, 80 170, 112 140 L112 180 L0 180 Z"
        style={fill("surface-dark-deep")}
      />
      <path d="M14 132 L60 118" style={stroke("highlight", 2)} />
      <text
        x="14"
        y="70"
        style={{ ...fill("slide-dark-title"), fontSize: 15, fontWeight: 600 }}
      >
        Quarterly
      </text>
      <text
        x="14"
        y="88"
        style={{ ...fill("slide-dark-title"), fontSize: 15, fontWeight: 600 }}
      >
        review
      </text>
      <text
        x="128"
        y="34"
        style={{ ...fill("slide-title"), fontSize: 13, fontWeight: 600 }}
      >
        What changed this quarter
      </text>
      <rect x="128" y="42" width="28" height="2.5" style={fill("slide-rule")} />
      {[0, 1, 2].map((row) => (
        <g key={row} transform={`translate(128 ${64 + row * 22})`}>
          <circle cx="3" cy="-3" r="2.5" style={fill("accent")} />
          <text x="12" y="0" style={{ ...fill("slide-body"), fontSize: 9 }}>
            {
              [
                "Two regions moved to the new platform",
                "Support answers within a day",
                "Costs down by a fifth",
              ][row]
            }
          </text>
        </g>
      ))}
      <text x="128" y="170" style={{ ...fill("slide-footer"), fontSize: 7 }}>
        Internal · Q3 business review
      </text>
      <text
        x="304"
        y="170"
        textAnchor="end"
        style={{ ...fill("slide-footer"), fontSize: 7 }}
      >
        4
      </text>
    </svg>
  );
}

function PageSample() {
  return (
    <svg
      viewBox="0 0 320 180"
      role="img"
      aria-label="Sample document page"
      className="block h-auto w-full"
      data-preview="page"
      data-stand-in="page"
    >
      <rect width="320" height="180" style={fill("surface-alt")} />
      <rect
        x="40"
        y="10"
        width="240"
        height="190"
        style={fill("document-page")}
      />
      <text
        x="56"
        y="34"
        style={{ ...fill("document-heading-1"), fontSize: 13, fontWeight: 600 }}
      >
        Platform handbook
      </text>
      <text
        x="56"
        y="54"
        style={{ ...fill("document-heading-2"), fontSize: 10, fontWeight: 600 }}
      >
        1 How releases work
      </text>
      <text x="56" y="68" style={{ ...fill("document-body"), fontSize: 7 }}>
        Every release goes through review, then a{" "}
        <tspan style={{ ...fill("link"), textDecoration: "underline" }}>
          staged rollout
        </tspan>
        .
      </text>
      {[0, 1].map((row) => (
        <g key={row} transform={`translate(56 ${82 + row * 11})`}>
          <rect
            x="0"
            y="-5"
            width="4"
            height="4"
            style={fill("document-bullet")}
          />
          <text x="9" y="0" style={{ ...fill("document-body"), fontSize: 7 }}>
            {
              ["Owners approve the change", "Readers see it the next morning"][
                row
              ]
            }
          </text>
        </g>
      ))}
      <text
        x="56"
        y="114"
        style={{ ...fill("document-heading-3"), fontSize: 8, fontWeight: 600 }}
      >
        Release windows
      </text>
      <rect
        x="56"
        y="120"
        width="208"
        height="12"
        style={fill("document-table-header")}
      />
      <text
        x="60"
        y="129"
        style={{ ...fill("ink-inverse"), fontSize: 6.5, fontWeight: 600 }}
      >
        Region
      </text>
      <text
        x="160"
        y="129"
        style={{ ...fill("ink-inverse"), fontSize: 6.5, fontWeight: 600 }}
      >
        Window
      </text>
      {[0, 1].map((row) => (
        <g key={row}>
          <rect
            x="56"
            y={132 + row * 11}
            width="208"
            height="11"
            style={fill(row ? "surface-alt" : "document-page")}
          />
          <text
            x="60"
            y={140 + row * 11}
            style={{ ...fill("document-body"), fontSize: 6.5 }}
          >
            {["Europe", "Americas"][row]}
          </text>
          <text
            x="160"
            y={140 + row * 11}
            style={{ ...fill("document-body"), fontSize: 6.5 }}
          >
            {["Tue 06:00", "Tue 14:00"][row]}
          </text>
        </g>
      ))}
      <rect
        x="40"
        y="160"
        width="240"
        height="20"
        style={fill("document-band")}
      />
      <text x="56" y="173" style={{ ...fill("ink-inverse"), fontSize: 7 }}>
        Read the
      </text>
      <text
        x="88"
        y="173"
        style={{
          ...fill("ink-inverse"),
          fontSize: 7,
          textDecoration: "underline",
        }}
      >
        rollout guide
      </text>
    </svg>
  );
}

function DiagramSample() {
  const node = (x: number, y: number, label: string, role: string) => (
    <g transform={`translate(${x} ${y})`}>
      <rect
        width="72"
        height="30"
        rx="4"
        style={{
          ...fill("diagram-zone"),
          ...stroke(role, 1.5),
          fill: v("diagram-zone"),
        }}
      />
      <rect width="4" height="30" rx="1" style={fill(role)} />
      <text
        x="12"
        y="19"
        style={{ ...fill("diagram-typography"), fontSize: 8.5 }}
      >
        {label}
      </text>
    </g>
  );
  return (
    <svg
      viewBox="0 0 320 180"
      role="img"
      aria-label="Sample diagram"
      className="block h-auto w-full"
      data-preview="diagram"
      data-stand-in="diagram"
    >
      <rect width="320" height="180" style={fill("diagram-ground")} />
      <rect
        x="136"
        y="22"
        width="174"
        height="136"
        rx="6"
        style={{
          ...fill("diagram-zone"),
          ...stroke("diagram-muted", 1),
          fill: v("diagram-zone"),
        }}
      />
      <text
        x="146"
        y="38"
        style={{
          ...fill("diagram-typography"),
          fontSize: 7.5,
          fontWeight: 600,
        }}
      >
        Cloud tenant
      </text>
      <path d="M86 63 H 150" style={stroke("diagram-muted", 1.25)} />
      <path d="M186 78 V 110" style={stroke("diagram-muted", 1.25)} />
      <path d="M222 125 H 232" style={stroke("diagram-muted", 1.25)} />
      <path d="M144 59.5 l6 3.5 l-6 3.5 z" style={fill("diagram-muted")} />
      {node(14, 48, "Source data", "diagram-other")}
      {node(150, 48, "Ingest", "diagram-other")}
      {node(150, 110, "Analytics", "diagram-hero")}
      {node(232, 110, "Apps", "diagram-other")}
      {/* DG-415: an infrastructure block (`fill: infra`). */}
      <rect
        x="14"
        y="110"
        width="72"
        height="30"
        rx="4"
        style={fill("diagram-infra")}
      />
      <text
        x="22"
        y="129"
        style={{ ...fill("diagram-typography"), fontSize: 8.5 }}
      >
        Platform
      </text>
      <g transform="translate(101 56.5)">
        <rect width="20" height="13" rx="6.5" style={fill("diagram-pill")} />
        <text
          x="10"
          y="9.5"
          textAnchor="middle"
          style={{ ...fill("diagram-pill-ink"), fontSize: 7, fontWeight: 600 }}
        >
          1
        </text>
      </g>
    </svg>
  );
}

function IllustrationSample() {
  return (
    <svg
      viewBox="0 0 320 180"
      role="img"
      aria-label="Sample illustration"
      className="block h-auto w-full"
      data-preview="illustration"
      data-stand-in="illustration"
    >
      <rect width="320" height="180" style={fill("illustration-paper")} />
      <path
        d="M40 140 C 60 40, 220 20, 280 110 C 300 150, 120 175, 40 140 Z"
        style={fill("illustration-wash")}
      />
      <ellipse
        cx="160"
        cy="150"
        rx="78"
        ry="9"
        style={fill("illustration-shade")}
      />
      <rect
        x="104"
        y="64"
        width="112"
        height="80"
        rx="6"
        style={{
          ...stroke("illustration-ink", 2),
          fill: v("illustration-paper"),
        }}
      />
      <path d="M104 82 H 216" style={stroke("illustration-ink", 2)} />
      <circle cx="114" cy="73" r="2.5" style={fill("illustration-accent")} />
      <circle cx="123" cy="73" r="2.5" style={fill("illustration-ink-faint")} />
      <rect
        x="118"
        y="96"
        width="34"
        height="34"
        rx="3"
        style={fill("illustration-accent")}
      />
      <rect
        x="160"
        y="96"
        width="42"
        height="7"
        rx="2"
        style={fill("illustration-accent-2")}
      />
      <rect
        x="160"
        y="110"
        width="30"
        height="5"
        rx="2"
        style={fill("illustration-ink-faint")}
      />
      <rect
        x="160"
        y="121"
        width="38"
        height="5"
        rx="2"
        style={fill("illustration-ink-faint")}
      />
      <path
        d="M232 52 l10 -10 M244 64 l14 -2 M222 40 l2 -14"
        style={stroke("illustration-accent-2", 2.5)}
      />
      {/* DG-471: the line tones of a line figure: silhouette, inner line, dashed guide. */}
      <path
        d="M216 70 l14 -8 v74 l-14 8"
        style={stroke("illustration-ink-edge", 1.5)}
      />
      <path d="M216 82 l14 -8" style={stroke("illustration-ink-mid", 1)} />
      <path
        d="M60 166 H 260"
        style={{
          ...stroke("illustration-ink-mark", 1),
          strokeDasharray: "4 4",
        }}
      />
    </svg>
  );
}

export const ThemePreview = memo(
  forwardRef<HTMLDivElement, { className?: string; scheme: string }>(
    function ThemePreview({ className, scheme }, ref) {
      return (
        <div
          ref={ref}
          data-theme-preview=""
          data-scheme={scheme}
          className={cn("grid grid-cols-1 gap-4 sm:grid-cols-2", className)}
        >
          <Tile label="Slide">
            <SlideSample />
          </Tile>
          <Tile label="Document page">
            <PageSample />
          </Tile>
          <Tile label="Diagram">
            <DiagramSample />
          </Tile>
          <Tile label="Illustration">
            <IllustrationSample />
          </Tile>
        </div>
      );
    },
  ),
);

/** A miniature of one theme's slide for cards and the picker (variables on its own root). */
export function SlideThumbnail({
  variables,
  className,
  label,
}: {
  variables: Record<string, string>;
  className?: string;
  label: string;
}) {
  return (
    <div
      className={cn("overflow-hidden", className)}
      style={variables as CSSProperties}
      aria-label={label}
      role="img"
    >
      <div aria-hidden="true">
        <SlideSample />
      </div>
    </div>
  );
}

/** DG-326: a miniature of a diagram or an illustration, for a theme's impact report. */
export function FollowerThumbnail({
  sample,
  variables,
  className,
}: {
  sample: "diagram" | "illustration";
  variables: Record<string, string>;
  className?: string;
}) {
  return (
    <div
      className={cn("overflow-hidden", className)}
      style={variables as CSSProperties}
      aria-hidden="true"
    >
      {sample === "diagram" ? <DiagramSample /> : <IllustrationSample />}
    </div>
  );
}

/**
 * The roles each stand-in sample reads, so a caller can tell whether two looks would draw it alike
 * without drawing it. scripts/tests/design-impact-report.test.mjs holds these to the drawings.
 */
export const SAMPLE_ROLES_READ = {
  slide: [
    "accent",
    "highlight",
    "slide-background",
    "slide-body",
    "slide-dark-background",
    "slide-dark-title",
    "slide-footer",
    "slide-rule",
    "slide-title",
    "surface-dark-deep",
  ],
  page: [
    "document-band",
    "document-body",
    "document-bullet",
    "document-heading-1",
    "document-heading-2",
    "document-heading-3",
    "document-page",
    "document-table-header",
    "ink-inverse",
    "link",
    "surface-alt",
  ],
  diagram: [
    "diagram-ground",
    "diagram-infra",
    "diagram-muted",
    "diagram-pill",
    "diagram-pill-ink",
    "diagram-typography",
    "diagram-zone",
  ],
  illustration: [
    "illustration-accent",
    "illustration-accent-2",
    "illustration-ink",
    "illustration-ink-edge",
    "illustration-ink-faint",
    "illustration-ink-mark",
    "illustration-ink-mid",
    "illustration-paper",
    "illustration-shade",
    "illustration-wash",
  ],
} as const;

/** A miniature of a document page, for the document design cards. */
export function PageThumbnail({
  variables,
  className,
}: {
  variables: Record<string, string>;
  className?: string;
}) {
  return (
    <div
      className={cn("overflow-hidden", className)}
      style={variables as CSSProperties}
      aria-hidden="true"
    >
      <PageSample />
    </div>
  );
}

const PAGE_LINES = [
  "Every release goes through review, then a staged rollout.",
  "Owners approve the change before it reaches readers, and",
  "each region moves on its own window so support can follow.",
];

/**
 * The document design editor's preview: one whole page at its paper's ratio (A4 portrait,
 * 210 × 297, by default), in millimetres. A stand-in like the other samples (`data-stand-in`).
 */
function PageSheet({ landscape }: { landscape: boolean }) {
  const width = landscape ? 297 : 210;
  const height = landscape ? 210 : 297;
  const margin = 25;
  const inner = width - margin * 2;
  const logo = designLogoSrc();
  const rows = ["Europe", "Americas", "Asia Pacific"];
  const windows = ["Tue 06:00", "Tue 14:00", "Wed 01:00"];
  let y = margin + 18;
  const at = (step: number) => (y += step);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Sample document page, ${landscape ? "landscape" : "portrait"}`}
      className="block size-full"
      data-preview="document-page"
      data-stand-in="page"
    >
      <rect width={width} height={height} style={fill("document-page")} />
      {logo ? (
        <image
          href={logo}
          x={width - margin - 30}
          y={margin - 10}
          width="30"
          height="10"
          preserveAspectRatio="xMaxYMid meet"
        />
      ) : null}
      <text
        x={margin}
        y={y}
        style={{ ...fill("document-heading-1"), fontSize: 9, fontWeight: 600 }}
      >
        Platform handbook
      </text>
      <text
        x={margin}
        y={at(13)}
        style={{ ...fill("document-heading-2"), fontSize: 6, fontWeight: 600 }}
      >
        1 How releases work
      </text>
      {PAGE_LINES.map((line, index) => (
        <text
          key={line}
          x={margin}
          y={at(index ? 5.5 : 8)}
          style={{ ...fill("document-body"), fontSize: 3.6 }}
        >
          {line}
        </text>
      ))}
      {["Owners approve the change", "Readers see it the next morning"].map(
        (line, index) => (
          <g
            key={line}
            transform={`translate(${margin} ${at(index ? 5.5 : 8)})`}
          >
            <rect
              x="0"
              y="-2.4"
              width="2"
              height="2"
              style={fill("document-bullet")}
            />
            <text
              x="5"
              y="0"
              style={{ ...fill("document-body"), fontSize: 3.6 }}
            >
              {line}
            </text>
          </g>
        ),
      )}
      <text
        x={margin}
        y={at(12)}
        style={{
          ...fill("document-heading-3"),
          fontSize: 4.6,
          fontWeight: 600,
        }}
      >
        Release windows
      </text>
      <rect
        x={margin}
        y={at(4)}
        width={inner}
        height="7"
        style={fill("document-table-header")}
      />
      <text
        x={margin + 3}
        y={y + 4.8}
        style={{ ...fill("ink-inverse"), fontSize: 3.4, fontWeight: 600 }}
      >
        Region
      </text>
      <text
        x={margin + inner / 2}
        y={y + 4.8}
        style={{ ...fill("ink-inverse"), fontSize: 3.4, fontWeight: 600 }}
      >
        Window
      </text>
      {rows.map((row, index) => {
        const top = y + 7 + index * 7;
        return (
          <g key={row}>
            <rect
              x={margin}
              y={top}
              width={inner}
              height="7"
              style={fill(index % 2 ? "surface-alt" : "document-page")}
            />
            <text
              x={margin + 3}
              y={top + 4.8}
              style={{ ...fill("document-body"), fontSize: 3.4 }}
            >
              {row}
            </text>
            <text
              x={margin + inner / 2}
              y={top + 4.8}
              style={{ ...fill("document-body"), fontSize: 3.4 }}
            >
              {windows[index]}
            </text>
          </g>
        );
      })}
      <text
        x={margin}
        y={at(7 + rows.length * 7 + 14)}
        style={{ ...fill("document-heading-2"), fontSize: 6, fontWeight: 600 }}
      >
        2 After a release
      </text>
      {[
        "Readers find the change in the release notes the next",
        "morning. Questions go to the platform channel, where",
        "the owners answer within a working day.",
      ].map((line, index) => (
        <text
          key={line}
          x={margin}
          y={at(index ? 5.5 : 8)}
          style={{ ...fill("document-body"), fontSize: 3.6 }}
        >
          {index === 1 ? (
            <>
              morning. Questions go to the{" "}
              <tspan style={{ ...fill("link"), textDecoration: "underline" }}>
                platform channel
              </tspan>
              , where
            </>
          ) : (
            line
          )}
        </text>
      ))}
      <rect
        x={margin}
        y={at(10)}
        width={inner}
        height="14"
        style={fill("document-band")}
      />
      <text
        x={margin + 5}
        y={y + 8.4}
        style={{ ...fill("ink-inverse"), fontSize: 3.6 }}
      >
        Read the{" "}
        <tspan style={{ textDecoration: "underline" }}>rollout guide</tspan>{" "}
        before your first release.
      </text>
      <line
        x1={margin}
        x2={width - margin}
        y1={height - margin + 6}
        y2={height - margin + 6}
        style={stroke("muted", 0.3)}
      />
      <text
        x={margin}
        y={height - margin + 12}
        style={{ ...fill("muted"), fontSize: 3 }}
      >
        Platform handbook
      </text>
      <text
        x={width - margin}
        y={height - margin + 12}
        textAnchor="end"
        style={{ ...fill("muted"), fontSize: 3 }}
      >
        3
      </text>
    </svg>
  );
}

/**
 * The page preview for the document design editor: the whole sheet at its paper ratio, as large
 * as its column allows (by height on a wide screen, by width on a phone), on the app's ground.
 */
export function PagePreview({
  variables,
  landscape = false,
}: {
  variables: Record<string, string>;
  landscape?: boolean;
}) {
  return (
    <div
      className="flex min-h-0 w-full flex-1 items-start justify-center md:min-h-96 md:[container-type:size]"
      data-page-preview=""
    >
      <div
        className={cn(
          "w-full overflow-hidden rounded-sm border border-border shadow-sm",
          landscape
            ? "aspect-[297/210] md:w-[min(100cqw,calc(100cqh*297/210))]"
            : "aspect-[210/297] md:w-[min(100cqw,calc(100cqh*210/297))]",
        )}
        style={variables as CSSProperties}
      >
        <PageSheet landscape={landscape} />
      </div>
    </div>
  );
}
