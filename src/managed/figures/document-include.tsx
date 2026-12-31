/**
 * DG-142 step 4: `::include{ref=ws/<doc>}` (and `section=<id>`) of a Markdown document, drawn as
 * the document's own text. The included document's text is read through the part reader
 * (`part-content.ts`: the existing authorized snapshot read, with exactly the resolver's
 * `revisionId` / `publicationId`, never anything from the text) when the include nears the
 * viewport; until then its placeholder stands in its place. The text is cut and re-levelled by
 * the pure include module (`includedPart`: the whole body under `under`, or the named section
 * with its heading at `under + 1`) and drawn with the same extensions as the page's own body,
 * built from the cut text and the resolver's nested embeds re-indexed to it: nested figures,
 * cards, documentation, includes and placeholders come from the embed dispatcher with their
 * nested statuses, and its `asset:` images load from the included part, never the host. The host
 * rebuilds its entries on every keystroke; the read, the cut and the drawn text are keyed on the
 * values that stay the same meanwhile (`includeInputs`), so typing around an include neither cuts
 * nor draws it (or anything nested in it) again. The whole included text is parsed once per part
 * and text (`sourceParse`, bounded like the part reader), however many of its sections a page
 * includes.
 *
 * A read failure shows the placeholder with the "could not be loaded" note, a section that is no
 * longer there the placeholder with the missing-section note. A written `section=` that is not a
 * valid heading id shows the missing-section note too, and reads nothing (never the whole
 * document).
 *
 * DG-146 step 5: `part=<path>` with a research-bundle path (`notes/…`, `outputs/…`, `sources/…`)
 * on a `doc` draws that part's body only, as a section is drawn (`includedPart`: never its marker
 * or front matter, re-levelled under the include); a whole include of a bundle draws its topic
 * body and then every part body in reading order, from the same call. A part the document does not
 * have (or a document that is no bundle) shows the missing-part note; a cut that cannot be closed
 * (`includedPart` null although the section or part is there, which `includedStretches` tells)
 * shows the unbalanced note. A `part=` that is no bundle path, `part=documentation` on a doc, and
 * `section=` with `part=` together keep the plain placeholder (`part=documentation` of a diagram
 * or component is DG-138's component). Whatever the resolver said, an
 * include in a text already `DOCUMENT_BUDGETS.includeDepth` includes deep, or of a document
 * already on the include path, shows the too-deep or cycle placeholder and reads nothing.
 *
 * The embed dispatcher imports this file, and the body extension imports the dispatcher, so this
 * file never imports the body extension: the extension hands its builder down through
 * `IncludeHost` (React context), with the include path.
 */
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  DocumentationMarkdown,
  type MarkdownExtension,
} from "../../documentation/documentation-markdown";
import {
  INCLUDE_NOTES,
  includeTitle,
  includedPart,
  includedStretches,
} from "../../../server/managed/document-includes.mjs";
import {
  DOCUMENT_BUDGETS,
  documentBodyStart,
  parseDocumentBody,
  type ParsedDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { includedAssetSource } from "../document-asset-images-extension";
import { ConvertedChartsProvider } from "../converted-charts";
import type { ConvertedChart } from "../guards";
import type { AssetSource } from "../document-assets";
import type {
  DocumentReferences,
  EmbedEntry,
  EmbedPartIdentity,
  ResolvedEmbed,
} from "../document-embeds";
import { EmbedPlaceholder, NotedPlaceholder } from "./embed-placeholder";
import { useFigureDisplay } from "./figure-display";
import { IncludedPassage } from "./include-provenance";
import {
  PART_CONTENT_LIMIT,
  usePartContent,
  type PartContentState,
} from "./part-content";
import { FigureOrderScope } from "./figure-lightbox";
import type { Archetype } from "../document-web/archetype";
import { hubBlocksExtension } from "../document-web/hub-blocks-extension";
import {
  hostHeadingOffset,
  webIncludeAttributes,
} from "../document-web/include-headings";

/** Builds the extensions of a text drawn as a document body (the page's own builder). */
export type IncludeExtensions = (
  text: string,
  references: DocumentReferences,
  options: { images: AssetSource; under: number },
) => readonly MarkdownExtension[];

export interface IncludeScope {
  /** The documents on the include path: the page's own (when known), then each included one. */
  readonly path: readonly string[];
  /** How many includes deep the text being drawn is: 0 for the page's own body. */
  readonly depth: number;
  /** The page's extension builder; null outside a document preview. */
  readonly extensions: IncludeExtensions | null;
}

const PAGE: IncludeScope = { path: [], depth: 0, extensions: null };
const Scope = createContext<IncludeScope>(PAGE);

/**
 * DG-247: the extension that lays an included text out as the page's presentation does, run
 * after the text's own; the Web presentation provides it (`includedWebLayoutExtension`), every
 * other view none.
 */
export const IncludeLayoutContext = createContext<
  ((text: string) => MarkdownExtension) | null
>(null);

/**
 * DG-377 (RS-33 contract 4 section 4): the Web presentation's include heading rules, given by the
 * page (`LivePreview`) and, inside an included text, by that text's body. `text` is the text the
 * includes drawn here stand in (their directive offsets are in it), `archetype` the page's. M1:
 * an include right under a heading draws no title (`webIncludeAttributes`); M2 (a hub) and the
 * directory and routes blocks: an included text is drawn with the hub blocks too. Null (every
 * other view: the Pages view, the PDF, the visual editor): neither, as before.
 */
export interface WebIncludeRules {
  readonly text: string;
  readonly archetype: Archetype;
}

export const WebIncludeRulesContext = createContext<WebIncludeRules | null>(
  null,
);

/**
 * Set by the body extension around each include it draws: in the page's own body it starts the
 * include path at the page's document; inside an included text the path already runs.
 */
export function IncludeHost({
  documentId,
  extensions,
  children,
}: {
  documentId: string | null;
  extensions: IncludeExtensions;
  children?: ReactNode;
}) {
  const outer = useContext(Scope);
  const value = useMemo<IncludeScope>(
    () => ({ path: documentId ? [documentId] : [], depth: 0, extensions }),
    [documentId, extensions],
  );
  if (outer.extensions) return <>{children}</>;
  return <Scope.Provider value={value}>{children}</Scope.Provider>;
}

/**
 * An include this component draws: a whole document, a section, or (DG-146) a part of a document.
 * As the server does, any `part=` the parser kept on a resolved `doc` names a bundle part: one the
 * document does not have (`part=documentation`, `Notes/a`) shows the missing-part note. A written
 * `part=` with a written `section=`, or one the parser rejected, keeps the plain placeholder
 * (`part=documentation` of a diagram or component is DG-138's component).
 */
export function isDocumentInclude(entry: EmbedEntry): boolean {
  return (
    entry.directive === "include" &&
    (entry.state === "published" ||
      entry.state === "draft" ||
      entry.state === "withdrawn") &&
    entry.target?.kind === "doc" &&
    entry.part !== undefined &&
    ((entry.attributes?.part === undefined && !entry.written?.part) ||
      (entry.attributes?.part !== undefined &&
        entry.written?.part === true &&
        !entry.written.section))
  );
}

/** The part path a document include names (any kept value; the document may not have it), or null. */
const partPath = (entry: IncludeTarget): string | null =>
  entry.written?.part === true ? (entry.attributes?.part ?? null) : null;

/**
 * DG-185: the include places a whole document (no section, no part): by default it starts a new
 * page in the pages view and the PDF (`markPageStarts`).
 */
export const isWholeInclude = (
  entry: Pick<EmbedEntry, "attributes" | "written">,
) =>
  entry.attributes?.section === undefined &&
  entry.attributes?.part === undefined &&
  !entry.written?.section &&
  !entry.written?.part;

/**
 * Owner request 2026-10-21: the include starts a new page: as its `newpage` says, else when it
 * places a whole document.
 */
export const startsNewPage = (
  entry: Pick<EmbedEntry, "attributes" | "written">,
) => entry.attributes?.newpage ?? isWholeInclude(entry);

/**
 * A `section=` the parser rejected (`Intro`, `s_1`, empty, over 64 characters): written, with no
 * valid value kept. It names no section of the document, so the include reads nothing.
 */
function invalidSection(entry: IncludeTarget): boolean {
  return (
    entry.written?.section === true && entry.attributes?.section === undefined
  );
}

/**
 * The fields of an include's entry its read and its cut depend on, and nothing else; `title` the
 * heading a whole document is placed under (DG-185, `includeTitle`), absent for none;
 * `droppedTitles` (DG-377 M1, the Web view only) the words an opening heading that is the title
 * has, which is then not drawn (`includedPart`), absent elsewhere.
 */
export type IncludeTarget = Pick<
  EmbedEntry,
  "state" | "part" | "attributes" | "written" | "embeds"
> & { title?: string; droppedTitles?: readonly string[] };

/**
 * Those fields as plain values. The host rebuilds its entries on every keystroke, but these stay
 * the same while the include and its resolved references do (`embeds` is the resolver's own
 * array), so the include is cut and drawn again only when one of them changes.
 */
export function includeInputs(entry: EmbedEntry) {
  return [
    entry.state,
    entry.part?.documentId,
    entry.part?.revisionId,
    entry.part?.publicationId,
    entry.attributes?.section,
    entry.written?.section === true,
    entry.embeds,
    entry.attributes?.part,
    entry.written?.part === true,
    includeTitle(entry.attributes ?? {}, entry.target?.title),
  ] as const;
}

/**
 * The entry's `IncludeTarget`: one object while its `includeInputs` and `droppedTitles` (one
 * value per word list) stay the same.
 */
function useIncludeTarget(
  entry: EmbedEntry,
  droppedTitles: readonly string[] | null = null,
): IncludeTarget {
  const dropped = droppedTitles ? JSON.stringify(droppedTitles) : null;
  const [
    state,
    documentId,
    revisionId,
    publicationId,
    section,
    written,
    embeds,
    partName,
    partWritten,
    title,
  ] = includeInputs(entry);
  return useMemo(
    () => ({
      state,
      ...(documentId && revisionId
        ? {
            part: {
              documentId,
              revisionId,
              publicationId: publicationId ?? null,
            },
          }
        : {}),
      ...(section !== undefined || partName !== undefined
        ? {
            attributes: {
              ...(section !== undefined ? { section } : {}),
              ...(partName !== undefined ? { part: partName } : {}),
            },
          }
        : {}),
      ...(written || partWritten
        ? {
            written: {
              ...(written ? { section: true as const } : {}),
              ...(partWritten ? { part: true as const } : {}),
            },
          }
        : {}),
      ...(embeds ? { embeds } : {}),
      ...(title !== null ? { title } : {}),
      ...(dropped !== null
        ? { droppedTitles: JSON.parse(dropped) as string[] }
        : {}),
    }),
    [
      dropped,
      state,
      documentId,
      revisionId,
      publicationId,
      section,
      written,
      embeds,
      partName,
      partWritten,
      title,
    ],
  );
}

/** The whole included text's own parse, from its body start. */
export type IncludeSourceParser = (text: string) => ParsedDocumentBody;

const parseSource: IncludeSourceParser = (text) =>
  parseDocumentBody(text, documentBodyStart(text));
let sourceParser: IncludeSourceParser | null = null;

/**
 * The whole-text parses of the most recently cut included parts, keyed by the part's ids (the
 * least recently used first), each with the text it is the parse of. Every include of the same
 * part shares one parse, however many sections of it a page includes; a different text under the
 * same ids is parsed anew, and only as many parts are kept as the part reader keeps contents.
 */
const sourceParses = new Map<
  string,
  { text: string; parsed: ParsedDocumentBody }
>();

/** Test seam: replaces the whole-text parse of an included text (null: the default); returns the old. */
export function replaceIncludeParser(
  next: IncludeSourceParser | null,
): IncludeSourceParser | null {
  const old = sourceParser;
  sourceParser = next;
  // A parse made by another parser is never handed out.
  sourceParses.clear();
  return old;
}

/** The whole included text's parse, which the cut reads its section and directives from. */
function sourceParse(
  text: string,
  part: EmbedPartIdentity | undefined,
): ParsedDocumentBody {
  const parse = sourceParser ?? parseSource;
  if (!part) return parse(text);
  const key = JSON.stringify([
    part.documentId,
    part.revisionId,
    part.publicationId ?? null,
  ]);
  const known = sourceParses.get(key);
  const entry =
    known && known.text === text ? known : { text, parsed: parse(text) };
  sourceParses.delete(key);
  sourceParses.set(key, entry);
  for (const oldest of sourceParses.keys()) {
    if (sourceParses.size <= PART_CONTENT_LIMIT) break;
    sourceParses.delete(oldest);
  }
  return entry.parsed;
}

/** The included stretch: its Markdown and the nested embeds re-indexed to it. */
export interface IncludedText {
  markdown: string;
  embeds: ResolvedEmbed[];
}

/**
 * Cuts `text` as the include names it (`includedPart`); null when its section or part is not
 * there, or the cut cannot be closed (`cutFailure` tells which). A section inside an `:::internal` block comes back wrapped in one, drawn with its mark.
 */
export function cutIncluded(
  text: string,
  entry: IncludeTarget,
  under: number,
): IncludedText | null {
  if (invalidSection(entry)) return null;
  const part = includedPart<ResolvedEmbed>(text, {
    section: entry.attributes?.section ?? null,
    part: partPath(entry),
    under,
    embeds: entry.embeds ?? [],
    title: entry.title ?? null,
    droppedTitles: entry.droppedTitles ?? null,
    parsed: sourceParse(text, entry.part),
  });
  return part ? { markdown: part.markdown, embeds: part.embeds } : null;
}

/**
 * Why `cutIncluded` found nothing: the named section or part is not there, or (the same call
 * gives null) the cut cannot be closed. `includedStretches` is the server's own rule for "there".
 */
export function cutFailure(
  text: string,
  entry: IncludeTarget,
): "missing-section" | "missing-part" | "unbalanced" {
  const path = partPath(entry);
  const there =
    !invalidSection(entry) &&
    includedStretches(
      text,
      { section: entry.attributes?.section ?? null, part: path },
      sourceParse(text, entry.part),
    ) !== null;
  if (there) return "unbalanced";
  return path !== null ? "missing-part" : "missing-section";
}

/**
 * Why an include is not read at all: no preview, the client's own depth and cycle check, or a
 * written section that is not a valid heading id.
 */
export function includeBlock(
  entry: IncludeTarget,
  scope: IncludeScope,
): "too-deep" | "cycle" | "unavailable" | "missing-section" | null {
  if (!entry.part || !scope.extensions) return "unavailable";
  if (scope.depth >= DOCUMENT_BUDGETS.includeDepth) return "too-deep";
  if (scope.path.includes(entry.part.documentId)) return "cycle";
  if (invalidSection(entry)) return "missing-section";
  return null;
}

export type IncludeOutcome =
  | { kind: "blocked"; status: "too-deep" | "cycle" | "unavailable" }
  | { kind: "waiting" }
  | { kind: "noted"; note: string }
  | { kind: "passage"; text: IncludedText };

/** What an include shows, from its scope and the state of its part's read. */
export function includeOutcome(
  entry: IncludeTarget,
  scope: IncludeScope,
  state: PartContentState,
  under: number,
): IncludeOutcome {
  const blocked = includeBlock(entry, scope);
  if (blocked === "missing-section")
    return { kind: "noted", note: INCLUDE_NOTES["missing-section"] };
  if (blocked) return { kind: "blocked", status: blocked };
  if (state.status === "failed")
    return { kind: "noted", note: INCLUDE_NOTES.unreadable };
  if (state.status !== "ready") return { kind: "waiting" };
  const text = state.content.text;
  if (typeof text !== "string")
    return { kind: "noted", note: INCLUDE_NOTES.unreadable };
  const cut = cutIncluded(text, entry, under);
  return cut
    ? { kind: "passage", text: cut }
    : { kind: "noted", note: INCLUDE_NOTES[cutFailure(text, entry)] };
}

/**
 * DG-377 M1: `entry` as the Web view draws it: with `heading=false` when it stands right under a
 * heading of `rules.text` (`webIncludeAttributes`); the entry itself without rules or when M1
 * does not apply. `droppedTitles`: for a whole include right under a heading drawn without a
 * title (M1, or the author's own `heading=false` there, which M1 would give anyway), the words
 * of the title the host heading stands for (the include's `title=` and the included document's
 * title): an opening heading with those words is not drawn either (`includedPart`). Null
 * elsewhere, and in every other view.
 */
function useWebIncludeEntry(
  entry: EmbedEntry,
  rules: WebIncludeRules | null,
): { entry: EmbedEntry; droppedTitles: readonly string[] | null } {
  const host = rules?.text ?? null;
  // The rule reads the written directive (an explicit `heading` wins); the entry's attributes are
  // the parsed ones, where `heading=false` is `false`.
  const [drops, hosted] = useMemo(
    () =>
      host === null
        ? [false, false]
        : [
            webIncludeAttributes(host, entry.offset, {}).heading === "false",
            hostHeadingOffset(host, entry.offset) !== null,
          ],
    [host, entry.offset],
  );
  const untitled = drops || (hosted && entry.attributes?.heading === false);
  // A new array per render: `useIncludeTarget` keys on its words, not on the array.
  const droppedTitles =
    untitled && isWholeInclude(entry)
      ? [entry.attributes?.title, entry.target?.title].filter(
          (one): one is string => typeof one === "string" && !!one.trim(),
        )
      : null;
  return {
    entry: drops
      ? { ...entry, attributes: { ...entry.attributes, heading: false } }
      : entry,
    droppedTitles,
  };
}

/** The entry as the placeholder of a status it may show nothing of the part for. */
function bare(entry: EmbedEntry, state: "too-deep" | "cycle"): EmbedEntry {
  return {
    offset: entry.offset,
    directive: entry.directive,
    state,
    ...(entry.internal ? { internal: true as const } : {}),
  };
}

export function DocumentInclude({
  entry,
  under = 0,
}: {
  entry: EmbedEntry;
  /** The level of the heading the include stands under (0: none). */
  under?: number;
}) {
  const scope = useContext(Scope);
  const target = useRef<HTMLDivElement>(null);
  const rules = useContext(WebIncludeRulesContext);
  const web = useWebIncludeEntry(entry, rules);
  const include = useIncludeTarget(web.entry, web.droppedTitles);
  const blocked = includeBlock(include, scope);
  // Nothing is read for a blocked include: the reader gets no part.
  const state = usePartContent(blocked ? null : (include.part ?? null), target);
  // Keyed on stable values only: the include's target (one object while its inputs stay the same,
  // however often the host's text changes around it), the scope, and the read content itself (the
  // reader keeps one object per part). The text is cut once per content, not once per keystroke.
  const content = state.status === "ready" ? state.content : null;
  const failed = state.status === "failed";
  const outcome = useMemo(
    () =>
      includeOutcome(
        include,
        scope,
        content
          ? { status: "ready", content }
          : { status: failed ? "failed" : "waiting" },
        under,
      ),
    [include, scope, content, failed, under],
  );
  switch (outcome.kind) {
    case "blocked":
      return outcome.status === "unavailable" ? (
        <EmbedPlaceholder entry={entry} />
      ) : (
        <EmbedPlaceholder entry={bare(entry, outcome.status)} />
      );
    case "waiting":
      return <EmbedPlaceholder entry={entry} ref={target} />;
    case "noted":
      return <NotedPlaceholder entry={entry} note={outcome.note} />;
    default:
      return (
        <IncludedBody
          entry={entry}
          part={include.part!}
          text={outcome.text}
          charts={content?.convertedCharts}
          under={under}
          scope={scope}
          passage={target}
        />
      );
  }
}

/**
 * The references an included text is drawn with: its own part's, its own embeds and the `images`
 * of its include entry (never the host's), so its `ws/` images resolve from the entry that
 * resolved them.
 */
export function includedReferences(
  part: EmbedPartIdentity,
  text: Pick<IncludedText, "embeds">,
  images: DocumentReferences["images"],
): DocumentReferences {
  return {
    view: "live",
    documentId: part.documentId,
    revisionId: part.revisionId,
    publicationId: part.publicationId,
    changedSinceApproval: 0,
    embeds: text.embeds,
    ...(images ? { images } : {}),
  };
}

function IncludedBody({
  entry,
  part,
  text,
  charts,
  under,
  scope,
  passage,
}: {
  /** For the provenance card only: the host rebuilds it on every keystroke. */
  entry: EmbedEntry;
  /** The include target's part: the same object while the include reads the same part. */
  part: EmbedPartIdentity;
  text: IncludedText;
  /** DG-557: the converted charts of the included part's text. */
  charts?: ConvertedChart[];
  under: number;
  scope: IncludeScope;
  passage: RefObject<HTMLDivElement | null>;
}) {
  const build = scope.extensions!;
  const images = entry.images;
  // DG-141: a customer print shows each included text as its export filter leaves it.
  const display = useFigureDisplay();
  const shown = useMemo(
    () => display.includedText?.(text) ?? text,
    [display, text],
  );
  const layout = useContext(IncludeLayoutContext);
  const rules = useContext(WebIncludeRulesContext);
  const archetype = rules?.archetype ?? null;
  const extensions = useMemo(() => {
    const references = includedReferences(part, shown, images);
    const own = build(shown.markdown, references, {
      images: includedAssetSource(part),
      under,
    });
    // DG-377: in the Web view the included text's hub blocks (M2 in a hub), before its layout.
    const hub = archetype
      ? [hubBlocksExtension(shown.markdown, archetype)]
      : [];
    return layout ? [...own, ...hub, layout(shown.markdown)] : [...own, ...hub];
  }, [build, shown, part, under, images, layout, archetype]);
  // The includes nested in the included text stand in that text.
  const nested = useMemo<WebIncludeRules | null>(
    () => (archetype ? { text: shown.markdown, archetype } : null),
    [archetype, shown.markdown],
  );
  const inner = useMemo<IncludeScope>(
    () => ({
      path: [...scope.path, part.documentId],
      depth: scope.depth + 1,
      extensions: build,
    }),
    [scope, part.documentId, build],
  );
  // The same element while the text and its extensions are: the passage around it re-renders
  // with the host, the included text (and every include nested in it) does not.
  const body = useMemo(
    () => (
      // DG-251: the included text's figures stand where the include does among the host's.
      <FigureOrderScope at={entry.offset}>
        <DocumentationMarkdown
          text={shown.markdown}
          extensions={extensions}
          variant="document"
        />
      </FigureOrderScope>
    ),
    [shown.markdown, extensions, entry.offset],
  );
  return (
    <Scope.Provider value={inner}>
      <WebIncludeRulesContext.Provider value={nested}>
        <IncludedPassage
          entry={entry}
          ref={passage}
          newPage={startsNewPage(entry)}
        >
          {/* DG-557: the included text's own list, never the host's. */}
          <ConvertedChartsProvider charts={charts}>
            {body}
          </ConvertedChartsProvider>
        </IncludedPassage>
      </WebIncludeRulesContext.Provider>
    </Scope.Provider>
  );
}
