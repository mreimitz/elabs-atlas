/**
 * DG-225 D1: a story's view controls in Edit: Source, Split or Slides (DG-293: or Story map). The same segmented group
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
} from "@elabs-ai/components-ui";
import { Columns2, PanelLeft, PanelRight, Workflow } from "lucide-react";
import { useCompareDocked } from "../shell/use-workspace-layout";
import { WithTooltip } from "../shell/with-tooltip";
import { storyEditorActions, useStoryView } from "./store";
import type { EditorView } from "./types";

export const STORY_VIEW_LABELS = {
  views: "Story view",
  source: "Source",
  split: "Source and slides",
  slides: "Slides",
  map: "Story map",
} as const;

const VIEWS: { id: EditorView; label: string; icon: typeof PanelLeft }[] = [
  { id: "source", label: STORY_VIEW_LABELS.source, icon: PanelLeft },
  { id: "split", label: STORY_VIEW_LABELS.split, icon: Columns2 },
  { id: "slides", label: STORY_VIEW_LABELS.slides, icon: PanelRight },
  // DG-293: the story studio (map and outline), the result pane alone like Slides.
  { id: "map", label: STORY_VIEW_LABELS.map, icon: Workflow },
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
        {shownViews(onePane).map(({ id, label, icon: Icon }) => (
          <WithTooltip key={id} label={label}>
            <ToggleGroupItem value={id} data-story-view={id}>
              <Icon aria-hidden="true" />
            </ToggleGroupItem>
          </WithTooltip>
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
