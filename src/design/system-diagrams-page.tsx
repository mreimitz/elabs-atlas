/**
 * DG-606 (phase A, part b): the design system's Diagrams page (`#m/design/<system>/diagrams`).
 * The diagram look of the theme as four groups of samples: node, flow, zone and infrastructure
 * styles. The colours come from the read part (`diagrams`), resolved for the scheme shown; the
 * samples are drawn, never described only in words. Read only.
 */
import { Card, IconButton, Text, cn } from "@elabs-ai/components-ui";
import { Moon, Sun } from "lucide-react";
import { useState } from "react";
import {
  dashOf,
  inScheme,
  type ColourPair,
  type DiagramsPart,
} from "./system-documents-diagrams-model";

type Scheme = "light" | "dark";

const NONE = "transparent";

/**
 * The zone accent bar's least height in the sample's SVG user units (the sample is 96 by 48), so
 * a look with a hairline or no accent still shows the accent's colour. An SVG coordinate, not a
 * CSS size: no spacing token applies.
 */
const MIN_ACCENT = 2;

/** The ground the samples stand on, in brand-ui tokens (as the Artwork page's ground switch). */
const GROUND_CLASS: Record<Scheme, string> = {
  light: "bg-background",
  dark: "bg-foreground",
};

/** A sample's caption, readable on its ground. */
const CAPTION: Record<Scheme, string> = {
  light: "text-muted-foreground",
  dark: "text-background",
};

export function SystemDiagramsPage({
  diagrams,
  initialScheme = "light",
}: {
  diagrams: DiagramsPart;
  /** The scheme shown first; the page's dark-mode switch changes it. */
  initialScheme?: Scheme;
}) {
  const [scheme, setScheme] = useState<Scheme>(initialScheme);
  const paint = (pair: ColourPair | null) => inScheme(pair, scheme) ?? NONE;
  return (
    <div
      className="flex flex-col gap-4 p-4 md:p-6"
      data-surface="system-diagrams"
      data-diagram-scheme={scheme}
    >
      <div className="flex items-center justify-between gap-3">
        <Text className="text-caption text-muted-foreground">
          {diagrams.authored
            ? "This system sets its own diagram look. Everything else follows the shipped look."
            : "This system keeps the shipped diagram look and draws it in its own colours."}
        </Text>
        {/* A toggle: one fixed name, its state in aria-pressed (pressed: dark mode). */}
        <IconButton
          label="Dark mode"
          icon={scheme === "dark" ? <Moon /> : <Sun />}
          variant="ghost"
          size="icon-sm"
          aria-pressed={scheme === "dark"}
          data-diagrams-scheme-switch={scheme}
          onClick={() => setScheme(scheme === "dark" ? "light" : "dark")}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Group
          title="Nodes"
          count={diagrams.counts.nodes}
          group="nodes"
          scheme={scheme}
        >
          <ul className="flex flex-wrap gap-3">
            {diagrams.nodes.map((node) => (
              <li
                key={node.id}
                className="flex flex-col gap-1"
                data-diagram-style={`node-${node.id}`}
              >
                <svg
                  viewBox="0 0 96 40"
                  className="h-10 w-24"
                  role="img"
                  aria-label={`${node.label} sample`}
                >
                  <rect
                    width="96"
                    height="40"
                    rx={diagrams.zones.radius / 2}
                    style={{ fill: paint(node.fill) }}
                  />
                  <rect
                    x="10"
                    y="16"
                    width="52"
                    height="6"
                    rx="2"
                    style={{ fill: paint(node.text), opacity: 0.85 }}
                  />
                </svg>
                <span className={cn("text-caption", CAPTION[scheme])}>
                  {node.label}
                </span>
              </li>
            ))}
          </ul>
        </Group>
        <Group
          title="Flows"
          count={diagrams.counts.flows}
          group="flows"
          scheme={scheme}
        >
          <ul className="flex flex-col gap-3">
            {diagrams.flows.map((flow) => (
              <li
                key={flow.id}
                className="flex items-center gap-3"
                data-diagram-style={`flow-${flow.id}`}
              >
                <svg
                  viewBox="0 0 120 16"
                  className="h-4 w-32 shrink-0"
                  role="img"
                  aria-label={`${flow.label} sample`}
                >
                  <path
                    d="M2 8 H 108"
                    fill="none"
                    strokeWidth={flow.width}
                    strokeDasharray={dashOf(flow.dash)}
                    style={{ stroke: paint(flow.stroke) }}
                  />
                  {flow.marker === "arrow" ? (
                    <path
                      d="M106 3.5 L 114 8 L 106 12.5 Z"
                      style={{ fill: paint(flow.stroke) }}
                    />
                  ) : null}
                </svg>
                <span className={cn("text-caption", CAPTION[scheme])}>
                  {flow.label}
                  {" · "}
                  {flow.dash === "none" ? "solid" : "dashed"}
                  {" · "}
                  {flow.width}px
                </span>
              </li>
            ))}
          </ul>
        </Group>
        <Group
          title="Zones"
          count={diagrams.counts.zones}
          group="zones"
          scheme={scheme}
        >
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {diagrams.zones.accents.map((accent) => (
              <li
                key={accent.id}
                className="flex flex-col gap-1"
                data-diagram-style={`zone-${accent.id}`}
              >
                <svg
                  viewBox="0 0 96 48"
                  className="h-12 w-full"
                  role="img"
                  aria-label={`${accent.label} zone sample`}
                >
                  <rect
                    width="96"
                    height="48"
                    rx={diagrams.zones.radius}
                    style={{ fill: paint(diagrams.zones.fill) }}
                  />
                  <rect
                    width="96"
                    height={Math.max(diagrams.zones.accentHeight, MIN_ACCENT)}
                    rx="1"
                    style={{ fill: paint(accent.colour) }}
                  />
                </svg>
                <span className={cn("text-caption", CAPTION[scheme])}>
                  {accent.label}
                </span>
              </li>
            ))}
          </ul>
        </Group>
        <Group
          title="Infrastructure"
          count={diagrams.counts.infrastructure}
          group="infrastructure"
          scheme={scheme}
        >
          <div
            className="flex flex-col gap-1"
            data-diagram-style="infrastructure"
          >
            <svg
              viewBox="0 0 160 40"
              className="h-10 w-40"
              role="img"
              aria-label="Infrastructure sample"
            >
              <rect
                width="160"
                height="40"
                rx="4"
                style={{ fill: paint(diagrams.infrastructure.fill) }}
              />
              <rect
                x="10"
                y="17"
                width="70"
                height="6"
                rx="2"
                style={{
                  fill: paint(diagrams.infrastructure.text),
                  opacity: 0.85,
                }}
              />
            </svg>
            <span className={cn("text-caption", CAPTION[scheme])}>
              Infrastructure tiles and layer label cells
            </span>
          </div>
        </Group>
      </div>
    </div>
  );
}

function Group({
  title,
  count,
  group,
  scheme,
  children,
}: {
  title: string;
  count: number;
  group: string;
  scheme: Scheme;
  children: React.ReactNode;
}) {
  return (
    <Card className="gap-3 p-4" data-diagram-group={group}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-subtitle">{title}</h2>
        <span className="text-caption text-muted-foreground">{count}</span>
      </div>
      <div className={cn("rounded-md p-3", GROUND_CLASS[scheme])}>
        {children}
      </div>
    </Card>
  );
}
