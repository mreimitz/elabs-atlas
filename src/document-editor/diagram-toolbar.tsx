/**
 * DG-158: the diagram page's use of the shared toolbar shell, with the minimal tool set the
 * owner chose for now (lens switch, layout, add node and flow, story); DG-164 defines the full
 * set. It shows above the canvas in edit mode and acts on the same stores the top bar does:
 * the lens (`lens-store`), the diagram text (`editActions`, through the dialect's exact
 * write-back) and the story (`story-store`).
 */
import {
  ToggleGroup,
  ToggleGroupItem,
  ToolbarSlot,
} from "@elabs-ai/components-ui";
import {
  BookOpen,
  LayoutGrid,
  Network,
  Play,
  Pause,
  RefreshCw,
  SquarePlus,
  Workflow,
  Boxes,
} from "lucide-react";
import { useMemo } from "react";
import { kindHasLensSwitch } from "../chrome/kind-chrome";
import { entrySnippetsFor } from "../editor/snippets";
import { lensActions, useLens, type Lens } from "../shell/lens-store";
import { WithTooltip } from "../shell/with-tooltip";
import { appendEntries } from "../spec/dialect/write-back";
import { diagramKind, type DiagramKind } from "../spec/dialect/types";
import {
  diagramActions,
  editActions,
  useDiagram,
} from "../state/diagram-store";
import { storyActions, useStory } from "../story/story-store";
import { FixedToolbar } from "./toolbar/fixed-toolbar";
import type { ToolGroup } from "./toolbar/tools";

export const DIAGRAM_TOOL_LABELS = {
  toolbar: "Diagram tools",
  lens: "Lens",
  // The top bar's lens switch's own tooltips (`TOP_BAR_LABELS.technicalTip`/`visualTip`).
  technical: "Technical view (L)",
  visual: "Visual view (L)",
  layout: "Layout",
  relayout: "Lay out again",
  add: "Add",
  addNode: "Node",
  addZone: "Zone",
  addFlow: "Flow",
  story: "Story",
  play: "Play the story",
  pause: "Pause the story",
  firstStep: "Go to the first step",
} as const;

interface DiagramToolContext {
  kind: DiagramKind;
  lens: "technical" | "visual";
  lensSwitch: boolean;
  hasGraph: boolean;
  editable: boolean;
  steps: number;
  playing: boolean;
}

/** The next free `id` for a snippet's root list, from the ids the text already holds. */
function freeId(text: string, base: string): string {
  let n = 1;
  while (new RegExp(`^\\s*-?\\s*id:\\s*${base}-${n}\\b`, "m").test(text)) n++;
  return `${base}-${n}`;
}

/** The snippet's body with its tab stops filled, as one list item. */
function itemOf(body: string, id: string): string {
  const filled = body
    .replace(/\$\{\d+:([^}]*)\}/g, "$1")
    .replace(/^id: .*$/m, `id: ${id}`);
  const lines = filled.split("\n");
  return `- ${lines[0]}\n${lines
    .slice(1)
    .map((line) => `  ${line}`)
    .join("\n")}\n`;
}

function addEntry(context: DiagramToolContext, label: string): void {
  const snippet = entrySnippetsFor(context.kind).find((s) => s.label === label);
  if (!snippet) return;
  const done = editActions.applyEdit((text) =>
    appendEntries(text, snippet.path, [
      itemOf(snippet.body, freeId(text, label)),
    ]),
  );
  if (done) editActions.revealInEditor();
}

function groups(): ToolGroup<DiagramToolContext>[] {
  const t = DIAGRAM_TOOL_LABELS;
  return [
    {
      id: "layout",
      label: t.layout,
      tools: [
        {
          id: "relayout",
          label: t.relayout,
          icon: RefreshCw,
          kind: "button",
          isEnabled: (c) => c.hasGraph && c.lens === "technical",
          run: () => diagramActions.requestLayout(),
        },
      ],
    },
    {
      id: "add",
      label: t.add,
      tools: [
        {
          id: "add",
          label: t.add,
          icon: SquarePlus,
          kind: "menu",
          isEnabled: (c) => c.editable && c.lens === "technical",
          choices: [
            {
              id: "node",
              label: t.addNode,
              icon: Boxes,
              isEnabled: (c) =>
                entrySnippetsFor(c.kind).some((s) => s.label === "node"),
              run: (c) => addEntry(c, "node"),
            },
            {
              id: "zone",
              label: t.addZone,
              icon: LayoutGrid,
              isEnabled: (c) =>
                entrySnippetsFor(c.kind).some((s) => s.label === "zone"),
              run: (c) => addEntry(c, "zone"),
            },
            {
              id: "flow",
              label: t.addFlow,
              icon: Workflow,
              isEnabled: (c) =>
                entrySnippetsFor(c.kind).some((s) => s.label === "flow"),
              run: (c) => addEntry(c, "flow"),
            },
          ],
        },
      ],
    },
    {
      id: "story",
      label: t.story,
      tools: [
        {
          id: "story-first",
          label: t.firstStep,
          icon: BookOpen,
          kind: "button",
          isEnabled: (c) => c.steps > 0,
          run: () => storyActions.go(0),
        },
        {
          id: "story-play",
          label: t.play,
          icon: Play,
          kind: "toggle",
          isActive: (c) => c.playing,
          isEnabled: (c) => c.steps > 0,
          run: (c) => (c.playing ? storyActions.pause() : storyActions.play()),
        },
        {
          id: "story-pause",
          label: t.pause,
          icon: Pause,
          kind: "button",
          isEnabled: (c) => c.playing,
          run: () => storyActions.pause(),
        },
      ],
    },
  ];
}

export function DiagramToolbar({ editable }: { editable: boolean }) {
  const kind = useDiagram((s) => diagramKind(s.compiled.ast));
  const hasGraph = useDiagram((s) => Boolean(s.drawn.graph));
  const lens = useLens((s) => s.target);
  const steps = useStory((s) => s.story.steps.length);
  const playing = useStory((s) => s.playing);
  const context = useMemo<DiagramToolContext>(
    () => ({
      kind,
      lens,
      lensSwitch: kindHasLensSwitch(kind),
      hasGraph,
      editable,
      steps,
      playing,
    }),
    [kind, lens, hasGraph, editable, steps, playing],
  );
  const tools = useMemo(groups, []);
  return (
    <FixedToolbar
      groups={tools}
      context={context}
      label={DIAGRAM_TOOL_LABELS.toolbar}
      leading={
        <LensSwitch
          lens={lens}
          disabled={!context.lensSwitch || !context.hasGraph}
        />
      }
      className="bg-background"
    />
  );
}

/**
 * Technical | Visual: the top bar's lens switch (a segmented control, the same icons and
 * tooltips, `L` either way), wired to `lens-store` (view-only). Each item is also a toolbar
 * item (`ToolbarSlot`), so the arrow keys move through it with the rest of the row.
 */
function LensSwitch({ lens, disabled }: { lens: Lens; disabled: boolean }) {
  const t = DIAGRAM_TOOL_LABELS;
  const items = [
    { value: "technical", label: t.technical, Icon: Network },
    { value: "visual", label: t.visual, Icon: LayoutGrid },
  ] as const;
  return (
    <ToggleGroup
      type="single"
      variant="segmented"
      size="sm"
      // The toolbar moves the focus; the group keeps no roving focus of its own.
      rovingFocus={false}
      aria-label={t.lens}
      data-slot="diagram-toolbar-lens"
      value={disabled ? "" : lens}
      disabled={disabled}
      onValueChange={(value) => {
        if (value) lensActions.setLens(value as Lens);
      }}
    >
      {items.map(({ value, label, Icon }) => (
        <WithTooltip key={value} label={label} side="top">
          <ToolbarSlot asChild disabled={disabled}>
            <ToggleGroupItem
              value={value}
              aria-keyshortcuts="L"
              data-tool={`lens-${value}`}
            >
              <Icon aria-hidden="true" />
            </ToggleGroupItem>
          </ToolbarSlot>
        </WithTooltip>
      ))}
    </ToggleGroup>
  );
}
