import { useEffect, useRef } from "react";
import { TreeBranchControls } from "./tree-branch-controls";
import {
  Button,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@elabs-ai/components-ui";
import { useToolbarTreeBranches } from "./tree-toolbar-store";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { CommentsMenuItem, CommentsToggle } from "../comments/comments-toggle";
import { isZoneNode } from "../nodes/zone-data";
import { WORKSPACE_ID } from "../shell/diagram-shell";
import { useLens } from "../shell/lens-store";
import { DIAGRAM_TOOLS, toolAriaKeys, toolKeys } from "../shell/diagram-tools"; // DG-164 S4
import { WithTooltip } from "../shell/with-tooltip";
import { useDiagram } from "../state/diagram-store";
import { interactionActions } from "./interaction-store";
import {
  enterPresentation,
  presentStory,
  setStoryPresentTarget,
  takePresentReturn,
} from "./presentation-mode";

/** The controls' strings, in one place (`conventions/i18n-strings`). */
const CONTROL_LABELS = {
  collapseAll: "Collapse all zones",
  expandAll: "Expand all zones",
  rehearse: "Rehearse",
  // DG-371: the story plays by itself (`&autoplay`).
  autoplay: "Play automatically",
} as const;

/** DG-164 S4: Present, as the bar and the compact bar's menu both draw it. */
const PRESENT = DIAGRAM_TOOLS.present;

/**
 * Present needs a drawn diagram with something on it; the zone folds need a zone in it.
 * n9: an empty ("Nothing to draw yet") document has a `graph` object with zero nodes — the
 * same "nothing to present" case as a text that does not compile at all, so both disable it.
 */
function useAvailable() {
  const hasGraph = useDiagram((s) => (s.drawn.graph?.nodes.length ?? 0) > 0);
  // These fold/open the TECHNICAL graph's zones — while the visual lens shows, that pane is
  // `inert` (`canvas-pane.tsx`), so firing either one would change a diagram the person cannot
  // currently see, with nothing on screen to show for it. Off while the visual lens is the
  // target lens, the same gate `top-bar.tsx` uses for its own technical-only controls.
  const technical = useLens((s) => s.target) === "technical";
  const graphHasZones = useDiagram(
    (s) => s.drawn.graph?.nodes.some(isZoneNode) ?? false,
  );
  const hasZones = technical && graphHasZones;
  return { hasGraph, hasZones };
}

export interface InteractionControlsProps {
  /** The compact top bar: nothing shows here; the actions are in its options menu. */
  compact: boolean;
  /**
   * Owner 2026-11-12: the story this page shows. Present then opens the story's presenter, and
   * is enabled whatever the diagram store holds (a story draws no diagram graph).
   */
  storyId?: string | null;
}

/**
 * DG-18 — the top bar's interactive-layer controls: enter presentation mode (the folds of
 * every zone or branch are View options entries since issue #17, `FoldMenuItems`). Always
 * mounted: back from presentation mode it puts focus where presenting started.
 */
export function InteractionControls({
  compact,
  storyId = null,
}: InteractionControlsProps) {
  const { hasGraph } = useAvailable();
  const presentRef = useRef<HTMLButtonElement>(null);

  // The `P` key (`keymap.ts`) asks which story, if any, this page's Present opens.
  useEffect(() => {
    setStoryPresentTarget(storyId);
    return () => setStoryPresentTarget(null);
  }, [storyId]);

  // Back from presentation mode (Esc, its exit button or Back): focus on Present; in the
  // compact bar (Present was a menu item, and the menu is closed) on the workspace.
  useEffect(() => {
    if (!takePresentReturn()) return;
    if (presentRef.current) presentRef.current.focus();
    else document.getElementById(WORKSPACE_ID)?.focus();
  }, []);

  if (compact) return null;
  // Issue #17 (owner): the folds (Collapse all / Expand all) are View options entries
  // (`FoldMenuItems`, in top-bar.tsx's View options), not icons beside Edit.
  return (
    <>
      {/* DG-207: the quiet Comments toggle; nothing unless a hosted diagram binds comments. */}
      <CommentsToggle />
      {/* DG-164 S4: the name in the tooltip with its key, from the diagram's tool table. */}
      <WithTooltip label={PRESENT.label} shortcut={toolKeys("present")}>
        <Button
          ref={presentRef}
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-keyshortcuts={toolAriaKeys("present")}
          data-story-action={storyId ? "present" : undefined}
          disabled={storyId === null && !hasGraph}
          onClick={
            storyId === null ? enterPresentation : () => presentStory(storyId)
          }
        >
          <PRESENT.icon aria-hidden="true" />
        </Button>
      </WithTooltip>
    </>
  );
}

/**
 * Issue #17: whether the wide bar's View options menu has folds to offer: the zones' (the
 * technical lens only) or a tree's branches. The menu shows for them even when the kind has no
 * direction or node style to choose.
 */
export function useFoldsAvailable(): boolean {
  const { hasZones } = useAvailable();
  const branches = useToolbarTreeBranches();
  return (
    hasZones ||
    Boolean(branches && (branches.canExpand || branches.canCollapse))
  );
}

/**
 * Issue #17 (owner): Collapse all / Expand all as View options entries, in the order the bar's
 * icons had (collapse, then expand). View-only, never written to the text.
 */
export function FoldMenuItems() {
  const { hasZones } = useAvailable();
  return (
    <>
      <TreeBranchControls compact walkingHint />
      {hasZones ? (
        <>
          <DropdownMenuItem onSelect={interactionActions.collapseAll}>
            <ChevronsDownUp aria-hidden="true" />
            {CONTROL_LABELS.collapseAll}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={interactionActions.expandAll}>
            <ChevronsUpDown aria-hidden="true" />
            {CONTROL_LABELS.expandAll}
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}

/** The compact top bar's entries, inside its options menu (top-bar.tsx). */
export function InteractionMenuItems({
  storyId = null,
}: {
  /** Owner 2026-11-12: a story's page; Present opens the story's presenter. */
  storyId?: string | null;
} = {}) {
  const { hasGraph, hasZones } = useAvailable();
  return (
    <>
      <DropdownMenuSeparator />
      <TreeBranchControls compact />
      {hasZones ? (
        <DropdownMenuItem
          disabled={!hasZones}
          onSelect={interactionActions.collapseAll}
        >
          <ChevronsDownUp aria-hidden="true" />
          {CONTROL_LABELS.collapseAll}
        </DropdownMenuItem>
      ) : null}
      {hasZones ? (
        <DropdownMenuItem
          disabled={!hasZones}
          onSelect={interactionActions.expandAll}
        >
          <ChevronsUpDown aria-hidden="true" />
          {CONTROL_LABELS.expandAll}
        </DropdownMenuItem>
      ) : null}
      <CommentsMenuItem />
      <DropdownMenuItem
        disabled={storyId === null && !hasGraph}
        onSelect={
          storyId === null ? enterPresentation : () => presentStory(storyId)
        }
      >
        <PRESENT.icon aria-hidden="true" />
        {PRESENT.label}
        <DropdownMenuShortcut>{toolKeys("present")}</DropdownMenuShortcut>
      </DropdownMenuItem>
      {storyId !== null ? <StoryRehearseItem storyId={storyId} /> : null}
      {storyId !== null ? <StoryAutoplayItem storyId={storyId} /> : null}
    </>
  );
}

/**
 * Owner ruling 2026-11-22: a story's Rehearse is an item of the document bar's More menu (the
 * wide bar's, and the compact bar's options menu), never a control on the story page's rows.
 */
export function StoryRehearseItem({ storyId }: { storyId: string }) {
  return (
    <DropdownMenuItem
      data-story-menu="rehearse"
      onSelect={() => void presentStory(storyId, "rehearse")}
    >
      {CONTROL_LABELS.rehearse}
    </DropdownMenuItem>
  );
}

/**
 * DG-371 (owner decision 2026-11-24): the story plays by itself, once, stopping on the route's
 * last stop. A menu entry beside Rehearse, no new button.
 */
export function StoryAutoplayItem({ storyId }: { storyId: string }) {
  return (
    <DropdownMenuItem
      data-story-menu="autoplay"
      onSelect={() => void presentStory(storyId, "autoplay")}
    >
      {CONTROL_LABELS.autoplay}
    </DropdownMenuItem>
  );
}
