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
 * DG-224: `::scene` and `::section` of a story draw the scenes the resolver lists for this reader
 * (`story-part.tsx`); without a list (an older answer) they keep the placeholder.
 */
import type { ReactNode } from "react";
import type { EmbedEntry } from "../document-embeds";
import { CatalogCard } from "./catalog-card";
import { DiagramFigure } from "./diagram-figure";
import { DocumentInclude, isDocumentInclude } from "./document-include";
import { DocumentationPart } from "./documentation-part";
import { ElementCard } from "./element-card";
import { EmbedPlaceholder } from "./embed-placeholder";
import { InternalEmbed } from "./internal-mark";
import { OverrideNote } from "./override";
import { ProductEmbed } from "./product-embed";
import { ProjectEmbed } from "./project-embed";
import { StoryFigure } from "./story-figure";
import { StoryPart } from "./story-part";

function EmbedContent({
  entry,
  body,
  under,
}: {
  entry: EmbedEntry;
  body?: ReactNode;
  under: number;
}) {
  switch (entry.state) {
    case "published":
    case "draft":
    case "withdrawn":
      switch (entry.directive) {
        case "diagram":
          return <DiagramFigure entry={entry} caption={body} />;
        case "story":
          return <StoryFigure entry={entry} override={body} />;
        case "element":
          return <ElementCard entry={entry} description={body} />;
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
    default:
      return <EmbedPlaceholder entry={entry} />;
  }
}

/** `::include{ref part=documentation}` of a diagram or component (no `section`). */
function documentationPart(entry: EmbedEntry): boolean {
  return (
    entry.attributes?.part === "documentation" &&
    entry.attributes.section === undefined &&
    (entry.target?.kind === "diagram" || entry.target?.kind === "component")
  );
}

export function DocumentEmbed({
  entry,
  body,
  under = 0,
}: {
  entry: EmbedEntry;
  /** Step 7: an override container's body, already drawn. */
  body?: ReactNode;
  under?: number;
}) {
  const shown = (
    <>
      <EmbedContent entry={entry} body={body} under={under} />
      {entry.override?.sourceChanged ? <OverrideNote entry={entry} /> : null}
    </>
  );
  return entry.internal ? <InternalEmbed>{shown}</InternalEmbed> : shown;
}
