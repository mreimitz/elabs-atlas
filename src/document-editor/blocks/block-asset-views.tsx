/**
 * DG-165: how a document block (`::block{ref="blk/<id>"}`) looks, the same on every surface that
 * draws a document body: the editor's preview, the Web and Pages views and the PDF (paper
 * `FigureDisplay`). `../../managed/figures/document-block.tsx` reads the block and hands its
 * drawing (`blockDrawingOf`) here.
 *
 * - A chart, data table or hero draws exactly as its inline directive does (`BrandBlockView`).
 * - A comparison is a brand-ui table: one column per option, a tick, a cross, a dash or a short
 *   text per feature, each said in words too (never by colour or shape alone); the highlighted
 *   option carries a "Recommended" badge.
 * - A pricing table is a row of brand-ui cards, one per plan; the highlighted plan carries a
 *   "Recommended" badge; a call to action is a link on screen and its label on paper.
 * - A diagram view is not drawn here yet: a placeholder names the view (its title, the diagram it
 *   shows and the lens). The drawing is a follow-up of DG-165.
 * - A block that is missing, refused, deleted or unreadable draws "This block is not available."
 *   as an accessible note; while it is read, a reserved box with its label.
 */
import type { ReactNode } from "react";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { Check, Minus, X } from "lucide-react";
import { SurfaceLink } from "../../interaction/surface-link";
import { useFigureDisplay } from "../../managed/figures/figure-display";
import type {
  BlockDrawing,
  ComparisonModel,
  ComparisonValue,
  DiagramViewModel,
  PricingModel,
} from "./block-assets";
import { BrandBlockView } from "./brand-block-views";

export const BLOCK_ASSET_LABELS = {
  unavailable: "This block is not available.",
  pending: "Block loading",
  block: "Block",
  recommended: "Recommended",
  yes: "Yes",
  no: "No",
  none: "Not stated",
  feature: "Feature",
  diagramView: "Diagram view",
  diagramViewNote: "This diagram view is not drawn here yet.",
  technical: "technical lens",
  visual: "visual lens",
} as const;

const L = BLOCK_ASSET_LABELS;

/** A comparison cell: an icon with its word for a tick, cross or nothing; else the text. */
function ComparisonCell({ value }: { value: ComparisonValue }) {
  if (typeof value === "string")
    return <span className="text-body">{value}</span>;
  const [Icon, word, part] =
    value === true
      ? [Check, L.yes, "yes"]
      : value === false
        ? [X, L.no, "no"]
        : [Minus, L.none, "none"];
  return (
    <span data-value={part} className="inline-flex items-center gap-1">
      <Icon
        aria-hidden="true"
        className={cn(
          "size-4",
          value === true ? "text-foreground" : "text-muted-foreground",
        )}
      />
      <span className="sr-only">{word}</span>
    </span>
  );
}

export function ComparisonBlock({ model }: { model: ComparisonModel }) {
  return (
    <figure
      data-slot="atlas-comparison"
      aria-label={model.title || undefined}
      className="m-0 flex min-w-0 flex-col gap-2"
    >
      {model.title ? (
        <p className="text-body font-semibold text-foreground">{model.title}</p>
      ) : null}
      <Table>
        {model.caption ? (
          <TableCaption className="text-caption text-muted-foreground">
            {model.caption}
          </TableCaption>
        ) : null}
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{L.feature}</TableHead>
            {model.columns.map((column, i) => (
              <TableHead
                key={i}
                scope="col"
                data-highlight={column.highlight ? "" : undefined}
                className={cn(column.highlight && "bg-muted text-foreground")}
              >
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{column.name}</span>
                  {column.highlight ? (
                    <Badge variant="secondary">{L.recommended}</Badge>
                  ) : null}
                </span>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {model.rows.map((row, r) => (
            <TableRow key={r}>
              <TableHead scope="row" className="font-normal text-foreground">
                {row.feature}
              </TableHead>
              {row.values.map((value, c) => (
                <TableCell
                  key={c}
                  className={cn(model.columns[c]?.highlight && "bg-muted")}
                >
                  <ComparisonCell value={value} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </figure>
  );
}

export function PricingBlock({ model }: { model: PricingModel }) {
  const { paper } = useFigureDisplay();
  return (
    <section
      data-slot="atlas-pricing"
      aria-label={model.title || undefined}
      className="my-6 flex min-w-0 flex-col gap-3"
    >
      {model.title ? (
        <p className="text-body font-semibold text-foreground">{model.title}</p>
      ) : null}
      <ul
        data-part="plans"
        className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3"
      >
        {model.plans.map((plan, i) => (
          <li key={i} className="flex min-w-0">
            <Card
              data-highlight={plan.highlight ? "" : undefined}
              className={cn(
                "flex w-full flex-col",
                plan.highlight && "border-primary",
              )}
            >
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle as="h3">{plan.name}</CardTitle>
                  {plan.highlight ? <Badge>{L.recommended}</Badge> : null}
                </div>
                {plan.summary ? (
                  <CardDescription>{plan.summary}</CardDescription>
                ) : null}
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-3">
                <p className="m-0 flex items-baseline gap-1">
                  <span className="text-title font-semibold text-foreground">
                    {plan.price}
                  </span>
                  {plan.period ? (
                    <span className="text-caption text-muted-foreground">
                      {plan.period}
                    </span>
                  ) : null}
                </p>
                {plan.features.length ? (
                  <ul className="m-0 flex list-none flex-col gap-1 p-0">
                    {plan.features.map((feature, f) => (
                      <li
                        key={f}
                        className="flex items-start gap-2 text-body text-foreground"
                      >
                        <Check
                          aria-hidden="true"
                          className="mt-1 size-4 shrink-0 text-muted-foreground"
                        />
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </CardContent>
              {plan.cta ? (
                <CardFooter>
                  {plan.cta.safe && !paper ? (
                    <SurfaceLink href={plan.cta.href}>
                      {plan.cta.label}
                    </SurfaceLink>
                  ) : (
                    <span className="text-body">{plan.cta.label}</span>
                  )}
                </CardFooter>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
      {model.caption ? (
        <Text className="text-caption text-muted-foreground">
          {model.caption}
        </Text>
      ) : null}
    </section>
  );
}

/** The name a diagram view is shown by: its title, else the diagram it shows. */
function diagramViewName(model: DiagramViewModel): string {
  return model.title || model.ref;
}

export function DiagramViewPlaceholder({ model }: { model: DiagramViewModel }) {
  const lens = model.lens === "visual" ? L.visual : L.technical;
  return (
    <div
      role="group"
      aria-label={`${L.diagramView}: ${diagramViewName(model)}`}
      data-slot="atlas-diagram-view"
      data-ref={model.ref}
      data-lens={model.lens}
      className="my-4 flex flex-col gap-1 rounded-md border bg-muted px-3 py-2"
    >
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{L.diagramView}</Badge>
        <span className="text-body font-semibold text-foreground">
          {diagramViewName(model)}
        </span>
        <Badge variant="outline">{lens}</Badge>
      </span>
      {model.description ? (
        <Text className="text-caption text-muted-foreground">
          {model.description}
        </Text>
      ) : null}
      <Text role="note" className="text-caption text-muted-foreground">
        {L.diagramViewNote}
      </Text>
    </div>
  );
}

/** Missing, refused, deleted or unreadable: said, never blank. */
export function BlockUnavailable({ title }: { title?: string }) {
  return (
    <div
      role="note"
      aria-label={title ? `${L.block}: ${title}` : L.block}
      data-slot="atlas-block-unavailable"
      className="my-4 rounded-md border border-dashed bg-muted px-3 py-2"
    >
      <Text className="text-caption text-muted-foreground">
        {L.unavailable}
      </Text>
    </div>
  );
}

/** While the block is read: a reserved box with its label. */
export function BlockPending() {
  return (
    <div
      role="status"
      aria-label={L.pending}
      aria-busy="true"
      data-slot="atlas-block-pending"
      className="my-4 min-h-16 rounded-md border bg-muted"
    />
  );
}

/** One block's drawing, whichever kind; a hero's picture and fill as the caller drew them. */
export function BlockAssetDrawing({
  drawing,
  picture,
  background,
}: {
  drawing: BlockDrawing;
  picture?: ReactNode;
  background?: ReactNode;
}) {
  switch (drawing.kind) {
    case "brand":
      return (
        <BrandBlockView
          model={drawing.model}
          picture={picture}
          background={background}
        />
      );
    case "comparison":
      return <ComparisonBlock model={drawing} />;
    case "pricing":
      return <PricingBlock model={drawing} />;
    case "diagram-view":
      return <DiagramViewPlaceholder model={drawing} />;
    default:
      return <BlockUnavailable />;
  }
}
