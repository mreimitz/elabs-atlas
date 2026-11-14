/**
 * DG-225 D3: the selected box's `x y w h` read-out for the story panel's Slide tab (binding
 * design: "`x y w h` read-out"). Four number fields in per cent of the box's region, the unit
 * the source stores (template contract §1). A field commits on Enter or when it loses focus,
 * once, through `setBoxGeometry`: one source line changes (P14). Escape puts the field back to
 * the source's value. The engine keeps a box inside its region, so the field then shows the
 * value the source took, not the one typed; a refusal is shown in its own words.
 *
 * Shows only while a box of this slide is selected, and never for a reader (`editable` false).
 * Same field pattern as the document media editor (Label + number Input, `media-editor.tsx`).
 *
 * DG-327 step 1b: the field is unit-aware (`GEOMETRY_UNITS`): per cent of a region (the slide's
 * boxes, unchanged), canvas px (a story design's zones and regions) or page shares (a document
 * design's areas, stored 0..1 and shown as per cent of the page). `RectGeometryFields` is the
 * same four fields over a rectangle in frame units, for the design editors (steps 2 and 3).
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  AlertDescription,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
  Label,
} from "@elabs-ai/components-ui";
import {
  formatPercent,
  readBoxGeometry,
  setBoxGeometry,
  type BoxGeometry,
} from "../story/slide-source-edit";
import { chromeZoneNames } from "./box-layer";
import type { SlideEditingProps } from "./types";

export type GeometryFieldsProps = Pick<
  SlideEditingProps,
  "source" | "onSourceEdit" | "slideId" | "manifest" | "selection" | "editable"
> & {
  /** Told the refusal shown (or null once it is gone), so the panel names the problem once. */
  onRefusal?: (message: string | null) => void;
};

/** How a geometry field shows, takes and names a value. */
export interface GeometryUnitSpec {
  /** The unit shown beside the value. */
  suffix: string;
  /** Its name in a field's accessible name ("Width (%)"). */
  short: string;
  /** Its name in a group's accessible name ("per cent of its region"). */
  phrase: string;
  min: number;
  max?: number;
  step: number;
  /** A stored value as the field shows it, and a typed number back as the stored value. */
  show: (value: number) => string;
  take: (typed: number) => number;
}

export type GeometryUnit = "percent" | "px" | "share";

export const GEOMETRY_UNITS: Readonly<Record<GeometryUnit, GeometryUnitSpec>> =
  {
    percent: {
      suffix: "%",
      short: "%",
      phrase: "per cent of its region",
      min: 0,
      max: 100,
      step: 1,
      show: formatPercent,
      take: (typed) => typed,
    },
    px: {
      suffix: "px",
      short: "px",
      phrase: "canvas pixels",
      min: 0,
      step: 1,
      show: (value) => String(Math.round(value)),
      take: (typed) => Math.round(typed),
    },
    share: {
      suffix: "%",
      short: "% of the page",
      phrase: "per cent of the page",
      min: 0,
      max: 100,
      step: 1,
      show: (value) => formatPercent(value * 100),
      take: (typed) => typed / 100,
    },
  };

const FIELDS: { key: keyof BoxGeometry; label: string; name: string }[] = [
  { key: "x", label: "X", name: "Left edge" },
  { key: "y", label: "Y", name: "Top edge" },
  { key: "w", label: "W", name: "Width" },
  { key: "h", label: "H", name: "Height" },
];

export function GeometryFields({
  source,
  onSourceEdit,
  slideId,
  manifest,
  selection,
  editable,
  onRefusal,
}: GeometryFieldsProps) {
  const boxId =
    selection?.slideId === slideId && selection.kind === "box"
      ? selection.nodeId
      : null;
  const chrome = useMemo(() => chromeZoneNames(manifest), [manifest]);
  const read = useMemo(
    () => (boxId ? readBoxGeometry(source, slideId, boxId, { chrome }) : null),
    [boxId, chrome, slideId, source],
  );
  const id = useId();
  const [refusal, setRefusalState] = useState<string | null>(null);
  // The latest callback, so a new function each render does not re-run the reset below.
  const told = useRef(onRefusal);
  told.current = onRefusal;
  const setRefusal = useCallback((message: string | null) => {
    setRefusalState(message);
    told.current?.(message);
  }, []);
  useEffect(() => setRefusal(null), [boxId, setRefusal]);

  if (!editable || !boxId || !read) return null;
  if (!read.ok)
    return (
      <p role="status" className="text-caption text-muted-foreground">
        {read.message}
      </p>
    );

  const commit = (key: keyof BoxGeometry, text: string) => {
    const value = Number(text);
    if (text.trim() === "" || !Number.isFinite(value)) return false;
    if (value === read.geometry[key]) return true;
    const result = setBoxGeometry(
      source,
      slideId,
      boxId,
      { [key]: value },
      { chrome },
    );
    if (!result.ok) {
      setRefusal(result.message);
      return false;
    }
    setRefusal(null);
    if (result.changed) onSourceEdit(result.text);
    return true;
  };

  return (
    <div
      data-geometry-fields={boxId}
      role="group"
      aria-label={`Position and size of box ${boxId}, per cent of its region`}
      className="flex flex-col gap-2"
    >
      <div className="grid grid-cols-2 gap-2">
        {FIELDS.map((field) => (
          <GeometryField
            key={`${boxId}-${field.key}`}
            id={`${id}-${field.key}`}
            label={field.label}
            name={`${field.name} (%)`}
            unit="percent"
            value={read.geometry[field.key]}
            onCommit={(text) => commit(field.key, text)}
          />
        ))}
      </div>
      {refusal ? (
        <Alert variant="destructive" data-slot="story-geometry-refusal">
          <AlertDescription>{refusal}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

/** A rectangle in frame units: canvas px or page shares. */
export interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RectGeometryFieldsProps {
  /** The selected rectangle's id (fields reset when it changes) and its name. */
  rectId: string;
  name: string;
  value: FrameRect;
  unit: Exclude<GeometryUnit, "percent">;
  /**
   * One value typed and committed, in the stored unit: true when it was taken, a message when
   * it was refused (shown under the fields), false to show the stored value again quietly.
   */
  onCommit: (key: keyof FrameRect, value: number) => boolean | string;
}

/** The four fields over a frame rectangle, for the design editors (steps 2 and 3). */
export function RectGeometryFields({
  rectId,
  name,
  value,
  unit,
  onCommit,
}: RectGeometryFieldsProps) {
  const id = useId();
  const spec = GEOMETRY_UNITS[unit];
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => setRefusal(null), [rectId]);
  const commit = (key: keyof FrameRect, text: string) => {
    const typed = Number(text);
    if (text.trim() === "" || !Number.isFinite(typed)) return false;
    const next = spec.take(typed);
    if (next === value[key]) return true;
    const result = onCommit(key, next);
    setRefusal(typeof result === "string" ? result : null);
    return result === true;
  };
  return (
    <div
      data-geometry-fields={rectId}
      role="group"
      aria-label={`Position and size of ${name}, ${spec.phrase}`}
      className="flex flex-col gap-2"
    >
      <div className="grid grid-cols-2 gap-2">
        {FIELDS.map((field) => (
          <GeometryField
            key={`${rectId}-${field.key}`}
            id={`${id}-${field.key}`}
            label={field.label}
            name={`${field.name} (${spec.short})`}
            unit={unit}
            value={value[field.key]}
            onCommit={(text) => commit(field.key, text)}
          />
        ))}
      </div>
      {refusal ? (
        <Alert variant="destructive" data-slot="geometry-refusal">
          <AlertDescription>{refusal}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

/** One number field with its unit on screen; commits on Enter or blur, Escape puts it back. */
export function GeometryField({
  id,
  label,
  name,
  unit,
  value,
  onCommit,
}: {
  id: string;
  label: string;
  name: string;
  unit: GeometryUnit;
  /** The stored value, in the unit's stored form. */
  value: number | undefined;
  /** Writes the typed text; false when it was not taken (the field shows the source again). */
  onCommit: (text: string) => boolean;
}) {
  const spec = GEOMETRY_UNITS[unit];
  const shown = value === undefined ? "" : spec.show(value);
  const [draft, setDraft] = useState<string | null>(null);
  // A new source value (an edit elsewhere, a drag, an undo) replaces what the field shows.
  useEffect(() => setDraft(null), [shown]);
  const finish = (text: string) => {
    onCommit(text);
    setDraft(null);
  };
  return (
    <div className="flex items-center gap-1">
      <Label htmlFor={id} className="w-5 text-caption">
        {label}
      </Label>
      {/* The unit is on screen, not only in the name. */}
      <InputGroup className="h-8 w-24" data-geometry-unit-group="">
        <InputGroupInput
          id={id}
          type="number"
          inputMode="decimal"
          min={spec.min}
          max={spec.max}
          step={spec.step}
          aria-label={name}
          data-geometry-field={label.toLowerCase()}
          value={draft ?? shown}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              finish(event.currentTarget.value);
            } else if (event.key === "Escape" && draft !== null) {
              // The field's own Escape: back to the source's value, nothing else closes.
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
            }
          }}
          onBlur={(event) => {
            if (draft !== null) finish(event.currentTarget.value);
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText
            aria-hidden="true"
            data-geometry-unit={unit === "percent" ? "" : unit}
            className="text-caption text-muted-foreground"
          >
            {spec.suffix}
          </InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
