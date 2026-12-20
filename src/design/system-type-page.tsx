/**
 * DG-604: a design system's Type page (RS-50 after-type.jpg). Each family as a specimen (its
 * weights, licence and a download of its files) and the type scale of slides, documents and
 * diagrams. Read-only; every value comes from the server's Type part.
 */
import { useState } from "react";
import {
  Card,
  IconButton,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { Check, Download, TriangleAlert } from "lucide-react";
import {
  STEP_SAMPLE,
  SURFACE_LABEL,
  familyStack,
  licenceText,
  stepMetrics,
  stepsFor,
  weightsText,
  type TypeFamily,
  type TypePart,
  type TypeSurface,
} from "./system-colours-type-model";

export interface SystemTypePageProps {
  type: TypePart;
  /** Downloads a family's files; defaults to one browser download per file. */
  onDownload?: (family: TypeFamily) => void;
}

const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER = "abcdefghijklmnopqrstuvwxyz 0123456789 €$%&";
/** Points to CSS pixels. */
const PT = 4 / 3;
/** The largest a sample is drawn on this page, px: a slide title stays readable, not life size. */
const MAX_SAMPLE = 44;

function downloadFiles(family: TypeFamily): void {
  for (const file of family.downloads) {
    const link = document.createElement("a");
    link.href = file.url;
    link.download = `${family.family}-${file.weight}${file.style === "italic" ? "-italic" : ""}`;
    link.click();
  }
}

function Specimen({
  family,
  onDownload,
}: {
  family: TypeFamily;
  onDownload: (family: TypeFamily) => void;
}) {
  const stack = familyStack(family.family);
  const heavy = family.role === "heading" ? 600 : 400;
  const fine = family.system || family.embedded;
  return (
    <Card className="gap-3 p-5" data-type-family={family.role}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-caption font-medium tracking-wide text-muted-foreground uppercase">
          {family.label}
        </h2>
        {family.downloads.length > 0 ? (
          <IconButton
            label={`Download ${family.family}`}
            icon={<Download />}
            variant="ghost"
            size="icon-sm"
            data-type-download={family.role}
            onClick={() => onDownload(family)}
          />
        ) : null}
      </div>
      <p
        aria-hidden="true"
        className="text-display-lg leading-none text-foreground"
        style={{ fontFamily: stack, fontWeight: heavy }}
      >
        Aa Gg
      </p>
      <p className="text-subtitle text-foreground">{family.family}</p>
      {family.weights.length > 0 ? (
        <p className="text-caption text-muted-foreground" data-type-weights="">
          {weightsText(family.weights)}
        </p>
      ) : null}
      <p
        className="text-body break-words text-foreground"
        style={{ fontFamily: stack }}
      >
        {UPPER}
        <br />
        {LOWER}
      </p>
      <p
        className={
          fine
            ? "flex items-center gap-1 text-caption text-success-text"
            : "flex items-center gap-1 text-caption text-warning-text"
        }
        data-type-licence=""
      >
        {fine ? (
          <Check aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        {licenceText(family)}
      </p>
      {family.source ? (
        <p className="text-caption text-muted-foreground">
          From {family.source}
        </p>
      ) : null}
    </Card>
  );
}

function TypeScale({ type }: { type: TypePart }) {
  const [surface, setSurface] = useState<TypeSurface | "all">("all");
  const steps = stepsFor(type.scale, surface);
  return (
    <Card className="gap-3 p-5" data-block="Type scale">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-subtitle">Type scale</h2>
        <ToggleGroup
          type="single"
          value={surface}
          onValueChange={(next) => {
            if (next === "all" || type.surfaces.includes(next as TypeSurface))
              setSurface(next as TypeSurface | "all");
          }}
          aria-label="Surface"
          variant="segmented"
          size="sm"
          data-type-surfaces={surface}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          {type.surfaces.map((s) => (
            <ToggleGroupItem key={s} value={s}>
              {SURFACE_LABEL[s]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {steps.length === 0 ? (
        <p className="text-caption text-muted-foreground">
          {surface === "slides"
            ? "This design system has no slide design yet."
            : "No type steps."}
        </p>
      ) : (
        <table className="w-full border-collapse" data-type-scale="">
          <tbody>
            {steps.map((step) => (
              <tr
                key={step.id}
                className="border-t border-border"
                data-type-step={step.id}
              >
                <th
                  scope="row"
                  className="w-36 py-3 pe-3 text-start text-body font-medium"
                >
                  {step.label}
                </th>
                <td className="w-full max-w-0 py-3 pe-3">
                  <span
                    className="block truncate text-foreground"
                    data-type-sample=""
                    style={{
                      fontFamily: familyStack(step.family),
                      fontWeight: step.weight,
                      fontSize: Math.min(
                        MAX_SAMPLE,
                        Math.round(step.size * (step.unit === "pt" ? PT : 1)),
                      ),
                      lineHeight: 1.2,
                    }}
                  >
                    {STEP_SAMPLE[step.id] ?? step.label}
                  </span>
                </td>
                <td className="py-3 pe-3 text-caption whitespace-nowrap text-muted-foreground tabular-nums">
                  <code>{stepMetrics(step)}</code>
                </td>
                <td className="py-3 text-caption whitespace-nowrap text-muted-foreground">
                  {SURFACE_LABEL[step.surface]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function SystemTypePage({
  type,
  onDownload = downloadFiles,
}: SystemTypePageProps) {
  return (
    <div
      className="grid grid-cols-1 gap-4 p-4 md:p-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]"
      data-surface="system-type"
    >
      <div className="flex flex-col gap-4">
        {type.families.length === 0 ? (
          <Card className="p-5">
            <p className="text-caption text-muted-foreground">
              No fonts are set. Atlas draws with its standard type.
            </p>
          </Card>
        ) : (
          type.families.map((family) => (
            <Specimen
              key={family.role}
              family={family}
              onDownload={onDownload}
            />
          ))
        )}
      </div>
      <TypeScale type={type} />
    </div>
  );
}
