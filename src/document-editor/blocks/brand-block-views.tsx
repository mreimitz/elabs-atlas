/**
 * DG-162: how a brand block looks, the same component on every surface that draws a document
 * body: the editor's live drawing (`../views/brand-block-editor-view.tsx`), the page preview and
 * the published view (`document-embeds-extension.tsx`), and the paged print view and its PDF,
 * which draw through that same extension under a paper `FigureDisplay`.
 *
 * - A hero is a framed opening: title, subtitle, an optional picture (handed in as `picture`,
 *   each surface resolves `asset:` and `ws/` sources its own way), lead paragraphs and links.
 *   The title is not a heading, so it never enters the outline or the heading ids.
 * - A chart is its brand-ui drawing (`chart-block.tsx`, DG-176) under its title and dek, over
 *   its caption and source; one that cannot be drawn says why.
 * - A data table is the brand-ui `DataTable` on screen (sortable, paged); on paper it is a plain
 *   table with every row and no controls.
 * - DG-250: a metrics block is a row of stat tiles: brand-ui `MetricCard`s in the card tone, laid
 *   out with the classes of brand-ui's `MetricGrid` (the charts package that holds it does not
 *   load in the Node tests every page preview reaches); in the rule tone (hairline dividers, value
 *   first) and on paper, plain tiles.
 */
import type { ReactNode } from "react";
import { MetricCard, cn } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import { DataTable, type ColumnDef } from "@elabs-ai/components-data";
import { useFigureDisplay } from "../../managed/figures/figure-display";
import { csvNumber } from "../../../server/managed/document-references.mjs";
import type {
  BrandBlockModel,
  ChartModel,
  HeroModel,
  MetricsModel,
  TableModel,
} from "./brand-blocks";
import { ChartDrawing } from "./chart-block";
import { frameStyles } from "../../managed/figures/framing";

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="text-caption text-muted-foreground">
      {children}
    </p>
  );
}

export function HeroBlock({
  model,
  picture,
  background,
}: {
  model: HeroModel;
  /** The picture as this surface draws it; absent: none (or its alt text, given by the caller). */
  picture?: ReactNode;
  /** DG-249: the fill picture's layer (`atlasBackground`), drawn under the hero's text. */
  background?: ReactNode;
}) {
  const { paper } = useFigureDisplay();
  return (
    <section
      data-slot="atlas-hero"
      aria-label={model.title || undefined}
      className="relative isolate flex flex-col gap-3 overflow-hidden rounded-lg border border-border bg-surface-muted p-6 text-foreground"
    >
      {background}
      {model.title ? (
        <p className="text-display text-foreground">{model.title}</p>
      ) : null}
      {model.subtitle ? (
        <p className="text-title text-muted-foreground">{model.subtitle}</p>
      ) : null}
      {picture ? (
        <div data-part="picture" className="overflow-hidden rounded-md">
          {picture}
        </div>
      ) : null}
      {model.lead.map((paragraph, i) => (
        <p key={i} className="text-body leading-relaxed">
          {paragraph}
        </p>
      ))}
      {model.links.length ? (
        <ul data-part="links" className="flex flex-wrap gap-x-4 gap-y-1">
          {model.links.map((link, i) => (
            <li key={i} className="text-body">
              {link.safe && !paper ? (
                <SurfaceLink href={link.url}>{link.label}</SurfaceLink>
              ) : (
                <span>{link.label}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function ChartBlock({ model }: { model: ChartModel }) {
  const { head } = model;
  return (
    <figure
      data-slot="atlas-chart"
      data-type={model.type ?? undefined}
      data-width={model.framing.width}
      data-height={model.height}
      className="m-0 flex min-w-0 flex-col gap-2"
      style={frameStyles(model.framing).box}
    >
      {model.title ? (
        <p className="text-body font-semibold text-foreground">{model.title}</p>
      ) : null}
      {head.dek ? (
        <p data-part="dek" className="text-caption text-muted-foreground">
          {head.dek}
        </p>
      ) : null}
      {model.problem ? (
        <Problem>{model.problem}</Problem>
      ) : (
        <ChartDrawing model={model} />
      )}
      {model.caption || head.source || head.method ? (
        <figcaption className="flex flex-col gap-0.5 text-caption text-muted-foreground">
          {model.caption ? <span>{model.caption}</span> : null}
          {head.source ? (
            <span data-part="source">Source: {head.source}</span>
          ) : null}
          {head.method ? <span data-part="method">{head.method}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

type Row = readonly string[];

/** The brand-ui table's columns for a table model: numbers sort as numbers, text as text. */
export function tableColumns(model: TableModel): ColumnDef<Row, unknown>[] {
  return model.header.map((name, k) => ({
    id: `c${k}`,
    header: name,
    accessorFn: (row: Row) =>
      model.numeric[k] ? (csvNumber(row[k]) ?? -Infinity) : (row[k] ?? ""),
    cell: ({ row }: { row: { original: Row } }) => row.original[k] ?? "",
    enableSorting: model.sortable,
    sortingFn: model.numeric[k] ? "basic" : "alphanumeric",
    meta: {
      numeric: model.numeric[k],
      align: model.numeric[k] ? "end" : "start",
    },
  })) as ColumnDef<Row, unknown>[];
}

/** A data table on paper: every row, no paging or sorting controls. */
export function PaperTable({ model }: { model: TableModel }) {
  const cell = (k: number) =>
    cn(
      "border-b border-border px-2 py-1 align-top",
      model.numeric[k] ? "text-right tabular-nums" : "text-left",
    );
  return (
    <table className="w-full border-collapse text-caption text-foreground">
      {model.caption ? (
        <caption className="caption-bottom pt-2 text-left text-caption text-muted-foreground">
          {model.caption}
        </caption>
      ) : null}
      <thead>
        <tr>
          {model.header.map((name, k) => (
            <th key={k} scope="col" className={cn(cell(k), "font-semibold")}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {model.rows.map((row, i) => (
          <tr key={i}>
            {row.map((value, k) => (
              <td key={k} className={cell(k)}>
                {value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DataTableBlock({ model }: { model: TableModel }) {
  const { paper } = useFigureDisplay();
  return (
    <figure
      data-slot="atlas-datatable"
      data-paper={paper ? "" : undefined}
      className="m-0 flex min-w-0 flex-col gap-2"
    >
      {model.problem ? (
        <Problem>{model.problem}</Problem>
      ) : paper ? (
        <PaperTable model={model} />
      ) : (
        <>
          <DataTable<Row, unknown>
            columns={tableColumns(model)}
            data={model.rows}
            enablePagination={model.rows.length > model.pageSize}
            pageSize={model.pageSize}
            density="compact"
            layout="table"
            caption={model.caption || undefined}
          />
          {model.caption ? (
            <figcaption
              aria-hidden="true"
              className="text-caption text-muted-foreground"
            >
              {model.caption}
            </figcaption>
          ) : null}
        </>
      )}
    </figure>
  );
}

/**
 * Columns of the plain tile row. On screen the tiles stack under one another on a narrow
 * container and stand in a row from `@3xl` (a phone wrapped three tiles as two and one, the
 * hairline broken); on paper they are always one row, at print width.
 */
const RULE_COLUMNS = {
  2: "@3xl:grid-cols-2",
  3: "@3xl:grid-cols-3",
  4: "@3xl:grid-cols-4",
} as const;
const PAPER_COLUMNS = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
} as const;
/** A tile in the row: hairlines between tiles, the first value flush with the rule. */
const ROW_TILE = "px-5 pt-5 first:ps-0 [&:not(:first-child)]:border-s";
/** A tile on screen: stacked between hairlines, a row tile from `@3xl`. */
const SCREEN_TILE =
  "py-4 [&:not(:first-child)]:border-t @3xl:px-5 @3xl:pt-5 @3xl:pb-0 @3xl:first:ps-0 @3xl:[&:not(:first-child)]:border-t-0 @3xl:[&:not(:first-child)]:border-s";

/** The card tone's grid: brand-ui `MetricGrid`'s columns per container width. */
const CARD_COLUMNS = {
  2: "@sm:grid-cols-2",
  3: "@sm:grid-cols-2 @2xl:grid-cols-3",
  4: "@sm:grid-cols-2 @4xl:grid-cols-4",
} as const;

/** DG-250: the rule tone's and paper's tiles, value first, between hairlines. */
function PlainMetrics({
  model,
  paper,
}: {
  model: MetricsModel;
  paper: boolean;
}) {
  return (
    <div className="@container">
      <dl
        className={cn(
          "m-0 grid grid-cols-1 border-t border-border-strong",
          (paper ? PAPER_COLUMNS : RULE_COLUMNS)[model.columns],
        )}
      >
        {model.tiles.map((tile, i) => (
          <div
            key={i}
            data-slot="atlas-metric"
            className={cn(
              "flex min-w-0 flex-col gap-1 border-border",
              paper ? ROW_TILE : SCREEN_TILE,
            )}
          >
            {/* The label comes first for a screen reader; the value is drawn above it. */}
            <dt className="text-body-sm text-foreground">{tile.label}</dt>
            <dd className="atlas-metric__value m-0 order-first text-display-lg font-semibold leading-none">
              {tile.value}
            </dd>
            {tile.note ? (
              <dd className="m-0 text-caption text-muted-foreground">
                {tile.note}
              </dd>
            ) : null}
          </div>
        ))}
      </dl>
    </div>
  );
}

export function MetricsBlock({ model }: { model: MetricsModel }) {
  const { paper } = useFigureDisplay();
  return (
    <section
      data-slot="atlas-metrics"
      data-tone={model.tone}
      data-columns={model.columns}
      data-paper={paper ? "" : undefined}
      className="my-6 min-w-0"
    >
      {model.problem ? (
        <Problem>{model.problem}</Problem>
      ) : paper || model.tone === "rule" ? (
        <PlainMetrics model={model} paper={paper === true} />
      ) : (
        <div className="@container w-full">
          <div
            className={cn(
              "grid grid-cols-1 gap-4",
              CARD_COLUMNS[model.columns],
            )}
          >
            {model.tiles.map((tile, i) => (
              <MetricCard
                key={i}
                emphasis="headline"
                className="atlas-metric-card"
                label={tile.label}
                value={tile.value}
                description={tile.note || undefined}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** One brand block, whichever kind. */
export function BrandBlockView({
  model,
  picture,
  background,
}: {
  model: BrandBlockModel;
  picture?: ReactNode;
  /** DG-249: a hero's fill picture, as this surface draws it. */
  background?: ReactNode;
}) {
  if (model.kind === "hero")
    return (
      <HeroBlock model={model} picture={picture} background={background} />
    );
  if (model.kind === "chart") return <ChartBlock model={model} />;
  if (model.kind === "metrics") return <MetricsBlock model={model} />;
  return <DataTableBlock model={model} />;
}
