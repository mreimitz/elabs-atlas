import { cn } from "@elabs-ai/components-ui";
import type { NodeProps } from "../../compat/flow";
import { ArchMark } from "../arch-mark";
import { local } from "../marketecture/marketecture-data";
import { ProcText } from "./proc-text";
import {
  laneIsReferenced,
  type ProcLaneNode,
  type ProcPhaseNode,
} from "./process-data";

/**
 * `proc/lane` — one swimlane band: a quiet tint with side rules, and a header strip holding the
 * lane icon and title. Adjacent lanes alternate between a stronger and a fainter tint (the
 * foreground token at low alpha, so it reads in light and dark, and a raised step always sits on
 * a ground darker than itself) AND are separated by a rule, so they read apart without colour.
 * A backdrop: the node takes no pointer events, is not a tab stop and carries no ARIA of its own
 * (`PROC_NODE_DEFAULTS`); the lane's title reaches assistive technology through each step's name
 * ("Task: Qualify lead, Sales lane"). DG-115: a lane with a `ref` is one tab stop named
 * "<title> lane", and its title strip alone takes the pointer, for its card and drill-in.
 */
export function LaneNode({ data }: NodeProps<ProcLaneNode>) {
  const g = data.geometry;
  if (!g) return null;
  const origin = { x: g.rect.x, y: g.rect.y };
  const column = g.orientation === "column";
  return (
    <div
      className="pointer-events-none relative"
      data-slot="proc-lane"
      data-orientation={g.orientation}
      data-parity={data.order % 2 === 0 ? "even" : "odd"}
      style={{ width: g.rect.width, height: g.rect.height }}
    >
      <div
        data-slot="proc-lane-band"
        className={cn(
          "absolute inset-0 border border-border-strong",
          data.order % 2 === 0
            ? "bg-foreground/[0.06]"
            : "bg-foreground/[0.02]",
        )}
      />
      {/* The header reads as a heading row: a clearly stronger tint than either lane ground,
          closed by a rule in the text colour (structure by contrast, not by hue). */}
      <div
        data-slot="proc-lane-header"
        className={cn(
          // DG-286: every lane's title strip takes the pointer (the band stays inert), so a
          // right-click on it opens the lane's menu. DG-115: on a referenced lane it is also the
          // hover target for the card and carries the focus ring.
          "pointer-events-auto absolute bg-foreground/[0.15]",
          laneIsReferenced(data) &&
            "[[data-id]:focus-visible_&]:focus-ring-static",
          column
            ? "border-b border-foreground/60"
            : "border-r border-foreground/60",
        )}
        style={local(g.header, origin)}
      />
      {g.icon && data.icon ? (
        <span
          data-slot="proc-lane-icon"
          className="absolute flex items-center justify-center text-foreground"
          style={local(g.icon, origin)}
        >
          <ArchMark
            icon={data.icon}
            size={Math.min(g.icon.width, g.icon.height)}
          />
        </span>
      ) : null}
      <ProcText
        block={g.title}
        origin={origin}
        role="header"
        align="center"
        slot="proc-lane-title"
      />
    </div>
  );
}

/**
 * `proc/phase` — one phase band along the flow: a dashed rule at its start and another at its
 * end (neighbouring phases draw the same line, so a shared boundary is one rule), and a header
 * strip with the title. Drawn behind the lanes (zIndex -2) and visible through their
 * translucent tint. Not interactive, no ARIA of its own; the phase reaches assistive technology
 * through each step's name ("…, Intake phase").
 */
export function PhaseNode({ data }: NodeProps<ProcPhaseNode>) {
  const g = data.geometry;
  if (!g) return null;
  const origin = { x: g.rect.x, y: g.rect.y };
  const row = g.orientation === "row";
  const { width, height } = g.rect;
  // The two rules sit across the flow axis: top and bottom of a row, left and right of a column.
  const rules = row
    ? [
        { x1: 0, y1: 0, x2: width, y2: 0 },
        { x1: 0, y1: height, x2: width, y2: height },
      ]
    : [
        { x1: 0, y1: 0, x2: 0, y2: height },
        { x1: width, y1: 0, x2: width, y2: height },
      ];
  return (
    <div
      className="pointer-events-none relative"
      data-slot="proc-phase"
      data-orientation={g.orientation}
      style={{ width, height }}
    >
      <svg
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={width}
        height={height}
        aria-hidden="true"
      >
        {rules.map((rule, index) => (
          <line
            key={index}
            data-slot="proc-phase-rule"
            {...rule}
            className="stroke-muted-foreground"
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />
        ))}
      </svg>
      <div
        data-slot="proc-phase-header"
        className={cn(
          "absolute bg-foreground/[0.11]",
          row
            ? "border-r border-muted-foreground"
            : "border-b border-muted-foreground",
        )}
        style={local(g.header, origin)}
      />
      <ProcText
        block={g.title}
        origin={origin}
        role="header"
        align="center"
        slot="proc-phase-title"
      />
    </div>
  );
}
