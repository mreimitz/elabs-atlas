/**
 * DG-225 D1, DG-365 (RS-32 D3): a story's view controls in Edit are Story, Slides and Source,
 * in words (owner 2026-11-19; DG-411 target-06 draws the words alone). The story page and its
 * map are one view, Story; Split is a toggle shown inside Source. DG-411 (owner ruling
 * 2026-11-22): the bar no longer carries the map's toggle; the map is the story page's Flow tab
 * (DG-413 milestone 8, its route chooser's "Whole story"), so neither the More menu nor the
 * compact bar's menu has a map entry any more. A scene edited from the player still opens the
 * map (`document-view.tsx`). The same segmented group
 * as a document's layout (`document-view-controls.tsx`) over the same stored layout
 * (`editor-mode-store.ts`), named for slides; a story has no visual editor and no web or paged
 * result, so those groups are not drawn. A phone, or a row too narrow for two panes, offers
 * Source or Slides (`phoneLayout`).
 */
import {
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { Columns2 } from "lucide-react";
import { useCompareDocked } from "../shell/use-workspace-layout";
import { storyEditorActions, useStoryView } from "./store";
import type { EditorView } from "./types";

export const STORY_VIEW_LABELS = {
  views: "Story view",
  source: "Source",
  split: "Source and slides",
  slides: "Slides",
  map: "Story map",
  page: "Story",
  splitToggle: "Show the slides beside the source",
} as const;

/** The bar's three views. */
export type StoryBarView = "page" | "slides" | "source";

/** The bar item a view belongs to: the map is Story's, Split is Source's. */
export function barView(view: EditorView): StoryBarView {
  if (view === "map") return "page";
  if (view === "split") return "source";
  return view;
}

/** The view a bar item opens, keeping the toggle inside it where one is on. */
export function viewOfBar(item: StoryBarView, current: EditorView): EditorView {
  return barView(current) === item ? current : item;
}

/**
 * The toggle inside a bar view (Split in Source), or null. DG-413 milestone 8: Story has no Map
 * toggle; the map is the story page's Flow tab.
 */
export function innerToggle(
  view: EditorView,
  onePane: boolean,
): { id: "split"; on: boolean; off: EditorView } | null {
  const item = barView(view);
  if (item === "source" && !onePane)
    return { id: "split", on: view === "split", off: "source" };
  return null;
}

/**
 * The words each item shows in the bar (owner 2026-11-19: icons alone "make no sense"). The
 * full name above stays the menu's and the tooltip's; a short word fits five items in the bar.
 */
export const STORY_VIEW_SHORT_LABELS = {
  page: "Story",
  map: "Map",
  slides: "Slides",
  source: "Source",
  split: "Split",
} as const satisfies Record<EditorView, string>;

const VIEWS: { id: StoryBarView; label: string }[] = [
  // DG-360: the story page itself, editable: title, description, routes and scenes.
  { id: "page", label: STORY_VIEW_LABELS.page },
  { id: "slides", label: STORY_VIEW_LABELS.slides },
  { id: "source", label: STORY_VIEW_LABELS.source },
];

const TOGGLES = {
  split: {
    label: STORY_VIEW_LABELS.splitToggle,
    word: STORY_VIEW_SHORT_LABELS.split,
    icon: Columns2,
  },
} as const;

/** The icon of a toggle inside a bar view. */
function ToggleGlyph({ id }: { id: "split" }) {
  const Icon = TOGGLES[id].icon;
  return <Icon aria-hidden="true" />;
}

function useOnePane(phone: boolean): boolean {
  const docked = useCompareDocked();
  return phone || !docked;
}

/** The story view shown now, as the bar sees it (the map is Story's). */
export function useStoryBarView(phone = false): EditorView {
  return useStoryView(useOnePane(phone));
}

/**
 * The view the wide bar's item opens. Story always opens the story page itself: the bar has no
 * map toggle (DG-411), so Story must also be the way back from a remembered map.
 */
export function barItemView(
  item: StoryBarView,
  current: EditorView,
): EditorView {
  return item === "page" ? "page" : viewOfBar(item, current);
}

/** The top bar's centre group for a story in Edit. */
export function StoryViewControls({ phone = false }: { phone?: boolean }) {
  const onePane = useOnePane(phone);
  const view = useStoryView(onePane);
  // DG-411 (owner ruling 2026-11-22): the map's switch left the bar; Split stays in Source.
  const toggle = innerToggle(view, onePane);
  return (
    <div data-slot="story-view-controls" className="flex items-center gap-2">
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        aria-label={STORY_VIEW_LABELS.views}
        value={barView(view)}
        onValueChange={(value) => {
          // A click on the active item sends "": in the map (shown as Story) it still leads
          // back to the story page, since the bar has no Map switch (DG-411).
          const next = barItemView(
            (value || barView(view)) as StoryBarView,
            view,
          );
          if (next !== view) storyEditorActions.setView(next);
        }}
      >
        {/* Each item is named by its visible word (WCAG 2.5.3); the tooltip adds the full name.
          DG-411 target-06 draws the words alone, without icons. */}
        {VIEWS.map(({ id, label }) => (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <ToggleGroupItem value={id} data-story-view={id}>
                {STORY_VIEW_SHORT_LABELS[id]}
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent side="bottom">{label}</TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>
      {toggle ? (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* DG-454: no border at rest, as every control in the asset bar. */}
            <Toggle
              size="sm"
              data-story-view={toggle.id}
              pressed={toggle.on}
              onPressedChange={(on) =>
                storyEditorActions.setView(on ? toggle.id : toggle.off)
              }
            >
              <ToggleGlyph id={toggle.id} />
              {TOGGLES[toggle.id].word}
            </Toggle>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {TOGGLES[toggle.id].label}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

/** The same choice as a radio group, for the compact bar's options menu. */
export function StoryViewMenuItems({ phone = false }: { phone?: boolean }) {
  const onePane = useOnePane(phone);
  const view = useStoryView(onePane);
  const toggle = innerToggle(view, onePane);
  return (
    <>
      <DropdownMenuLabel>{STORY_VIEW_LABELS.views}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={barView(view)}
        onValueChange={(value) =>
          // As the wide bar: Story is also the way back from a remembered map (DG-413).
          storyEditorActions.setView(barItemView(value as StoryBarView, view))
        }
      >
        {VIEWS.map(({ id, label }) => (
          <DropdownMenuRadioItem key={id} value={id} data-story-view={id}>
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {toggle ? (
        <DropdownMenuCheckboxItem
          data-story-view={toggle.id}
          checked={toggle.on}
          onCheckedChange={(on) =>
            storyEditorActions.setView(on ? toggle.id : toggle.off)
          }
        >
          {TOGGLES[toggle.id].label}
        </DropdownMenuCheckboxItem>
      ) : null}
    </>
  );
}
