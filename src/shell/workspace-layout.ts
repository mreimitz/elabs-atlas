/**
 * DG-284 (RS-24 design specification §"Pane policy"): the one pure pane solver both workspaces
 * use. A `WorkspaceLayoutRequest` is what the person asked for (their mode, the support panel
 * they opened, their library width); the `WorkspaceLayout` it gives is what fits the measured
 * width now. The request is never changed by the solver, so a width squeezed to fit is never
 * stored as the person's own (only `dragLibrary` / `dragSplit`, called on a drag, give a new
 * request).
 *
 * What is kept when room runs out, in order: the primary surface (the editor, or the diagram
 * canvas), the support panel the person opened (Comments, Details or the inspector), the second
 * surface (Compare's preview, or diagram Source), then the library. The steps, each tried only
 * when the one before still does not fit: the library becomes the rail; the second surface
 * becomes an alternate (Write/Preview, Canvas/Source); the support panel compacts from 320 to
 * 288; the support panel leaves the docked row (it opens as a sheet over the workspace).
 *
 * Contradiction Q1 (recorded in the item): the item's 480 px pane minimum would keep Compare
 * docked at 1024 px (487 px each), against its own table. Choices are made at a 540 px comfort
 * width per document pane; 480 px is the floor a drag cannot pass. Every row of the table holds.
 *
 * Hysteresis: a step taken because of width is undone only once it fits with 32 px to spare, so
 * the arrangement does not flicker at a threshold (pass the last layout as `previous`).
 */

/** The width below which the workspace is the phone arrangement (brand-ui `useIsMobile`). */
export const PHONE_BELOW = 768;
/** A 1 px divider between docked panes. */
export const DIVIDER = 1;
/** The collapsed library: brand-ui's icon rail (supervisor answer Q3). */
export const RAIL = 48;
export const LIBRARY = { default: 280, min: 240, max: 360 } as const;
export const SUPPORT = { default: 320, compact: 288 } as const;
export const SOURCE = { default: 360, min: 320, max: 520 } as const;
/** A document pane (editor or preview): choices at `comfort`, a drag stops at `floor`. */
export const DOCUMENT_PANE = { comfort: 540, floor: 480 } as const;
/** The diagram canvas never docks narrower. */
export const CANVAS_MIN = 640;
export const HYSTERESIS = 32;

export type DocumentMode = "write" | "compare" | "preview";
export type SupportPanel = "comments" | "details" | "inspector";

export interface WorkspaceLayoutRequest {
  surface: "document" | "diagram";
  /** Document: the named mode. Ignored for a diagram. */
  mode?: DocumentMode;
  /** Diagram: Source asked for beside the canvas. Ignored for a document. */
  source?: boolean;
  /** The one support panel opened, or null. */
  support: SupportPanel | null;
  /** The person collapsed the library to the rail themselves. */
  libraryCollapsed: boolean;
  /** The person's library width (clamped into 240–360). */
  libraryWidth: number;
  /**
   * The library stays as it is drawn (open at `libraryWidth` as measured, or the rail): the solver
   * never rails it and takes the width as is. The shell passes this while its own sidebar sizing
   * (DG-153) is in force.
   */
  libraryLocked?: boolean;
  /** The person's Source width (clamped into 320–520). */
  sourceWidth?: number;
  /** Compare: the editor's share of the two panes, 0..1 (0.5 when unset). */
  split?: number;
}

/** Each step the solver took because of width (empty: the request fits as asked). */
export type Compaction =
  "library-rail" | "second-alternate" | "support-compact" | "support-sheet";

export interface WorkspaceLayout {
  phone: boolean;
  library: { state: "expanded" | "rail" | "sheet"; width: number };
  /** The editor (document) or the canvas (diagram). */
  primary: { width: number };
  /** Compare's preview or diagram Source: docked, an alternate surface, or not asked for. */
  second: { state: "docked" | "alternate" | "none"; width: number };
  support: {
    panel: SupportPanel | null;
    state: "docked" | "sheet" | "none";
    width: number;
  };
  /** What the mode selector shows: the arrangement on screen, not the one asked for. */
  effectiveMode: DocumentMode | null;
  compactions: Compaction[];
  /** "Preview is hidden while comments are open." and the like; null when nothing was hidden. */
  notice: "preview-hidden-for-support" | "source-alternate" | null;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** The person's library width, kept inside its bounds. */
export const libraryWidthOf = (width: number) =>
  clamp(
    Number.isFinite(width) ? width : LIBRARY.default,
    LIBRARY.min,
    LIBRARY.max,
  );

/** The person's Source width, kept inside its bounds. */
export const sourceWidthOf = (width: number | undefined) =>
  clamp(
    width !== undefined && Number.isFinite(width) ? width : SOURCE.default,
    SOURCE.min,
    SOURCE.max,
  );

/**
 * The arrangement of `request` at `width` px (the workspace, library included). `previous`, the
 * layout on screen before, keeps a step taken for width until it can be undone with 32 px spare.
 */
export function solveWorkspaceLayout(
  request: WorkspaceLayoutRequest,
  width: number,
  previous?: WorkspaceLayout | null,
): WorkspaceLayout {
  const asks =
    request.surface === "document"
      ? (request.mode ?? "write") === "compare"
      : request.source === true;
  const mode =
    request.surface === "document" ? (request.mode ?? "write") : null;
  if (width < PHONE_BELOW) {
    return {
      phone: true,
      library: { state: "sheet", width: 0 },
      primary: { width: Math.max(0, width) },
      second: { state: asks ? "alternate" : "none", width: 0 },
      support: {
        panel: request.support,
        state: request.support ? "sheet" : "none",
        width: request.support ? width : 0,
      },
      effectiveMode: mode === "compare" ? "write" : mode,
      compactions: asks ? ["second-alternate"] : [],
      notice: null,
    };
  }
  const had = new Set(previous && !previous.phone ? previous.compactions : []);
  const libraryWidth = request.libraryLocked
    ? Math.max(0, request.libraryWidth)
    : libraryWidthOf(request.libraryWidth);
  const sourceWidth = sourceWidthOf(request.sourceWidth);

  /** Whether `steps` fit, needing `HYSTERESIS` more when undoing a step the last layout took. */
  const fits = (steps: Set<Compaction>) => {
    const spare = [...had].some((step) => !steps.has(step)) ? HYSTERESIS : 0;
    const library =
      request.libraryCollapsed || steps.has("library-rail")
        ? RAIL
        : libraryWidth;
    const support =
      request.support === null || steps.has("support-sheet")
        ? 0
        : DIVIDER +
          (steps.has("support-compact") ? SUPPORT.compact : SUPPORT.default);
    const room = width - library - DIVIDER - support - spare;
    const docked = asks && !steps.has("second-alternate");
    if (request.surface === "diagram")
      return room - (docked ? sourceWidth + DIVIDER : 0) >= CANVAS_MIN;
    return docked
      ? (room - DIVIDER) / 2 >= DOCUMENT_PANE.comfort
      : room >= DOCUMENT_PANE.comfort;
  };

  const order: Compaction[] = [
    "library-rail",
    "second-alternate",
    "support-compact",
    "support-sheet",
  ];
  const steps = new Set<Compaction>();
  for (const step of order) {
    if (fits(steps)) break;
    if (
      step === "library-rail" &&
      (request.libraryCollapsed || request.libraryLocked)
    )
      continue;
    if (step === "second-alternate" && !asks) continue;
    if (step.startsWith("support") && request.support === null) continue;
    steps.add(step);
  }

  const library =
    request.libraryCollapsed || steps.has("library-rail")
      ? { state: "rail" as const, width: RAIL }
      : { state: "expanded" as const, width: libraryWidth };
  const supportState: WorkspaceLayout["support"]["state"] =
    request.support === null
      ? "none"
      : steps.has("support-sheet")
        ? "sheet"
        : "docked";
  const supportWidth =
    supportState === "docked"
      ? steps.has("support-compact")
        ? SUPPORT.compact
        : SUPPORT.default
      : 0;
  const docked = asks && !steps.has("second-alternate");
  let room =
    width -
    library.width -
    DIVIDER -
    (supportState === "docked" ? supportWidth + DIVIDER : 0);
  let second: WorkspaceLayout["second"] = {
    state: asks ? "alternate" : "none",
    width: 0,
  };
  let primary = room;
  if (docked) {
    room -= DIVIDER;
    if (request.surface === "diagram") {
      second = { state: "docked", width: sourceWidth };
      primary = room - sourceWidth;
    } else {
      const share = clamp(request.split ?? 0.5, 0, 1);
      const editor = clamp(
        Math.round(room * share),
        DOCUMENT_PANE.floor,
        room - DOCUMENT_PANE.floor,
      );
      primary = editor;
      second = { state: "docked", width: room - editor };
    }
  }
  const compactions = order.filter((step) => steps.has(step));
  const hidSecond = steps.has("second-alternate");
  return {
    phone: false,
    library,
    primary: { width: Math.max(0, primary) },
    second,
    support: {
      panel: request.support,
      state: supportState,
      width: supportWidth,
    },
    effectiveMode: mode === "compare" && hidSecond ? "write" : mode,
    compactions,
    notice: !hidSecond
      ? null
      : request.surface === "diagram"
        ? "source-alternate"
        : request.support !== null && fitsWithout(request, width)
          ? "preview-hidden-for-support"
          : null,
  };
}

/** Whether Compare would stay docked at `width` were the support panel closed. */
function fitsWithout(request: WorkspaceLayoutRequest, width: number): boolean {
  const layout = solveWorkspaceLayout({ ...request, support: null }, width);
  return layout.second.state === "docked";
}

/**
 * The document workspace measures its own row (the library and a docked Comments or Details
 * panel are drawn beside it by their own components, at their own widths): Compare in a row
 * `rowWidth` wide, with `support` open beside it. The solver is given the window that row
 * implies (the library as measured, so never railed here; the support panel at its width), so
 * the row's choices, notice and hysteresis are the solver's own.
 */
export function solveDocumentRow(
  rowWidth: number,
  support: SupportPanel | null,
  previous?: WorkspaceLayout | null,
): WorkspaceLayout {
  const width =
    rowWidth + DIVIDER + (support === null ? 0 : DIVIDER + SUPPORT.default);
  return solveWorkspaceLayout(
    {
      surface: "document",
      mode: "compare",
      support,
      libraryCollapsed: false,
      libraryLocked: true,
      libraryWidth: 0,
    },
    width,
    previous,
  );
}

/** The plain words of a layout notice (RS-24 §"Pane policy"). */
export function layoutNotice(layout: WorkspaceLayout): string | null {
  if (layout.notice === "source-alternate")
    return "Source opens in place of the canvas at this width.";
  if (layout.notice !== "preview-hidden-for-support") return null;
  const panel =
    layout.support.panel === "details"
      ? "details are"
      : layout.support.panel === "inspector"
        ? "the inspector is"
        : "comments are";
  return `Preview is hidden while ${panel} open.`;
}

/**
 * A drag of the library edge to `px`: the person's new width. A drag past the widest library
 * no longer opens Explorer (GitHub #33, owner 2026-11-10): the shell's sash (`sashView`) only
 * resizes.
 */
export function dragLibrary(
  request: WorkspaceLayoutRequest,
  px: number,
): WorkspaceLayoutRequest {
  return { ...request, libraryWidth: libraryWidthOf(px) };
}

/**
 * A drag of Compare's divider to an editor width of `editorPx` in `layout`: the new share, never
 * leaving either pane below the 480 px floor.
 */
export function dragSplit(
  request: WorkspaceLayoutRequest,
  layout: WorkspaceLayout,
  editorPx: number,
): WorkspaceLayoutRequest {
  if (layout.second.state !== "docked" || request.surface !== "document")
    return request;
  const room = layout.primary.width + layout.second.width;
  const editor = clamp(
    editorPx,
    DOCUMENT_PANE.floor,
    room - DOCUMENT_PANE.floor,
  );
  return { ...request, split: editor / room };
}
