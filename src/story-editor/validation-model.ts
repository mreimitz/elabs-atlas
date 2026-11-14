/**
 * DG-225 D4: the Validation tab's list, one `EditorDiagnostic[]` for the whole story from three
 * sources, ordered by slide (source order, the story's front matter first), then line.
 *
 * - **The save** (DG-221 on save): the head revision's diagnostics as the API returns them,
 *   string offsets (`range`) into the saved text, a code and stage, and the API's scoped message.
 *   Each is placed by its offset: the line, and through `locateOffset` the slide and element on
 *   it. When the text has changed since, it is re-anchored by those ids in the current text
 *   (`locate`), or dropped when its slide is gone.
 * - **The client compile**: the same compiler (`compilePresentation`, shared with the server) on
 *   the current text against the template contract, when the contract is loaded. It has the
 *   compiler's own message, region and element, and follows the text as it is typed.
 * - **The measured lint** (L-201..L-203, `slide-measure.ts`) where a slide has been measured:
 *   placed on its element's line, or its slide's first line.
 *
 * Duplicates go: a saved diagnostic with the same code on the same line as the client's is one
 * entry (the client's words, region and element). The client computes the compiler's
 * `structure` and `brand` stages itself, so once the text differs from the saved text a saved
 * diagnostic of those stages that the client no longer reports is gone already (the next save
 * confirms it). The saved `references` stage (L-3xx: the save resolves the targets, the client
 * does not) and a saved entry without a stage (the API names no `story` stage) stay until the
 * next save. With no contract loaded, every saved one stays.
 *
 * Pure: no React, no DOM except `measureCanvas`, which reads a rendered slide.
 */
import type { Diagnostic } from "../managed/guards";
import {
  compilePresentation,
  type PresentationDiagnostic,
} from "../../server/managed/story-compile.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { locate, locateOffset } from "../story/slide-source-edit";
import {
  chromeZones,
  measureSlide,
  type MeasuredDiagnostic,
} from "../story-player/slide/slide-measure";
import { fixFor, type FixContext } from "./fix-actions";
import type { EditorDiagnostic } from "./types";

/**
 * The saved stages the client computes itself, so a saved entry of these goes once the text
 * differs from the saved text. The compiler's `story` stage (L-4xx) is computed by the client
 * too, but the API's diagnostic schema has no `story` stage and drops it: a saved story-stage
 * entry arrives with no stage, so it cannot be named here and stays until the next save (unless
 * the client reports the same code on the same line).
 */
const CLIENT_STAGES = new Set(["structure", "brand"]);

/** DG-329: the note on a story that names no design. Information, never counted as a problem. */
export const USES_DEFAULT_DESIGN = "Uses the default design.";
export const USES_DEFAULT_DESIGN_CODE = "design-default";

export interface ValidationSources {
  /** The current Markdown source of the story. */
  source: string;
  /** The head revision's diagnostics and the text they point into (the last save). */
  saved?: { diagnostics: readonly Diagnostic[]; text: string } | null;
  /**
   * The template's compiled contract (`story_contract`); undefined or null while it is not
   * loaded, then the client compile does not run and no fix is offered.
   */
  contract?: Record<string, unknown> | null;
  /** The measured L-2xx of the slides measured so far (`measureCanvas`, `mergeMeasured`). */
  measured?: readonly MeasuredDiagnostic[] | null;
  /** DG-329: the contract is the tenant's default design; the story names none. */
  defaulted?: boolean;
}

/** The 1-based line of string offset `offset` in `text`. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (
    let i = text.indexOf("\n");
    i !== -1 && i < end;
    i = text.indexOf("\n", i + 1)
  )
    line++;
  return line;
}

const severityOf = (severity: string): EditorDiagnostic["severity"] =>
  severity === "error" ? "error" : "warn";

/** `d` without its undefined fields, so equal entries compare equal. */
function compact(d: EditorDiagnostic): EditorDiagnostic {
  const out = { ...d } as Record<string, unknown>;
  for (const key of Object.keys(out))
    if (out[key] === undefined) delete out[key];
  return out as unknown as EditorDiagnostic;
}

/** The first line of slide `slideId` in `text`, or undefined when it has no such slide. */
function slideLine(text: string, slideId: string): number | undefined {
  const found = locate(text, slideId);
  return found.ok ? found.location.line : undefined;
}

/** A compiler diagnostic as the tab lists it. */
function fromCompiler(d: PresentationDiagnostic): EditorDiagnostic {
  return compact({
    code: d.code,
    severity: severityOf(d.severity),
    message: d.message,
    slideId: d.slide ?? undefined,
    line: d.range?.line,
    region: d.region ?? undefined,
    element: d.element ?? undefined,
  });
}

/** A measured diagnostic, on its element's line (else its slide's); null when its slide is gone. */
function fromMeasured(
  d: MeasuredDiagnostic,
  source: string,
): EditorDiagnostic | null {
  if (!d.slide) return null;
  const at = d.element ? locate(source, d.slide, d.element) : null;
  const line = at?.ok ? at.location.line : slideLine(source, d.slide);
  if (line === undefined) return null;
  return compact({
    code: d.code,
    severity: d.severity,
    message: d.message,
    slideId: d.slide,
    line,
    region: d.region ?? undefined,
    element: d.element ?? undefined,
  });
}

/**
 * A saved diagnostic placed in the current text: its line, slide and element. Null when it was
 * on a slide the current text no longer has.
 */
function fromSaved(
  d: Diagnostic,
  savedText: string,
  source: string,
): (EditorDiagnostic & { stage?: string }) | null {
  const base = {
    code: d.code ?? "",
    severity: severityOf(d.severity),
    message: d.message,
    stage: d.stage,
  };
  if (!d.range) return compact(base);
  const offset = d.range[0];
  const savedLine = lineAt(savedText, offset);
  const position = locateOffset(savedText, offset);
  const slideId = position?.slideId ?? undefined;
  const element = position?.nodeId ?? undefined;
  if (savedText === source)
    return compact({ ...base, slideId, element, line: savedLine });
  if (!slideId)
    // Before the first slide: the front matter, where lines do not move with slide edits.
    return compact({ ...base, line: savedLine });
  if (element) {
    const now = locate(source, slideId, element);
    if (now.ok) {
      const then = locate(savedText, slideId, element);
      const shift = then.ok ? savedLine - then.location.line : 0;
      return compact({
        ...base,
        slideId,
        element,
        line: now.location.line + shift,
      });
    }
  }
  const then = slideLine(savedText, slideId);
  const now = slideLine(source, slideId);
  if (now === undefined) return null;
  return compact({
    ...base,
    slideId,
    line: now + (then === undefined ? 0 : savedLine - then),
  });
}

/** The slide order of `source`: slide id → its index. */
function slideOrder(source: string): Map<string, number> {
  const order = new Map<string, number>();
  for (const slide of parsePresentation(source).slides) {
    const id = slide.attributes.id;
    if (id && !order.has(id)) order.set(id, slide.index);
  }
  return order;
}

/** Every diagnostic of the story, merged from the save, the client compile and the measurements. */
export function editorDiagnostics({
  source,
  saved,
  contract,
  measured,
  defaulted,
}: ValidationSources): EditorDiagnostic[] {
  const out: EditorDiagnostic[] = [];
  const seen = new Set<string>();
  const add = (d: EditorDiagnostic, key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push(d);
  };
  const full = (d: EditorDiagnostic) =>
    [d.code, d.slideId ?? "", d.line ?? "", d.element ?? "", d.message].join(
      "|",
    );
  // Saved and client entries are one when code and line agree (the API's message is scoped).
  const placed = (d: EditorDiagnostic) =>
    `${d.code}@${d.slideId ?? ""}:${d.line ?? ""}`;

  const hasContract = !!contract && typeof contract === "object";
  const placedClient = new Set<string>();
  if (hasContract) {
    const compiled = compilePresentation(source, contract, null, {
      purpose: "save",
      defaultTemplate: defaulted === true,
    });
    const layouts = new Map<string, string>();
    for (const slide of compiled.slides)
      if (slide.id) layouts.set(slide.id, slide.layout);
    const context: FixContext = {
      contract,
      layoutOf: (slideId) => layouts.get(slideId),
    };
    for (const raw of compiled.diagnostics) {
      const d = fromCompiler(raw);
      const fix = fixFor(d, source, context);
      if (fix) d.fix = fix;
      placedClient.add(placed(d));
      add(d, full(d));
    }
  }

  if (saved)
    for (const raw of saved.diagnostics) {
      const d = fromSaved(raw, saved.text, source);
      if (!d) continue;
      const { stage, ...entry } = d;
      // Saved before the default design drew it: "names no template" is no longer so.
      if (
        defaulted &&
        entry.code === "L-001" &&
        /names no template/.test(entry.message)
      )
        continue;
      if (hasContract) {
        if (placedClient.has(placed(entry))) continue;
        if (
          saved.text !== source &&
          stage !== undefined &&
          CLIENT_STAGES.has(stage)
        )
          continue;
      }
      add(entry, `${placed(entry)}|saved|${entry.message}`);
    }

  for (const raw of measured ?? []) {
    const d = fromMeasured(raw, source);
    if (d) add(d, full(d));
  }

  if (defaulted)
    add(
      {
        code: USES_DEFAULT_DESIGN_CODE,
        severity: "info",
        message: USES_DEFAULT_DESIGN,
      },
      USES_DEFAULT_DESIGN_CODE,
    );

  const order = slideOrder(source);
  const rank = (d: EditorDiagnostic) =>
    d.slideId === undefined
      ? -1
      : (order.get(d.slideId) ?? Number.MAX_SAFE_INTEGER);
  return out
    .map((d, index) => ({ d, index }))
    .sort(
      (a, b) =>
        rank(a.d) - rank(b.d) ||
        (a.d.line ?? 0) - (b.d.line ?? 0) ||
        a.index - b.index,
    )
    .map(({ d }) => d);
}

/** The counts the story panel's Validation tab badge shows. */
export function validationCount(diagnostics: readonly EditorDiagnostic[]): {
  errors: number;
  warnings: number;
  total: number;
} {
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warn").length;
  return { errors, warnings, total: errors + warnings };
}

/**
 * The measured L-2xx of the slide presented on `canvas` (`SlideStage`'s `onCanvas`), at the beat
 * it shows: empty without a canvas or a rendered slide. `size` is the template's canvas
 * (`canvasOf(manifest)` in slide-view.tsx). The caller measures after the slide's fonts are ready
 * and keeps each slide's latest result (`mergeMeasured` for several beats).
 */
export function measureCanvas(
  canvas: HTMLElement | null,
  manifest: TemplateManifest,
  size: { width: number; height: number },
): MeasuredDiagnostic[] {
  const slide = canvas?.querySelector(".pr-slide");
  if (!slide) return [];
  return measureSlide(slide, chromeZones(manifest), size);
}
