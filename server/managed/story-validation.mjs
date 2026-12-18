import { compilePresentation } from "./story-compile.mjs";
import { SECTION_CODES } from "./story-diagnostics.mjs";
import { compileStory } from "./story-envelope.mjs";
import { parsePresentation } from "./story-source.mjs";
import { storyFormulaWarnings } from "./formula-diagnostics.mjs";

/**
 * DG-227: the story validation the hosted MCP story tools answer with (`story` (verb validate),
 * verb create's dry run, `story` (verb read)). One pure pass of the shared story compiler
 * (story-compile.mjs `compilePresentation`, the same pass a story save runs in
 * content-compatibility.mjs), so a fixture validates here exactly as tests/fixtures expect it.
 *
 * Diagnostics keep the compiler's shape (the MCP story tools' contract): `{ code, severity
 * ("error" | "warn"), stage, slide, region, element, range ({ line, column } | null),
 * message, repair? }`. The static compiler never reports a measured (L-2xx) rule; references
 * (L-3xx) are checked only when a resolver is given; the story stage (L-4xx) reads the
 * `story:` envelope, its shared sections through `resolver.resolveSection` when given.
 *
 * Imports only the compiler, the envelope compiler and the slide parser: no store, no
 * filesystem, no transport.
 */
export function validateStory(
  text,
  { contract = null, resolver, purpose, defaultTemplate = false } = {},
) {
  if (typeof text !== "string") throw new TypeError("Story text is required.");
  // DG-329: `contract` is the tenant's default design, the text names none (as a save compiles).
  const { slides, diagnostics: compiled } = compilePresentation(
    text,
    contract,
    resolver,
    purpose ? { purpose, defaultTemplate } : { defaultTemplate },
  );
  // The envelope as the manifest (story-resolution.mjs) and the reference pins
  // (story-references.mjs) read it: over the parser's slide index, whose slide titles the
  // compiled slide list does not keep.
  const { story } = compileStory(text, parsePresentation(text).slides, {
    resolveSection:
      typeof resolver?.resolveSection === "function"
        ? (link) => resolver.resolveSection(link)
        : undefined,
  });
  // DG-596 (M7): the `:value` and `:calc` problems of the text follow, as warnings: a save with
  // a broken calculation goes through, as the browser's does, and the reader sees "—".
  const diagnostics = [...compiled, ...storyFormulaWarnings(text)];
  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  return {
    valid: errorCount === 0,
    diagnosticCount: diagnostics.length,
    errorCount,
    diagnostics,
    slides,
    story,
  };
}

/** The slide index of a compiled story: id, layout and title per slide, in order. */
export function slideIndex(slides) {
  return (slides ?? []).map((slide, index) => ({
    index,
    id: slide.id ?? null,
    layout: slide.layout ?? null,
    title: typeof slide.title === "string" ? slide.title : null,
  }));
}

/**
 * A compact summary of a compiled `story:` envelope (null when the story has none): counts
 * and ids of scenes, sections, routes and connections, the default route's id.
 */
export function storySummary(story) {
  if (!story) return null;
  const ids = (items) => (items ?? []).map((item) => item.id ?? null);
  return {
    scenes: ids(story.scenes),
    sections: (story.sections ?? []).map((section) => ({
      id: section.id ?? null,
      kind: section.kind ?? null,
    })),
    routes: (story.routes ?? []).map((route) => ({
      id: route.id ?? null,
      title: route.title ?? null,
      default: route.default === true,
      stops: route.stops ?? [],
    })),
    connectionCount: (story.connections ?? []).length,
    defaultRoute: story.defaultRoute ?? null,
  };
}

/** The shared compiler's stages; a dry run's diagnostic of any other stage is the store's own. */
const COMPILER_STAGES = new Set([
  "structure",
  "brand",
  "measured",
  "references",
  "story",
]);

/**
 * A store `Validation` diagnostic (`{ stage, code, severity: "error" | "warning", path,
 * message }`, a dry-run save or create; `info` and `warning` become `warn`) in the compiler's shape, or null when it is one of the
 * compiler's own (the dry run compiled the same text, so those are already reported). DG-294:
 * a section instance tree finding (story-diagnostics.mjs `SECTION_CODES`) is kept: only the
 * server's save runs that tree, over the linked sources the saver reads.
 */
export function fromStoreDiagnostic(diagnostic) {
  if (
    COMPILER_STAGES.has(diagnostic?.stage) &&
    !Object.hasOwn(SECTION_CODES, String(diagnostic?.code ?? ""))
  )
    return null;
  return {
    code: String(diagnostic?.code ?? ""),
    severity: diagnostic?.severity === "error" ? "error" : "warn",
    stage: String(diagnostic?.stage ?? "dependencies"),
    slide: null,
    region: null,
    element: null,
    range: null,
    message: String(diagnostic?.message ?? ""),
  };
}

/**
 * DG-294: the section instance tree findings among store diagnostics (a save's revision, or a
 * refused save's), in the compiler's shape; the story tools add them to the compiler's own,
 * which never include them.
 */
export function sectionFindings(store) {
  return (Array.isArray(store) ? store : [])
    .filter((d) => Object.hasOwn(SECTION_CODES, String(d?.code ?? "")))
    .map(fromStoreDiagnostic)
    .filter(Boolean);
}
