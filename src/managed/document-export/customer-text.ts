/**
 * DG-141 step 5: what a customer print draws of one stored text, the document's own or an
 * included one, by the Markdown export's own filter (`exportPlan`, customer-plan.ts) applied to
 * that text alone (a plan with no slots and no included stretches: every embed stays a directive
 * the filter parses). The print never draws the raw text for a customer: an `:::internal` block
 * that is never closed, an internal mark the parser cannot read (inside a list, quote or code
 * sample) or anything left that merely looks internal refuses the print (`CustomerExportError`),
 * exactly as it refuses the Markdown export.
 *
 * The resolver numbers a text's embeds by directive (`ResolvedEmbed.directive`, the parser's
 * index), and the filter removes directives, so the embeds are re-indexed to the filtered text:
 * the directives left are the original ones in the same order, matched by name, form and written
 * attributes. A directive of the filtered text with no match refuses the print (fail closed). Of
 * two identical directives, the earlier one is matched first; they resolve alike (the resolver
 * reads the same name and reference).
 */
import {
  documentBodyStart,
  parseDocumentBody,
  type ParsedDocumentBody,
} from "../../../server/managed/document-references.mjs";
import type { DocumentReferences, ResolvedEmbed } from "../document-embeds";
import {
  CustomerExportError,
  exportPlan,
  looksInternal,
} from "./customer-plan";

type Directive = ParsedDocumentBody["directives"][number];

export interface CustomerPassage {
  markdown: string;
  embeds: ResolvedEmbed[];
}

const directivesOf = (text: string): Directive[] =>
  parseDocumentBody(text, documentBodyStart(text)).directives;

const signature = (directive: Directive): string =>
  JSON.stringify([
    directive.name,
    directive.container === true,
    directive.attributes,
  ]);

/**
 * `markdown` as a customer export keeps it, with `embeds` (the resolver's, numbered by the
 * directives of `markdown`) re-indexed to it; the embeds of removed directives are gone. Throws
 * `CustomerExportError` when the text cannot be filtered safely.
 */
export function customerPassage(
  markdown: string,
  embeds: readonly ResolvedEmbed[],
): CustomerPassage {
  const shown = exportPlan(
    { text: markdown, slots: [], sources: [] },
    "customer",
  ).text;
  // exportPlan refuses this already; the print checks again before it draws.
  if (looksInternal(shown)) throw new CustomerExportError("unread-internal");
  const before = directivesOf(markdown);
  const moved = new Map<number, number>();
  let at = 0;
  directivesOf(shown).forEach((directive, index) => {
    const wanted = signature(directive);
    while (at < before.length && signature(before[at]!) !== wanted) at += 1;
    if (at >= before.length) throw new CustomerExportError("not-removable");
    moved.set(at, index);
    at += 1;
  });
  return {
    markdown: shown,
    embeds: embeds.flatMap((embed) => {
      const index = moved.get(embed.directive);
      return index === undefined ? [] : [{ ...embed, directive: index }];
    }),
  };
}

/** The document's own text and references as a customer print draws them. */
export function customerDocument(
  text: string,
  references: DocumentReferences | null,
): { text: string; references: DocumentReferences | null } {
  const passage = customerPassage(text, references?.embeds ?? []);
  return {
    text: passage.markdown,
    references: references ? { ...references, embeds: passage.embeds } : null,
  };
}

/** What the print draws of the document's own text: for a customer, the filtered text. */
export function printSource(
  text: string,
  references: DocumentReferences | null,
  audience: "customer" | "internal",
): { text: string; references: DocumentReferences | null } {
  return audience === "customer"
    ? customerDocument(text, references)
    : { text, references };
}
