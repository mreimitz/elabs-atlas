/**
 * DG-166: the plain design, DG-141's one shared layout unchanged: the theme's logo and the customer
 * logo, the title and a list of the fields the document has (customer, author, version, date) on
 * the cover; a contents page; the document title as the running header, "Internal" for the two
 * internal export styles bottom left and the page number bottom centre; no CSS of its own and no
 * artwork. A document without a kind, and every export style but `customer-brochure`, prints in
 * it (`EXPORT_STYLE_DESIGNS`).
 */
import { Fragment } from "react";
import { COVER_LABELS, type CoverFields } from "../cover-fields";
import { CoverLogo, type DocumentCoverMark } from "./cover-logo";
import type { DocumentDesign } from "./types";

export function PrintCover({
  fields,
  logo,
}: {
  fields: CoverFields;
  /** DG-328 G: the published design's cover logo, its picture and place (`CoverLogo`). */
  logo?: DocumentCoverMark;
}) {
  const rows: Array<[string, string]> = [];
  if (fields.customer) rows.push([COVER_LABELS.customer, fields.customer]);
  if (fields.author) rows.push([COVER_LABELS.author, fields.author]);
  rows.push([COVER_LABELS.version, fields.version]);
  rows.push([COVER_LABELS.date, fields.date]);
  return (
    <section
      data-slot="document-print-cover"
      className="flex flex-col justify-between gap-12 text-foreground"
    >
      <div className="flex items-center justify-between gap-8">
        <CoverLogo logo={logo?.art} rect={logo?.rect} inverse={logo?.inverse} />
        {fields.logo ? (
          <img
            data-slot="document-print-customer-logo"
            src={fields.logo.url}
            alt={fields.logo.alt}
            className="block max-h-16 w-auto max-w-56 object-contain"
          />
        ) : null}
      </div>
      <div className="flex flex-col gap-10">
        <h1
          data-slot="document-print-title"
          className="m-0 text-4xl leading-tight font-semibold break-words"
        >
          {fields.title}
        </h1>
        <dl
          data-slot="document-print-cover-fields"
          className="m-0 grid grid-cols-[max-content_1fr] gap-x-8 gap-y-2 border-t border-border pt-6 text-base"
        >
          {rows.map(([label, value]) => (
            <Fragment key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="m-0 break-words">{value}</dd>
            </Fragment>
          ))}
        </dl>
      </div>
    </section>
  );
}

export const PLAIN_DESIGN: DocumentDesign = Object.freeze({
  id: "plain",
  label: "Plain",
  css: "",
  variables: Object.freeze({}),
  Cover: PrintCover,
  contents: true,
  running: Object.freeze([
    { box: "top-center", content: "title" },
    { box: "bottom-left", content: "mark", weight: 600 },
    { box: "bottom-center", content: "page" },
  ] as const),
  placements: Object.freeze([]),
});
