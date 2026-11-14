/**
 * DG-158: one tool drawn as a control, for both presentations. A `button` is an icon button and
 * a `toggle` a pressed toolbar toggle, each with a tooltip (label and shortcut); a `select` is a
 * dropdown showing the active choice, its choices a radio group; a `menu` is a dropdown of
 * choices under the icon, or, with a `search` (DG-191), a palette: a search box over the same
 * grouped choices, drawn by the editor's suggestion list. Composed from brand-ui only.
 */
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ToggleGroup,
  ToggleGroupItem,
  ToolbarButton,
  ToolbarToggleGroup,
  ToolbarToggleItem,
  cn,
} from "@elabs-ai/components-ui";
import { ChevronDown } from "lucide-react";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { WithTooltip } from "../../shell/with-tooltip";
import { choiceSuggestions } from "../suggest/choices";
import type { Suggestion } from "../suggest/engine";
import { SuggestionList, useSuggestions } from "../suggest/suggestion-list";
import {
  isActive,
  isEnabled,
  shortcutLabel,
  shownChoices,
  type ToolChoice,
  type ToolGroup,
  type ToolSpec,
} from "./tools";

export const TOOL_LABELS = {
  more: "More tools",
} as const;

/** Where a tool's tooltip opens: above the control, as the toolbar always has. */
const TIP_SIDE = "top";

/** DG-285: the Insert gallery's filter that shows every group. */
const ALL_CATEGORIES = "all";

/** Mouse down would move the editor's selection out of the editor. */
const keepSelection = (event: { preventDefault: () => void }) =>
  event.preventDefault();

/**
 * One group of tools in a toolbar row. The group is the toolbar's toggle group (brand-ui
 * `ToolbarToggleGroup`, `type="multiple"`), so its toggles are toggle items with the library's
 * pressed look and `aria-pressed`, while its buttons and menus stay ordinary toolbar controls in
 * the same arrow-key sequence.
 */
export function ToolGroupControls<C>({
  group,
  context,
  compact = false,
  className,
  ...rest
}: {
  group: ToolGroup<C>;
  context: C;
  compact?: boolean;
  className?: string;
  "data-toolbar-group"?: string;
}) {
  const toggles = group.tools.filter((tool) => tool.kind === "toggle");
  const pressed = toggles
    .filter((tool) => isActive(tool, context))
    .map((tool) => tool.id);
  return (
    <ToolbarToggleGroup
      type="multiple"
      // A group inside the toolbar, not a second toolbar (Radix's default role here).
      role="group"
      aria-label={group.label}
      value={pressed}
      onValueChange={(next) => {
        const changed = toggles.find(
          (tool) => next.includes(tool.id) !== pressed.includes(tool.id),
        );
        changed?.run?.(context);
      }}
      className={cn("gap-0.5", className)}
      {...rest}
    >
      {group.tools.map((tool) => (
        <ToolControl
          key={tool.id}
          tool={tool}
          context={context}
          compact={compact}
        />
      ))}
    </ToolbarToggleGroup>
  );
}

/** One tool; a `toggle` must be drawn inside `ToolGroupControls`. */
export function ToolControl<C>({
  tool,
  context,
  compact = false,
}: {
  tool: ToolSpec<C>;
  context: C;
  /** The floating presentation: no labels on selects. */
  compact?: boolean;
}) {
  const Icon = tool.icon;
  const enabled = isEnabled(tool, context);
  const shortcut = tool.shortcut ? shortcutLabel(tool.shortcut) : undefined;
  if (tool.kind === "toggle") {
    const active = isActive(tool, context);
    return (
      <WithTooltip label={tool.label} shortcut={shortcut} side={TIP_SIDE}>
        <ToolbarToggleItem
          value={tool.id}
          size="sm"
          data-tool={tool.id}
          data-active={active || undefined}
          disabled={!enabled}
          onMouseDown={keepSelection}
        >
          <Icon className="size-4" aria-hidden />
        </ToolbarToggleItem>
      </WithTooltip>
    );
  }
  if (tool.kind === "button") {
    return (
      <WithTooltip label={tool.label} shortcut={shortcut} side={TIP_SIDE}>
        <ToolbarButton
          type="button"
          size="icon-sm"
          variant="ghost"
          data-tool={tool.id}
          disabled={!enabled}
          onMouseDown={keepSelection}
          onClick={() => tool.run?.(context)}
        >
          <Icon className="size-4" aria-hidden />
        </ToolbarButton>
      </WithTooltip>
    );
  }
  if (tool.kind === "menu" && tool.search)
    return (
      <PaletteControl
        tool={tool}
        search={tool.search}
        context={context}
        enabled={enabled}
        shortcut={shortcut}
      />
    );
  const choices = shownChoices(tool.choices, context);
  const current = choices.find(
    (choice) => !choice.check && isActive(choice, context),
  );
  const Shown = tool.kind === "select" && current?.icon ? current.icon : Icon;
  return (
    <DropdownMenu modal={false}>
      <WithTooltip label={tool.label} shortcut={shortcut} side={TIP_SIDE}>
        <DropdownMenuTrigger asChild>
          <ToolbarButton
            type="button"
            size={tool.kind === "select" && !compact ? "sm" : "icon-sm"}
            variant="ghost"
            // A select names its current choice too ("Style: Heading 2").
            aria-label={
              tool.kind === "select" && current
                ? `${tool.label}: ${current.label}`
                : tool.label
            }
            data-tool={tool.id}
            disabled={!enabled}
            onMouseDown={keepSelection}
            className={cn(tool.kind === "select" && !compact && "gap-1 px-2")}
          >
            <Shown className="size-4" aria-hidden />
            {tool.kind === "select" && !compact ? (
              <span className="max-w-28 truncate text-caption">
                {current?.label ?? tool.label}
              </span>
            ) : null}
            <ChevronDown className="size-3 opacity-70" aria-hidden />
          </ToolbarButton>
        </DropdownMenuTrigger>
      </WithTooltip>
      {/* A long menu (Insert, with its artwork group) scrolls inside the window rather than running
          past its bottom edge. */}
      <DropdownMenuContent
        align="start"
        className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {tool.kind === "select" ? (
          <SelectChoices
            choices={choices}
            context={context}
            note={tool.note?.(context)}
          />
        ) : (
          <GroupedChoices choices={choices} context={context} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * DG-191: a `menu` tool with a `search`, opened as a palette: the search box takes the focus and
 * filters the grouped choices (titles and aliases), whose headings stay on top while the list
 * scrolls; ↑ ↓ move, Enter or Tab inserts, Escape closes. The slash menu draws the same list.
 *
 * DG-285: the palette is the Insert gallery. Filters above the search box narrow it to one kind
 * (`search.categories`); a choice with a `preview` is a tile, and a click on a tile selects it and
 * shows it larger at the foot, where Insert block commits it once and Cancel clears it. A click on
 * a row (Picture…, a text block) and Enter on the highlighted entry still insert at once.
 */
function PaletteControl<C>({
  tool,
  search,
  context,
  enabled,
  shortcut,
}: {
  tool: ToolSpec<C>;
  search: NonNullable<ToolSpec<C>["search"]>;
  context: C;
  enabled: boolean;
  shortcut: string | undefined;
}) {
  const Icon = tool.icon;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [picked, setPicked] = useState<Suggestion<ToolChoice<C>>>();
  // One insert per opening: a second click on Insert block while the palette closes does nothing.
  const committed = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const items = useMemo(
    () => choiceSuggestions(shownChoices(tool.choices, context), context),
    [tool, context],
  );
  const groups = search.categories?.find((entry) => entry.id === category);
  const shown = useMemo(
    () =>
      groups
        ? items.filter(
            (item) =>
              item.group !== undefined && groups.groups.includes(item.group),
          )
        : items,
    [items, groups],
  );
  const choose = (item: Suggestion<ToolChoice<C>>) => {
    if (committed.current) return;
    committed.current = true;
    setOpen(false);
    item.value.run(context);
  };
  const suggestions = useSuggestions(shown, query, choose, () =>
    setOpen(false),
  );
  const gallery = search.gallery;
  const Preview = picked?.preview;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery("");
          setCategory(ALL_CATEGORIES);
          setPicked(undefined);
          committed.current = false;
        }
      }}
    >
      <WithTooltip label={tool.label} shortcut={shortcut} side={TIP_SIDE}>
        <PopoverTrigger asChild>
          <ToolbarButton
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={tool.label}
            data-tool={tool.id}
            disabled={!enabled}
            onMouseDown={keepSelection}
          >
            <Icon className="size-4" aria-hidden />
            <ChevronDown className="size-3 opacity-70" aria-hidden />
          </ToolbarButton>
        </PopoverTrigger>
      </WithTooltip>
      {/* Inside the window whatever its height: the list scrolls under its sticky headings. The
          gallery is 640 px wide where the window allows, and never wider than the window. */}
      <PopoverContent
        ref={contentRef}
        align="start"
        collisionPadding={8}
        data-slot="atlas-tool-palette"
        data-tool-palette={tool.id}
        aria-label={tool.label}
        // The search box takes the focus, though the filters come first in the tab order (Shift+Tab
        // reaches them; Tab in the search box inserts the highlighted entry).
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current
            ?.querySelector<HTMLInputElement>('[data-slot="command-input"]')
            ?.focus();
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className={cn(
          "flex max-h-[min(32rem,var(--radix-popover-content-available-height))] flex-col p-0",
          gallery ? "w-[min(40rem,calc(100vw-1rem))]" : "w-80",
        )}
      >
        {search.categories && gallery ? (
          <ToggleGroup
            type="single"
            size="sm"
            value={category}
            onValueChange={(next) => {
              if (next) setCategory(next);
            }}
            aria-label={gallery.categories}
            data-slot="atlas-insert-categories"
            className="flex-wrap justify-start gap-1 border-b border-border px-2 py-1.5"
          >
            <ToggleGroupItem
              value={ALL_CATEGORIES}
              data-category={ALL_CATEGORIES}
            >
              {gallery.all}
            </ToggleGroupItem>
            {search.categories.map((entry) => (
              <ToggleGroupItem
                key={entry.id}
                value={entry.id}
                data-category={entry.id}
              >
                {entry.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}
        <SuggestionList
          state={suggestions}
          label={tool.label}
          empty={search.empty}
          onChoose={choose}
          search={{
            value: query,
            onChange: setQuery,
            placeholder: search.placeholder,
          }}
          pick={
            gallery
              ? { picked: picked?.id, onPick: (item) => setPicked(item) }
              : undefined
          }
          className="min-h-0 flex-1"
          listClassName="max-h-none px-1"
        />
        {gallery && picked && Preview ? (
          <section
            aria-label={gallery.selected}
            aria-live="polite"
            data-slot="atlas-insert-preview"
            data-picked={picked.id}
            className="flex flex-wrap items-center gap-3 border-t border-border p-2"
          >
            <Preview className="h-24 w-40 shrink-0" aria-hidden />
            <div className="flex min-w-40 flex-1 flex-col gap-0.5">
              <p className="font-medium">{picked.title}</p>
              {picked.subtext ? (
                <p className="text-caption text-pretty text-muted-foreground">
                  {picked.subtext}
                </p>
              ) : null}
            </div>
            <div className="ml-auto flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-gallery-action="cancel"
                onClick={() => setPicked(undefined)}
              >
                {gallery.cancel}
              </Button>
              <Button
                type="button"
                size="sm"
                data-gallery-action="insert"
                onClick={() => choose(picked)}
              >
                {gallery.insert}
              </Button>
            </div>
          </section>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** A menu's choices under their group headings; ungrouped choices come first, as they are. */
function GroupedChoices<C>({
  choices,
  context,
}: {
  choices: ToolChoice<C>[];
  context: C;
}): ReactNode {
  const groups = new Map<string | undefined, ToolChoice<C>[]>();
  for (const choice of choices) {
    const list = groups.get(choice.group) ?? [];
    list.push(choice);
    groups.set(choice.group, list);
  }
  return [...groups.entries()].map(([group, list], index) => (
    <Fragment key={group ?? "_"}>
      {index > 0 ? <DropdownMenuSeparator /> : null}
      {group ? <DropdownMenuLabel>{group}</DropdownMenuLabel> : null}
      {list.map((choice) => (
        <ChoiceItem key={choice.id} choice={choice} context={context} />
      ))}
    </Fragment>
  ));
}

function ChoiceContent<C>({ choice }: { choice: ToolChoice<C> }): ReactNode {
  const Icon = choice.icon;
  return (
    <>
      {Icon ? <Icon className="size-4" aria-hidden /> : null}
      <span className="flex-1">{choice.label}</span>
      {choice.detail ? (
        <DropdownMenuShortcut>{choice.detail}</DropdownMenuShortcut>
      ) : null}
    </>
  );
}

/**
 * A `select` tool's choices: one radio group, the active choice checked; DG-194: its `check`
 * choices follow as checkbox items. GitHub #20: its `note`, when it has one, says under them
 * why they are off.
 */
function SelectChoices<C>({
  choices,
  context,
  note,
}: {
  choices: ToolChoice<C>[];
  context: C;
  note?: string | null;
}) {
  const one = choices.filter((choice) => !choice.check);
  const checks = choices.filter((choice) => choice.check);
  const current = one.find((choice) => isActive(choice, context));
  return (
    <>
      <DropdownMenuRadioGroup value={current?.id ?? ""}>
        {one.map((choice) => (
          <DropdownMenuRadioItem
            key={choice.id}
            value={choice.id}
            disabled={!isEnabled(choice, context)}
            data-tool-choice={choice.id}
            // Each choice runs when chosen, the current one too (it may also move focus back).
            onSelect={() => choice.run(context)}
          >
            <ChoiceContent choice={choice} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {checks.length > 0 && one.length > 0 ? <DropdownMenuSeparator /> : null}
      {checks.map((choice) => (
        <DropdownMenuCheckboxItem
          key={choice.id}
          checked={isActive(choice, context)}
          disabled={!isEnabled(choice, context)}
          data-tool-choice={choice.id}
          onSelect={() => choice.run(context)}
        >
          <ChoiceContent choice={choice} />
        </DropdownMenuCheckboxItem>
      ))}
      {note ? (
        <p
          className="max-w-60 px-2 py-1.5 text-caption text-muted-foreground"
          data-slot="tool-note"
        >
          {note}
        </p>
      ) : null}
    </>
  );
}

/** One choice of a `menu` tool (or a folded button): an ordinary menu item. */
export function ChoiceItem<C>({
  choice,
  context,
}: {
  choice: ToolChoice<C>;
  context: C;
}) {
  return (
    <DropdownMenuItem
      disabled={!isEnabled(choice, context)}
      data-tool-choice={choice.id}
      onSelect={() => choice.run(context)}
    >
      <ChoiceContent choice={choice} />
    </DropdownMenuItem>
  );
}

/**
 * One tool folded into the fixed toolbar's More menu: a `select` as its radio group, a `toggle`
 * as a checkbox item, a `menu` as its choices under its label, a `button` as one item.
 */
export function FoldedTool<C>({
  tool,
  context,
}: {
  tool: ToolSpec<C>;
  context: C;
}) {
  const choices = shownChoices(tool.choices, context);
  if (tool.kind === "select")
    return (
      <SelectChoices
        choices={choices}
        context={context}
        note={tool.note?.(context)}
      />
    );
  if (tool.kind === "menu")
    return (
      <>
        {choices.length > 1 ? (
          <DropdownMenuLabel>{tool.label}</DropdownMenuLabel>
        ) : null}
        {choices.map((choice) => (
          <ChoiceItem key={choice.id} choice={choice} context={context} />
        ))}
      </>
    );
  const choice: ToolChoice<C> = {
    id: tool.id,
    label: tool.label,
    icon: tool.icon,
    isEnabled: (c) => isEnabled(tool, c),
    run: (c) => tool.run?.(c),
  };
  if (tool.kind === "toggle")
    return (
      <DropdownMenuCheckboxItem
        checked={isActive(tool, context)}
        disabled={!isEnabled(tool, context)}
        data-tool-choice={tool.id}
        onSelect={() => tool.run?.(context)}
      >
        <ChoiceContent choice={choice} />
      </DropdownMenuCheckboxItem>
    );
  return <ChoiceItem choice={choice} context={context} />;
}
