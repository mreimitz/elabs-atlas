/**
 * DG-225 D1, DG-365: the Slide tab's layout picker. Choosing a layout rewrites the slide's
 * `layout=` value and nothing else (the `setSlideHeader` story operation, one source change, so
 * one undo step). Each choice shows a thumbnail of the design's own layout: its regions where the
 * design places them (`layouts.<id>.regions.<name>.at`), drawn in theme tokens.
 *
 * The regions the new layout does not have are listed plainly under the picker (the compiler's
 * L-003, which `setLayout` reports); their content stays in the source. A change never blanks a
 * slide without a remedy offered beside that list: "Move it into …" runs `moveRegion` into the
 * new layout's main region (`layoutRemedies`); where there is no such region, "Switch to the …
 * layout" runs `layoutSwitchRemedy`'s setSlideHeader. Cmd+Z takes the change back. A refused change
 * changes nothing and says why.
 */
import {
  Alert,
  AlertDescription,
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { useId, useMemo, useState } from "react";
import {
  setLayout,
  type SlideLayoutContract,
} from "../story/slide-source-edit";
import { canvasOf } from "../story-player/slide/slide-view";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { layoutDisplayName } from "./layout-name";
import {
  applyEditorOperations,
  layoutRemedies,
  layoutSwitchRemedy,
} from "./slide-actions";
import { regionAt } from "./slot-layer";
import type { SourceEdit } from "./types";

export const LAYOUT_PICKER_LABELS = {
  layout: "Layout",
  orphansTitle: "Not on this layout",
  orphans: (count: number) =>
    count === 1
      ? "This region's content is kept in the source but not shown on this layout:"
      : "These regions' content is kept in the source but not shown on this layout:",
  /** An L-003 the compiler could not name a region for. */
  unnamedRegion: "Content outside a region",
  remedy: (from: string | null, to: string | null) =>
    `Move ${from === null ? "the text outside a region" : `"${from}"`} into ${
      to === null ? "the main area" : `"${to}"`
    }`,
  remedyAll: "Move it all onto this layout",
  /** No region on this layout takes the text: switch to the design's layout that does. */
  switchTo: (layout: string) => `Switch to the ${layout} layout`,
  undoHint: "Or press Cmd+Z (Ctrl+Z) to go back to the layout before.",
  thumbnail: (name: string) => `${name} layout`,
} as const;

export interface LayoutPickerProps {
  source: string;
  onSourceEdit: SourceEdit;
  slideId: string;
  /** The slide's layout as compiled (its `layout=`, or the template's default). */
  current: string;
  contract: SlideLayoutContract;
  /** The design: the thumbnails' region geometry; absent, choices show their names only. */
  manifest?: TemplateManifest | null;
  editable: boolean;
}

/** The regions the slide's current layout leaves without a place (L-003), in source order. */
export function layoutOrphans(
  source: string,
  slideId: string,
  current: string,
  contract: SlideLayoutContract,
): (string | null)[] {
  // The current layout again: the engine's own rule for orphans, read without changing anything.
  const result = setLayout(source, slideId, current, contract);
  return result.ok ? (result.orphans ?? []) : [];
}

export interface ThumbnailRect {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Title and subtitle are drawn as heading bars, the rest as content frames. */
  heading: boolean;
}

/** The layout's regions as the design places them, for its thumbnail. */
export function layoutThumbnailRects(
  manifest: TemplateManifest | null | undefined,
  layoutId: string,
): ThumbnailRect[] {
  const regions =
    (
      manifest as {
        layouts?: Record<string, { regions?: Record<string, unknown> }>;
      } | null
    )?.layouts?.[layoutId]?.regions ?? {};
  return Object.keys(regions).flatMap((name) => {
    const at = regionAt(manifest, layoutId, name);
    return at
      ? [{ name, ...at, heading: name === "title" || name === "subtitle" }]
      : [];
  });
}

function LayoutThumbnail({
  manifest,
  layoutId,
}: {
  manifest: TemplateManifest;
  layoutId: string;
}) {
  const rects = layoutThumbnailRects(manifest, layoutId);
  const { width, height } = canvasOf(manifest);
  return (
    <svg
      data-slot="story-layout-thumbnail"
      data-layout-id={layoutId}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className="h-9 w-16 shrink-0 rounded-sm border bg-background"
    >
      {rects.map((r) => (
        <rect
          key={r.name}
          data-region={r.name}
          x={r.x}
          y={r.y}
          width={r.w}
          height={r.h}
          rx={8}
          className={
            r.heading
              ? "fill-foreground/40"
              : "fill-muted stroke-muted-foreground/50"
          }
          strokeWidth={6}
        />
      ))}
    </svg>
  );
}

export function LayoutPicker({
  source,
  onSourceEdit,
  slideId,
  current,
  contract,
  manifest = null,
  editable,
}: LayoutPickerProps) {
  const id = useId();
  const [refusal, setRefusal] = useState<string | null>(null);
  const layouts = contract.layouts ?? [];
  const orphans = useMemo(
    () => layoutOrphans(source, slideId, current, contract),
    [source, slideId, current, contract],
  );
  const remedies = useMemo(
    () =>
      layoutRemedies(
        layouts.find((l) => l.id === current) as Parameters<
          typeof layoutRemedies
        >[0],
        orphans,
        slideId,
      ),
    [layouts, current, orphans, slideId],
  );
  // No region to move the text into: the remedy is another layout that has a place for it.
  const switchRemedy = useMemo(
    () =>
      orphans.length && !remedies.length
        ? layoutSwitchRemedy(source, slideId, current, contract)
        : null,
    [orphans, remedies, source, slideId, current, contract],
  );
  const run = (operations: Parameters<typeof applyEditorOperations>[1]) => {
    const result = applyEditorOperations(source, operations);
    if (!result.ok) {
      setRefusal(result.message);
      return;
    }
    setRefusal(null);
    if (result.text !== source) onSourceEdit(result.text);
  };
  const choose = (layout: string) => {
    if (layout === current) return;
    run([{ op: "setSlideHeader", slideId, set: { layout } }]);
  };
  return (
    <div data-slot="story-layout-picker" className="flex flex-col gap-2">
      <Label htmlFor={`${id}-layout`}>{LAYOUT_PICKER_LABELS.layout}</Label>
      <Select value={current} onValueChange={choose} disabled={!editable}>
        <SelectTrigger
          id={`${id}-layout`}
          className="w-full"
          data-slot="story-layout-trigger"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {layouts.map((layout) => (
            <SelectItem
              key={layout.id}
              value={layout.id}
              data-layout-id={layout.id}
            >
              <span className="flex items-center gap-2">
                {manifest ? (
                  <LayoutThumbnail manifest={manifest} layoutId={layout.id} />
                ) : null}
                {layoutDisplayName(layout.id)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {refusal ? (
        <Alert variant="destructive" data-slot="story-layout-refusal">
          <AlertDescription>{refusal}</AlertDescription>
        </Alert>
      ) : null}
      {orphans.length ? (
        <div
          data-slot="story-layout-orphans"
          className="flex flex-col gap-1 text-body"
        >
          <p className="font-medium">{LAYOUT_PICKER_LABELS.orphansTitle}</p>
          <p className="text-muted-foreground">
            {LAYOUT_PICKER_LABELS.orphans(orphans.length)}
          </p>
          <ul className="list-disc ps-5">
            {orphans.map((region, index) => (
              <li
                key={`${region ?? ""}-${index}`}
                data-orphan-region={region ?? ""}
              >
                <code>{region ?? LAYOUT_PICKER_LABELS.unnamedRegion}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {orphans.length && editable ? (
        <div data-slot="story-layout-remedy" className="flex flex-col gap-1">
          {remedies.length > 1 ? (
            <Button
              variant="secondary"
              size="sm"
              data-slot="story-layout-remedy-all"
              onClick={() => run(remedies.map((r) => r.operation))}
            >
              {LAYOUT_PICKER_LABELS.remedyAll}
            </Button>
          ) : null}
          {remedies.map((remedy) => (
            <Button
              key={`${remedy.from ?? ""}`}
              variant={remedies.length > 1 ? "ghost" : "secondary"}
              size="sm"
              data-slot="story-layout-remedy-move"
              data-from={remedy.from ?? ""}
              onClick={() => run([remedy.operation])}
            >
              {LAYOUT_PICKER_LABELS.remedy(remedy.from, remedy.to)}
            </Button>
          ))}
          {switchRemedy ? (
            <Button
              variant="secondary"
              size="sm"
              data-slot="story-layout-remedy-switch"
              data-layout-id={switchRemedy.layout}
              onClick={() => run([switchRemedy.operation])}
            >
              {LAYOUT_PICKER_LABELS.switchTo(
                layoutDisplayName(switchRemedy.layout),
              )}
            </Button>
          ) : null}
          <p className="text-meta text-muted-foreground">
            {LAYOUT_PICKER_LABELS.undoHint}
          </p>
        </div>
      ) : null}
    </div>
  );
}
