/**
 * DG-319 (owner design "Tags everywhere", 2026-11-07): tags on every asset. One free-text tag
 * concept for folders, documents, diagrams, images, products and projects: the editor (with the
 * tags already in use as suggestions, so spelling stays consistent), the details section that
 * loads and saves an item's tags, and the chips a card or row shows (with "+N").
 *
 * Tag text is user data: it is shown as plain text only, never as markup, a link or a pattern.
 * The normalisation mirrors the server's (`server/managed/tag-text.mjs`), which stays the
 * authority: whatever it stores comes back and replaces what the editor showed.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { cn, TagInput, Text, toast } from "@elabs-ai/components-ui";
import type { ItemTags, TagSuggestion } from "./guards";
import type { TagTarget } from "./client";
import { managedClient, managedNavActions } from "./store";

/** The server's limits (`tag-text.mjs`): characters per tag and tags per item. */
export const TAG_MAX_LENGTH = 40;
export const TAG_MAX_COUNT = 32;
/** Chips a card or row shows before "+N". */
export const TAG_SHOWN = 3;
/** Suggestions the editor offers at once. */
const SUGGESTIONS_SHOWN = 8;

export const TAG_LABELS = {
  heading: "Tags",
  editor: "Tags",
  placeholder: "Add a tag…",
  none: "No tags",
  suggestions: "Tags in use",
  suggest: (tag: string) => `Add tag ${tag}`,
  tooLong: `A tag has at most ${TAG_MAX_LENGTH} characters.`,
  duplicate: "That tag is already here.",
  saveFailed: "The tags could not be saved.",
  loadFailed: "The tags could not be loaded.",
  more: (n: number) => `${n} more ${n === 1 ? "tag" : "tags"}`,
  list: "Tags",
  filter: "Filter by tag",
  filterOn: (tag: string) => `Filter by tag: ${tag}`,
  filterLabel: "Show items tagged",
  allTags: "All items",
  noMatch: (tag: string) => `Nothing here is tagged ${tag}`,
  showAll: "Show all items",
} as const;

// Controls, line and paragraph separators, bidi embeddings, overrides and isolates, and every
// whitespace character: each run becomes one space (as the server does).
const SPACE_LIKE =
  // eslint-disable-next-line no-control-regex -- control characters become a space on purpose.
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\s]+/gu;

/** A typed tag as the server stores it: NFC, one space for each run of spaces, trimmed. */
export function normalizeTag(raw: string): string {
  return raw.normalize("NFC").replace(SPACE_LIKE, " ").trim();
}

/** Two tags are the same when their keys are (case does not count). */
export const tagKey = (tag: string): string => tag.toLowerCase();

/** Whether `tags` holds `tag` (case-insensitive). */
export function hasTag(tags: readonly string[], tag: string): boolean {
  const key = tagKey(tag);
  return tags.some((t) => tagKey(t) === key);
}

/** Every distinct tag of `lists`, first spelling kept, sorted as a person reads them. */
export function distinctTags(
  lists: readonly (readonly string[] | undefined)[],
): string[] {
  const seen = new Map<string, string>();
  for (const list of lists)
    for (const tag of list ?? [])
      if (!seen.has(tagKey(tag))) seen.set(tagKey(tag), tag);
  return [...seen.values()].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
}

const CHIP =
  "max-w-40 truncate rounded-sm bg-muted px-1.5 py-px text-meta text-muted-foreground";

/** A chip that toggles a filter: on the paper with a 1 px green outline while it holds. */
const TOGGLE_CHIP =
  "block cursor-pointer hover:bg-surface-2 focus-ring aria-pressed:bg-popover aria-pressed:text-primary-text aria-pressed:outline aria-pressed:outline-1 aria-pressed:outline-primary";

/**
 * An item's tags as chips: the first `max`, then "+N" naming the rest on hover and to a screen
 * reader. A long tag is cut with an ellipsis and named whole on hover. Nothing without tags.
 */
export function TagList({
  tags,
  max = TAG_SHOWN,
  className,
  pressed,
  onToggle,
  toggleTip,
}: {
  tags: readonly string[] | undefined;
  max?: number;
  className?: string;
  /**
   * DG-483 (the search window's preview): with `onToggle`, each chip is a toggle button for a
   * filter by that tag. `pressed` names the tags the filter holds now (case does not count).
   */
  pressed?: readonly string[];
  onToggle?: (tag: string) => void;
  /** The tooltip of a toggle chip, by whether it is pressed; the tag's own text by default. */
  toggleTip?: (pressed: boolean) => string;
}) {
  if (!tags?.length) return null;
  const shown = tags.slice(0, max);
  const more = tags.length - shown.length;
  return (
    <ul
      aria-label={TAG_LABELS.list}
      data-slot="item-tags"
      className={cn("flex min-w-0 flex-wrap gap-1", className)}
    >
      {shown.map((tag) => (
        <li
          key={tagKey(tag)}
          className={onToggle ? undefined : CHIP}
          title={onToggle ? undefined : tag}
          data-tag={tag}
        >
          {onToggle ? (
            <button
              type="button"
              aria-pressed={hasTag(pressed ?? [], tag)}
              title={toggleTip?.(hasTag(pressed ?? [], tag)) ?? tag}
              className={cn(CHIP, TOGGLE_CHIP)}
              onClick={() => onToggle(tag)}
            >
              {tag}
            </button>
          ) : (
            tag
          )}
        </li>
      ))}
      {more > 0 ? (
        <li className={cn(CHIP, "shrink-0")} title={tags.slice(max).join(", ")}>
          <span aria-hidden="true">+{more}</span>
          <span className="sr-only">{TAG_LABELS.more(more)}</span>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * The tags in use that the person may see, for what they are typing (all of them when nothing
 * is typed): read while `active`, a moment after the last key, the older read cancelled.
 */
function useTagSuggestions(text: string, active: boolean): TagSuggestion[] {
  const [found, setFound] = useState<TagSuggestion[]>([]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      managedClient()
        .tagSuggestions(text.trim() || undefined, controller.signal)
        .then(setFound, () => {
          // Suggestions are a help: without them the editor still takes any tag.
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, active]);
  return found;
}

/**
 * The tag editor: the brand-ui tag input (Enter or a comma adds, × or Backspace removes) and,
 * while it has focus, the tags already in use as buttons that add them.
 */
export function TagEditor({
  value,
  onValueChange,
  label = TAG_LABELS.editor,
  disabled,
  className,
}: {
  value: readonly string[];
  onValueChange: (tags: string[]) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState("");
  // The input keeps its own typed text: a suggestion picked clears it by drawing a new input.
  const [round, setRound] = useState(0);
  const [focused, setFocused] = useState(false);
  const suggestions = useTagSuggestions(draft, focused && !disabled)
    .filter((s) => !hasTag(value, s.label))
    .slice(0, SUGGESTIONS_SHOWN);
  const atMax = value.length >= TAG_MAX_COUNT;
  const add = (tag: string) => {
    if (hasTag(value, tag) || atMax) return;
    onValueChange([...value, tag]);
    setDraft("");
    setRound((n) => n + 1);
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  };
  return (
    <div
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
      data-slot="tag-editor"
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setFocused(false);
      }}
    >
      <TagInput
        key={round}
        id={id}
        aria-label={label}
        placeholder={TAG_LABELS.placeholder}
        disabled={disabled}
        value={[...value]}
        max={TAG_MAX_COUNT}
        normalize={normalizeTag}
        validate={(tag) =>
          [...tag].length > TAG_MAX_LENGTH
            ? TAG_LABELS.tooLong
            : hasTag(value, tag)
              ? TAG_LABELS.duplicate
              : true
        }
        onInput={(event) => {
          const target = event.target as HTMLInputElement;
          if (target.id === id) setDraft(target.value);
        }}
        onValueChange={(tags) => {
          setDraft("");
          onValueChange(tags);
        }}
      />
      {focused && suggestions.length > 0 && !atMax ? (
        <div className="flex flex-col gap-1">
          <Text as="span" variant="meta" tone="muted">
            {TAG_LABELS.suggestions}
          </Text>
          <ul className="flex flex-wrap gap-1" data-slot="tag-suggestions">
            {suggestions.map((s) => (
              <li key={tagKey(s.label)} className="min-w-0">
                <button
                  type="button"
                  aria-label={TAG_LABELS.suggest(s.label)}
                  title={s.label}
                  data-tag-suggestion={s.label}
                  className="inline-flex max-w-48 items-center gap-1 rounded-sm bg-muted px-1.5 py-px text-meta text-muted-foreground hover:text-foreground focus-ring"
                  onClick={() => add(s.label)}
                >
                  <Plus aria-hidden="true" className="size-3 shrink-0" />
                  <span className="truncate">{s.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

type Loaded = ItemTags & { status: "ready" | "failed" | "loading" };

/** What `useItemTags` gives: the tags, whether they may change, and the change. */
export type ItemTagsState = Loaded & { change: (tags: string[]) => void };

/**
 * An item's tags read from the server (which says whether the person may change them), and a
 * change that saves at once, one save at a time, the latest list last; a failed save puts back
 * what was saved and says so. A null target reads nothing.
 */
export function useItemTags(
  target: TagTarget | null,
  initial?: readonly string[],
): ItemTagsState {
  const [state, setState] = useState<Loaded>({
    tags: [...(initial ?? [])],
    editable: false,
    status: "loading",
  });
  const saved = useRef<string[]>([...(initial ?? [])]);
  const pending = useRef<string[] | null>(null);
  const flying = useRef(false);
  const kind = target?.kind ?? null;
  const id = target?.id ?? null;

  useEffect(() => {
    if (kind === null || id === null) return;
    const controller = new AbortController();
    managedClient()
      .getTags({ kind, id }, controller.signal)
      .then(
        (read) => {
          saved.current = read.tags;
          setState({ ...read, status: "ready" });
        },
        () => {
          if (!controller.signal.aborted)
            setState((s) => ({ ...s, status: "failed" }));
        },
      );
    return () => controller.abort();
  }, [kind, id]);

  const flush = async () => {
    if (flying.current || kind === null || id === null) return;
    flying.current = true;
    try {
      while (pending.current) {
        const next = pending.current;
        pending.current = null;
        try {
          const result = await managedClient().setTags({ kind, id }, next);
          saved.current = result.tags;
          managedNavActions.setItemTags({ kind, id }, result.tags);
          if (!pending.current)
            setState((s) => ({ ...s, tags: result.tags, editable: true }));
        } catch (error) {
          pending.current = null;
          setState((s) => ({ ...s, tags: saved.current }));
          toast.error(TAG_LABELS.saveFailed, {
            description: error instanceof Error ? error.message : undefined,
          });
        }
      }
    } finally {
      flying.current = false;
    }
  };

  const change = (tags: string[]) => {
    setState((s) => ({ ...s, tags }));
    pending.current = tags;
    void flush();
  };
  return { ...state, change };
}

/**
 * An item's Tags section in a details panel or card (`useItemTags`): editable for whoever may
 * edit the item, the chips otherwise. Nothing is drawn for a reader of an item without tags.
 * Key it by the item: its state belongs to one item.
 */
export function ItemTagsSection({
  target,
  initial,
  framed = true,
}: {
  target: TagTarget;
  /** The tags the listing already shows, drawn until the read returns. */
  initial?: readonly string[];
  /** Draw the section's top rule and heading as the Explorer card's sections do. */
  framed?: boolean;
}) {
  const state = useItemTags(target, initial);
  const { change } = state;

  if (!state.editable && state.tags.length === 0 && state.status !== "failed")
    return null;
  const body = state.editable ? (
    <TagEditor value={state.tags} onValueChange={change} />
  ) : state.tags.length ? (
    <TagList tags={state.tags} max={TAG_MAX_COUNT} />
  ) : (
    <Text as="span" variant="meta" tone="muted">
      {TAG_LABELS.loadFailed}
    </Text>
  );
  return (
    <section
      data-detail-section="tags"
      className={cn(
        "flex flex-col gap-2 text-body",
        framed && "border-t border-border pt-3",
      )}
    >
      <h3 className="text-meta font-medium text-muted-foreground">
        {TAG_LABELS.heading}
      </h3>
      {body}
    </section>
  );
}
