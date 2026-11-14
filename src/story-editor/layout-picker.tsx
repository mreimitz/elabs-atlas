/**
 * DG-225 D1: the Slide tab's layout picker. Choosing a layout rewrites the slide's `layout=`
 * value and nothing else (`setLayout`, one source change, so one undo step). The regions the
 * new layout does not have are listed plainly under the picker (the compiler's L-003, which
 * `setLayout` reports); their content stays in the source, and nothing here moves or deletes it.
 * A refused change (an unknown layout, a header that does not parse) changes nothing and says why.
 */
import {
  Alert,
  AlertDescription,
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
import { layoutDisplayName } from "./layout-name";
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
} as const;

export interface LayoutPickerProps {
  source: string;
  onSourceEdit: SourceEdit;
  slideId: string;
  /** The slide's layout as compiled (its `layout=`, or the template's default). */
  current: string;
  contract: SlideLayoutContract;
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

export function LayoutPicker({
  source,
  onSourceEdit,
  slideId,
  current,
  contract,
  editable,
}: LayoutPickerProps) {
  const id = useId();
  const [refusal, setRefusal] = useState<string | null>(null);
  const layouts = contract.layouts ?? [];
  const orphans = useMemo(
    () => layoutOrphans(source, slideId, current, contract),
    [source, slideId, current, contract],
  );
  const choose = (layout: string) => {
    if (layout === current) return;
    const result = setLayout(source, slideId, layout, contract);
    if (!result.ok) {
      setRefusal(result.message);
      return;
    }
    setRefusal(null);
    if (result.text !== source) onSourceEdit(result.text);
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
              {layoutDisplayName(layout.id)}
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
    </div>
  );
}
