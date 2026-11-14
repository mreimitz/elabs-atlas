/**
 * DG-194: the visual editor's Search and replace, opened from the top bar's Search button (the
 * Source editor keeps Monaco's own find). DG-285 (RS-24 "Find and replace", A12): a panel
 * directly under the editor's formatting bar and as wide as it, so it stays inside the editor
 * and never covers a result pane beside it. Row one: the words to find with the match count,
 * Previous, Next and Close; row two, opened by its Replace toggle (not in a read-only
 * document): the replacement with Replace and Replace all, both unavailable while nothing
 * matches. Enter finds the next match, Shift+Enter the previous one, Enter
 * in the replacement replaces; Escape closes the panel and gives the text the focus back, and
 * closing clears the matches. The panel is built from the brand controls (InputGroup,
 * ResultCount, IconButton, Button); the matching itself is `engine/search.ts`.
 */
import {
  Button,
  IconButton,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Popover,
  PopoverAnchor,
  PopoverContent,
  ResultCount,
} from "@elabs-ai/components-ui";
import type { VirtualElement } from "@floating-ui/react-dom";
import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { ChevronDown, ChevronUp, Replace, X } from "lucide-react";
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import {
  replaceAll,
  replaceCurrent,
  searchStateOf,
  searchStep,
  setSearchQuery,
} from "./engine/search";

export const SEARCH_PANEL_LABELS = {
  panel: "Search and replace",
  find: "Find",
  replace: "Replace with",
  previous: "Previous match",
  next: "Next match",
  close: "Close search",
  /** The toggle that shows the replacement row. */
  showReplace: "Replace",
  replaceOne: "Replace",
  replaceAll: "Replace all",
  none: "No results",
  /** Announced after Replace all. */
  replaced: (count: number) =>
    count === 1 ? "1 match replaced" : `${count} matches replaced`,
};

export interface SearchPanelProps {
  view: EditorView;
  /** The editor's state, so the count follows every edit. */
  state: EditorState;
  readOnly: boolean;
  /** Where the panel opens: the editor's formatting bar (the panel takes its width). */
  anchor: () => HTMLElement | null;
  onClose(): void;
}

export function SearchPanel({
  view,
  state,
  readOnly,
  anchor,
  onClose,
}: SearchPanelProps) {
  const t = SEARCH_PANEL_LABELS;
  const [query, setQuery] = useState(() => searchStateOf(state).query);
  const [replacement, setReplacement] = useState("");
  const [replacing, setReplacing] = useState(false);
  const replaceRow = useId();
  const [announce, setAnnounce] = useState("");
  const { matches, current } = searchStateOf(state);
  const virtual = useMemo<VirtualElement>(
    () => ({
      contextElement: view.dom,
      getBoundingClientRect: () =>
        anchor()?.getBoundingClientRect() ?? new DOMRect(0, 0, 0, 0),
    }),
    [anchor, view],
  );
  const close = () => {
    setSearchQuery(view, "");
    onClose();
    view.focus();
  };
  const onFindKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    searchStep(view, event.shiftKey ? -1 : 1);
  };
  const replaceOne = () => {
    if (replaceCurrent(view, replacement)) setAnnounce("");
  };
  const onReplaceKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    replaceOne();
  };
  const none = query !== "" && matches.length === 0;
  return (
    <Popover open onOpenChange={(open) => !open && close()}>
      <PopoverAnchor virtualRef={{ current: virtual as unknown as Element }} />
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="flex w-[max(min(20rem,calc(100vw-1rem)),min(var(--radix-popper-anchor-width),calc(100vw-1rem)))] flex-col gap-2 p-2"
        data-slot="atlas-search-panel"
        aria-label={t.panel}
        // Escape and an outside click close it through `onOpenChange`; the editor keeps its
        // selection (the current match) instead of the focus moving to the button.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <div className="flex items-center gap-1">
          <InputGroup className="min-w-0 flex-1">
            <InputGroupInput
              autoFocus
              type="search"
              aria-label={t.find}
              placeholder={t.find}
              data-search-field="find"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setAnnounce("");
                setSearchQuery(view, event.target.value);
              }}
              onKeyDown={onFindKeys}
            />
            {query ? (
              <InputGroupAddon align="inline-end" role="status">
                {none ? (
                  <span
                    className="text-caption text-muted-foreground"
                    data-search-count="none"
                  >
                    {t.none}
                  </span>
                ) : (
                  <ResultCount
                    count={current + 1}
                    total={matches.length}
                    data-search-count={`${current + 1}/${matches.length}`}
                  />
                )}
              </InputGroupAddon>
            ) : null}
          </InputGroup>
          <IconButton
            label={t.previous}
            icon={<ChevronUp className="size-4" aria-hidden />}
            size="icon-sm"
            variant="ghost"
            data-search-action="previous"
            disabled={matches.length === 0}
            onClick={() => searchStep(view, -1)}
          />
          <IconButton
            label={t.next}
            icon={<ChevronDown className="size-4" aria-hidden />}
            size="icon-sm"
            variant="ghost"
            data-search-action="next"
            disabled={matches.length === 0}
            onClick={() => searchStep(view, 1)}
          />
          {readOnly ? null : (
            <IconButton
              label={t.showReplace}
              icon={<Replace className="size-4" aria-hidden />}
              size="icon-sm"
              variant="ghost"
              aria-expanded={replacing}
              aria-controls={replaceRow}
              data-search-action="show-replace"
              data-state={replacing ? "on" : "off"}
              className="data-[state=on]:bg-accent"
              onClick={() => setReplacing((open) => !open)}
            />
          )}
          <IconButton
            label={t.close}
            icon={<X className="size-4" aria-hidden />}
            size="icon-sm"
            variant="ghost"
            data-search-action="close"
            onClick={close}
          />
        </div>
        {readOnly || !replacing ? null : (
          <div id={replaceRow} className="flex flex-wrap items-center gap-1">
            <InputGroup className="min-w-40 flex-1">
              <InputGroupInput
                aria-label={t.replace}
                placeholder={t.replace}
                data-search-field="replace"
                value={replacement}
                onChange={(event) => setReplacement(event.target.value)}
                onKeyDown={onReplaceKeys}
              />
            </InputGroup>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-search-action="replace"
              disabled={current < 0}
              onClick={replaceOne}
            >
              {t.replaceOne}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-search-action="replace-all"
              disabled={matches.length === 0}
              onClick={() =>
                setAnnounce(t.replaced(replaceAll(view, replacement)))
              }
            >
              {t.replaceAll}
            </Button>
          </div>
        )}
        <p role="status" className="sr-only">
          {announce}
        </p>
      </PopoverContent>
    </Popover>
  );
}
