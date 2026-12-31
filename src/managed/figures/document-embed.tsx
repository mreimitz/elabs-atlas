/**
 * DG-138: the one component a document's embed directive renders as. It picks the component
 * per directive and state; each kind of embed lives in its own file in this folder and takes one
 * line here. Whatever has no component yet (or is restricted, a cycle, too deep, over budget,
 * or unresolved) keeps the status placeholder, which shows nothing of the part.
 *
 * Step 7: an override container's `body` (its content, drawn as safe Markdown) goes to the
 * component in place of the source text it replaces; a changed source adds the override note;
 * an internal embed carries the "Internal" mark. `under` is the level of the heading the embed
 * stands under (an included documentation's headings go below it).
 *
 * DG-142: an include of a Markdown document (whole, or one `section=`) draws its text in place
 * (`document-include.tsx`); DG-146: so is a `part=` of a `doc` (a research-bundle part, or the
 * missing-part note). `part=documentation` of a diagram or component is DG-138's component; any
 * other include of one, or a rejected `part=`, keeps the placeholder.
 *
 * DG-261: `::project` draws the project's card or its name (`project-embed.tsx`). DG-258:
 * `::product` the product's card, icon or name (`product-embed.tsx`); an include of a product's
 * documentation arrives as its document, whole (`documentBodyModel`).
 *
 * DG-554: `::chart-asset` draws the saved chart at its pinned revision (`chart-figure.tsx`).
 * DG-540: `::whiteboard` draws the board, or the part its `scope` names, likewise
 * (`whiteboard-figure.tsx`); a restricted board and one in the trash keep the board's own note.
 *
 * DG-224: `::scene` and `::section` of a story draw the scenes the resolver lists for this reader
 * (`story-part.tsx`); without a list (an older answer) they keep the placeholder.
 *
 * DG-374 fix round 3 (RS-33 contract 2 section 3): in the Web presentation a diagram, story or
 * element embed whose references have not answered yet is drawn by its own figure component
 * from the directive's request (`EmbedRequest`: its reference and attributes, document text),
 * so its frame and reserved box stand from the first render; each figure keys its remembered
 * size by that request, the same before and after the answer. Elsewhere (the Pages view, the
 * PDF, outside a Web block) it keeps the status placeholder.
 *
 * DG-165 part 8b: a diagram view block is drawn here too (`DiagramViewFigure`), as the
 * `::diagram` directive its fields stand for (`diagramViewFigure`), its target taken from the
 * body's references answer: the writer's head, a reader's publication pin. The answer missing or
 * without the target, it draws the figure's unresolved state, as `::diagram` does. It lives in
 * this module, not beside `document-block.tsx`: a module of its own that the body extension
 * imports would join the largest import cycle (`core-ui-imports.test.mjs`, the DG-219 bound), so
 * the body extension and the block page hand it to `DocumentBlock` as a draw function.
 */
import { useRef, type ReactNode } from "react";
import {
  diagramViewFigure,
  type DiagramViewModel,
} from "../../document-editor/blocks/block-assets";
import type {
  DocumentReferences,
  EmbedEntry,
  EmbedRequest,
} from "../document-embeds";
import { useWebBlock } from "../document-web/web-block-context";
import { useFigureDisplay } from "./figure-display";
import { CatalogCard } from "./catalog-card";
import { ChartFigure, ConvertedChartFigure } from "./chart-figure";
import { useConvertedCharts } from "../converted-charts";
import { DiagramFigure } from "./diagram-figure";
import { DocumentInclude, isDocumentInclude } from "./document-include";
import { DocumentationPart } from "./documentation-part";
import { ElementCard } from "./element-card";
import { EmbedPlaceholder } from "./embed-placeholder";
import { InternalEmbed } from "./internal-mark";
import { OverrideNote } from "./override";
import { usePartContent } from "./part-content";
import { ProductEmbed } from "./product-embed";
import { ProjectEmbed } from "./project-embed";
import { StoryFigure } from "./story-figure";
import { StoryPart } from "./story-part";
import { WhiteboardFigure, WhiteboardNote } from "./whiteboard-figure";

/** The figures a Web presentation draws before their references answer. */
const PENDING_FIGURES: ReadonlySet<string> = new Set([
  "diagram",
  "story",
  "element",
]);

/**
 * An unresolved embed: in a Web block (not on paper) a figure directive is its figure, waiting,
 * drawn from the directive's own request; everything else keeps the status placeholder.
 *
 * A plain function, not a component: `EmbedContent` returns the waiting figure at the place the
 * resolved one takes, so React keeps the one figure (its element, reserved box, number and focus)
 * when the reference answers, instead of replacing it (craft proof walk, 2026-11-24).
 */
function unresolvedEmbed({
  entry,
  request,
  body,
  web,
}: {
  entry: EmbedEntry;
  request?: EmbedRequest;
  body?: ReactNode;
  /** In a Web block and not on paper. */
  web: boolean;
}): ReactNode {
  if (!web || !request || !PENDING_FIGURES.has(entry.directive))
    return <EmbedPlaceholder entry={entry} />;
  const waiting: EmbedEntry = { ...entry, attributes: request.attributes };
  switch (entry.directive) {
    case "diagram":
      return (
        <DiagramFigure entry={waiting} caption={body} sizeRef={request.ref} />
      );
    case "story":
      return (
        <StoryFigure entry={waiting} override={body} sizeRef={request.ref} />
      );
    default:
      return (
        <ElementCard entry={waiting} description={body} sizeRef={request.ref} />
      );
  }
}

function EmbedContent({
  entry,
  request,
  body,
  under,
}: {
  entry: EmbedEntry;
  request?: EmbedRequest;
  body?: ReactNode;
  under: number;
}) {
  const block = useWebBlock();
  const paper = useFigureDisplay().paper === true;
  const sizeRef = request?.ref;
  // DG-540: a board the reader may not open, or that is in the trash, shows only its note.
  if (
    entry.directive === "whiteboard" &&
    (entry.state === "restricted" || entry.state === "withdrawn")
  )
    return <WhiteboardNote entry={entry} />;
  switch (entry.state) {
    case "published":
    case "draft":
    case "withdrawn":
      switch (entry.directive) {
        case "diagram":
          return (
            <DiagramFigure entry={entry} caption={body} sizeRef={sizeRef} />
          );
        case "story":
          return (
            <StoryFigure entry={entry} override={body} sizeRef={sizeRef} />
          );
        case "element":
          return (
            <ElementCard entry={entry} description={body} sizeRef={sizeRef} />
          );
        case "include":
          return documentationPart(entry) ? (
            <DocumentationPart entry={entry} under={under} />
          ) : isDocumentInclude(entry) ? (
            <DocumentInclude entry={entry} under={under} />
          ) : (
            <EmbedPlaceholder entry={entry} />
          );
        case "project":
          return <ProjectEmbed entry={entry} />;
        case "product":
          return <ProductEmbed entry={entry} />;
        case "chart-asset":
          return <ChartEmbed entry={entry} />;
        case "whiteboard":
          return <WhiteboardEmbed entry={entry} />;
        case "scene":
        case "section":
          return entry.scenes ? (
            <StoryPart entry={entry} />
          ) : (
            <EmbedPlaceholder entry={entry} />
          );
        default:
          return <EmbedPlaceholder entry={entry} />;
      }
    case "catalog":
      return <CatalogCard entry={entry} description={body} under={under} />;
    case "unresolved":
      return unresolvedEmbed({
        entry,
        request,
        body,
        web: block !== null && !paper,
      });
    default:
      return <EmbedPlaceholder entry={entry} />;
  }
}

/** `::include{ref part=documentation}` of a diagram or component (no `section`). */
/** DG-554: a placed chart, read here so `chart-figure.tsx` stays out of the import cycle. */
function ChartEmbed({ entry }: { entry: EmbedEntry }) {
  const target = useRef<HTMLDivElement>(null);
  const state = usePartContent(entry.part ?? null, target);
  return <ChartFigure entry={entry} state={state} target={target} />;
}

/** DG-540: a placed board, read here as a chart is (`ChartEmbed`). */
function WhiteboardEmbed({ entry }: { entry: EmbedEntry }) {
  const target = useRef<HTMLDivElement>(null);
  const state = usePartContent(entry.part ?? null, target);
  return <WhiteboardFigure entry={entry} state={state} target={target} />;
}

function documentationPart(entry: EmbedEntry): boolean {
  return (
    entry.attributes?.part === "documentation" &&
    entry.attributes.section === undefined &&
    (entry.target?.kind === "diagram" || entry.target?.kind === "component")
  );
}

export function DocumentEmbed({
  entry,
  request,
  body,
  under = 0,
}: {
  entry: EmbedEntry;
  /** DG-374: the directive's own request (`EmbedRequest`), known before its references answer. */
  request?: EmbedRequest;
  /** Step 7: an override container's body, already drawn. */
  body?: ReactNode;
  under?: number;
}) {
  // DG-557: a listed chart is drawn from the text's own list: nothing is asked for it, and the
  // answer about the reference (unresolved, restricted or a saved chart) changes nothing.
  const charts = useConvertedCharts();
  const converted =
    entry.directive === "chart-asset" && request
      ? charts.get(request.ref)
      : undefined;
  const shown =
    converted !== undefined ? (
      <ConvertedChartFigure
        entry={{
          offset: entry.offset,
          directive: entry.directive,
          state: "published",
          attributes: request!.attributes,
        }}
        text={converted}
      />
    ) : (
      <>
        <EmbedContent
          entry={entry}
          request={request}
          body={body}
          under={under}
        />
        {entry.override?.sourceChanged ? <OverrideNote entry={entry} /> : null}
      </>
    );
  return entry.internal ? <InternalEmbed>{shown}</InternalEmbed> : shown;
}

/** A diagram view's figure: the `::diagram` its fields stand for, at its `::block`'s offset. */
export function DiagramViewFigure({
  model,
  offset,
  references,
}: {
  model: DiagramViewModel;
  /** Where the `::block` starts in its text (the figure's key); 0 where it stands alone. */
  offset: number;
  /** The references answer the target is read from; null: unresolved. */
  references: DocumentReferences | null;
}) {
  const { entry, request } = diagramViewFigure(model, offset, references);
  return <DocumentEmbed entry={entry} request={request} />;
}
