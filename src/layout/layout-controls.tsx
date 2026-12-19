/**
 * DG-15 — the layout controls: Auto | Manual (the YAML `layout` key), one layout action
 * ("Auto layout" re-runs ELK; under manual, "Re-layout" runs it once and writes the positions)
 * and the two confirmations. Every change is a text edit. DG-164 S2: the actions live in menus
 * only (`LayoutMenuItems`: the edit bar's Layout menu and the compact bar's options menu);
 * `LayoutControls` renders the two confirmations and stays mounted.
 */
import {
  ConfirmDialog,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@elabs-ai/components-ui";
import {
  diagramActions,
  diagramStore,
  editActions,
  useDiagram,
} from "../state/diagram-store";
import { LAYOUT_PROMPT_CLASS } from "../interaction/card-keys"; // DG-96 T4e
import { layoutBridge, useLayoutPrompt } from "./layout-bridge";
import { autoEdit, positionsToRemove } from "./layout-edits";

/** The controls' strings, in one place (`conventions/i18n-strings`). */
const LAYOUT_LABELS = {
  layout: "Layout",
  auto: "Auto",
  manual: "Manual",
  autoLayout: "Auto layout",
  relayout: "Re-layout",
  firstDragTitle: "Switch to manual layout?",
  firstDragBody:
    "Under auto layout the diagram is laid out for you and a drag is not kept. Manual layout writes every position into the YAML, so the diagram stays where you put it.",
  firstDragConfirm: "Switch to manual",
  firstDragCancel: "Put it back",
  firstDragBodySequence:
    "Under auto layout the participants follow the order they appear in. Manual layout lets you set that order: Atlas writes the participant order into the YAML, and nothing else.",
  firstDragBodyMarketecture:
    "Under auto layout the tiles sit in the order they are written. Manual layout lets you reorder tiles and resize regions: Atlas writes the order and the weights into the YAML, and nothing else.",
  firstDragBodyProcess:
    "Under auto layout every step is placed for you and a drag is not kept. Manual layout lets you slide a step across its lane: Atlas writes layout: manual and that step's position into the YAML; every other step keeps its place.",
  firstDragBodyTree:
    "Under auto layout the cards sit in the order they are written. Manual layout lets you reorder siblings: Atlas writes the new order of the children into the YAML, and nothing else.",
  toAutoTitle: "Switch to auto layout?",
  toAutoBody:
    "Every position is removed from the YAML and the diagram is laid out again.",
  toAutoConfirm: "Remove positions",
} as const;

/**
 * Auto | Manual. To manual writes every position now (an architecture file; a process writes
 * only `layout: manual`, its steps get positions as they are dragged); back to auto asks first
 * when it would remove a written position, and otherwise (a sequence, a marketecture, a process
 * with no dragged step, an architecture file without positions) just drops `layout: manual`.
 */
function chooseLayout(value: string, manual: boolean) {
  if (value === "manual" && !manual) layoutBridge.toManual();
  if (value === "auto" && manual) {
    if (positionsToRemove(diagramStore.get().compiled))
      layoutBridge.ask("to-auto");
    else editActions.applyEdit(autoEdit);
  }
}

function useManual(): boolean {
  return useDiagram((s) => s.compiled.ast?.layout === "manual");
}

/**
 * The layout confirmations. Always mounted: the first-drag prompt comes from the canvas,
 * whichever bar is showing (DG-164 S2: the actions themselves are menu entries).
 */
export function LayoutControls() {
  const prompt = useLayoutPrompt();
  const kind = useDiagram((s) => s.compiled.ast?.kind); // DG-92 S4c: a sequence writes no positions

  return (
    <>
      {/* DG-96 T4e: the layout prompts' marker: Alt + arrow inside them is the canvas's. */}
      <ConfirmDialog
        className={LAYOUT_PROMPT_CLASS}
        open={prompt === "first-drag"}
        onOpenChange={(open) => {
          if (!open) layoutBridge.answerFirstDrag(false);
        }}
        title={LAYOUT_LABELS.firstDragTitle}
        description={
          kind === "sequence"
            ? LAYOUT_LABELS.firstDragBodySequence
            : kind === "marketecture"
              ? LAYOUT_LABELS.firstDragBodyMarketecture
              : kind === "process"
                ? LAYOUT_LABELS.firstDragBodyProcess
                : kind === "tree"
                  ? LAYOUT_LABELS.firstDragBodyTree
                  : LAYOUT_LABELS.firstDragBody
        }
        confirmLabel={LAYOUT_LABELS.firstDragConfirm}
        cancelLabel={LAYOUT_LABELS.firstDragCancel}
        onConfirm={() => layoutBridge.answerFirstDrag(true)}
      />
      <ConfirmDialog
        className={LAYOUT_PROMPT_CLASS}
        open={prompt === "to-auto"}
        onOpenChange={(open) => {
          if (!open) layoutBridge.ask(null);
        }}
        tone="destructive"
        title={LAYOUT_LABELS.toAutoTitle}
        description={LAYOUT_LABELS.toAutoBody}
        confirmLabel={LAYOUT_LABELS.toAutoConfirm}
        onConfirm={() => {
          layoutBridge.ask(null);
          editActions.applyEdit(autoEdit);
        }}
      />
    </>
  );
}

/**
 * The layout entries: the edit bar's Layout menu and the compact bar's options menu
 * (top-bar.tsx). `leadingSeparator` is false where they open their menu's group.
 */
export function LayoutMenuItems({
  disabled,
  leadingSeparator = true,
}: {
  disabled: boolean;
  leadingSeparator?: boolean;
}) {
  const manual = useManual();
  return (
    <>
      {leadingSeparator ? <DropdownMenuSeparator /> : null}
      <DropdownMenuLabel>{LAYOUT_LABELS.layout}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={LAYOUT_LABELS.layout}
        value={disabled ? "" : manual ? "manual" : "auto"}
        onValueChange={(value) => chooseLayout(value, manual)}
      >
        <DropdownMenuRadioItem value="auto" disabled={disabled}>
          {LAYOUT_LABELS.auto}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="manual" disabled={disabled}>
          {LAYOUT_LABELS.manual}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {/* `inset`: its text starts where the radio items' does (wave-3 review m3). */}
      <DropdownMenuItem
        inset
        disabled={disabled}
        onSelect={manual ? layoutBridge.relayout : diagramActions.requestLayout}
      >
        {manual ? LAYOUT_LABELS.relayout : LAYOUT_LABELS.autoLayout}
      </DropdownMenuItem>
    </>
  );
}
