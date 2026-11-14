/**
 * DG-191: the suggestion engine drawn, for the slash menu and the toolbar's Insert palette alike.
 * Built from brand-ui's `Command` (cmdk) with its own ranking (`shouldFilter={false}`): the
 * groups' headings stay on top while their items scroll under them, the list keeps a visible
 * scrollbar, and the highlighted item is scrolled into view below its heading. The keys are the
 * engine's (`suggestionKey`): the page that owns the focus passes them to `useSuggestions`.
 */
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  cn,
} from "@elabs-ai/components-ui";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  flatSuggestions,
  rankSuggestions,
  stepSuggestion,
  suggestionKey,
  type Suggestion,
  type SuggestionGroup,
} from "./engine";

export interface SuggestionsState<V> {
  groups: SuggestionGroup<V>[];
  /** The highlighted suggestion's id. */
  active: string | undefined;
  setActive(id: string): void;
  /** Applies a key to the list; true when the list used it (the caller then prevents it). */
  onKey(event: {
    key: string;
    isComposing?: boolean;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  }): boolean;
}

/**
 * The ranked suggestions for `query` and the highlight over them: a new query highlights the
 * first match; ↑ and ↓ move (wrapping), Enter and Tab choose the highlighted one, Escape closes.
 * `filter: false` keeps `items` as given, in their order and groups: a source that already
 * narrowed them to the query (the `@` menu's server search) is not narrowed again.
 */
export function useSuggestions<V>(
  items: readonly Suggestion<V>[],
  query: string,
  onChoose: (item: Suggestion<V>) => void,
  onClose: () => void,
  { filter = true }: { filter?: boolean } = {},
): SuggestionsState<V> {
  const groups = useMemo(
    () => rankSuggestions(items, filter ? query : ""),
    [items, query, filter],
  );
  const flat = useMemo(() => flatSuggestions(groups), [groups]);
  const [picked, setPicked] = useState<{ query: string; id?: string }>({
    query,
  });
  const active =
    picked.query === query && flat.some((item) => item.id === picked.id)
      ? picked.id
      : flat[0]?.id;
  return {
    groups,
    active,
    setActive: (id) => setPicked({ query, id }),
    onKey(event) {
      const action = suggestionKey(event);
      if (action === "next" || action === "previous") {
        if (flat.length === 0) return false;
        setPicked({
          query,
          id: stepSuggestion(flat, active, action === "next" ? 1 : -1),
        });
        return true;
      }
      if (action === "choose") {
        const item = flat.find((entry) => entry.id === active);
        if (!item) return false;
        onChoose(item);
        return true;
      }
      if (action === "close") {
        onClose();
        return true;
      }
      return false;
    },
  };
}

/**
 * The list keeps its scrollbar in view on every platform (an overlay scrollbar, macOS's and a
 * phone's, hides it until scrolled), so a long list says it has more.
 */
const LIST_SCROLLBAR =
  "[scrollbar-gutter:stable] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/40";

/**
 * A group's heading stays on top of the list while its items scroll under it. The list itself
 * takes no vertical padding: the browser pins a sticky heading inside that padding, and the
 * items would show above it.
 */
const STICKY_HEADING =
  "overflow-visible [&_[cmdk-group-heading]]:sticky [&_[cmdk-group-heading]]:top-0 [&_[cmdk-group-heading]]:z-10 [&_[cmdk-group-heading]]:bg-popover";

/**
 * DG-285: a group of tiles lays them out in two or three columns of at least 176 px, so each
 * preview is at least 144 px wide (the gallery's 640 px width gives three columns, a narrower
 * window two).
 */
const TILE_GRID =
  "[&_[cmdk-group-items]]:grid [&_[cmdk-group-items]]:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] [&_[cmdk-group-items]]:gap-2 [&_[cmdk-group-items]]:p-1";

/**
 * Scrolls `item` into the list's view: below its group's sticky heading, and with the heading
 * itself for a group's first item (so the group is seen to start).
 */
function reveal(list: HTMLElement, item: HTMLElement): void {
  const group = item.closest<HTMLElement>("[cmdk-group]");
  const heading = group?.querySelector<HTMLElement>("[cmdk-group-heading]");
  const first = group?.querySelector("[cmdk-item]") === item;
  const box = list.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  const top =
    first && group
      ? group.getBoundingClientRect().top
      : rect.top - (heading?.getBoundingClientRect().height ?? 0);
  if (top < box.top) list.scrollTop -= box.top - top;
  else if (rect.bottom > box.bottom) list.scrollTop += rect.bottom - box.bottom;
}

export function SuggestionList<V>({
  state,
  label,
  empty,
  onChoose,
  search,
  pick,
  className,
  listClassName,
}: {
  state: SuggestionsState<V>;
  /** The list's accessible name. */
  label: string;
  /** Shown when nothing matches. */
  empty: string;
  onChoose: (item: Suggestion<V>) => void;
  /** A search box above the list (the Insert palette); the slash menu reads its query from the text. */
  search?: {
    value: string;
    onChange(value: string): void;
    placeholder: string;
  };
  /**
   * DG-285: the gallery. A suggestion with a `preview` is drawn as a tile, and a click selects it
   * (`onPick`) instead of choosing it; Enter still chooses the highlighted one at once. Without
   * `pick` (the slash menu) every suggestion is a row.
   */
  pick?: {
    picked: string | undefined;
    onPick(item: Suggestion<V>): void;
  };
  className?: string;
  listClassName?: string;
}) {
  const { groups, active } = state;
  const listRef = useRef<HTMLDivElement>(null);
  // A highlight moved by the pointer is already in view; one moved by a key or a new query is
  // scrolled to.
  const byPointer = useRef(false);
  useLayoutEffect(() => {
    if (byPointer.current) {
      byPointer.current = false;
      return;
    }
    const list = listRef.current;
    if (!list || active === undefined) return;
    const item = list.querySelector<HTMLElement>(
      `[cmdk-item][data-value="${CSS.escape(active)}"]`,
    );
    if (item) reveal(list, item);
  }, [active, groups]);
  return (
    <Command
      shouldFilter={false}
      label={label}
      value={active ?? ""}
      onValueChange={(id) => {
        if (!id || id === active) return;
        byPointer.current = true;
        state.setActive(id);
      }}
      onKeyDown={(event: ReactKeyboardEvent) => {
        if (state.onKey(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      className={cn("h-auto min-h-0", className)}
    >
      {search ? (
        <CommandInput
          value={search.value}
          onValueChange={search.onChange}
          placeholder={search.placeholder}
          aria-label={search.placeholder}
        />
      ) : null}
      <CommandList
        ref={listRef}
        className={cn("min-h-0 flex-1", LIST_SCROLLBAR, listClassName)}
      >
        <CommandEmpty className="px-2 py-3 text-caption text-muted-foreground">
          {empty}
        </CommandEmpty>
        {groups.map((group) => (
          <CommandGroup
            key={group.heading ?? "_"}
            heading={group.heading}
            className={cn(
              STICKY_HEADING,
              pick && group.items.some((item) => item.preview) && TILE_GRID,
            )}
          >
            {group.items.map((item) => {
              const Icon = item.icon;
              const Preview = pick ? item.preview : undefined;
              if (Preview && pick) {
                const picked = pick.picked === item.id;
                return (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    data-tool-choice={item.id}
                    data-gallery-tile=""
                    data-picked={picked ? "true" : undefined}
                    aria-current={picked ? "true" : undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onSelect={() => pick.onPick(item)}
                    className={cn(
                      "flex h-auto flex-col items-stretch gap-1.5 rounded-md border border-transparent p-1.5",
                      picked && "border-ring ring-1 ring-ring",
                    )}
                  >
                    <Preview className="h-22 w-full" aria-hidden />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{item.title}</span>
                      {item.subtext ? (
                        <span className="line-clamp-2 text-caption text-muted-foreground">
                          {item.subtext}
                        </span>
                      ) : null}
                    </span>
                  </CommandItem>
                );
              }
              return (
                <CommandItem
                  key={item.id}
                  value={item.id}
                  data-tool-choice={item.id}
                  // The editor keeps its selection while a pointer chooses.
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => onChoose(item)}
                >
                  {Icon ? <Icon className="size-4" aria-hidden /> : null}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{item.title}</span>
                    {item.subtext ? (
                      <span className="truncate text-caption text-muted-foreground">
                        {item.subtext}
                      </span>
                    ) : null}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}
