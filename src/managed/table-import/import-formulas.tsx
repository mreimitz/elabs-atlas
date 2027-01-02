/**
 * DG-592 (slice 592-E): the comparison with the values Excel saved, then the formulas, colour
 * rules and lists. Every cause, count and way out is the server's.
 */
import { useId } from "react";
import { Check, TriangleAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Checkbox,
  Label,
} from "@elabs-ai/components-ui";
import { savedId, savedOffers, type ImportPicks } from "./import-choices";
import { More } from "./import-more";
import type {
  PlanCause,
  PlanComparison,
  PlanFormula,
  TableImportPlan,
} from "./import-model";
import {
  columnLabel,
  moreThan,
  placeText,
  plural,
  tableTitle,
} from "./plan-view";

export function FormulasTab({
  plan,
  picks,
  onPicks,
}: {
  plan: TableImportPlan;
  picks: ImportPicks;
  onPicks: (picks: ImportPicks) => void;
}) {
  const offers = new Set(savedOffers(plan, picks.leftOut));
  const keep = (formula: PlanFormula, on: boolean) => {
    const saved = new Set(picks.saved);
    if (on) saved.add(savedId(formula));
    else saved.delete(savedId(formula));
    onPicks({ ...picks, saved });
  };
  const colours = plan.tables.items.filter((t) => t.colours.count > 0);
  return (
    <>
      <Checked plan={plan} />
      <section aria-label="Formulas" className="flex flex-col gap-2">
        <h3 className="font-medium">Formulas</h3>
        {plan.formulas.count === 0 && (
          <p className="text-sm">The file holds no formulas.</p>
        )}
        <ul className="flex flex-col gap-3 text-sm break-words">
          {plan.formulas.items.map((formula) => (
            <Formula
              key={formula.id}
              formula={formula}
              saved={
                offers.has(formula) ? picks.saved.has(savedId(formula)) : null
              }
              onSaved={(on) => keep(formula, on)}
            />
          ))}
        </ul>
        <More list={plan.formulas} what="formula" />
      </section>
      {(colours.length > 0 ||
        plan.coloursLeft.count > 0 ||
        plan.lists.count > 0) && (
        <section
          aria-label="Drop-down lists and colours"
          className="flex flex-col gap-2"
        >
          <h3 className="font-medium">Drop-down lists and colours</h3>
          <ul className="flex flex-col gap-1 text-sm break-words">
            {plan.lists.items.map((list) => (
              <li key={list.id}>
                {list.sheet} {list.range}: {list.values.items.join(", ")}
                {moreThan(list.values) > 0 &&
                  ` and ${moreThan(list.values)} more`}
                {list.usedBy.count > 0 &&
                  `. Choices of ${list.usedBy.items.map((u) => `${columnLabel(plan, u.table, u.column)} in ${tableTitle(plan, u.table)}`).join(", ")}`}
                {moreThan(list.usedBy) > 0 &&
                  ` and ${moreThan(list.usedBy)} more`}
              </li>
            ))}
            {colours.map((table) => (
              <li key={table.key}>
                {table.colours.items.map((c, at) => (
                  <p key={at}>
                    {table.title} {c.range}: {c.words}
                  </p>
                ))}
                <More list={table.colours} what="colour rule" />
              </li>
            ))}
            {plan.coloursLeft.items.map((c, at) => (
              <li key={`left-${at}`}>
                {tableTitle(plan, c.table)} {c.range}: {c.words}
              </li>
            ))}
          </ul>
          <More list={plan.lists} what="list" />
          <More
            list={plan.coloursLeft}
            what="colour rule left out"
            many="colour rules left out"
          />
        </section>
      )}
    </>
  );
}

function Formula({
  formula,
  saved,
  onSaved,
}: {
  formula: PlanFormula;
  /** Whether the column keeps the values Excel saved; null where that is not a choice. */
  saved: boolean | null;
  onSaved: (on: boolean) => void;
}) {
  const id = useId();
  const Icon = formula.ok ? Check : TriangleAlert;
  const rows = formula.kind === "column" || formula.kind === "block";
  return (
    <li className="flex gap-2">
      <Icon
        className="mt-0.5 size-4 shrink-0"
        role="img"
        aria-label={formula.ok ? "Brought in" : "Not brought in"}
      />
      <div className="min-w-0">
        <p>
          <span id={`${id}-place`} className="font-medium">
            {formula.sheet} {formula.ref}
          </span>{" "}
          {formula.formula && <code>{formula.formula}</code>}
        </p>
        <p>
          {formula.words}
          {formula.formulaAtlas ? ` (${formula.formulaAtlas})` : ""}
        </p>
        {formula.reason && formula.reason !== formula.words && (
          <p>{formula.reason}</p>
        )}
        {formula.ok && rows && formula.newRows === undefined && (
          <p className="text-muted-foreground">
            How many other rows it also works out is not known.
          </p>
        )}
        {!!formula.newRows && (
          <p className="text-muted-foreground">
            Also works out {plural(formula.newRows, "row")} that held something
            else.
          </p>
        )}
        {formula.odd && formula.odd.cells.count > 0 && (
          <p className="text-muted-foreground">
            Another formula in {formula.odd.cells.items.join(", ")}
            {moreThan(formula.odd.cells) > 0 &&
              ` and ${moreThan(formula.odd.cells)} more`}
            {formula.odd.more === "yes"
              ? ", and in more cells"
              : formula.odd.more === "maybe"
                ? ", and perhaps in more cells"
                : ""}
            .
          </p>
        )}
        {saved !== null && (
          <div
            data-slot="import-saved-values"
            className="mt-1 flex items-center gap-2"
          >
            <Checkbox
              id={id}
              checked={saved}
              aria-describedby={`${id}-place`}
              onCheckedChange={(on) => onSaved(on === true)}
            />
            <Label htmlFor={id} className="font-normal">
              Keep the values Excel saved
            </Label>
          </div>
        )}
      </div>
    </li>
  );
}

function Checked({ plan }: { plan: TableImportPlan }) {
  const { comparison } = plan;
  if (!comparison || comparison.error)
    return (
      <Alert role="group" aria-label="Checked against the file">
        <AlertTitle as="h3">Checked against the file</AlertTitle>
        <AlertDescription>
          {comparison?.error ??
            plan.comparisonError ??
            (plan.file.kind === "csv"
              ? "Nothing to compare: a CSV file holds no formulas."
              : "Nothing was compared with the values Excel saved.")}
        </AlertDescription>
      </Alert>
    );
  return <Compared comparison={comparison} />;
}

/** How many values one cause touches. */
function affects({ calculated, shown }: PlanCause): string {
  const parts = [
    ...(calculated ? [plural(calculated, "calculated value")] : []),
    ...(shown ? [`${plural(shown, "value")} shown from another table`] : []),
  ];
  return `Affects ${parts.join(" and ") || "no value"}.`;
}

function Compared({ comparison }: { comparison: PlanComparison }) {
  const { calculated, shown, causes, moreCauses, unexplained } = comparison;
  const unknown = unexplained.calculated + unexplained.shown;
  const unsaved = calculated.unsaved + shown.unsaved;
  const changing = calculated.changing + shown.changing;
  // `causes.count` already counts those past the comparison's own limit.
  const further = moreThan(causes);
  // `unchecked` are results, `left` whole columns: neither was compared.
  const skipped = {
    count: comparison.unchecked.count + comparison.left.count,
    items: [...comparison.unchecked.items, ...comparison.left.items],
  };
  // The server counts the cells only of the causes past the comparison's limit.
  const furtherCells =
    further === moreCauses.causes
      ? moreCauses.calculated + moreCauses.shown
      : 0;
  return (
    <div className="flex flex-col gap-3">
      <Alert
        role="group"
        aria-label="Checked against the file"
        variant={comparison.agrees ? "success" : "warning"}
      >
        <AlertTitle as="h3">Checked against the file</AlertTitle>
        <AlertDescription>
          <p data-slot="import-agree">
            {calculated.same} of {plural(calculated.total, "calculated cell")}{" "}
            give the value Excel saved.
          </p>
          {shown.total > 0 && (
            <p>
              {shown.same} of {plural(shown.total, "value")} shown from another
              table give the value Excel saved.
            </p>
          )}
          {comparison.agrees && <p>Nothing differs.</p>}
          {!comparison.complete && <p>The comparison is not complete.</p>}
          {unknown > 0 && (
            <p>Differ without a known cause: {plural(unknown, "cell")}.</p>
          )}
          {unsaved > 0 && (
            <p>Without a saved value in the file: {plural(unsaved, "cell")}.</p>
          )}
          {changing > 0 && (
            <p>
              Change by themselves, such as with today&apos;s date:{" "}
              {plural(changing, "cell")}.
            </p>
          )}
          {skipped.count > 0 && (
            <p>Not compared: {skipped.count}, listed below.</p>
          )}
        </AlertDescription>
      </Alert>
      <ul className="flex flex-col gap-3 text-sm break-words">
        {causes.items.map((cause) => (
          <li
            key={cause.id}
            data-slot="import-cause"
            className="flex flex-col gap-1"
          >
            <p className="font-medium">
              {cause.sheet} {cause.ref}
              {cause.holds !== undefined ? ` holds “${cause.holds}”` : ""}
              {cause.count > 1 ? ` (${plural(cause.count, "cell")})` : ""}
            </p>
            <p>{cause.words}</p>
            <p data-slot="import-affects">{affects(cause)}</p>
            {cause.ways && <p>{cause.ways}</p>}
            <ul className="text-muted-foreground">
              {cause.places.items.map((place) => (
                <li key={`${place.sheet}!${place.ref}`}>{placeText(place)}</li>
              ))}
            </ul>
            <More list={cause.places} what="cell" />
          </li>
        ))}
      </ul>
      {further > 0 && (
        <p data-slot="import-more" className="text-sm">
          and {plural(further, "more cause")}
          {furtherCells > 0 && ` (${plural(furtherCells, "cell")})`}
        </p>
      )}
      {unknown > 0 && (
        <div className="text-sm break-words">
          <p className="font-medium">Without a known cause</p>
          <ul>
            {unexplained.places.items.map((place) => (
              <li key={`${place.sheet}!${place.ref}`}>{placeText(place)}</li>
            ))}
          </ul>
          {/* The places are shortened before they are counted; the cells are not. */}
          <More
            list={{ count: unknown, items: unexplained.places.items }}
            what="cell"
          />
        </div>
      )}
      {skipped.count > 0 && (
        <ul
          aria-label="Not compared"
          className="flex flex-col gap-1 text-sm break-words text-muted-foreground"
        >
          {skipped.items.map((item, at) => (
            <li key={at}>{item.words}</li>
          ))}
        </ul>
      )}
      <More list={skipped} what="not compared" many="not compared" />
    </div>
  );
}
