/**
 * DG-225 D4: the one-click repairs the Validation tab offers. Every fix is built only on the
 * source-edit engine (`src/story/slide-source-edit.ts`): it is one engine call, so one splice of
 * the source, and it either returns the whole next text or the engine's refusal unchanged. A fix
 * reads the text it is given when it runs, never the text it was offered for, so a fix offered
 * for an older text either still applies to the same place or refuses; it never writes a part.
 *
 * Three codes have a fix:
 * - L-003, a region the slide's layout has no place for (an orphan, as `setLayout` reports it
 *   after a layout change, or default content on a layout without a default region): DG-365,
 *   move the text the layout leaves without a place into the layout's main area (`moveRegion`,
 *   the layout picker's own remedy, `layoutRemedies`), every orphan of the slide in one change,
 *   so the slide keeps the layout its author chose. When the layout has no area that takes text,
 *   switch the slide to the first layout of the template, in template order, under which the
 *   compiler reports no L-003 for the slide. The compiler decides, through `setLayout`'s own
 *   L-003 check; no region rule is repeated here. A missing required region is not an orphan and
 *   has no fix (the Slides view offers Show in Source).
 * - L-005, a box running past its region's right or bottom edge: move it back inside along that
 *   axis, keeping its size (`setBoxGeometry` writes the one `x` or `y` value).
 * - L-413, `hidden` on a slide of a story with routes: take the slide off every route
 *   (`setSceneVisibility` with route `*` and state `off`, RS-32 motion contract section 7), which
 *   removes the flag too.
 *
 * `fixFor` offers a fix only when it applies to the text the diagnostic was computed for (a dry
 * run), so a button never promises what the engine would refuse at that moment.
 */
import {
  readBoxGeometry,
  setBoxGeometry,
  setLayout,
  type SlideEditRefusal,
  type SlideLayoutContract,
} from "../story/slide-source-edit";
import { applyEditorOperations, layoutRemedies } from "./slide-actions";
import type { EditorDiagnosticFix, FixRefusal } from "./types";

/** The diagnostic fields a fix is chosen by (the compiler's, as the validation model keeps them). */
export interface FixableDiagnostic {
  code: string;
  message: string;
  slideId?: string;
  region?: string;
  element?: string;
}

/** What a fix needs besides the text: the template contract and the slide's current layout. */
export interface FixContext {
  /** The template's compiled contract (`story` (verb contract)); no contract, no fix. */
  contract: SlideLayoutContract | null | undefined;
  /** The layout id the slide has in the text the diagnostic was computed for. */
  layoutOf(slideId: string): string | undefined;
}

export const FIX_LABELS = {
  layout: (layout: string) => `Switch to layout ${layout}`,
  move: (to: string | null) =>
    to === null
      ? "Move the text into the main area"
      : `Move the text into “${to.replace(/-/g, " ")}”`,
  offRoutes: "Take the slide off the routes",
  insideRight: "Move the box left, inside its region",
  insideBottom: "Move the box up, inside its region",
  noLayout: (region: string | null) =>
    region === null
      ? "No layout of the template takes this slide's content as it is."
      : `No layout of the template has a place for region ${region} on this slide.`,
  inside: "The box already fits its region.",
} as const;

const refusal = (
  r: SlideEditRefusal | FixRefusal,
): { refusal: FixRefusal } => ({
  refusal: {
    reason: r.reason,
    message: r.message,
    ...(r.line !== undefined ? { line: r.line } : {}),
  },
});

/** The template's fixed chrome zone names, which the engine refuses to move. */
function chromeOf(contract: SlideLayoutContract): string[] {
  const fixed = (contract as { fixed?: unknown }).fixed;
  return Array.isArray(fixed)
    ? fixed
        .map((zone) => (zone as { zone?: unknown })?.zone)
        .filter((zone): zone is string => typeof zone === "string")
    : [];
}

/** True when `region` is a place the slide's current layout lacks (an L-003 orphan). */
function isOrphan(
  d: FixableDiagnostic,
  contract: SlideLayoutContract,
  layout: string | undefined,
): boolean {
  const current = contract.layouts?.find((l) => l.id === layout);
  if (!current) return false;
  if (d.region === undefined)
    // The compiler's other region-less L-003: default content on a layout without a default region.
    return (current as { main?: unknown }).main == null;
  return !(current.regions ?? []).some((r) => r.name === d.region);
}

/**
 * The first layout, in template order and other than the current one, under which slide
 * `slideId` of `text` has no L-003, and the text with it; or why there is none.
 */
function fittingLayout(
  text: string,
  slideId: string,
  region: string | null,
  contract: SlideLayoutContract,
): { layout: string; text: string } | { refusal: FixRefusal } {
  let refused: SlideEditRefusal | null = null;
  for (const candidate of contract.layouts ?? []) {
    const result = setLayout(text, slideId, candidate.id, contract);
    if (!result.ok) {
      // A refusal about the slide itself (unknown, malformed header) holds for every layout.
      if (result.reason !== "unknown-layout") return refusal(result);
      refused = result;
      continue;
    }
    // The current layout is a no-op: it is the one with the orphan.
    if (result.changed === null) continue;
    if (result.diagnostics !== null && result.diagnostics.length === 0)
      return { layout: candidate.id, text: result.text };
  }
  if (refused) return refusal(refused);
  return {
    refusal: {
      reason: "no-fitting-layout",
      message: FIX_LABELS.noLayout(region),
    },
  };
}

function layoutFix(
  slideId: string,
  layout: string,
  contract: SlideLayoutContract,
): EditorDiagnosticFix {
  return {
    label: FIX_LABELS.layout(layout),
    apply(text) {
      // The layout the label names, on the text as it is now; it applies only while it still
      // leaves the slide without an L-003.
      const result = setLayout(text, slideId, layout, contract);
      if (!result.ok) return refusal(result);
      if (result.diagnostics !== null && result.diagnostics.length === 0)
        return { text: result.text };
      return {
        refusal: {
          reason: "stale",
          message: `The slide changed: layout ${layout} no longer has a place for all of it.`,
        },
      };
    },
  };
}

/** The regions of slide `slideId` its current layout has no place for (`setLayout`'s rule). */
function orphansOf(
  text: string,
  slideId: string,
  layout: string,
  contract: SlideLayoutContract,
): (string | null)[] {
  // The current layout again: the engine's own rule for orphans, read without changing anything.
  const result = setLayout(text, slideId, layout, contract);
  return result.ok ? (result.orphans ?? []) : [];
}

/**
 * DG-365: the move that gives every orphan of slide `slideId` a place in its current layout
 * (`layoutRemedies`), or null when the layout has no area that takes text.
 */
function moveFix(
  text: string,
  slideId: string,
  layout: string,
  contract: SlideLayoutContract,
): EditorDiagnosticFix | null {
  const current = contract.layouts?.find((l) => l.id === layout);
  const first = layoutRemedies(
    current as Parameters<typeof layoutRemedies>[0],
    orphansOf(text, slideId, layout, contract),
    slideId,
  );
  if (!first.length) return null;
  const to = first[0]!.to;
  return {
    label: FIX_LABELS.move(to),
    apply(now) {
      // The orphans of the text as it is now, into the same area the label names.
      const remedies = layoutRemedies(
        current as Parameters<typeof layoutRemedies>[0],
        orphansOf(now, slideId, layout, contract),
        slideId,
      ).filter((r) => r.to === to);
      if (!remedies.length)
        return {
          refusal: {
            reason: "stale",
            message: "The slide changed: nothing is left to move.",
          },
        };
      const result = applyEditorOperations(
        now,
        remedies.map((r) => r.operation),
      );
      return result.ok
        ? { text: result.text }
        : { refusal: { reason: result.reason, message: result.message } };
    },
  };
}

/** DG-365: L-413, the slide off every route, which also removes its `hidden`. */
function offRoutesFix(slideId: string): EditorDiagnosticFix {
  return {
    label: FIX_LABELS.offRoutes,
    apply(text) {
      const result = applyEditorOperations(text, [
        { op: "setSceneVisibility", id: slideId, route: "*", state: "off" },
      ]);
      return result.ok
        ? { text: result.text }
        : { refusal: { reason: result.reason, message: result.message } };
    },
  };
}

type Axis = "right" | "bottom";

/** Which edge an L-005 diagnostic says the box runs past (the compiler's wording), if any. */
function edgeOf(message: string): Axis | null {
  if (/past the region's right edge/.test(message)) return "right";
  if (/past the region's bottom edge/.test(message)) return "bottom";
  return null;
}

function insideFix(
  slideId: string,
  boxId: string,
  axis: Axis,
  chrome: readonly string[],
): EditorDiagnosticFix {
  return {
    label: axis === "right" ? FIX_LABELS.insideRight : FIX_LABELS.insideBottom,
    apply(text) {
      const read = readBoxGeometry(text, slideId, boxId, { chrome });
      if (!read.ok) return refusal(read);
      const [start, size] =
        axis === "right" ? (["x", "w"] as const) : (["y", "h"] as const);
      const at = read.geometry[start];
      const extent = read.geometry[size];
      if (at === undefined || extent === undefined || at + extent <= 100)
        return {
          refusal: {
            reason: "fits",
            message: FIX_LABELS.inside,
            line: read.line,
          },
        };
      const result = setBoxGeometry(
        text,
        slideId,
        boxId,
        { [start]: 100 - extent },
        { chrome },
      );
      return result.ok ? { text: result.text } : refusal(result);
    },
  };
}

/**
 * The fix diagnostic `d` offers for `text` (the text it was computed for), or undefined when its
 * code has none or the fix would not apply to that text.
 */
export function fixFor(
  d: FixableDiagnostic,
  text: string,
  context: FixContext,
): EditorDiagnosticFix | undefined {
  const { contract } = context;
  if (!contract || !d.slideId) return undefined;
  let fix: EditorDiagnosticFix | undefined;
  if (d.code === "L-003") {
    const layout = context.layoutOf(d.slideId);
    if (!isOrphan(d, contract, layout)) return undefined;
    fix = moveFix(text, d.slideId, layout!, contract) ?? undefined;
    if (!fix) {
      const found = fittingLayout(text, d.slideId, d.region ?? null, contract);
      if ("refusal" in found) return undefined;
      fix = layoutFix(d.slideId, found.layout, contract);
    }
  } else if (d.code === "L-413") {
    fix = offRoutesFix(d.slideId);
  } else if (d.code === "L-005" && d.element) {
    const axis = edgeOf(d.message);
    if (!axis) return undefined;
    fix = insideFix(d.slideId, d.element, axis, chromeOf(contract));
  }
  if (!fix) return undefined;
  const dry = fix.apply(text);
  return "text" in dry && dry.text !== text ? fix : undefined;
}

/**
 * Runs `fix` on the current `text`: the next text to write, or the refusal to show. A fix that
 * would change nothing is a refusal too, so a click never writes an empty edit.
 */
export function runFix(
  fix: EditorDiagnosticFix,
  text: string,
): { text: string } | { refusal: FixRefusal } {
  let result: ReturnType<EditorDiagnosticFix["apply"]>;
  try {
    result = fix.apply(text);
  } catch (error) {
    return {
      refusal: {
        reason: "failed",
        message: `The fix failed: ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
  if ("refusal" in result) return result;
  if (result.text === text)
    return {
      refusal: {
        reason: "no-change",
        message: "The fix changes nothing here.",
      },
    };
  return result;
}
