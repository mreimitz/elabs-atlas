/**
 * DG-225 D1, DG-365 (RS-32 D3): a story's view controls in Edit are Story, Slides and Source,
 * each with its icon and a word (owner 2026-11-19). The story page and its map are one view,
 * Story; Split is a toggle shown inside Source, and the map is a toggle shown inside Story, kept
 * reachable there until the story page's grid has its parity (DG-363). The same segmented group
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
  page: "Story",
  mapToggle: "Show the story map",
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

/** The toggle inside a bar view (Map in Story, Split in Source), or null. */
export function innerToggle(
  view: EditorView,
  onePane: boolean,
): { id: "map" | "split"; on: boolean; off: EditorView } | null {
  const item = barView(view);
  if (item === "page") return { id: "map", on: view === "map", off: "page" };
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

const VIEWS: { id: StoryBarView; label: string; icon: typeof PanelLeft }[] = [
  // DG-360: the story page itself, editable: title, description, routes and scenes.
  { id: "page", label: STORY_VIEW_LABELS.page, icon: LayoutGrid },
  { id: "slides", label: STORY_VIEW_LABELS.slides, icon: PanelRight },
  { id: "source", label: STORY_VIEW_LABELS.source, icon: PanelLeft },
];

const TOGGLES = {
  // DG-293: the story studio's map, inside Story.
  map: {
    label: STORY_VIEW_LABELS.mapToggle,
    word: STORY_VIEW_SHORT_LABELS.map,
    icon: Workflow,
  },
  split: {
    label: STORY_VIEW_LABELS.splitToggle,
    word: STORY_VIEW_SHORT_LABELS.split,
    icon: Columns2,
  },
} as const;

/** The icon of a toggle inside a bar view. */
function ToggleGlyph({ id }: { id: "map" | "split" }) {
  const Icon = TOGGLES[id].icon;
  return <Icon aria-hidden="true" />;
}

function useOnePane(phone: boolean): boolean {
  const docked = useCompareDocked();
  return phone || !docked;
}

/** The top bar's centre group for a story in Edit. */
export function StoryViewControls({ phone = false }: { phone?: boolean }) {
  const onePane = useOnePane(phone);
  const view = useStoryView(onePane);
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
          if (value)
            storyEditorActions.setView(viewOfBar(value as StoryBarView, view));
        }}
      >
        {/* Each item is named by its visible word (WCAG 2.5.3); the tooltip adds the full name. */}
        {VIEWS.map(({ id, label, icon: Icon }) => (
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
      {toggle ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              variant="outline"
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
          storyEditorActions.setView(viewOfBar(value as StoryBarView, view))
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
