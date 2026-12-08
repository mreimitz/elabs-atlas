/**
 * The width of Atlas's wide two-pane dialogs (compare views, the media editor, the reference
 * picker): 64rem, never wider than the viewport less a 1rem gutter each side, at most 90% of the
 * viewport's height, laid out as a column so a `DialogBody` scrolls between a fixed header and
 * footer. Forms and readers use the dialog's own `size` prop instead.
 */
export const WIDE_DIALOG_CLASS =
  "flex max-h-[90dvh] w-[min(64rem,calc(100vw-2rem))] max-w-none flex-col";

/**
 * DG-188: the dialog size scale (owner decision 2026-10-24). A `DialogShell` declares one:
 *
 * - `sm` 400 px: confirms;
 * - `md` 560 px: forms;
 * - `lg` 760 px: rich forms;
 * - `xl` 1,024 px: two-pane dialogs, the wide class above.
 *
 * The width is fixed, not a maximum, so a dialog is as wide as its size says whatever it holds,
 * and never wider than the viewport less a 1rem gutter each side (a phone).
 */
export type DialogSize = "sm" | "md" | "lg" | "xl";

/** The declared widths in CSS pixels (at the default 16 px root font size), for the hosted proof. */
export const DIALOG_SIZE_PX: Readonly<Record<DialogSize, number>> = {
  sm: 400,
  md: 560,
  lg: 760,
  xl: 1024,
};

/** The gutter kept free on each side of a dialog, in CSS pixels (1rem). */
export const DIALOG_GUTTER_PX = 16;

/**
 * Each size's class for brand-ui's `DialogContent`. The literal strings stay here so Tailwind
 * finds them; `max-w-none` lifts the library's own `max-w-*` cap so the width is what it says.
 * Every size pads 1rem on a phone and brand-ui's 1.5rem from `sm` up, so a 358 px dialog keeps
 * room for its fields; `xl` is the wide class plus that padding (the class itself is unchanged
 * for the dialogs that use it directly).
 */
export const DIALOG_SIZE_CLASS: Readonly<Record<DialogSize, string>> = {
  sm: "w-[min(25rem,calc(100vw-2rem))] max-w-none p-4 sm:p-6",
  md: "w-[min(35rem,calc(100vw-2rem))] max-w-none p-4 sm:p-6",
  lg: "w-[min(47.5rem,calc(100vw-2rem))] max-w-none p-4 sm:p-6",
  xl: `${WIDE_DIALOG_CLASS} p-4 sm:p-6`,
};

/** The width an open dialog of `size` has in a viewport `viewportWidth` CSS pixels wide. */
export function dialogWidthFor(
  size: DialogSize,
  viewportWidth: number,
): number {
  return Math.min(DIALOG_SIZE_PX[size], viewportWidth - 2 * DIALOG_GUTTER_PX);
}

/**
 * DG-195: the height of a two-pane dialog whose body changes (the block editor's tabs and its
 * Replace step, the reference picker): fixed, so the dialog does not jump when the body swaps,
 * and never taller than 90% of the viewport.
 */
export const TWO_PANE_HEIGHT_CLASS = "h-[min(44rem,90dvh)]";

/**
 * DG-285 (RS-24 "Reference dialog"): a two-pane dialog's height, at most 760 px and never
 * closer than 32 px to the viewport's top and bottom.
 */
export const REFERENCE_DIALOG_HEIGHT_CLASS =
  "h-[min(47.5rem,calc(100dvh-4rem))]";

/**
 * DG-285 (RS-24): below 640 px a wide dialog becomes a sheet over the whole viewport: no
 * gutter, no rounded corners, the safe areas kept clear. Added after a size class so it wins
 * on a phone only.
 */
export const PHONE_SHEET_CLASS =
  "max-sm:inset-0 max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0 max-sm:pt-[max(1rem,env(safe-area-inset-top))] max-sm:pb-[max(1rem,env(safe-area-inset-bottom))]";

/**
 * DG-285 (RS-24 "Node-edit modal"): the element edit modal's frame, in CSS pixels. At most
 * 960 px wide and 760 px tall, never closer than 32 px to the viewport's edges; below 640 px a
 * sheet over the whole viewport (`PHONE_SHEET_CLASS`). A 320 px preview sits beside the form,
 * 24 px apart, once the dialog itself is at least 800 px wide; narrower, it folds above the form.
 */
export const ELEMENT_EDIT_PX = {
  width: 960,
  height: 760,
  margin: 32,
  preview: 320,
  previewBesideFrom: 800,
  sheetBelow: 640,
} as const;

/**
 * The frame's size classes: the literal strings stay here so Tailwind finds them. The max height
 * replaces the xl size's 90dvh cap, which cut the frame to 720 px in an 800 px window, with the
 * frame's own 32 px margins.
 */
export const ELEMENT_EDIT_FRAME_CLASS =
  "w-[min(60rem,calc(100vw-4rem))] h-[min(47.5rem,calc(100dvh-4rem))] max-h-[calc(100dvh-4rem)]";

/** The viewport width from which the dialog is 800 px wide: 800 plus the 32 px margins. */
export const ELEMENT_EDIT_PREVIEW_BESIDE_QUERY = "(min-width: 864px)";

/**
 * The body's grid: the form and, from 864 px, the 320 px preview beside it; each column then
 * fills the body's height and the form's tab panel is the one scroll.
 */
export const ELEMENT_EDIT_GRID_CLASS =
  "grid gap-6 min-[864px]:min-h-0 min-[864px]:flex-1 min-[864px]:grid-cols-[minmax(0,1fr)_20rem] min-[864px]:grid-rows-[minmax(0,1fr)]";

/** The body from 864 px: a column that does not scroll itself (its tab panel does). */
export const ELEMENT_EDIT_BODY_CLASS =
  "flex flex-col min-[864px]:min-h-0 min-[864px]:flex-1 min-[864px]:overflow-hidden";

/** A tab panel from 864 px: it fills its column and scrolls; below, the body scrolls. */
export const ELEMENT_EDIT_PANEL_CLASS =
  "min-[864px]:min-h-0 min-[864px]:flex-1 min-[864px]:overflow-y-auto";

/**
 * On the phone sheet every control a finger uses is at least 44 px tall: the footer's buttons,
 * the tabs, the fields and the body's buttons (Show preview, Choose icon…), and the corner
 * close, which also keeps clear of the safe area at the top.
 */
export const ELEMENT_EDIT_TOUCH_CLASS =
  "max-sm:[&_[data-slot=dialog-footer]_button]:min-h-11 max-sm:[&_[role=tab]]:min-h-11 max-sm:[&_[data-slot=dialog-body]_button]:min-h-11 max-sm:[&_[data-slot=dialog-body]_input]:min-h-11 max-sm:[&>[data-slot=dialog-close]]:flex max-sm:[&>[data-slot=dialog-close]]:size-11 max-sm:[&>[data-slot=dialog-close]]:items-center max-sm:[&>[data-slot=dialog-close]]:justify-center max-sm:[&>[data-slot=dialog-close]]:end-1 max-sm:[&>[data-slot=dialog-close]]:top-[max(0.25rem,env(safe-area-inset-top))]";

/**
 * The header keeps clear of the corner close, so a long title truncates before it: 32 px (the
 * 24 px close and its 8 px gap), 40 px on the phone sheet beside the 44 px close.
 */
export const ELEMENT_EDIT_HEADER_CLASS =
  "[&_[data-slot=dialog-header]]:pe-8 max-sm:[&_[data-slot=dialog-header]]:pe-10";

/** The modal's frame in a viewport: what the classes above draw, for tests and the proof. */
export function elementEditFrame(viewport: { width: number; height: number }): {
  sheet: boolean;
  width: number;
  height: number;
  previewBeside: boolean;
} {
  const px = ELEMENT_EDIT_PX;
  if (viewport.width < px.sheetBelow)
    return {
      sheet: true,
      width: viewport.width,
      height: viewport.height,
      previewBeside: false,
    };
  const width = Math.min(px.width, viewport.width - 2 * px.margin);
  return {
    sheet: false,
    width,
    height: Math.min(px.height, viewport.height - 2 * px.margin),
    previewBeside: width >= px.previewBesideFrom,
  };
}

/** DG-285 (RS-24): below this viewport width the reference dialog shows Choose, then Configure. */
export const REFERENCE_STEPS_BELOW_PX = 800;

/**
 * DG-482 (RS-38 build spec section 2): the search modal's frame. 1,040 by 664 px at most, never
 * closer than 24 px to the window's sides, nor taller than the window less 120 px; it starts
 * `max(48px, 9vh)` from the top (not centred), so the list grows downwards under a fixed
 * question row. Below 640 px it is the window less 16 px.
 */
export const SEARCH_DIALOG_PX = {
  width: 1040,
  height: 664,
  sideGutter: 24,
  phoneGutter: 16,
  phoneBelow: 640,
  previewHiddenFrom: 900,
} as const;

/** The frame's size classes (literal strings so Tailwind finds them). */
export const SEARCH_DIALOG_CLASS =
  "w-[min(1040px,calc(100vw-48px))] max-sm:w-[calc(100vw-16px)] h-[min(664px,calc(100dvh-120px))] max-h-[calc(100dvh-120px)] max-w-none top-[max(48px,9dvh)] translate-y-0 sm:max-w-none";

/** The frame's open size in a viewport, in CSS pixels: what the classes above draw. */
export function searchDialogFrame(viewport: {
  width: number;
  height: number;
}): {
  width: number;
  height: number;
  top: number;
  preview: boolean;
} {
  const px = SEARCH_DIALOG_PX;
  const width =
    viewport.width < px.phoneBelow
      ? viewport.width - 2 * (px.phoneGutter / 2)
      : Math.min(px.width, viewport.width - 2 * px.sideGutter);
  return {
    width,
    height: Math.min(px.height, viewport.height - 120),
    top: Math.max(48, viewport.height * 0.09),
    preview: viewport.width > px.previewHiddenFrom,
  };
}

/**
 * DG-580 (RS-43 concept section 3): the Create window's frame. 1,024 by 648 px at most, never
 * closer than 16 px to the window's edges, with three columns: the types, the gallery and the
 * sheet. Up to 1,000 px the outer columns are narrower and the gallery shows two tiles a row;
 * up to 860 px the window fills the screen and its parts stand below one another.
 */
export const CREATE_DIALOG_PX = {
  width: 1024,
  height: 648,
  gutter: 16,
  fullFrom: 860,
  narrowUpTo: 1000,
} as const;

/** The frame's size classes (literal strings so Tailwind finds them). */
export const CREATE_DIALOG_CLASS =
  "flex flex-col gap-0 overflow-x-hidden overflow-y-auto min-[861px]:overflow-hidden p-0 inset-0 translate-x-0 translate-y-0 w-full max-w-none sm:max-w-none h-dvh max-h-none rounded-none border-0 min-[861px]:inset-auto min-[861px]:left-1/2 min-[861px]:top-1/2 min-[861px]:-translate-x-1/2 min-[861px]:-translate-y-1/2 min-[861px]:w-[min(1024px,calc(100vw-32px))] min-[861px]:h-[min(648px,calc(100dvh-32px))] min-[861px]:rounded-xl min-[861px]:grid min-[861px]:grid-rows-[minmax(0,1fr)] min-[861px]:grid-cols-[140px_minmax(0,1fr)_350px] min-[1001px]:grid-cols-[160px_minmax(0,1fr)_424px]";

/** The frame in a viewport, in CSS pixels: what the classes above draw. */
export function createDialogFrame(viewport: {
  width: number;
  height: number;
}): {
  width: number;
  height: number;
  columns: [number, number, number] | null;
  tilesPerRow: 2 | 3 | null;
} {
  const px = CREATE_DIALOG_PX;
  if (viewport.width <= px.fullFrom)
    return { ...viewport, columns: null, tilesPerRow: null };
  const width = Math.min(px.width, viewport.width - 2 * px.gutter);
  const narrow = viewport.width <= px.narrowUpTo;
  const [types, sheet] = narrow ? [140, 350] : [160, 424];
  return {
    width,
    height: Math.min(px.height, viewport.height - 2 * px.gutter),
    columns: [types, width - types - sheet, sheet],
    tilesPerRow: narrow ? 2 : 3,
  };
}
