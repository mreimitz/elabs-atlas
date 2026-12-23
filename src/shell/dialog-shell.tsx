/**
 * DG-188 — one dialog shell for Atlas's dialogs. It wraps brand-ui's `DialogContent` (never a
 * copy of it) and fixes the four things that differed from dialog to dialog:
 *
 * - Size: one of `sm`, `md`, `lg` or `xl` (`dialog-sizes.ts`), a fixed width that is never wider
 *   than the viewport less a 1rem gutter each side. The open dialog carries `data-dialog-size`
 *   so the hosted proof can measure it against `dialogWidthFor`.
 * - Footer: the shell draws it. Read-only dialogs get a single Close; every other dialog gets
 *   its secondary action (Cancel unless named) then its primary action, on the right, and in
 *   that order on a phone too (stacked, secondary on top). The destructive variant draws the
 *   primary action red.
 *   Optional `actions` (extra buttons that never close) sit between them, and optional
 *   `footerStart` (a hint or status line) sits at the start of the row. Close, the secondary
 *   action and the extra actions are brand-ui's gray plate (`secondary`), never an outline
 *   (the controls rule, DG-614).
 * - Focus on open (`focusOnOpen`): the first input (for a radio, its group's checked radio),
 *   else the dialog itself; never Cancel or any other footer button, so a red button is never
 *   one Enter away.
 * - Body: the children sit in brand-ui's scrolling `DialogBody` between a fixed header and
 *   footer. The body is a tab stop only when a keyboard user needs it to scroll: it overflows
 *   and holds nothing focusable of its own that is drawn (`bodyNeedsTabStop`, owner decision
 *   2026-10-24). Then it is a region named by the title and shows brand-ui's thin inset ring
 *   when focused; otherwise it is out of the Tab order, has no role and draws no ring. Focused
 *   controls inside always draw theirs.
 *
 * Escape is left to the dialog (DG-186): the shell adds no key handling, so the topmost layer
 * closes and nothing beneath it. A destructive confirm, like brand-ui's alert dialog it
 * replaces, ignores clicks outside it.
 */
import {
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useState,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Button,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@elabs-ai/components-ui";
import {
  CREATE_DIALOG_CLASS,
  DIALOG_SIZE_CLASS,
  SEARCH_DIALOG_CLASS,
  type DialogSize,
} from "./dialog-sizes";
import { drawn } from "./drawn";

/**
 * What counts as an input for the opening focus: a field a person types in or chooses with, in
 * document order. Footer buttons never match (they are excluded by position too), and neither
 * does a plain button, a link or the scrolling body. A code editor's own textbox (anything
 * inside `.monaco-editor`) is skipped too (`usable`): focusing it would drop a keyboard user
 * into the editor, where Tab types a tab.
 */
export const FIRST_INPUT_SELECTOR = [
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"])',
  "textarea",
  "select",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="combobox"]',
  '[role="spinbutton"]',
  '[role="slider"]',
  '[role="checkbox"]:not([tabindex="-1"])',
  '[role="switch"]:not([tabindex="-1"])',
  '[role="radio"]:not([tabindex="-1"])',
  '[role="radiogroup"]:not([tabindex="-1"])',
].join(", ");

/** The slot of the shell's footer: nothing inside it is a focus target on open. */
const FOOTER_SLOT = '[data-slot="dialog-footer"]';

/** A code editor: its textbox is never the first input. */
const CODE_EDITOR = ".monaco-editor";

function usable(element: HTMLElement): boolean {
  if (element.closest(FOOTER_SLOT)) return false;
  if (element.closest(CODE_EDITOR)) return false;
  if (element.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  if ((element as HTMLInputElement).disabled) return false;
  if (element.getAttribute("aria-disabled") === "true") return false;
  return true;
}

/**
 * A radio stands for its whole group, and Tab enters a group at its checked radio: so does the
 * opening focus. A native radio's group is its `name` (within the same form); an ARIA radio's
 * is its `radiogroup`. Without a usable checked radio the candidate itself is the target. A
 * roving radiogroup (brand-ui's RadioGroup) with none checked takes every radio out of the Tab
 * order and is the stop itself: it is entered at its first usable radio, or not at all (`null`).
 */
function groupTarget(
  candidate: HTMLElement,
  content: HTMLElement,
): HTMLElement | null {
  let checked: HTMLElement | undefined;
  if (candidate.getAttribute("role") === "radiogroup") {
    const radios = [
      ...candidate.querySelectorAll<HTMLElement>('[role="radio"]'),
    ].filter(usable);
    return (
      radios.find((radio) => radio.getAttribute("aria-checked") === "true") ??
      radios[0] ??
      null
    );
  }
  if (candidate instanceof HTMLInputElement && candidate.type === "radio") {
    if (!candidate.name || candidate.checked) return candidate;
    checked = [
      ...content.querySelectorAll<HTMLInputElement>(
        'input[type="radio"]:checked',
      ),
    ].find(
      (radio) => radio.name === candidate.name && radio.form === candidate.form,
    );
  } else if (candidate.getAttribute("role") === "radio") {
    if (candidate.getAttribute("aria-checked") === "true") return candidate;
    checked =
      candidate
        .closest('[role="radiogroup"]')
        ?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
      undefined;
  }
  return checked && usable(checked) ? checked : candidate;
}

/**
 * The focus rule (DG-188): focuses the first usable input in `content` (for a radio, the
 * checked radio of its group); when there is none, or none takes focus (a field the browser
 * cannot focus, such as a hidden file input), focuses `content` itself. Never a footer button,
 * so never Cancel. Returns the element focused.
 */
export function focusOnOpen(content: HTMLElement): HTMLElement {
  const active = () => content.ownerDocument.activeElement;
  for (const found of content.querySelectorAll<HTMLElement>(
    FIRST_INPUT_SELECTOR,
  )) {
    if (!usable(found)) continue;
    const target = groupTarget(found, content);
    if (target === null) continue;
    if (target !== found) {
      target.focus({ preventScroll: true });
      if (active() === target) return target;
      if (found.getAttribute("role") === "radiogroup") continue;
    }
    found.focus({ preventScroll: true });
    if (active() === found) return found;
  }
  if (!content.hasAttribute("tabindex")) content.tabIndex = -1;
  content.focus({ preventScroll: true });
  return content;
}

/** Anything a keyboard user can Tab to inside the body. */
const TABBABLE = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "iframe",
  "audio[controls]",
  "video[controls]",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  "[tabindex]",
].join(", ");

/** A `tabindex` below zero takes an element out of the Tab order, whatever the element is. */
function outOfTabOrder(element: HTMLElement): boolean {
  const tabindex = element.getAttribute("tabindex");
  return tabindex !== null && Number.parseInt(tabindex, 10) < 0;
}

/**
 * A form control inside `fieldset[disabled]` is disabled, except inside that fieldset's first
 * `legend`. The control's own `disabled` attribute is already excluded by `TABBABLE`.
 */
function inDisabledFieldset(element: HTMLElement): boolean {
  if (!element.matches("button, input, select, textarea")) return false;
  for (
    let fieldset = element.closest("fieldset[disabled]");
    fieldset;
    fieldset = fieldset.parentElement?.closest("fieldset[disabled]") ?? null
  ) {
    const legend = fieldset.querySelector(":scope > legend");
    if (!legend?.contains(element)) return true;
  }
  return false;
}

/**
 * Whether `element` is drawn, so a keyboard user can actually reach it. A control under
 * `display: none` (a Tailwind `hidden` or `sm:hidden` wrapper, a collapsed section) or with
 * `visibility: hidden` is skipped by Tab. `drawn` answers, with or without `checkVisibility`.
 */
export function rendered(element: HTMLElement, body: HTMLElement): boolean {
  return drawn(element, { within: body });
}

/**
 * Whether the scrolling body must be a tab stop itself: it overflows (a keyboard user has to
 * focus something to scroll it) and holds nothing focusable that would scroll it instead.
 * Controls that are not drawn (`rendered`), sit in a `hidden` or `inert` subtree or a disabled
 * fieldset, or have a negative `tabindex` do not count.
 */
export function bodyNeedsTabStop(body: HTMLElement): boolean {
  if (body.scrollHeight <= body.clientHeight) return false;
  for (const candidate of body.querySelectorAll<HTMLElement>(TABBABLE)) {
    if (outOfTabOrder(candidate)) continue;
    if (inDisabledFieldset(candidate)) continue;
    if (candidate.closest("[hidden], [inert]")) continue;
    if (!rendered(candidate, body)) continue;
    return false;
  }
  return true;
}

/**
 * The body's classes. As a tab stop it draws brand-ui's thin inset ring (`!` so it wins over
 * the outer `focus-ring` brand-ui puts on every `DialogBody`); otherwise both layers of that
 * outer ring are cancelled, so a body focused by a click or by script draws nothing.
 */
export const DIALOG_BODY_RING = {
  tabStop: "focus-ring-inset!",
  none: "focus-visible:[box-shadow:none]! focus-visible:outline-none!",
} as const;

/** One footer action. */
export interface DialogShellAction {
  label: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  /** Work is running: the button says so to assistive technology (`aria-busy`). */
  busy?: boolean;
  /**
   * Announced as unavailable (`aria-disabled`) while it stays focusable and clickable: never
   * `disabled`, so focus stays on it and a press can still say why (a form that submits to
   * show its error). `onClick` and a submit still run; the caller decides what they do.
   */
  ariaDisabled?: boolean;
  /** A test hook, as `data-slot` on the button. */
  slot?: string;
  /**
   * The primary action drawn as the gray plate while it cannot be used, so the action the
   * person can take carries the colour instead (a held publication, critic round 3; DG-614
   * replaced the outline it used to step back to). Unset: the dialog's own (default, or red for
   * a destructive confirm).
   */
  variant?: "secondary";
}

/** A secondary action; it closes the dialog after `onClick` unless `closes` is false. */
export interface DialogShellSecondary extends DialogShellAction {
  closes?: boolean;
}

type ContentProps = Omit<
  ComponentPropsWithoutRef<typeof DialogContent>,
  "title" | "children" | "size" | "onSubmit"
>;

interface DialogShellBase extends ContentProps {
  /** The width, from the scale (`dialog-sizes.ts`). */
  size: DialogSize;
  title: ReactNode;
  /**
   * The dialog's description; `null`, `false` or `""` is none. Without one, a destructive
   * confirm is described by its body (`aria-describedby` points at it), so an alert dialog is
   * never left undescribed; any other dialog is described by nothing.
   */
  description?: ReactNode;
  /** The body: it scrolls between the fixed header and footer. */
  children?: ReactNode;
  /** Classes for the scrolling body. */
  bodyClassName?: string;
  /**
   * Passed to Radix untouched. Radix returns focus to a `DialogTrigger` on close by itself; a
   * dialog opened any other way (from a menu item, whose menu is gone by then) must supply
   * this and focus its opener, or focus is lost to the page.
   */
  onCloseAutoFocus?: ContentProps["onCloseAutoFocus"];
  /**
   * Extra gray-plate buttons in the footer, in array order: secondary, ...actions, primary (or
   * ...actions, Close). They never close the dialog by themselves.
   */
  actions?: readonly DialogShellAction[];
  /**
   * Non-action content (a hint, a status or error line) at the start of the footer row, with
   * the buttons grouped at the end; above the buttons on a phone. Not a focus target on open.
   */
  footerStart?: ReactNode;
  /**
   * DG-195: content under the title and description in the fixed header (the block editor's
   * source line with its Open and Replace buttons). It never scrolls with the body and is not
   * part of the description, so a screen reader does not read it out on open.
   */
  headerContent?: ReactNode;
}

/** A dialog that only shows something: one Close in the footer. */
export interface ReadOnlyDialogShellProps extends DialogShellBase {
  variant: "read-only";
  /** The Close button's label; "Close" unless named. */
  closeLabel?: ReactNode;
}

interface ActionDialogShellBase extends DialogShellBase {
  primary: DialogShellAction;
  /** Cancel, closing the dialog, unless named. */
  secondary?: DialogShellSecondary;
}

/** A form: secondary then primary in the footer. */
export interface FormDialogShellProps extends ActionDialogShellBase {
  variant?: "form";
  /**
   * When given, header, body and footer sit in one `<form>` and the primary action submits it
   * (Enter in a field submits too). Without it the primary action calls its `onClick`.
   */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
}

/**
 * A destructive confirm: the primary action is red and the dialog ignores clicks outside it.
 * It takes no `onSubmit`, so Enter in a field can never fire the red action; the primary
 * action calls its `onClick`.
 */
export interface DestructiveDialogShellProps extends ActionDialogShellBase {
  variant: "destructive";
  onSubmit?: never;
}

/** A form or a confirm: secondary then primary in the footer. */
export type ActionDialogShellProps =
  FormDialogShellProps | DestructiveDialogShellProps;

/**
 * A bare frame (DG-189): the shell's dialog with no header, body or footer row, for a dialog
 * that lays out all its own rows (the Explorer). `children` fill the frame, and must bring the
 * dialog's `DialogTitle` themselves. It is brand-ui's `full` size (95vw by 90dvh); the shell
 * still owns the frame: `data-dialog-size`, the opening focus (the caller's `onOpenAutoFocus`
 * may take over), Escape and the close handling Radix gives every layer. The caller's
 * `className` should clear the padding and gap the rows draw themselves.
 */
export interface FrameDialogShellProps extends ContentProps {
  variant: "frame";
  /**
   * `full`: brand-ui's 95vw by 90dvh. `search`: the search modal's own frame
   * (`SEARCH_DIALOG_CLASS`, DG-482), which the dialog then carries as `data-dialog-size`.
   */
  size: "full" | "search";
  children?: ReactNode;
}

/**
 * Three columns and one action (DG-580, the Create window): what there is on the left, the
 * gallery in the middle, and on the right the sheet with the actions under it. The frame is one
 * fixed size (`CREATE_DIALOG_CLASS`); up to 860 px it fills the screen and the parts stand below
 * one another, in the same order. Close in the corner is the only way out besides Escape and a
 * click outside, so there is no Cancel; while the action is busy none of the three closes it.
 */
export interface SheetDialogShellProps extends ContentProps {
  variant: "sheet";
  title: string;
  /** The left column, under the title. */
  side: ReactNode;
  /** The middle column; it scrolls itself. */
  children: ReactNode;
  /** The right column above the actions; it takes the height they leave. */
  sheet: ReactNode;
  /** Beside the action, at the start of the row. */
  actionsStart: ReactNode;
  /** Why the action failed, directly above the actions. */
  error?: string | null;
  /** `reason`: why it is unavailable, as the button's tooltip and description. */
  primary: DialogShellAction & { reason?: string };
}

export type DialogShellProps =
  | ReadOnlyDialogShellProps
  | ActionDialogShellProps
  | FrameDialogShellProps
  | SheetDialogShellProps;

/** The shell's default labels. */
export const DIALOG_SHELL_LABELS = {
  cancel: "Cancel",
  close: "Close",
} as const;

/**
 * The footer's direction. brand-ui stacks it reversed below `sm` (primary on top), which puts
 * the visual order against the Tab order; the shell keeps them equal: secondary then primary.
 */
export const DIALOG_FOOTER_CLASS = "flex-col sm:flex-row";

/** The footer row with `footerStart`: the hint at the start, the buttons grouped at the end. */
export const DIALOG_FOOTER_START_CLASS = "sm:items-center sm:justify-between";

/** An extra footer action: the gray plate, never closing; busy disables it. */
function ActionButton({ action }: { action: DialogShellAction }) {
  return (
    <Button
      type="button"
      variant="secondary"
      disabled={action.disabled || action.busy}
      aria-busy={action.busy || undefined}
      aria-disabled={action.ariaDisabled || undefined}
      data-slot={action.slot ?? "dialog-shell-action"}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );
}

/**
 * A destructive confirm stays open on a click outside it, as brand-ui's alert dialog does; the
 * caller's own handler still runs first. Radix calls `onInteractOutside` for every outside
 * pointer-down and focus move, after `onPointerDownOutside` / `onFocusOutside`, and dismisses
 * only when none prevented the default.
 */
function stayingOpen<E extends Event>(
  handler: ((event: E) => void) | undefined,
): (event: E) => void {
  return (event) => {
    handler?.(event);
    event.preventDefault();
  };
}

/**
 * The body's state as a tab stop. `tabStop`: it is in the Tab order now. `marked`: it draws
 * the inset ring and is a named region — while it is a tab stop, and also while it still holds
 * the focus it took as one. A body that stops being a tab stop under the keyboard user's focus
 * (a link arrives) keeps its focus, its ring and its name until focus leaves; the next Tab goes
 * on from there. Moving focus instead would jump the reader away from where they were scrolling.
 */
interface BodyTabStop {
  tabStop: boolean;
  marked: boolean;
}

/** Keeps the body's tab stop in step with its size, contents and focus. */
function useBodyTabStop(body: HTMLElement | null): BodyTabStop {
  const [tabStop, setTabStop] = useState(false);
  const [focusedAsTabStop, setFocusedAsTabStop] = useState(false);
  useEffect(() => {
    if (!body) return;
    const view = body.ownerDocument.defaultView;
    const check = () => setTabStop(bodyNeedsTabStop(body));
    check();
    // Focus taken while the body is in the Tab order keeps the ring until it leaves.
    const onFocus = (event: FocusEvent) => {
      if (event.target === body) setFocusedAsTabStop(body.tabIndex >= 0);
    };
    const onBlur = (event: FocusEvent) => {
      if (event.target === body) setFocusedAsTabStop(false);
    };
    body.addEventListener("focus", onFocus);
    body.addEventListener("blur", onBlur);
    if (body.ownerDocument.activeElement === body)
      setFocusedAsTabStop(body.tabIndex >= 0);
    // A media query (`sm:hidden`) can show or hide controls when the window changes size.
    view?.addEventListener("resize", check);
    // A size change of the body or of what it holds changes whether it overflows.
    const Resize = view?.ResizeObserver;
    const resize = Resize ? new Resize(check) : undefined;
    const observeSizes = () => {
      if (!resize) return;
      resize.disconnect();
      resize.observe(body);
      for (const child of body.children) resize.observe(child);
    };
    observeSizes();
    // New, removed, enabled, disabled, shown or hidden children change both answers. A busy
    // child (an editor, a spinner) mutates constantly, so one check runs per animation frame
    // (a timer where there is none). Text changes need no watching: they resize the body.
    let cancelPending: (() => void) | undefined;
    const schedule = () => {
      if (cancelPending) return;
      const run = () => {
        cancelPending = undefined;
        observeSizes();
        check();
      };
      if (view?.requestAnimationFrame) {
        const frame = view.requestAnimationFrame(run);
        cancelPending = () => view.cancelAnimationFrame(frame);
      } else {
        const timer = setTimeout(run, 0);
        cancelPending = () => clearTimeout(timer);
      }
    };
    const Mutation = view?.MutationObserver;
    const mutation = Mutation ? new Mutation(schedule) : undefined;
    mutation?.observe(body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "disabled",
        "tabindex",
        "href",
        "hidden",
        "inert",
        "contenteditable",
        // Visibility toggled by an inline style or a class (`hidden`, a collapsed section).
        "style",
        "class",
        "open",
      ],
    });
    // A child that slides in (an empty state's enter animation) overflows the body only while
    // it moves: a transform changes neither a size nor the DOM, so check again when it stops.
    const settled = ["animationend", "animationcancel", "transitionend"];
    for (const name of settled) body.addEventListener(name, schedule);
    return () => {
      for (const name of settled) body.removeEventListener(name, schedule);
      body.removeEventListener("focus", onFocus);
      body.removeEventListener("blur", onBlur);
      view?.removeEventListener("resize", check);
      resize?.disconnect();
      mutation?.disconnect();
      cancelPending?.();
    };
  }, [body]);
  // Already focused when it becomes a tab stop: it holds that focus as one from now on.
  useEffect(() => {
    if (tabStop && body && body.ownerDocument.activeElement === body)
      setFocusedAsTabStop(true);
  }, [tabStop, body]);
  return { tabStop, marked: tabStop || focusedAsTabStop };
}

/** The opening focus of a shell dialog: the caller may take over, else `focusOnOpen`. */
function useOpenFocus(onOpenAutoFocus: ContentProps["onOpenAutoFocus"]) {
  return useCallback(
    (event: Event) => {
      onOpenAutoFocus?.(event);
      if (event.defaultPrevented) return;
      const target = event.currentTarget ?? event.target;
      if (!(target instanceof HTMLElement)) return;
      event.preventDefault();
      focusOnOpen(target);
    },
    [onOpenAutoFocus],
  );
}

const FrameDialog = forwardRef<
  ElementRef<typeof DialogContent>,
  FrameDialogShellProps
>(function FrameDialog(props, ref) {
  const { size, variant, children, onOpenAutoFocus, ...content } = props;
  const openFocus = useOpenFocus(onOpenAutoFocus);
  return (
    <DialogContent
      ref={ref}
      {...content}
      size="full"
      className={cn(
        size === "search" && SEARCH_DIALOG_CLASS,
        content.className,
      )}
      data-dialog-size={size}
      data-dialog-variant={variant}
      onOpenAutoFocus={openFocus}
    >
      {children}
    </DialogContent>
  );
});

/** The corner Close of the sheet variant: a 32 px target, 44 px where the window is full screen. */
const SHEET_CLOSE_CLASS =
  "[&>[data-slot=dialog-close]]:grid [&>[data-slot=dialog-close]]:place-items-center [&>[data-slot=dialog-close]]:size-11 [&>[data-slot=dialog-close]]:end-1.5 [&>[data-slot=dialog-close]]:top-[max(0.375rem,env(safe-area-inset-top))] [&>[data-slot=dialog-close]]:opacity-100 [&>[data-slot=dialog-close]:hover]:bg-secondary [&>[data-slot=dialog-close]:hover]:text-foreground min-[861px]:[&>[data-slot=dialog-close]]:size-8 min-[861px]:[&>[data-slot=dialog-close]]:end-3 min-[861px]:[&>[data-slot=dialog-close]]:top-3";

const SheetDialog = forwardRef<
  ElementRef<typeof DialogContent>,
  SheetDialogShellProps
>(function SheetDialog(props, ref) {
  const {
    variant,
    title,
    side,
    children,
    sheet,
    actionsStart,
    error,
    primary,
    className,
    onOpenAutoFocus,
    onEscapeKeyDown,
    onInteractOutside,
    onClickCapture,
    ...content
  } = props;
  const titleId = useId();
  const reasonId = useId();
  const openFocus = useOpenFocus(onOpenAutoFocus);
  const busy = Boolean(primary.busy);
  const action = (
    <Button
      type="button"
      disabled={primary.disabled}
      aria-busy={busy || undefined}
      // Busy is announced, not `disabled`: focus stays on the button a failure returns to.
      aria-disabled={primary.ariaDisabled || busy || undefined}
      aria-describedby={primary.reason ? reasonId : undefined}
      data-slot={primary.slot ?? "dialog-shell-primary"}
      className="min-w-28 aria-disabled:opacity-50 max-[860px]:h-11 max-[860px]:flex-1"
      onClick={busy ? undefined : primary.onClick}
    >
      {primary.label}
    </Button>
  );
  return (
    <DialogContent
      ref={ref}
      aria-describedby={undefined}
      {...content}
      aria-labelledby={titleId}
      data-dialog-size="create"
      data-dialog-variant={variant}
      className={cn(
        CREATE_DIALOG_CLASS,
        SHEET_CLOSE_CLASS,
        "outline-none",
        className,
      )}
      onOpenAutoFocus={openFocus}
      onEscapeKeyDown={busy ? stayingOpen(onEscapeKeyDown) : onEscapeKeyDown}
      onInteractOutside={
        busy ? stayingOpen(onInteractOutside) : onInteractOutside
      }
      onClickCapture={(event) => {
        onClickCapture?.(event);
        // Radix closes on the corner Close unless the click's default is prevented.
        if (
          busy &&
          (event.target as Element).closest('[data-slot="dialog-close"]')
        )
          event.preventDefault();
      }}
    >
      <div
        data-slot="dialog-sheet-side"
        className="flex min-w-0 shrink-0 flex-col pt-[env(safe-area-inset-top)] min-[861px]:min-h-0 min-[861px]:pt-0"
      >
        <DialogTitle
          id={titleId}
          className="px-4 pb-3 pt-4 pe-14 text-xl font-semibold leading-6 min-[861px]:px-5 min-[861px]:pb-5 min-[861px]:pt-5"
        >
          {title}
        </DialogTitle>
        {side}
      </div>
      <div
        data-slot="dialog-sheet-gallery"
        className="flex min-w-0 shrink-0 flex-col border-border min-[861px]:min-h-0 min-[861px]:border-s"
      >
        {children}
      </div>
      <div
        data-slot="dialog-sheet-table"
        className="flex min-h-60 min-w-0 flex-1 flex-col gap-3 bg-muted px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 min-[861px]:min-h-0 min-[861px]:gap-4 min-[861px]:px-5 min-[861px]:pb-5 min-[861px]:pt-13"
      >
        <div className="flex min-h-0 flex-1 flex-col">{sheet}</div>
        {error ? (
          <p role="alert" className="shrink-0 text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
        <DialogFooter className="shrink-0 flex-row items-center justify-between gap-3 sm:justify-between">
          {actionsStart}
          {/* Always the same tree: without it the button would lose the focus with its reason. */}
          <TooltipProvider>
            <Tooltip>
              {/* The description is the hidden text below, not the tooltip's own copy. */}
              <TooltipTrigger
                asChild
                aria-describedby={primary.reason ? reasonId : undefined}
              >
                {action}
              </TooltipTrigger>
              {primary.reason ? (
                // Gone at once, not faded out: a leaving tooltip is still the topmost layer and
                // would take the Escape that closes the window.
                <TooltipContent
                  side="top"
                  className="data-[state=closed]:animate-none!"
                >
                  {primary.reason}
                </TooltipContent>
              ) : null}
            </Tooltip>
          </TooltipProvider>
          {primary.reason ? (
            <span id={reasonId} hidden>
              {primary.reason}
            </span>
          ) : null}
        </DialogFooter>
      </div>
    </DialogContent>
  );
});

export const DialogShell = forwardRef<
  ElementRef<typeof DialogContent>,
  DialogShellProps
>(function DialogShell(props, ref) {
  if (props.variant === "frame") return <FrameDialog ref={ref} {...props} />;
  if (props.variant === "sheet") return <SheetDialog ref={ref} {...props} />;
  return <ContentDialog ref={ref} {...props} />;
});

const ContentDialog = forwardRef<
  ElementRef<typeof DialogContent>,
  ReadOnlyDialogShellProps | ActionDialogShellProps
>(function ContentDialog(props, ref) {
  const {
    size,
    title,
    description,
    children,
    bodyClassName,
    className,
    onOpenAutoFocus,
    onInteractOutside,
    actions,
    footerStart,
    headerContent,
    ...rest
  } = props;
  const variant = props.variant ?? "form";
  const content = withoutShellProps(rest);
  const bodyId = useId();
  const titleId = useId();
  const [bodyElement, setBodyElement] = useState<HTMLDivElement | null>(null);
  const { tabStop: bodyTabStop, marked: bodyMarked } =
    useBodyTabStop(bodyElement);

  const openFocus = useOpenFocus(onOpenAutoFocus);

  const destructive = variant === "destructive";
  // `null`, `false` or `""` is no description: no empty paragraph for a screen reader.
  const described = hasContent(description);
  const header = (
    <DialogHeader>
      {/* A long title stops before the close button in the corner. */}
      <DialogTitle id={titleId} className="pe-6">
        {title}
      </DialogTitle>
      {described ? <DialogDescription>{description}</DialogDescription> : null}
      {headerContent}
    </DialogHeader>
  );
  const body = (
    <DialogBody
      ref={setBodyElement}
      id={bodyId}
      data-dialog-shell-body=""
      tabIndex={bodyTabStop ? 0 : -1}
      // A tab stop is announced when it takes focus: as a region named by the dialog's title.
      {...(bodyMarked ? { role: "region", "aria-labelledby": titleId } : {})}
      className={cn(
        bodyMarked ? DIALOG_BODY_RING.tabStop : DIALOG_BODY_RING.none,
        bodyClassName,
      )}
    >
      {children}
    </DialogBody>
  );

  // Without a description, a destructive confirm is described by its body (an alert dialog is
  // never left undescribed). Other dialogs are then described by nothing: their body holds
  // fields and labels a screen reader would otherwise read out whole on open.
  const describedBy =
    "aria-describedby" in content || described
      ? {}
      : {
          "aria-describedby":
            destructive && hasContent(children) ? bodyId : undefined,
        };
  // The title keeps its own id (the body's region uses it): the dialog points at it too.
  const labelledBy =
    "aria-labelledby" in content ? {} : { "aria-labelledby": titleId };

  // Without `footerStart` the footer's DOM is exactly the buttons, as before.
  const hasStart = hasContent(footerStart);
  const footerClass = hasStart
    ? cn(DIALOG_FOOTER_CLASS, DIALOG_FOOTER_START_CLASS)
    : DIALOG_FOOTER_CLASS;
  const extra = (actions ?? []).map((action, index) => (
    <ActionButton key={index} action={action} />
  ));
  const inFooter = (buttons: ReactNode) =>
    hasStart ? (
      <>
        <div data-slot="dialog-footer-start" className="min-w-0 text-sm">
          {footerStart}
        </div>
        <div
          data-slot="dialog-footer-buttons"
          className="flex flex-col gap-2 sm:flex-row"
        >
          {buttons}
        </div>
      </>
    ) : (
      buttons
    );

  let footer: ReactNode;
  let onSubmit: FormDialogShellProps["onSubmit"];
  let busy = false;
  if (props.variant === "read-only") {
    footer = (
      <DialogFooter className={footerClass}>
        {inFooter(
          <>
            {extra}
            <DialogClose asChild>
              <Button
                type="button"
                variant="secondary"
                data-slot="dialog-shell-close"
              >
                {props.closeLabel ?? DIALOG_SHELL_LABELS.close}
              </Button>
            </DialogClose>
          </>,
        )}
      </DialogFooter>
    );
  } else {
    const { primary, secondary } = props;
    // A destructive confirm never submits a form, even when an untyped caller passes one.
    onSubmit = props.variant === "destructive" ? undefined : props.onSubmit;
    busy = Boolean(primary.busy);
    const secondaryButton = (
      <Button
        type="button"
        variant="secondary"
        disabled={secondary?.disabled}
        aria-busy={secondary?.busy || undefined}
        aria-disabled={secondary?.ariaDisabled || undefined}
        data-slot={secondary?.slot ?? "dialog-shell-secondary"}
        onClick={secondary?.onClick}
      >
        {secondary?.label ?? DIALOG_SHELL_LABELS.cancel}
      </Button>
    );
    footer = (
      <DialogFooter className={footerClass}>
        {inFooter(
          <>
            {secondary?.closes === false ? (
              secondaryButton
            ) : (
              <DialogClose asChild>{secondaryButton}</DialogClose>
            )}
            {extra}
            <Button
              type={onSubmit ? "submit" : "button"}
              variant={
                primary.variant ?? (destructive ? "destructive" : "default")
              }
              disabled={primary.disabled}
              aria-busy={busy || undefined}
              // Busy is announced, not `disabled` (DG-614): focus stays on the button, a second
              // press does nothing (no click, and the form ignores a busy submit).
              aria-disabled={primary.ariaDisabled || busy || undefined}
              data-slot={primary.slot ?? "dialog-shell-primary"}
              className="aria-busy:opacity-50"
              onClick={busy ? undefined : primary.onClick}
            >
              {primary.label}
            </Button>
          </>,
        )}
      </DialogFooter>
    );
  }

  return (
    <DialogContent
      ref={ref}
      {...content}
      {...describedBy}
      {...labelledBy}
      data-dialog-size={size}
      data-dialog-variant={variant}
      // Only a destructive confirm changes the role; an explicit `undefined` would wipe Radix's.
      {...(destructive ? { role: "alertdialog" } : {})}
      // The dialog itself takes focus when it holds no input: no outline around the whole box.
      className={cn(DIALOG_SIZE_CLASS[size], "outline-none", className)}
      onOpenAutoFocus={openFocus}
      onInteractOutside={
        destructive ? stayingOpen(onInteractOutside) : onInteractOutside
      }
    >
      {onSubmit ? (
        // `contents`: the form adds no box, so header, body and footer stay the content's
        // own rows (brand-ui's fixed header and footer around a scrolling body).
        // The shell owns the submit: it never reloads the page, never reaches a form around the
        // dialog's trigger (React submit events bubble through the portal), and is ignored
        // while the primary action is busy.
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!busy) onSubmit(event);
          }}
        >
          {header}
          {body}
          {footer}
        </form>
      ) : (
        <>
          {header}
          {body}
          {footer}
        </>
      )}
    </DialogContent>
  );
});

/**
 * Whether `children` renders anything a description could read. Arrays and fragments count by
 * their children. A component that renders nothing (returns null) cannot be told from one that
 * renders something without rendering it, so it counts as content.
 */
function hasContent(children: ReactNode): boolean {
  if (children === null || children === undefined || children === false)
    return false;
  if (children === true || children === "") return false;
  if (Array.isArray(children)) return children.some(hasContent);
  if (
    isValidElement<{ children?: ReactNode }>(children) &&
    children.type === Fragment
  )
    return hasContent(children.props.children);
  return true;
}

/** The content props left once the shell's own are taken out. */
function withoutShellProps(
  rest: Record<string, unknown>,
): ComponentPropsWithoutRef<typeof DialogContent> {
  const {
    variant: _variant,
    closeLabel: _closeLabel,
    primary: _primary,
    secondary: _secondary,
    actions: _actions,
    footerStart: _footerStart,
    onSubmit: _onSubmit,
    ...content
  } = rest;
  return content;
}
