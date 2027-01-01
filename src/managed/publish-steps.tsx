/**
 * The parts of the step-by-step Publish to Public dialogs (owner request 2026-11-06, mock
 * approved the same day): a folder goes Where → Who can see it → Review and send, a document
 * Where → Review and send, a republication Who can see it → Review and send, and a product or a
 * project, whose own kind decides where it goes, Review and send alone.
 *
 * - `PublishStepper`: the brand-ui Wizard's step indicator in the dialog's header, with a short
 *   "Step 2 of 3 · Who can see it" line and a progress bar on a phone.
 * - `PublishSide`: the panel on the left of the Where and Who steps: what is being published and
 *   where it goes; a single line above the step on a phone.
 * - `PublicFolderChooser`: the Public folders as a tree that stays usable with hundreds of
 *   folders: collapsed below the sections, searchable (hits listed flat with their path, at
 *   most 100), scrolling inside the step instead of growing the dialog.
 * - `FactCard`, `PublishItems`: the Review step's facts and the list of what gets published.
 *
 * The folder dialog (`publish-folder-dialog.tsx`) and the document dialog (`proposals.tsx`)
 * both read them, so neither imports the other.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Check,
  FileText,
  Folder,
  FolderKanban,
  Image as ImageIcon,
  LayoutTemplate,
  Lightbulb,
  NotebookTabs,
  Package,
  Presentation,
  Search,
  Table,
  Workflow,
  X,
} from "lucide-react";
import {
  Button,
  Input,
  MatchHighlight,
  Progress,
  Tree,
  Wizard,
  WizardSteps,
  cn,
  type TreeNode,
} from "@elabs-ai/components-ui";
import type { FolderSlot } from "./guards";
import type { DestinationOption } from "./move-destinations";
import { PersonButton } from "./person-card";

export type PublishStepId = "where" | "who" | "review";

export const PUBLISH_STEPS_LABELS = {
  steps: {
    where: "Where",
    who: "Who can see it",
    review: "Review and send",
  } satisfies Record<PublishStepId, string>,
  stepOf: (n: number, of: number) => `Step ${n} of ${of}`,
  back: "Back",
  next: "Next",
  // The side panel.
  publishing: "You are publishing",
  goesTo: "Goes to",
  updates: "Updates your Public copy",
  chooseFolder: "Choose a folder in the tree.",
  phoneGoesTo: "Goes to:",
  phoneChoose: "Choose where it goes.",
  coOwner: (name: string, folder: string, again: boolean) =>
    `${name} owns ${folder} and ${again ? "is" : "becomes"} a co-owner of yours.`,
  /** The card's line: the sentence above without the name the card is titled with. */
  coOwnerCard: (folder: string, again: boolean) =>
    `Owns ${folder} and ${again ? "is" : "becomes"} a co-owner of yours.`,
  // The Where step.
  whereTitle: "Where should it go in Public?",
  whereHint: (noun: string) => `Pick the Public folder your ${noun} goes into.`,
  search: (n: number) => `Search ${n} Public folders`,
  searchLabel: "Search Public folders",
  clear: "Clear the search",
  tree: "Public folders",
  topLevel: "Top level of Public",
  capped: (n: number) => `Showing 100 of ${n} folders. Type more to narrow it.`,
  hits: (n: number) => (n === 1 ? "1 folder" : `${n} folders`),
  noHit: (query: string) => `No Public folder is called “${query}”.`,
  loading: "Loading Public folders…",
  none: "There is no Public folder to publish into yet.",
  failed: "The Public folders could not be loaded. Close this and try again.",
  // The same, for a catalog entry, which goes into the Catalog area.
  catalog: {
    search: (n: number) => `Search ${n} Catalog folders`,
    searchLabel: "Search Catalog folders",
    tree: "Catalog folders",
    noHit: (query: string) => `No Catalog folder is called “${query}”.`,
    loading: "Loading Catalog folders…",
    none: "There is no Catalog folder to publish into yet.",
    failed:
      "The Catalog folders could not be loaded. Close this and try again.",
  },
  // The footer.
  footerGoesTo: (name: string) => `Goes to “${name}”.`,
  footerChoose: "Choose a folder to continue.",
  // The Review step.
  change: "Change",
  changeNamed: (what: string) => `Change ${what}`,
  owners: "Owners",
  youOwn: "You own the Public copy.",
  coOwnerFact: (name: string, folder: string, again: boolean) =>
    `${name} ${again ? "is" : "becomes"} a co-owner, as owner of ${folder}.`,
  coOwnerFactCard: (folder: string, again: boolean) =>
    `${again ? "Is" : "Becomes"} a co-owner, as owner of ${folder}.`,
  whatGetsPublished: "What gets published",
  note: "Note for the reviewer",
  notePlaceholder: "What is it, and who is it for?",
  noteHint: "Reviewers of Public read this before they approve.",
  reviewFooter: "A reviewer of Public approves it before anyone else sees it.",
  // The tags of the review list.
  tags: {
    new: "New",
    changed: "Changed",
    same: "Unchanged",
    gone: "Stays in Public",
    blocked: "Can't be published",
  },
} as const;

const S = PUBLISH_STEPS_LABELS;

// ── Layout ─────────────────────────────────────────────────────────────────────────────

/**
 * The Where and Who steps: the side panel (300px) on the left and the step on the right from
 * 768px; one column below, where the step scrolls on its own. It fills the dialog's fixed
 * height, so the footer stays at the bottom however little the step holds.
 */
export const STEPS_SPLIT_BODY =
  "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden md:grid md:grid-cols-[18.75rem_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:gap-5";
/** The Review step: one column that scrolls as a whole. */
export const STEPS_FULL_BODY =
  "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto";
/** The step beside the side panel; it scrolls on its own, and a tree inside it scrolls too. */
export const STEPS_MAIN_PANE = "flex min-h-0 min-w-0 flex-1 flex-col gap-3";

/** The step indicator of the dialog's header (brand-ui Wizard), and its phone line. */
export function PublishStepper({
  steps,
  step,
  onStep,
}: {
  steps: readonly PublishStepId[];
  step: number;
  /** Going back to an earlier step; the indicator never skips forward. */
  onStep: (step: number) => void;
}) {
  const meta = useMemo(
    () => steps.map((id) => ({ id, title: S.steps[id] })),
    [steps],
  );
  if (steps.length < 2) return null;
  const current = steps[step] ?? steps[0]!;
  return (
    <div data-slot="publish-stepper" data-step={current} className="pt-2">
      <Wizard
        steps={meta}
        step={step}
        onStepChange={(next) => {
          if (next < step) onStep(next);
        }}
        className="hidden sm:block"
      >
        <WizardSteps />
      </Wizard>
      <div className="flex flex-col gap-1.5 sm:hidden">
        <p className="text-meta text-muted-foreground">
          {S.stepOf(step + 1, steps.length)} ·{" "}
          <b className="font-semibold text-foreground">{S.steps[current]}</b>
        </p>
        <Progress
          value={((step + 1) / steps.length) * 100}
          aria-label={S.stepOf(step + 1, steps.length)}
          className="h-1"
        />
      </div>
    </div>
  );
}

/** A step's heading, which takes focus when the step opens, and its one-line hint. */
export function StepHeading({
  title,
  hint,
  id,
}: {
  title: string;
  hint?: ReactNode;
  id?: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Focus moves to the new step's heading, so a keyboard or screen reader user hears it;
    // the dialog's own opening focus handles the first step: while the dialog itself holds
    // focus (it opens loading, with no input yet), the heading leaves it there.
    const active = document.activeElement;
    const dialog = ref.current?.closest("[role=dialog]");
    if (
      active &&
      active !== document.body &&
      active !== dialog &&
      dialog?.contains(active)
    )
      ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="flex flex-col gap-0.5">
      <h3
        ref={ref}
        id={id}
        tabIndex={-1}
        className="text-subhead font-semibold outline-none"
      >
        {title}
      </h3>
      {hint ? <p className="text-meta text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

// ── Icons ──────────────────────────────────────────────────────────────────────────────

/** The icon of a Public section by its slot; a plain folder for any other folder. */
export function SectionIcon({
  slot,
  className = "size-4 shrink-0",
}: {
  slot?: FolderSlot;
  className?: string;
}) {
  switch (slot) {
    case "public-products":
      return <Package aria-hidden="true" className={className} />;
    case "public-projects":
      return <FolderKanban aria-hidden="true" className={className} />;
    case "public-templates":
      return <LayoutTemplate aria-hidden="true" className={className} />;
    case "public-examples":
      return <Lightbulb aria-hidden="true" className={className} />;
    default:
      return <Folder aria-hidden="true" className={className} />;
  }
}

/** The icon of a document kind. */
export function KindIcon({
  kind,
  className = "size-4 shrink-0 text-muted-foreground",
}: {
  kind: string;
  className?: string;
}) {
  switch (kind) {
    case "doc":
      return <FileText aria-hidden="true" className={className} />;
    case "image":
      return <ImageIcon aria-hidden="true" className={className} />;
    case "story":
    case "story-template":
      return <Presentation aria-hidden="true" className={className} />;
    case "product":
      return <Package aria-hidden="true" className={className} />;
    case "table":
      return <Table aria-hidden="true" className={className} />;
    case "workbook":
      return <NotebookTabs aria-hidden="true" className={className} />;
    case "project":
      return <FolderKanban aria-hidden="true" className={className} />;
    default:
      return <Workflow aria-hidden="true" className={className} />;
  }
}

// ── The side panel ─────────────────────────────────────────────────────────────────────

/** A co-owner the destination brings: the owner of the Public folder it goes into. */
export interface CoOwner {
  subjectId: string;
  name: string;
  folder: string;
}

/** The names from the area's root down to a folder, as the side panel shows them. */
export function Breadcrumb({ path }: { path: readonly string[] }) {
  return (
    <ol data-slot="publish-path" className="flex min-w-0 flex-col gap-0.5">
      {path.map((name, index) => {
        const last = index === path.length - 1;
        return (
          <li
            key={`${index}-${name}`}
            className={cn(
              "flex min-w-0 items-baseline gap-1.5",
              last ? "font-semibold text-foreground" : "text-muted-foreground",
            )}
            style={{ paddingInlineStart: `${Math.min(index, 4) * 0.5}rem` }}
          >
            {index > 0 ? (
              <span aria-hidden="true" className="shrink-0">
                ↳
              </span>
            ) : null}
            <span className="min-w-0 break-words [overflow-wrap:anywhere]">
              {name}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The panel beside the Where and Who steps: what is being published, where it goes and who
 * becomes a co-owner. On a phone only its name and destination show, in one line above the step.
 */
export function PublishSide({
  icon,
  name,
  meta,
  goesToLabel = S.goesTo,
  path,
  coOwner,
  again = false,
  who,
}: {
  icon: ReactNode;
  name: string;
  meta?: string | null;
  goesToLabel?: string;
  /** The destination's names from Public's root; null while none is chosen. */
  path: readonly string[] | null;
  coOwner?: CoOwner | null;
  /** A republication: the co-owner already is one. */
  again?: boolean;
  /** From the second step on: who can see it, in a few words. */
  who?: string | null;
}) {
  const destination = path && path.length > 0 ? path[path.length - 1]! : null;
  return (
    <>
      <aside
        data-slot="publish-side"
        aria-label={S.publishing}
        className="hidden min-h-0 min-w-0 flex-col gap-4 overflow-y-auto rounded-lg border border-border bg-muted/50 p-4 md:flex"
      >
        <section className="flex flex-col gap-2">
          <h4 className="text-meta font-semibold uppercase tracking-wide text-muted-foreground">
            {S.publishing}
          </h4>
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-background text-muted-foreground">
              {icon}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span
                data-slot="publish-side-name"
                title={name}
                className="line-clamp-4 break-words font-semibold [overflow-wrap:anywhere]"
              >
                {name}
              </span>
              {meta ? (
                <span className="text-meta text-muted-foreground">{meta}</span>
              ) : null}
            </div>
          </div>
        </section>
        <section className="flex flex-col gap-2">
          <h4 className="text-meta font-semibold uppercase tracking-wide text-muted-foreground">
            {goesToLabel}
          </h4>
          {path && path.length > 0 ? (
            <Breadcrumb path={path} />
          ) : (
            <p className="rounded-md border border-dashed border-border px-3 py-2 text-meta text-muted-foreground">
              {S.chooseFolder}
            </p>
          )}
          {coOwner ? (
            <p
              data-slot="publish-side-co-owner"
              className="flex min-w-0 items-start gap-2 text-meta text-muted-foreground"
            >
              {/* The button is 24 px; the margin takes the room back. */}
              <span className="-m-0.5 inline-flex shrink-0">
                <PersonButton
                  person={{
                    subjectId: coOwner.subjectId,
                    name: coOwner.name,
                  }}
                  size="xs"
                  place="other"
                  line={S.coOwnerCard(`“${coOwner.folder}”`, again)}
                />
              </span>
              <span className="min-w-0 break-words">
                {S.coOwner(coOwner.name, `“${coOwner.folder}”`, again)}
              </span>
            </p>
          ) : null}
        </section>
        {who ? (
          <section className="flex flex-col gap-1">
            <h4 className="text-meta font-semibold uppercase tracking-wide text-muted-foreground">
              {S.steps.who}
            </h4>
            <p data-slot="publish-side-who">{who}</p>
          </section>
        ) : null}
      </aside>
      <p
        data-slot="publish-side-compact"
        className="flex min-w-0 shrink-0 flex-col gap-0.5 rounded-md border border-border bg-muted/50 px-3 py-2 text-meta md:hidden"
      >
        <span className="truncate font-semibold" title={name}>
          {name}
        </span>
        <span className="truncate text-muted-foreground">
          {destination ? (
            <>
              {S.phoneGoesTo}{" "}
              <b className="font-semibold text-foreground">{destination}</b>
            </>
          ) : (
            S.phoneChoose
          )}
        </span>
      </p>
    </>
  );
}

// ── The Public folder chooser ──────────────────────────────────────────────────────────

/** At most this many search hits are listed. */
const MAX_HITS = 100;

const folded = (text: string) => text.toLocaleLowerCase().normalize("NFKC");

/** "a › … › y › z" for a hit's parents; the first and the last two are kept. */
function shortPath(names: readonly string[]): string {
  if (names.length === 0) return S.topLevel;
  if (names.length <= 3) return names.join(" › ");
  return [names[0], "…", ...names.slice(-2)].join(" › ");
}

/**
 * The Public folders a copy may go into, as a tree: the sections open, everything below
 * collapsed until opened, the chosen folder's path opened. Typing in the search lists the
 * folders whose name contains the text, shallowest first, each with its path.
 */
export function PublicFolderChooser({
  options,
  value,
  onChange,
  disabled = false,
  status = "ready",
  catalog = false,
}: {
  /** Depth-first, as `destinationOptions` lists them. */
  options: readonly DestinationOption[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  /** Whether the folders are still loading or failed to: said in place of the tree. */
  status?: "loading" | "failed" | "ready";
  /** The Catalog area's folders (a catalog entry) rather than Public's. */
  catalog?: boolean;
}) {
  const W = catalog ? S.catalog : S;
  const searchId = useId();
  const treeId = `${searchId}-tree`;
  const treeBox = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const text = query.trim();
  const filtering = text.length > 0;

  /** Each offered folder's parent among the offered ones, from the depth-first order. */
  const parents = useMemo(() => {
    const out = new Map<string, string | null>();
    const stack: string[] = [];
    for (const option of options) {
      stack.length = Math.min(stack.length, option.depth);
      out.set(option.folder.id, stack[stack.length - 1] ?? null);
      stack.push(option.folder.id);
    }
    return out;
  }, [options]);
  const byId = useMemo(
    () => new Map(options.map((option) => [option.folder.id, option])),
    [options],
  );
  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    for (
      let at = parents.get(id) ?? null, guard = 0;
      at && guard < 64;
      at = parents.get(at) ?? null, guard++
    )
      out.unshift(at);
    return out;
  };

  const roots = useMemo(
    () =>
      options.filter((option) => option.depth === 0).map((o) => o.folder.id),
    [options],
  );
  const [expanded, setExpanded] = useState<string[]>([]);
  // The sections start open, and the chosen folder's path opens whenever the choice changes
  // (the suggested folder arrives after the folders load).
  useEffect(() => {
    setExpanded((was) => {
      const next = new Set(was);
      for (const id of roots) next.add(id);
      if (value) for (const id of ancestors(value)) next.add(id);
      return next.size === was.length ? was : [...next];
    });
    // `ancestors` reads `parents`, which changes with `options` as `roots` does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, value, parents]);

  const label = (option: DestinationOption) => (
    <span
      title={option.folder.name}
      className={cn("truncate", option.depth === 0 && "font-semibold")}
    >
      {option.label}
    </span>
  );
  const tick = <Check aria-hidden="true" className="size-4 text-primary" />;
  const icon = (option: DestinationOption) => (
    <span
      className={
        option.depth === 0 ? "text-foreground" : "text-muted-foreground"
      }
    >
      <SectionIcon slot={option.folder.slot} />
    </span>
  );

  const nodes = useMemo((): TreeNode[] => {
    const out: TreeNode[] = [];
    const stack: TreeNode[] = [];
    for (const option of options) {
      const node: TreeNode = {
        id: option.folder.id,
        label: label(option),
        icon: icon(option),
        accessory: option.folder.id === value ? tick : undefined,
        children: [],
      };
      stack.length = Math.min(stack.length, option.depth);
      const parent = stack[stack.length - 1];
      if (option.depth === 0 || !parent) out.push(node);
      else parent.children!.push(node);
      stack.push(node);
    }
    // A folder with no subfolders shows no chevron; subfolders read A to Z (the sections
    // keep their fixed order), so hundreds of them stay findable by eye.
    const name = (node: TreeNode) => byId.get(node.id)?.folder.name ?? "";
    const prune = (list: TreeNode[]) => {
      for (const node of list)
        if (node.children!.length === 0) delete node.children;
        else {
          node.children!.sort((a, b) =>
            name(a).localeCompare(name(b), undefined, { numeric: true }),
          );
          prune(node.children!);
        }
    };
    prune(out);
    return out;
    // `label`, `icon` and `tick` are pure functions of their arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, value, byId]);

  const matches = useMemo(() => {
    if (!filtering) return [];
    const needle = folded(text);
    return options
      .filter((option) => folded(option.folder.name).includes(needle))
      .sort(
        (a, b) =>
          a.depth - b.depth || a.folder.name.localeCompare(b.folder.name),
      );
  }, [options, filtering, text]);
  const hits = useMemo(
    (): TreeNode[] =>
      matches.slice(0, MAX_HITS).map((option) => {
        const path = shortPath(
          ancestors(option.folder.id).map(
            (id) => byId.get(id)?.folder.name ?? "",
          ),
        );
        return {
          id: option.folder.id,
          label: (
            <span className="flex min-w-0 flex-col" title={option.folder.name}>
              <span className="truncate">
                <MatchHighlight text={option.folder.name} query={text} />
              </span>
              <span className="truncate text-meta font-normal text-muted-foreground">
                {path}
              </span>
            </span>
          ),
          icon: icon(option),
          accessory: option.folder.id === value ? tick : undefined,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matches, value, text, byId, parents],
  );

  if (status !== "ready" || options.length === 0)
    return (
      <p className="text-muted-foreground">
        {status === "loading"
          ? W.loading
          : status === "failed"
            ? W.failed
            : W.none}
      </p>
    );

  const count = filtering
    ? matches.length > MAX_HITS
      ? S.capped(matches.length)
      : matches.length > 0
        ? S.hits(matches.length)
        : W.noHit(text)
    : "";
  return (
    <div
      data-slot="publish-folder-chooser"
      className="flex min-h-[14rem] flex-1 flex-col gap-2"
    >
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={searchId}
          type="search"
          aria-label={W.searchLabel}
          aria-controls={treeId}
          aria-describedby={`${searchId}-count`}
          placeholder={W.search(options.length)}
          value={query}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          data-slot="publish-folder-search"
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            // Down from the search moves into the tree, onto the chosen folder if shown.
            if (event.key !== "ArrowDown") return;
            const row =
              treeBox.current?.querySelector<HTMLElement>(
                '[role="treeitem"][aria-selected="true"]',
              ) ??
              treeBox.current?.querySelector<HTMLElement>('[role="treeitem"]');
            if (!row) return;
            event.preventDefault();
            row.focus();
          }}
          className="ps-9 pe-9 [&::-webkit-search-cancel-button]:hidden"
        />
        {query ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={S.clear}
            className="absolute end-1 top-1/2 size-7 -translate-y-1/2"
            onClick={() => setQuery("")}
          >
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        ) : null}
      </div>
      <p
        id={`${searchId}-count`}
        role="status"
        className={cn("text-meta text-muted-foreground", !count && "sr-only")}
      >
        {count}
      </p>
      <div
        ref={treeBox}
        className="relative min-h-0 flex-1 rounded-md border border-border"
      >
        {filtering && matches.length === 0 ? null : (
          <Tree
            // A search is a flat list of hits; clearing it restores the tree as it was.
            key={filtering ? "hits" : "tree"}
            id={treeId}
            aria-label={W.tree}
            nodes={filtering ? hits : nodes}
            selectionMode="single"
            expandOn="chevron"
            selectedIds={value ? [value] : []}
            {...(filtering
              ? {}
              : { expandedIds: expanded, onExpandedChange: setExpanded })}
            scrollToId={value || undefined}
            onSelectionChange={(ids) => {
              const next = ids[0];
              if (next !== undefined && !disabled) onChange(next);
            }}
            className="absolute inset-0 overflow-auto p-1"
          />
        )}
      </div>
    </div>
  );
}

// ── The Review step ────────────────────────────────────────────────────────────────────

/** One fact of the Review step, with a way back to the step that decides it. */
export function FactCard({
  label,
  children,
  onChange,
  slot,
}: {
  label: string;
  children: ReactNode;
  /** Goes back to the step that decides this fact; none when nothing can change it. */
  onChange?: () => void;
  slot?: string;
}) {
  return (
    <section
      data-slot={slot}
      className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-meta font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </h4>
        {onChange ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0"
            aria-label={S.changeNamed(label.toLocaleLowerCase())}
            onClick={onChange}
          >
            {S.change}
          </Button>
        ) : null}
      </div>
      <div className="min-w-0 break-words [overflow-wrap:anywhere]">
        {children}
      </div>
    </section>
  );
}

export type ItemTag = keyof typeof S.tags;

export interface PublishItem {
  key: string;
  name: string;
  icon: ReactNode;
  tag: ItemTag;
  /** A second line: where a gone document stays, why a blocked one is blocked. */
  detail?: string;
  /** Which part of the check it comes from (`data-preview-group`), for tests and the walk. */
  group?: string;
}

/** What gets published, one row per folder or document, in a list that scrolls on its own. */
export function PublishItems({
  items,
  label,
}: {
  items: readonly PublishItem[];
  label: string;
}) {
  if (items.length === 0) return null;
  return (
    <ul
      aria-label={label}
      data-slot="publish-items"
      className="flex max-h-[16.25rem] flex-col overflow-y-auto rounded-md border border-border"
    >
      {items.map((item) => (
        <li
          key={item.key}
          data-tag={item.tag}
          data-preview-group={item.group}
          className="flex min-w-0 items-center gap-2.5 px-3 py-1.5 [&+li]:border-t [&+li]:border-border"
        >
          {item.icon}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate" title={item.name}>
              {item.name}
            </span>
            {item.detail ? (
              <span className="truncate text-meta text-muted-foreground">
                {item.detail}
              </span>
            ) : null}
          </span>
          <span
            className={cn(
              "shrink-0 rounded px-1.5 text-meta",
              item.tag === "new"
                ? "bg-primary/10 font-semibold text-primary-text"
                : item.tag === "changed"
                  ? "border border-border bg-background"
                  : item.tag === "blocked"
                    ? "bg-destructive/10 font-semibold text-destructive-text"
                    : "bg-muted text-muted-foreground",
            )}
          >
            {S.tags[item.tag]}
          </span>
        </li>
      ))}
    </ul>
  );
}
