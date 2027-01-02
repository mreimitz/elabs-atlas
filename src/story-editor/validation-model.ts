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
  MORE_FINDINGS,
  type PresentationDiagnostic,
} from "../../server/managed/story-compile.mjs";
import { readBrand } from "../spec/brand-rules.mjs";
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
   * The template's compiled contract (`story` (verb contract)); undefined or null while it is not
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

/** Whether the story's front matter says `brand: off`, as the compiler reads it. */
function isOffBrand(source: string): boolean {
  const front = parsePresentation(source).frontMatter;
  return readBrand(front === null ? {} : front.data).state === "off";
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

  // Off brand, "use the design's colours" is no advice. The waiting screen stays on brand.
  if (isOffBrand(source))
    for (const d of out)
      if (d.code === "L-103" && !/waiting screen/i.test(d.message))
        d.offBrand = true;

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

/**
 * DG-365: a problem as the Slides view words it: a sentence (a capital first, a full stop last),
 * with no code and no line. Codes and lines are the Source view's (its problem list and the
 * entries' data attributes keep them); a leading code ("L-003: ") or a trailing line reference
 * ("(line 12)", "at line 12") in the message is dropped here.
 */
export function validationSentence(message: string): string {
  let text = message
    .trim()
    .replace(/^\[?[A-Z]{1,3}-\d{2,4}\]?\s*[:·-]?\s*/, "")
    .replace(/\s*\((?:at |on )?line \d+(?::\d+)?\)\s*/gi, " ")
    .replace(/,?\s+(?:at|on) line \d+(?::\d+)?(?=[.!?]?$)/i, "")
    .trim();
  if (!text) return message.trim();
  text = text[0]!.toUpperCase() + text.slice(1);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** The fields a problem is worded and acted on by (an `EditorDiagnostic`'s). */
export interface WordedProblem {
  code: string;
  severity: EditorDiagnostic["severity"];
  message: string;
  region?: string;
  line?: number;
  offBrand?: boolean;
}

/** A region as a sentence names it: its design name in quotes, the default region plainly. */
const area = (region: string | undefined) =>
  region ? `the “${region.replace(/-/g, " ")}” area` : "the main area";
const Area = (region: string | undefined) => {
  const text = area(region);
  return text[0]!.toUpperCase() + text.slice(1);
};

/**
 * DG-365 (RS-32 D8): what the Slides view says for each diagnostic code, in a sentence for a
 * person. The compiler's message is read only to tell the cases of one code apart (never shown:
 * it names ids, lines and attributes); the region's design name is the only detail a sentence
 * carries. Codes, lines and the compiler's words stay in Source.
 */
const SENTENCES: Record<string, (d: WordedProblem) => string> = {
  "L-001": (d) =>
    /names no template/.test(d.message)
      ? "This story does not name a design yet."
      : "The story's settings at the top of its source need a change.",
  "L-002": () => "This slide's layout is not one the design offers.",
  "L-003": (d) =>
    /is required\.$/.test(d.message)
      ? `${Area(d.region)} of this slide is empty; this layout needs text there.`
      : /has no default region/.test(d.message) || d.region === undefined
        ? "This layout has no main area for the slide's text, so it is not shown."
        : `This layout has no place for the text in ${area(d.region)}, so it is not shown.`,
  "L-004": (d) =>
    /over 90 %/.test(d.message)
      ? `The text in ${area(d.region)} is close to the length the design allows.`
      : /at least/.test(d.message)
        ? `The list in ${area(d.region)} needs more items.`
        : / items;| lines;/.test(d.message)
          ? `${Area(d.region)} holds more items than the design allows.`
          : `The text in ${area(d.region)} is longer than the design allows.`,
  "L-005": (d) =>
    /past the region's (right|bottom) edge/.test(d.message)
      ? "A box runs past the edge of its area."
      : /directly in a region|not positionable|cannot hold boxes/.test(
            d.message,
          )
        ? "A box is in an area that does not take boxes."
        : "A box's position or size is missing or out of range.",
  "L-006": (d) =>
    /Unknown primitive/.test(d.message)
      ? "This slide uses an element the design does not have."
      : "Part of this slide is written in a form the design does not know.",
  "L-007": () =>
    "A transition or animation on this slide is not one the design offers.",
  "L-008": (d) =>
    `${Area(d.region)} holds more boxes or cards than the design recommends.`,
  "L-009": () => "A build step on this slide is not written correctly.",
  "L-010": () =>
    "Two elements on this slide share a name, or a name is not valid.",
  "L-101": () =>
    "Custom HTML on this slide uses something the design does not allow.",
  "L-102": () => "A style on this slide is not one the design offers.",
  "L-103": (d) =>
    d.offBrand
      ? "This colour is not accepted here. A slide takes a text or background colour written in a style, as a hex or RGB value; titles and the story’s details take none."
      : "A colour is written directly here; use one of the design's colours.",
  "L-104": () =>
    "A font or text size is written directly here; use the design's text sizes.",
  "L-105": () =>
    "A picture or icon on this slide is not from the design or the workspace.",
  "L-106": () =>
    "This slide mixes more text sizes or accent colours than the design recommends.",
  "L-107": () => "The title runs longer than two lines.",
  "L-108": () => "The title highlights more than one phrase.",
  "L-109": () => "Some text does not stand out enough from its background.",
  "L-110": () =>
    "The design's fixed parts, such as its artwork, are moved or changed on this slide.",
  "L-111": () =>
    "An arrow's label or a legend here is longer or fuller than the design allows.",
  "L-201": (d) =>
    d.region
      ? `The text runs past the edge of ${area(d.region)}.`
      : "Text runs past the edge of its area.",
  "L-202": () =>
    "Something covers the design's fixed parts or reaches past the slide's edge.",
  "L-203": () => "Boxes overlap each other, or something is too small to see.",
  "L-204": () =>
    "A picture is shown larger than its own size and may look blurred.",
  "L-301": () => "This slide shows something that is a draft or restricted.",
  "L-302": () => "Two slides show each other, so neither can be drawn.",
  "L-303": () => "Something shown here is out of date or was withdrawn.",
  "L-311": () => "Something this story shows is not available.",
  "L-312": () => "Shared sections link each other in a circle.",
  "L-313": () => "Something this story shows was withdrawn at its source.",
  "L-314": () => "Shared sections are nested too deeply.",
  "L-315": () => "This story shows more than can be gathered at once.",
  "L-316": () => "A path through a shared section is no longer offered.",
  "L-317": () =>
    "A beat names a part or a state its illustration's figure does not have.",
  "L-401": () =>
    "Two elements of the story share a name, or a name is not valid.",
  "L-402": () =>
    "A connection, section or route points to a scene the story does not have.",
  "L-403": () => "A scene has more than one way to continue.",
  "L-404": () => "The scenes' continue connections go round in a circle.",
  "L-405": () => "No route reaches this scene.",
  "L-406": () => "A route stops at something that is not in this story.",
  "L-407": () => "A section exit is used that its section does not declare.",
  "L-408": () => "The story needs exactly one main route.",
  "L-409": () => "A demo scene has nothing to show when the demo cannot run.",
  "L-410": () => "A scene has a type the story does not know.",
  "L-411": () => "An optional stop is not one of its route's stops.",
  "L-412": () =>
    "The story map keeps a place for something the story does not have.",
  "L-413": () =>
    "This slide is marked hidden, but in a story with routes a slide is hidden by taking it off the routes.",
  "L-414": () =>
    "This slide's time on screen is not a whole number of seconds within the allowed range, so it uses the story's default.",
  "L-415": () =>
    "This demo's open setting is neither frame nor tab, so the demo is shown inside the story.",
  "L-501": () => "A section's scenes are not all connected to each other.",
  "L-502": () => "A section is missing something it needs to be filled in.",
  "L-503": () => "A section is given a value it does not take.",
  "L-504": () =>
    "A section in a sequence leads somewhere else when it ends; Continue follows the sequence.",
  [USES_DEFAULT_DESIGN_CODE]: () => USES_DEFAULT_DESIGN,
};

/** The sentence for a code with no sentence of its own (rare: the save's generic codes). */
export const GENERIC_PROBLEM = {
  error: "Something here needs a change in the source.",
  warn: "Something here may need a look in the source.",
} as const;

/** Whether `code` has a sentence of its own (not the generic one). */
export const hasProblemSentence = (code: string): boolean =>
  Object.hasOwn(SENTENCES, code);

/**
 * DG-365 (RS-32 D8): a problem as the Slides view says it, in a sentence with no code, no line
 * and none of the compiler's words. A code without a sentence of its own gets the generic one.
 */
export function problemSentence(d: WordedProblem): string {
  // DG-SLOW: that there are more findings than listed is said as the compiler says it.
  if (!d.code && MORE_FINDINGS.test(d.message)) return d.message;
  const own = SENTENCES[d.code];
  if (own) return own(d);
  return d.severity === "error" ? GENERIC_PROBLEM.error : GENERIC_PROBLEM.warn;
}

export const PROBLEM_ACTION_LABELS = {
  showInSource: "Show in Source",
} as const;

/** What a problem row offers in the Slides view: its fix, else Show in Source at its line. */
export type ProblemAction =
  | { kind: "fix"; label: string }
  | { kind: "source"; label: string; line: number };

/**
 * The action of problem `d`: its repair when it has one (`fixFor`), else Show in Source at its
 * line (the first line when it has none). A note (`info`) is no problem and offers none.
 */
export function problemAction(d: EditorDiagnostic): ProblemAction | null {
  if (d.severity === "info") return null;
  if (d.fix) return { kind: "fix", label: d.fix.label };
  return {
    kind: "source",
    label: PROBLEM_ACTION_LABELS.showInSource,
    line: d.line ?? 1,
  };
}
