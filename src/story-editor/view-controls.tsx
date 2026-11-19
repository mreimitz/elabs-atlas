/**
 * DG-225 D1: a story's view controls in Edit: Page, Map, Slides, Source or Split (DG-293 added
 * the map, DG-360 the page), each with its icon and a word (owner 2026-11-19). The same segmented group
 * as a document's layout (`document-view-controls.tsx`) over the same stored layout
 * (`editor-mode-store.ts`), named for slides; a story has no visual editor and no web or paged
 * result, so those groups are not drawn. A phone, or a row too narrow for two panes, offers
 * Source or Slides (`phoneLayout`).
 */
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import {
  Columns2,
  LayoutGrid,
  PanelLeft,
  PanelRight,
  Workflow,
} from "lucide-react";
import { useCompareDocked } from "../shell/use-workspace-layout";
import { storyEditorActions, useStoryView } from "./store";
import type { EditorView } from "./types";

export const STORY_VIEW_LABELS = {
  views: "Story view",
  source: "Source",
  split: "Source and slides",
  slides: "Slides",
  map: "Story map",
  page: "Story page",
} as const;

/**
 * The words each item shows in the bar (owner 2026-11-19: icons alone "make no sense"). The
 * full name above stays the menu's and the tooltip's; a short word fits five items in the bar.
 */
export const STORY_VIEW_SHORT_LABELS = {
  page: "Page",
  map: "Map",
  slides: "Slides",
  source: "Source",
  split: "Split",
} as const satisfies Record<EditorView, string>;

const VIEWS: { id: EditorView; label: string; icon: typeof PanelLeft }[] = [
  // DG-360: the story page itself, editable: title, description, routes and scenes.
  { id: "page", label: STORY_VIEW_LABELS.page, icon: LayoutGrid },
  // DG-293: the story studio (map and outline), the result pane alone like Slides.
  { id: "map", label: STORY_VIEW_LABELS.map, icon: Workflow },
  { id: "slides", label: STORY_VIEW_LABELS.slides, icon: PanelRight },
  { id: "source", label: STORY_VIEW_LABELS.source, icon: PanelLeft },
  { id: "split", label: STORY_VIEW_LABELS.split, icon: Columns2 },
];

function useOnePane(phone: boolean): boolean {
  const docked = useCompareDocked();
  return phone || !docked;
}

function shownViews(onePane: boolean) {
  return VIEWS.filter(({ id }) => !(onePane && id === "split"));
}

/** The top bar's centre group for a story in Edit. */
export function StoryViewControls({ phone = false }: { phone?: boolean }) {
  const onePane = useOnePane(phone);
  const view = useStoryView(onePane);
  return (
    <div data-slot="story-view-controls" className="flex items-center gap-2">
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        aria-label={STORY_VIEW_LABELS.views}
        value={view}
        onValueChange={(value) => {
          if (value) storyEditorActions.setView(value as EditorView);
        }}
      >
        {/* Each item is named by its visible word (WCAG 2.5.3); the tooltip adds the full name. */}
        {shownViews(onePane).map(({ id, label, icon: Icon }) => (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <ToggleGroupItem value={id} data-story-view={id}>
                <Icon aria-hidden="true" />
                {STORY_VIEW_SHORT_LABELS[id]}
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent side="bottom">{label}</TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** The same choice as a radio group, for the compact bar's options menu. */
export function StoryViewMenuItems({ phone = false }: { phone?: boolean }) {
  const onePane = useOnePane(phone);
  const view = useStoryView(onePane);
  return (
    <>
      <DropdownMenuLabel>{STORY_VIEW_LABELS.views}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={view}
        onValueChange={(value) =>
          storyEditorActions.setView(value as EditorView)
        }
      >
        {shownViews(onePane).map(({ id, label }) => (
          <DropdownMenuRadioItem key={id} value={id} data-story-view={id}>
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}
