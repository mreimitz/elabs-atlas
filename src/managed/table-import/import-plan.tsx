/**
 * DG-592 (slice 592-E): the plan of an Excel or CSV file in three tabs. Everything of the file is
 * drawn as text: never as HTML or as a link.
 */
import { useState } from "react";
import {
  Label,
  RadioGroup,
  RadioGroupItem,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import {
  suggestionId,
  type DayOrder,
  type ImportPicks,
} from "./import-choices";
import { FormulasTab } from "./import-formulas";
import { More } from "./import-more";
import type { PlanSheet, TableImportPlan } from "./import-model";
import {
  becomesText,
  csvColumnName,
  cutConnections,
  keptTables,
  moreThan,
  plural,
  regionName,
  tableTitle,
} from "./plan-view";

export interface PlanProps {
  plan: TableImportPlan;
  picks: ImportPicks;
  onPicks: (picks: ImportPicks) => void;
}

const withItem = <T,>(set: ReadonlySet<T>, item: T, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(item);
  else next.delete(item);
  return next;
};

export function ImportPlanTabs({ plan, picks, onPicks }: PlanProps) {
  const [tab, setTab] = useState("sheets");
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList aria-label="What the file holds">
        <TabsTrigger value="sheets">Sheets</TabsTrigger>
        <TabsTrigger value="formulas">Formulas and rules</TabsTrigger>
        <TabsTrigger value="left-out">Not brought in</TabsTrigger>
      </TabsList>
      <TabsContent value="sheets" className="flex flex-col gap-6">
        <SheetsTab plan={plan} picks={picks} onPicks={onPicks} />
      </TabsContent>
      <TabsContent value="formulas" className="flex flex-col gap-6">
        <FormulasTab plan={plan} />
      </TabsContent>
      <TabsContent value="left-out" className="flex flex-col gap-3">
        <LeftOutTab plan={plan} />
      </TabsContent>
    </Tabs>
  );
}

function SheetsTab({ plan, picks, onPicks }: PlanProps) {
  const [chosen, setChosen] = useState(
    String(plan.sheets.items[0]?.index ?? 0),
  );
  const undecided = plan.csv?.columns.items ?? [];
  return (
    <>
      <p data-slot="import-kept" className="text-sm">
        {keptTables(plan, picks.leftOut)} of{" "}
        {plural(plan.tables.count, "table")} will be brought in.
      </p>
      <Tabs
        value={chosen}
        onValueChange={setChosen}
        orientation="vertical"
        className="flex flex-col gap-4 sm:flex-row"
      >
        <div className="sm:w-56 sm:shrink-0">
          <TabsList variant="rail" aria-label="Sheets">
            {plan.sheets.items.map((sheet) => (
              <TabsTrigger key={sheet.index} value={String(sheet.index)}>
                <span className="block min-w-0 text-start">
                  <span className="block truncate">{sheet.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {becomesText(plan, sheet)}
                    {sheet.hidden ? ", hidden in Excel" : ""}
                  </span>
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
          <More list={plan.sheets} what="sheets" />
        </div>
        {plan.sheets.items.map((sheet) => (
          <TabsContent
            key={sheet.index}
            value={String(sheet.index)}
            className="mt-0 min-w-0 flex-1 flex flex-col gap-4"
          >
            <SheetPanel
              sheet={sheet}
              plan={plan}
              picks={picks}
              onPicks={onPicks}
            />
          </TabsContent>
        ))}
      </Tabs>
      <More list={plan.tables} what="tables" />
      {plan.suggestions.count > 0 && (
        <section
          aria-label="Suggested connections"
          className="flex flex-col gap-3"
        >
          <h3 className="font-medium">Suggested connections</h3>
          {plan.suggestions.items.map((s) => {
            const id = suggestionId(s);
            const off = picks.leftOut.has(s.from) || picks.leftOut.has(s.to);
            return (
              <div key={id} className="flex items-start gap-3">
                <Switch
                  aria-label={`Connect ${s.label} in ${tableTitle(plan, s.from)} to ${tableTitle(plan, s.to)}`}
                  checked={!off && picks.taken.has(id)}
                  disabled={off}
                  onCheckedChange={(on) =>
                    onPicks({
                      ...picks,
                      taken: withItem(picks.taken, id, on),
                    })
                  }
                />
                <div className="min-w-0 flex flex-col gap-1 text-sm break-words">
                  <p>{s.words}</p>
                  <p className="text-muted-foreground">
                    {s.matched} of {plural(s.names, "name")} match.
                    {s.missing.count > 0 &&
                      ` Not there: ${s.missing.items.join(", ")}${moreThan(s.missing) ? ` and ${moreThan(s.missing)} more` : ""}.`}
                  </p>
                  {s.namesRows && (
                    <p>
                      Making it takes away the names of the rows of{" "}
                      {tableTitle(plan, s.from)}.
                    </p>
                  )}
                </div>
              </div>
            );
          })}
          <More list={plan.suggestions} what="suggestions" />
        </section>
      )}
      {undecided.some((c) => c.words) && (
        <section
          aria-label="Columns of the file"
          className="flex flex-col gap-4"
        >
          <h3 className="font-medium">Columns of the file</h3>
          {undecided.map((column) =>
            column.words ? (
              <div key={column.column} className="flex flex-col gap-2 text-sm">
                <p className="break-words">
                  <span className="font-medium">
                    {csvColumnName(plan, column.column)}.
                  </span>{" "}
                  {column.words}
                </p>
                {column.unclear === "dates" && (
                  <RadioGroup
                    aria-label={`Day and month in ${csvColumnName(plan, column.column)}`}
                    value={picks.orders.get(column.column) ?? "text"}
                    onValueChange={(order) =>
                      onPicks({
                        ...picks,
                        orders: new Map(picks.orders).set(
                          column.column,
                          order as DayOrder,
                        ),
                      })
                    }
                  >
                    {(
                      [
                        ["day-first", "Day first"],
                        ["month-first", "Month first"],
                        ["text", "Leave it as text"],
                      ] as const
                    ).map(([value, label]) => (
                      <div key={value} className="flex items-center gap-2">
                        <RadioGroupItem
                          id={`import-order-${column.column}-${value}`}
                          value={value}
                        />
                        <Label
                          htmlFor={`import-order-${column.column}-${value}`}
                        >
                          {label}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                )}
              </div>
            ) : null,
          )}
        </section>
      )}
    </>
  );
}

function SheetPanel({
  sheet,
  plan,
  picks,
  onPicks,
}: PlanProps & { sheet: PlanSheet }) {
  const tables = plan.tables.items.filter((t) => t.sheet === sheet.name);
  return (
    <>
      <p className="text-sm">
        {becomesText(plan, sheet)}.
        {sheet.hidden ? " The sheet is hidden in Excel." : ""}
        {sheet.hiddenColumns.count > 0 &&
          ` Hidden in Excel: column ${sheet.hiddenColumns.items.join(", ")}${moreThan(sheet.hiddenColumns) ? ` and ${moreThan(sheet.hiddenColumns)} more` : ""}.`}
      </p>
      {tables.map((table) => {
        const off = picks.leftOut.has(table.key);
        const cut = off ? cutConnections(plan, table.key, picks.leftOut) : null;
        return (
          <div key={table.key} className="flex flex-col gap-1">
            <div className="flex items-center gap-3">
              <Switch
                aria-label={`Bring in ${table.title}`}
                checked={!off}
                onCheckedChange={(on) =>
                  onPicks({
                    ...picks,
                    leftOut: withItem(picks.leftOut, table.key, !on),
                  })
                }
              />
              <p className="min-w-0 text-sm break-words">
                <span className="font-medium">{table.title}</span>{" "}
                <span className="text-muted-foreground">
                  {table.range}, {plural(table.rows, "row")},{" "}
                  {plural(table.columns.count, "column")}
                </span>
              </p>
            </div>
            {cut && (
              <p data-slot="import-cut" className="text-sm">
                {cut}
              </p>
            )}
          </div>
        );
      })}
      <ul className="flex flex-col gap-1 text-sm">
        {sheet.regions.items.map((region, at) => (
          <li key={at} className="break-words">
            <span className="font-medium">
              {regionName(plan, region.kind, region.table)}
            </span>{" "}
            <span className="text-muted-foreground">{region.range}</span>
            {region.text ? `: ${region.text}` : ""}
            {region.cells && region.cells.count > 0 && (
              <>
                {" "}
                {region.cells.items
                  .map((c) => `${c.ref} holds ${c.value}`)
                  .join(", ")}
                <More list={region.cells} what="cells" />
              </>
            )}
          </li>
        ))}
      </ul>
      <More list={sheet.regions} what="parts of this sheet" />
    </>
  );
}

function LeftOutTab({ plan }: { plan: TableImportPlan }) {
  const { notBroughtIn, limits, problems } = plan;
  const none = !notBroughtIn.count && !limits.count && !problems.count;
  return (
    <>
      <h3 className="font-medium">What stays out, and why</h3>
      {none && <p className="text-sm">Nothing stays out.</p>}
      <ul className="flex flex-col gap-2 text-sm break-words">
        {notBroughtIn.items.map((item, at) => (
          <li key={at}>
            <span className="font-medium">{item.what}.</span> {item.why}.
          </li>
        ))}
        {limits.items.map((item, at) => (
          <li key={`limit-${at}`}>{item.words}</li>
        ))}
        {problems.items.map((item, at) => (
          <li key={`problem-${at}`}>
            {item.table ? `${tableTitle(plan, item.table)}: ` : ""}
            {item.reason}
          </li>
        ))}
      </ul>
      <More list={notBroughtIn} />
      <More list={limits} what="limits" />
      <More list={problems} what="problems" />
      <p className="text-sm text-muted-foreground">
        Atlas does not keep the file. Keep your own copy if you need what stays
        out.
      </p>
    </>
  );
}
