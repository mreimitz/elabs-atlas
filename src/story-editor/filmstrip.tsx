/**
 * DG-365 (RS-32 D6): the Slides view's filmstrip. The story's slides grouped by route (the
 * default route first, a section's slides under its title), then the slides no route stops at;
 * a slides-only story is one group in source order (`filmstripGroups`). Choosing a slide
 * presents it. Each slide's menu adds a slide after it, duplicates (DG-369: also "Duplicate and
 * animate", a copy with auto-animate on that Play morphs into), hides or shows, and deletes it,
 * all as story operations (`filmstripOperations`, `applyEditorOperations`), so one action is one
 * change and one undo step. In a story with routes, Hide takes the slide off every route
 * (owner decision 2026-11-21: `hidden` is retired there); a slides-only story sets `hidden`.
 */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@elabs-ai/components-ui";
import {
  Copy,
  Eye,
  EyeOff,
  MoreHorizontal,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  applyEditorOperations,
  filmstripGroups,
  filmstripHeadings,
  filmstripOperations,
  slideShown,
  storyStructure,
  type FilmstripAction,
} from "./slide-actions";
import type { SourceEdit } from "./types";

export const FILMSTRIP_LABELS = {
  region: "Slides of this story",
  slides: "Slides",
  onNoRoute: "Not on a route",
  defaultRoute: "Main route",
  optional: "Optional",
  hidden: "Hidden",
  untitled: (n: number) => `Slide ${n}`,
  menu: (title: string) => `Actions for ${title}`,
  add: "Add slide after",
  addFirst: "Add slide",
  duplicate: "Duplicate slide",
  duplicateAnimate: "Duplicate and animate",
  hide: "Hide slide",
  show: "Show slide",
  delete: "Delete slide",
} as const;

export interface FilmstripSlide {
  id: string;
  title: string | null;
  layout: string | null;
}

export interface FilmstripProps {
  source: string;
  onSourceEdit: SourceEdit;
  /** The deck's slides in source order, with their titles and layouts. */
  slides: readonly FilmstripSlide[];
  /** The design's layout ids (a new slide takes the shown one, else the first). */
  layouts: readonly string[];
  presented: string | null;
  onPresent: (slideId: string) => void;
  /** A phone: one horizontal row. */
  phone: boolean;
}

export function Filmstrip({
  source,
  onSourceEdit,
  slides,
  layouts,
  presented,
  onPresent,
  phone,
}: FilmstripProps) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const ids = useMemo(() => slides.map((s) => s.id), [slides]);
  const groups = useMemo(
    () =>
      filmstripGroups(source, ids, {
        onNoRoute: FILMSTRIP_LABELS.onNoRoute,
        slides: FILMSTRIP_LABELS.slides,
      }),
    [source, ids],
  );
  const { sections } = useMemo(() => storyStructure(source), [source]);
  const byId = useMemo(
    () => new Map(slides.map((s, i) => [s.id, { ...s, n: i + 1 }])),
    [slides],
  );
  const act = (
    action: FilmstripAction,
    slideId: string,
    route: string | null,
  ) => {
    const layout = byId.get(slideId)?.layout ?? null;
    const operations = filmstripOperations(source, action, slideId, {
      layouts,
      layout,
      route,
    });
    const result = applyEditorOperations(source, operations);
    if (!result.ok) {
      setRefusal(result.message);
      return;
    }
    setRefusal(null);
    if (result.text !== source) onSourceEdit(result.text);
    if (action === "delete" && presented === slideId) {
      const at = ids.indexOf(slideId);
      const next = ids[at + 1] ?? ids[at - 1];
      if (next) onPresent(next);
    }
  };
  return (
    <nav
      data-slot="story-filmstrip"
      aria-label={FILMSTRIP_LABELS.region}
      className={cn(
        "flex shrink-0 gap-3 overflow-auto bg-muted/30 p-2",
        phone ? "max-h-40 flex-row border-b" : "w-56 flex-col border-e",
      )}
    >
      {groups.map((group) => {
        const headings = filmstripHeadings(group.entries, sections);
        return (
          <section
            key={group.route ?? "none"}
            data-slot="story-filmstrip-group"
            data-route={group.route ?? ""}
            aria-label={group.title}
            className="flex min-w-48 flex-col gap-1"
          >
            <h3 className="px-1 text-meta font-medium text-muted-foreground">
              {group.title}
            </h3>
            <ol className="flex flex-col gap-1">
              {group.entries.map((entry, index) => {
                const slide = byId.get(entry.slideId);
                if (!slide) return null;
                const title = slide.title ?? FILMSTRIP_LABELS.untitled(slide.n);
                const shown = slideShown(source, entry.slideId);
                const heading = headings[index];
                return (
                  <li
                    key={`${group.route}-${entry.slideId}`}
                    className="flex flex-col gap-1"
                  >
                    {heading ? (
                      <span className="px-1 text-meta text-muted-foreground">
                        {heading}
                      </span>
                    ) : null}
                    <div
                      data-slot="story-filmstrip-entry"
                      data-slide-id={entry.slideId}
                      data-shown={shown || undefined}
                      className={cn(
                        "flex items-center gap-1 rounded-md border bg-background",
                        presented === entry.slideId &&
                          "border-primary ring-1 ring-primary",
                        !shown && "opacity-60",
                      )}
                    >
                      <button
                        type="button"
                        data-slot="story-filmstrip-slide"
                        aria-current={
                          presented === entry.slideId ? "true" : undefined
                        }
                        onClick={() => onPresent(entry.slideId)}
                        className="flex min-w-0 flex-1 items-baseline gap-2 rounded-md px-2 py-1.5 text-start text-body focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="text-meta tabular-nums text-muted-foreground">
                          {slide.n}
                        </span>
                        <span className="truncate">{title}</span>
                        {entry.optional ? (
                          <span className="text-meta text-muted-foreground">
                            {FILMSTRIP_LABELS.optional}
                          </span>
                        ) : null}
                        {!shown ? (
                          <span className="text-meta text-muted-foreground">
                            {FILMSTRIP_LABELS.hidden}
                          </span>
                        ) : null}
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            data-slot="story-filmstrip-menu"
                            aria-label={FILMSTRIP_LABELS.menu(title)}
                          >
                            <MoreHorizontal aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          <DropdownMenuItem
                            data-filmstrip-action="add"
                            onSelect={() =>
                              act("add", entry.slideId, group.route)
                            }
                          >
                            <Plus aria-hidden="true" />
                            {FILMSTRIP_LABELS.add}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            data-filmstrip-action="duplicate"
                            onSelect={() =>
                              act("duplicate", entry.slideId, group.route)
                            }
                          >
                            <Copy aria-hidden="true" />
                            {FILMSTRIP_LABELS.duplicate}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            data-filmstrip-action="duplicate-animate"
                            onSelect={() =>
                              act(
                                "duplicate-animate",
                                entry.slideId,
                                group.route,
                              )
                            }
                          >
                            <Sparkles aria-hidden="true" />
                            {FILMSTRIP_LABELS.duplicateAnimate}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            data-filmstrip-action={shown ? "hide" : "show"}
                            onSelect={() =>
                              act(
                                shown ? "hide" : "show",
                                entry.slideId,
                                group.route,
                              )
                            }
                          >
                            {shown ? (
                              <EyeOff aria-hidden="true" />
                            ) : (
                              <Eye aria-hidden="true" />
                            )}
                            {shown
                              ? FILMSTRIP_LABELS.hide
                              : FILMSTRIP_LABELS.show}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive"
                            data-filmstrip-action="delete"
                            onSelect={() =>
                              act("delete", entry.slideId, group.route)
                            }
                          >
                            <Trash2 aria-hidden="true" />
                            {FILMSTRIP_LABELS.delete}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      {refusal ? (
        <p
          role="alert"
          data-slot="story-filmstrip-refusal"
          className="px-1 text-meta text-destructive"
        >
          {refusal}
        </p>
      ) : null}
    </nav>
  );
}
