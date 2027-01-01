import { createPortal } from "react-dom";
import { useShellToolbar } from "../shell/shell-toolbar";
/**
 * DG-322: the parts every Design surface shares: the state a surface is shown in (concept §6:
 * empty, loading, error, restricted, conflict, read-only), who is looking (a design owner or a
 * reader), the people line, the restricted notice and the error panel.
 */
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Label,
  Skeleton,
  StatePanel,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from "@elabs-ai/components-ui";
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  CircleCheck,
  CircleDashed,
  Info,
  Lock,
  PanelLeft,
  Redo2,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { PersonButton, type PersonPlace } from "../managed/person-card";
import { readMotion } from "../motion";
import { WithTooltip } from "../shell/with-tooltip";
import type { DesignPage } from "../routes/use-hash";
import type { Person } from "./design-fixtures";
import { useDesignData } from "./design-data";
import {
  contrastLabel,
  contrastVerdict,
  emptyHistory,
  recordStep,
  redoStep,
  sealHistory,
  undoKey,
  undoStep,
  type ContrastKind,
  type UnmeasuredReason,
  type Reveal,
  type UndoHistory,
} from "./design-model";

export const DESIGN_STATES = [
  "filled",
  "empty",
  "loading",
  "error",
  "restricted",
  "conflict",
  "readonly",
  "part-error",
] as const;
export type DesignState = (typeof DESIGN_STATES)[number];

export const STATE_LABELS: Record<DesignState, string> = {
  filled: "Filled",
  empty: "Empty",
  loading: "Loading",
  error: "Error",
  restricted: "Reader (restricted)",
  conflict: "Conflict",
  readonly: "Published version (read-only)",
  "part-error": "One part failed (send, list)",
};

export type DesignRoute =
  | { surface: "overview" }
  | { surface: "themes" }
  | { surface: "theme"; name: string }
  | { surface: "artwork" }
  | { surface: "theme-artwork"; name: string }
  | { surface: "stories" }
  | { surface: "story"; name: string }
  | { surface: "documents" }
  | { surface: "document"; name: string }
  | { surface: "picker" }
  /** DG-603: a design system's overview, or one of its pages (`#m/design/<system>[/<page>]`). */
  | { surface: "system"; id: string; page?: DesignPage; member?: string };

export interface DesignView {
  state: DesignState;
  navigate: (route: DesignRoute) => void;
  /** Opens the section list (a sheet on a phone) or shows and hides the rail. */
  openSections?: () => void;
  /** Whether the section rail is showing (desktop); a phone's sheet leaves it undefined. */
  sectionsOpen?: boolean;
  /** Narrow screen: editors show their content, not their editing controls. */
  phone: boolean;
  /** The design owner's controls are present (never merely disabled, §6). */
  canEdit: boolean;
  retry: () => void;
  /**
   * DG-327: the editor sits on a design draft's document page, whose top bar is its bar (the
   * name, the save state, Suggest changes and the Form/Source switch): `DesignBar` draws nothing.
   */
  embedded?: boolean;
  /** The hosted page uses Atlas navigation and the global breadcrumb toolbar. */
  shellNavigation?: boolean;
}

const ViewContext = createContext<DesignView>({
  state: "filled",
  navigate: () => {},
  phone: false,
  canEdit: true,
  retry: () => {},
});

export const DesignViewProvider = ViewContext.Provider;

export function useDesignView(): DesignView {
  return useContext(ViewContext);
}

/** One step of a surface's trail. `pending`: the name is not read yet; a placeholder holds its place. */
export interface DesignCrumb {
  label: string;
  route?: DesignRoute;
  pending?: boolean;
}

/**
 * The 48 px bar every Design surface opens with (the studio's toolbar anatomy): where you are on
 * the left, what the surface is in, and the outcome-named actions on the right. Every control
 * is its own tab stop (ViewToolbar's rule), since the bar holds links. The toggle, trail and
 * status are one group that never wraps: its fixed basis, not the name's length, decides whether
 * the actions share its row, so a long name truncates and the bar keeps its height.
 */
export function DesignBar({
  trail,
  status,
  actions,
}: {
  trail: DesignCrumb[];
  status?: ReactNode;
  actions?: ReactNode;
}) {
  const {
    navigate,
    openSections,
    sectionsOpen,
    phone,
    embedded,
    shellNavigation,
  } = useDesignView();
  const toolbar = useShellToolbar();
  const current = trail[trail.length - 1];
  if (embedded) return null;
  const location = (
    <>
      {openSections ? (
        <IconButton
          label="Design sections"
          icon={<PanelLeft />}
          variant="ghost"
          size="icon-sm"
          aria-expanded={sectionsOpen}
          data-sections-toggle=""
          onClick={openSections}
        />
      ) : null}
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="flex-nowrap">
          {(phone ? trail.slice(-1) : trail).map((crumb, index, all) => (
            <Fragment key={`${crumb.label}-${index}`}>
              <BreadcrumbItem
                className={index === all.length - 1 ? "min-w-0" : "shrink-0"}
              >
                {crumb.pending ? (
                  <BreadcrumbPage className="flex items-center">
                    <span className="sr-only">{crumb.label}</span>
                    <Skeleton
                      aria-hidden="true"
                      className="h-4 w-32 max-w-full"
                      data-crumb-skeleton=""
                    />
                  </BreadcrumbPage>
                ) : index === all.length - 1 || !crumb.route ? (
                  <BreadcrumbPage className="truncate">
                    {crumb.label}
                  </BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <button
                      type="button"
                      className="focus-ring rounded-sm"
                      onClick={() => crumb.route && navigate(crumb.route)}
                    >
                      {crumb.label}
                    </button>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              {index < all.length - 1 ? <BreadcrumbSeparator /> : null}
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
      {status ? (
        <div
          className="flex shrink-0 items-center gap-2"
          aria-label={`${current?.label ?? ""} status`}
        >
          {status}
        </div>
      ) : null}
    </>
  );
  const controls = actions ? (
    <div className="ms-auto flex flex-wrap items-center gap-2">{actions}</div>
  ) : null;
  if (shellNavigation && toolbar)
    return (
      <>
        {toolbar.location ? createPortal(location, toolbar.location) : null}
        {toolbar.actions ? createPortal(controls, toolbar.actions) : null}
      </>
    );
  return (
    <header
      data-design-bar=""
      className="flex min-h-12 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-1.5"
    >
      <div className="flex min-w-0 flex-[1_1_24rem] items-center gap-3">
        {location}
      </div>
      {controls}
    </header>
  );
}

export function PersonLine({
  person,
  detail,
  className,
  place,
  line,
}: {
  person: Person;
  detail?: ReactNode;
  className?: string;
  /** Where the face is shown, and the card's line (DG-665). */
  place: PersonPlace;
  line: string;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <PersonButton
        person={{ subjectId: person.id, name: person.name }}
        place={place}
        line={line}
      />
      <span className="truncate text-body text-foreground">{person.name}</span>
      {detail ? (
        <span className="truncate text-caption text-muted-foreground">
          {detail}
        </span>
      ) : null}
    </span>
  );
}

/** A person named inside a sentence (an alert title): their avatar, then their name. */
export function PersonName({
  person,
  line,
}: {
  person: Person;
  /** The card's line: what the sentence says of them (DG-665). */
  line: string;
}) {
  return (
    <span
      className="inline-flex items-center gap-1.5 align-middle"
      data-person-name=""
    >
      <span className="-m-0.5 inline-flex shrink-0">
        <PersonButton
          person={{ subjectId: person.id, name: person.name }}
          size="xs"
          place="other"
          line={line}
        />
      </span>
      {person.name}
    </span>
  );
}

/** DG-665: the card's line on a design owner: the word, and what they own. */
export const designOwnerLine = (scope: string): string => `Owner · ${scope}`;

/** §6 restricted: who can change it, and the one thing a reader can do. */
export function RestrictedNotice({ onPropose }: { onPropose?: () => void }) {
  const { owners: DESIGN_OWNERS } = useDesignData();
  return (
    <Alert data-design-notice="restricted">
      <Lock aria-hidden="true" />
      <AlertTitle>Only design owners can change this</AlertTitle>
      <AlertDescription>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {DESIGN_OWNERS.map(({ person, scope }) => (
            <PersonLine
              key={person.id}
              person={person}
              detail={scope}
              place="owner"
              line={designOwnerLine(scope)}
            />
          ))}
          {onPropose ? (
            <Button size="sm" variant="outline" onClick={onPropose}>
              Suggest a change
            </Button>
          ) : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}

/**
 * §6 error, by scope: the screen's own data failed. A card inset in the page's padded column,
 * never an edge-to-edge wash under the bar (what failed, what to do, Retry).
 */
export function DesignError({ what }: { what: string }) {
  const { retry } = useDesignView();
  return (
    <div className="flex w-full justify-center p-4 md:p-6" data-design-error="">
      <StatePanel
        kind="error"
        className="w-full max-w-xl"
        title={`${what} did not load`}
        description="Atlas could not reach the design store. Nothing you changed is lost. Try again in a moment."
        actions={<Button onClick={retry}>Retry</Button>}
      />
    </div>
  );
}

/**
 * §6 error, by scope: one part failed (sending a draft, a list on the page). An inline alert
 * above the content, so the draft and the rest of the screen stay in view.
 */
export function PartError({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry?: () => void;
}) {
  return (
    <Alert variant="destructive" data-part-error="">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{description}</p>
        {onRetry ? (
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={onRetry}
          >
            Try again
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/**
 * DG-327: the last value that was not `null`. A design draft's text is read as it is typed, and
 * a half-typed text reads as nothing: the editor keeps drawing what it read last.
 */
export function useLastGood<T>(value: T | null): T | null {
  const [kept, setKept] = useState<T | null>(value);
  if (value !== null && value !== kept) setKept(value);
  return value ?? kept;
}

/**
 * Focus goes back where it came from when a dialog closes (§6 keyboard). The dialogs open from
 * state, not a `DialogTrigger`, so Radix has no trigger to return to; when the opener is gone
 * (the button a sent draft removes), focus lands on the surface's main region.
 */
export function useReturnFocus() {
  const origin = useRef<HTMLElement | null>(null);
  const remember = useCallback(() => {
    origin.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }, []);
  const onCloseAutoFocus = useCallback((event: Event) => {
    event.preventDefault();
    const target = origin.current;
    origin.current = null;
    if (target?.isConnected) target.focus();
    else
      document
        // The area's content column (a `<main>` before DG-328).
        .querySelector<HTMLElement>(
          '[data-design-area] > div > div[tabindex="-1"]',
        )
        ?.focus({ preventScroll: true });
  }, []);
  return { remember, onCloseAutoFocus };
}

/** The one Propose dialog of every editor: what changed, a note, who reviews, the outcome. */
export function ProposeDialog({
  open,
  onOpenChange,
  version,
  changes,
  placeholder,
  onSend,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  version: string;
  changes: ReactNode;
  placeholder: string;
  onSend: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { owners: DESIGN_OWNERS } = useDesignData();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} data-dialog="propose">
        <DialogHeader>
          <DialogTitle>Propose version {version}</DialogTitle>
          <DialogDescription>
            Design owners review it. Content that follows the latest version
            changes only once it is published.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
            {changes}
          </ul>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="propose-note">What changed and why</Label>
            <Textarea id="propose-note" rows={3} placeholder={placeholder} />
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-caption text-muted-foreground">Reviewers</p>
            <div className="flex flex-wrap gap-4">
              {DESIGN_OWNERS.map((owner) => (
                <PersonLine
                  key={owner.person.id}
                  person={owner.person}
                  place="owner"
                  line={designOwnerLine(owner.scope)}
                />
              ))}
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Keep editing
          </Button>
          <Button onClick={onSend}>Send version {version} for review</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The one Suggest dialog of every editor: a reader's note to the design owners. */
export function SuggestDialog({
  open,
  onOpenChange,
  subject,
  noun,
  placeholder,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The entry by name ("Corporate"). */
  subject: string;
  /** What kind of entry it is ("theme"). */
  noun: string;
  placeholder: string;
  onCloseAutoFocus: (event: Event) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} data-dialog="suggest">
        <DialogHeader>
          <DialogTitle>Suggest a change to {subject}</DialogTitle>
          <DialogDescription>
            The design owners get your note and decide whether to change the{" "}
            {noun}.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-1.5">
          <Label htmlFor="suggest-note">What should change</Label>
          <Textarea id="suggest-note" rows={4} placeholder={placeholder} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => onOpenChange(false)}>
            Send to design owners
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A primary that cannot act yet says why (§6: no disabled button without a reason). */
export function BlockedAction({
  reason,
  children,
}: {
  reason: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="focus-ring inline-flex rounded-sm"
          aria-label={reason}
          data-blocked-action=""
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The notice above a published version. As a `placeholder` it is the block a loading screen draws
 * where the notice will land: the same words, unseen, so it is the notice's height at every width.
 * It is the screen's first block (`data-skeleton-first`) unless `first` is off: a column that holds
 * the notice is then the first block itself.
 */
export function ReadOnlyNotice({
  version,
  placeholder = false,
  first = true,
  children,
}: {
  version: string;
  placeholder?: boolean;
  first?: boolean;
  children: ReactNode;
}) {
  const notice = (
    <Alert data-design-notice={placeholder ? undefined : "readonly"}>
      <Info aria-hidden="true" />
      <AlertTitle>You are looking at version {version}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
  return placeholder ? (
    <Skeleton
      data-skeleton-notice=""
      data-skeleton-first={first ? "" : undefined}
    >
      <div className="invisible" aria-hidden="true">
        {notice}
      </div>
    </Skeleton>
  ) : (
    notice
  );
}

/** A line of text a loading screen holds a place for: the same words, unseen, on a block. */
export function TextSkeleton({
  className,
  children,
  ...rest
}: ComponentProps<"p">) {
  return (
    <Skeleton className="w-fit max-w-full" {...rest}>
      <p className={cn("invisible", className)} aria-hidden="true">
        {children}
      </p>
    </Skeleton>
  );
}

/** A tab's name as a loading row holds it: the same word, unseen, on a label-sized block. */
export function TabLabelSkeleton({ children }: { children: ReactNode }) {
  return (
    <Skeleton
      className="h-5 w-fit max-w-full overflow-hidden"
      data-skeleton-tab-label=""
    >
      <span className="invisible block truncate text-body" aria-hidden="true">
        {children}
      </span>
    </Skeleton>
  );
}

/** The phone's sentence where the editing controls would be (§6: read-only on a phone). */
export function PhoneReadOnlyNote({ children }: { children: ReactNode }) {
  return (
    <p className="text-caption text-muted-foreground" data-phone-note="">
      {children}
    </p>
  );
}

/** Why a chip says "Not measured": its title, and a line of its own on an open row. */
export const UNMEASURED_REASONS: Record<UnmeasuredReason, string> = {
  token:
    "A colour in this pair follows the app’s theme, so the pair has no single ratio.",
  translucent:
    "This surface is see-through, so its ratio depends on what lies under it.",
  unread: "Atlas could not read this colour, so it has no ratio.",
};

/** A contrast verdict in words, an icon and the ratio; never colour alone (§6). */
export function ContrastChip({
  ink,
  surface,
  kind,
  scheme,
  schemeShown = false,
}: {
  ink: string;
  surface: string;
  kind: ContrastKind;
  /** Which scheme the ratio is for; said to a screen reader, and shown when `schemeShown`. */
  scheme?: string;
  /** DG-327 (critic round 2): two chips side by side name their scheme in words. */
  schemeShown?: boolean;
}) {
  const verdict = contrastVerdict(ink, surface, kind);
  const tone = !verdict.measurable
    ? "unknown"
    : verdict.passes
      ? "pass"
      : "fail";
  return (
    <Badge
      variant={tone === "fail" ? "warning" : "outline"}
      className="gap-1 font-normal tabular-nums"
      data-contrast={tone}
      title={
        verdict.measurable
          ? `Needs ${verdict.threshold}:1 on its surface`
          : UNMEASURED_REASONS[verdict.reason]
      }
    >
      {tone === "pass" ? (
        <CircleCheck aria-hidden="true" className="size-3" />
      ) : tone === "fail" ? (
        <TriangleAlert aria-hidden="true" className="size-3" />
      ) : (
        <CircleDashed aria-hidden="true" className="size-3" />
      )}
      {scheme && schemeShown ? (
        <span className="font-medium" data-contrast-scheme="">
          {scheme}
          <span className="sr-only">:</span>
        </span>
      ) : scheme ? (
        <span className="sr-only">{scheme}: </span>
      ) : null}
      {contrastLabel(verdict, kind)}
    </Badge>
  );
}

/** A colour as data: a hairline-edged square (the value itself is the content). */
export function Swatch({
  value,
  label,
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  // DG-327 (critic round 6): the frame is the strong rule (at least 3:1), so a swatch the
  // colour of its row still shows that a colour is there.
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "inline-block size-5 shrink-0 rounded-sm border border-border-strong",
        className,
      )}
      style={{ background: value }}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Undo and Redo (concept §6: every action is one undo step).

/**
 * How long a run of grouped steps (arrow nudges on one part, keystrokes in one hex field) may
 * pause and still be one step: the motion tokens' slower rung (600 ms). It reads the ungated
 * value (`readMotion`), not `motionMs`, because `motionMs` is 0 under reduced motion, which
 * would turn every nudge into its own step; grouping is about the person's rhythm, not motion.
 */
export function undoPause(): number {
  return readMotion().camera;
}

export interface UndoControls {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  /**
   * Records one step from what the editor shows now (call it before changing anything), or
   * from `before` when the step began earlier (a drag). A `group` merges a quick run into one
   * step; `seal` ends the run.
   */
  record: (group?: string | null, before?: unknown) => void;
  seal: () => void;
  /** Forgets every step (the text changed under the editor: an undo would overwrite it). */
  clear: () => void;
}

/** True when a key press belongs to a field with its own undo (text, select, the source pane). */
export function ownsUndo(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], .monaco-editor, [role="dialog"], [role="alertdialog"]',
    ),
  );
}

/**
 * One editor's history. `snapshot` says what the editor looks like now (the draft and what is
 * selected); `restore` puts a snapshot back, selection included. While `enabled`, Mod+Z undoes
 * and Mod+Shift+Z or Ctrl+Y redoes anywhere on the page, except inside a text field, select
 * or the source pane, which keep their own undo, and inside a dialog.
 */
export function useUndoHistory<T>({
  snapshot,
  restore,
  reveal,
  enabled,
  capture = false,
}: {
  snapshot: () => T;
  restore: (state: T) => void;
  /** Gives redo entries the view of the step they undo (see `Reveal`). */
  reveal?: Reveal<T>;
  enabled: boolean;
  /**
   * Takes the keys before the page's own handlers (a design draft's page, whose app-wide
   * diagram undo would otherwise take Mod+Z first).
   */
  capture?: boolean;
}): UndoControls {
  const history = useRef<UndoHistory<T>>(emptyHistory<T>());
  const [, rendered] = useReducer((count: number) => count + 1, 0);
  const latest = useRef({ snapshot, restore, reveal });
  latest.current = { snapshot, restore, reveal };
  const set = useCallback((next: UndoHistory<T>) => {
    history.current = next;
    rendered();
  }, []);
  const record = useCallback(
    (group: string | null = null, before?: unknown) =>
      set(
        recordStep(
          history.current,
          before === undefined ? latest.current.snapshot() : (before as T),
          { group, now: performance.now(), pause: undoPause() },
        ),
      ),
    [set],
  );
  const seal = useCallback(() => {
    if (history.current.open !== null) set(sealHistory(history.current));
  }, [set]);
  const clear = useCallback(() => {
    const { past, future } = history.current;
    if (past.length || future.length) set(emptyHistory<T>());
  }, [set]);
  const undo = useCallback(() => {
    const step = undoStep(
      history.current,
      latest.current.snapshot(),
      latest.current.reveal,
    );
    if (!step) return;
    set(step.history);
    latest.current.restore(step.state);
  }, [set]);
  const redo = useCallback(() => {
    const step = redoStep(
      history.current,
      latest.current.snapshot(),
      latest.current.reveal,
    );
    if (!step) return;
    set(step.history);
    latest.current.restore(step.state);
  }, [set]);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || ownsUndo(event.target)) return;
      const command = undoKey(event);
      if (!command) return;
      event.preventDefault();
      if (command === "undo") undo();
      else redo();
    };
    window.addEventListener("keydown", onKey, capture);
    return () => window.removeEventListener("keydown", onKey, capture);
  }, [enabled, undo, redo, capture]);
  return {
    canUndo: history.current.past.length > 0,
    canRedo: history.current.future.length > 0,
    undo,
    redo,
    record,
    seal,
    clear,
  };
}

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || "");

/** The shell keymap's spelling (`shortcutText`): ⌘⇧Z on macOS, Ctrl+Shift+Z elsewhere. */
function shortcut(keys: readonly string[]): string {
  const glyph: Record<string, string> = IS_MAC
    ? { Mod: "⌘", Shift: "⇧" }
    : { Mod: "Ctrl", Shift: "Shift" };
  return keys.map((key) => glyph[key] ?? key).join(IS_MAC ? "" : "+");
}

/**
 * Undo and Redo for the bar's actions: the story studio's icon buttons (ghost, icon-sm), named
 * by their tooltip with the shortcut, disabled when there is nothing to take back or bring back.
 */
export function UndoRedoButtons({ controls }: { controls: UndoControls }) {
  return (
    <span className="flex items-center gap-0.5" data-undo-redo="">
      <WithTooltip label="Undo" shortcut={shortcut(["Mod", "Z"])}>
        <Button
          size="icon-sm"
          variant="ghost"
          data-undo=""
          aria-keyshortcuts="Meta+Z Control+Z"
          disabled={!controls.canUndo}
          onClick={controls.undo}
        >
          <Undo2 aria-hidden="true" />
        </Button>
      </WithTooltip>
      <WithTooltip
        label="Redo"
        shortcut={shortcut(IS_MAC ? ["Mod", "Shift", "Z"] : ["Mod", "Y"])}
      >
        <Button
          size="icon-sm"
          variant="ghost"
          data-redo=""
          aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
          disabled={!controls.canRedo}
          onClick={controls.redo}
        >
          <Redo2 aria-hidden="true" />
        </Button>
      </WithTooltip>
    </span>
  );
}
