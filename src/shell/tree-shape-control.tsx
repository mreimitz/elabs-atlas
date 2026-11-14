/**
 * DG-96 T3 — a tree's shape in the top bar (edit mode): Tidy | Radial (the YAML `variant`) and,
 * for a tidy tree only, the depth axis (the YAML `direction`, TB | LR). A radial tree ignores
 * `direction`, so the direction control hides for it, but the line is kept (the dialect notes it
 * as `direction-ignored`, info) and comes back into force when the tree is tidy again. Every change is one text edit (undoable); the view mode and
 * the published viewer draw the authored shape and show no control.
 */
import { Network, Orbit } from "lucide-react";
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { WithTooltip } from "./with-tooltip";
import {
  editActions,
  useDiagram,
  type TextEditFn,
} from "../state/diagram-store";
import { parseArchYaml } from "../spec/dialect/parse";
import { setEntriesKeys } from "../spec/dialect/write-back";
import type { TreeVariant } from "../spec/dialect/types";

/** The control's strings, in one place (`conventions/i18n-strings`). */
export const TREE_SHAPE_LABELS = {
  shape: "Tree shape",
  tidy: "Tidy",
  tidyTip: "Tidy tree: one layer per depth",
  radial: "Radial",
  radialTip: "Radial tree: a mind map around the root",
  direction: "Tree direction",
  topToBottom: "Top to bottom",
  topToBottomTip: "Depth grows downwards",
  leftToRight: "Left to right",
  leftToRightTip: "Depth grows to the right",
} as const;

/**
 * Where a new `variant:` or `direction:` line goes: in the header, after the first of these the
 * text has (never after a key the file may write further down, such as `story:`).
 */
const AFTER = ["title", "kind", "diagram"];

/**
 * `variant:` or a tidy tree's `direction:`, as one text edit. Never removes `direction`: a radial
 * tree keeps the authored axis (the dialect notes it as ignored, `direction-ignored`, info), so
 * Tidy → Radial → Tidy restores it. `null` (nothing changes) when the text is not YAML.
 */
export function treeShapeEdit(change: {
  variant?: TreeVariant;
  direction?: "TB" | "LR";
}): TextEditFn {
  return (text) => {
    const { raw } = parseArchYaml(text);
    if (raw === null || typeof raw !== "object") return null;
    const keys = Object.keys(raw);
    const patch: Record<string, string> = {};
    if (change.variant !== undefined) patch.variant = change.variant;
    if (change.direction !== undefined) patch.direction = change.direction;
    if (Object.keys(patch).length === 0) return null;
    return setEntriesKeys(text, [
      {
        path: "",
        patch,
        options: { after: AFTER.find((k) => keys.includes(k)) },
      },
    ]);
  };
}

/** The tree's written shape: its variant and, for a tidy tree, its direction. */
export function useTreeShape(): {
  variant: TreeVariant;
  direction: "TB" | "LR";
} | null {
  const variant = useDiagram((s) => s.compiled.ast?.tree?.variant);
  const direction = useDiagram((s) => s.compiled.ast?.direction);
  if (variant === undefined) return null;
  return { variant, direction: direction === "LR" ? "LR" : "TB" };
}

/** The wide bar's two segmented controls. */
export function TreeShapeToggles({ disabled }: { disabled: boolean }) {
  const shape = useTreeShape();
  if (!shape) return null;
  return (
    <>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        aria-label={TREE_SHAPE_LABELS.shape}
        data-slot="tree-shape"
        value={shape.variant}
        disabled={disabled}
        onValueChange={(value) =>
          value &&
          value !== shape.variant &&
          editActions.applyEdit(
            treeShapeEdit({ variant: value as TreeVariant }),
          )
        }
      >
        <WithTooltip label={TREE_SHAPE_LABELS.tidyTip}>
          <ToggleGroupItem value="tidy" aria-label={TREE_SHAPE_LABELS.tidy}>
            <Network aria-hidden="true" />
          </ToggleGroupItem>
        </WithTooltip>
        <WithTooltip label={TREE_SHAPE_LABELS.radialTip}>
          <ToggleGroupItem value="radial" aria-label={TREE_SHAPE_LABELS.radial}>
            <Orbit aria-hidden="true" />
          </ToggleGroupItem>
        </WithTooltip>
      </ToggleGroup>
    </>
  );
}

/** A disabled menu item, as the options menu's other radio sections draw it. */
const DISABLED_ITEM =
  "data-disabled:pointer-events-none data-disabled:opacity-50";

/** The compact bar's options-menu sections (the same edits, as radio items). */
export function TreeShapeMenuItems({ disabled }: { disabled: boolean }) {
  const shape = useTreeShape();
  if (!shape) return null;
  return (
    <>
      <DropdownMenuLabel>{TREE_SHAPE_LABELS.shape}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={TREE_SHAPE_LABELS.shape}
        value={shape.variant}
        onValueChange={(value) =>
          value !== shape.variant &&
          editActions.applyEdit(
            treeShapeEdit({ variant: value as TreeVariant }),
          )
        }
      >
        <DropdownMenuRadioItem
          value="tidy"
          disabled={disabled}
          className={DISABLED_ITEM}
        >
          {TREE_SHAPE_LABELS.tidy}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          value="radial"
          disabled={disabled}
          className={DISABLED_ITEM}
        >
          {TREE_SHAPE_LABELS.radial}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  );
}
