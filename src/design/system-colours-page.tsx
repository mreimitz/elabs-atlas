/**
 * DG-604: a design system's Colours page (RS-50 after-colours.jpg). Every colour role by family
 * and group, light and dark side by side, HEX (OKLCH on request) with a copy action, the contrast
 * measured on the ground the role is drawn on, how many assets draw it, the contrast-pairs matrix
 * and where the colours come from. Read-only; every number comes from the server's Colours part.
 */
import { useState } from "react";
import {
  Badge,
  Card,
  IconButton,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { Check, Copy, Download, TriangleAlert } from "lucide-react";
import { downloadFile, jsonBody } from "./design-system-download";
import { countsText, useSystemCounts } from "./system-counts";
import {
  baseNote,
  cellText,
  contrastChip,
  pairCell,
  usedByText,
  type ColourRow,
  type ColoursPart,
  type ColourValue,
  type Scheme,
} from "./system-colours-type-model";

export type Format = "hex" | "oklch";

export interface SystemColoursPageProps {
  /** The system's ID, for links (`#m/design/<id>/usage`) and the download's file name. */
  systemId: string;
  /** The system's label ("Corporate"), for the base note. */
  systemLabel: string;
  colours: ColoursPart;
  /** Copies one value; defaults to the clipboard. */
  onCopy?: (text: string) => void;
  /** The value format first shown: HEX, or OKLCH on request. */
  defaultFormat?: Format;
}

const copyText = (text: string) => void navigator.clipboard?.writeText(text);

function shown(value: ColourValue, format: Format): string {
  return (
    (format === "hex" ? value.hex?.toUpperCase() : value.oklch) ??
    value.value ??
    "–"
  );
}

function ValueLine({
  value,
  format,
  scheme,
  onCopy,
}: {
  value: ColourValue;
  format: Format;
  scheme: Scheme;
  onCopy: (text: string) => void;
}) {
  const text = shown(value, format);
  const copyable = (format === "hex" ? value.hex : value.oklch) !== null;
  return (
    <span className="flex items-center gap-1" data-colour-value={scheme}>
      <code className="text-caption tabular-nums text-foreground">{text}</code>
      {copyable ? (
        <IconButton
          label={`Copy ${text}`}
          icon={<Copy />}
          variant="ghost"
          size="icon-sm"
          data-copy-value={text}
          onClick={() => onCopy(text)}
        />
      ) : null}
    </span>
  );
}

function Swatch({ row }: { row: ColourRow }) {
  const fill = (value: ColourValue) => value.hex ?? value.value ?? undefined;
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-18 shrink-0 overflow-hidden rounded-sm border border-border"
    >
      <span className="flex-1" style={{ backgroundColor: fill(row.light) }} />
      <span className="flex-1" style={{ backgroundColor: fill(row.dark) }} />
    </span>
  );
}

/** The chip of the worse mode: a failing dark mode is never hidden behind a passing light one. */
function ContrastCell({
  row,
  isGround,
}: {
  row: ColourRow;
  isGround: boolean;
}) {
  const worse: Scheme =
    row.contrast &&
    row.contrast.dark.ratio !== null &&
    (row.contrast.light.ratio === null ||
      row.contrast.dark.ratio < row.contrast.light.ratio)
      ? "dark"
      : "light";
  const chip = contrastChip(row, worse, isGround);
  if (!chip)
    return (
      <span className="text-caption text-muted-foreground">Not measured</span>
    );
  if (chip.passes === null)
    return (
      <span className="text-caption text-muted-foreground">{chip.text}</span>
    );
  return (
    <Badge
      variant={chip.passes ? "success" : "destructive"}
      data-contrast={chip.passes ? "pass" : "fail"}
      className="gap-1"
    >
      {chip.passes ? (
        <Check aria-hidden="true" className="size-3" />
      ) : (
        <TriangleAlert aria-hidden="true" className="size-3" />
      )}
      {chip.text}
      {worse === "dark" ? <span className="sr-only"> in dark mode</span> : null}
    </Badge>
  );
}

function ColourTable({
  family,
  grounds,
  format,
  usageHref,
  onCopy,
}: {
  family: ColoursPart["families"][number];
  /** The roles the pairs matrix measures on: only these read "Background". */
  grounds: ReadonlySet<string>;
  format: Format;
  usageHref: string;
  onCopy: (text: string) => void;
}) {
  const counts = useSystemCounts();
  return (
    <div className="overflow-x-auto">
      <table
        className="w-full min-w-160 border-collapse text-start"
        data-colour-table={family.id}
      >
        <thead>
          <tr className="border-b border-border text-caption text-muted-foreground">
            <th scope="col" className="px-3 py-2 text-start font-normal">
              Light · Dark
            </th>
            <th scope="col" className="px-3 py-2 text-start font-normal">
              Role
            </th>
            <th scope="col" className="px-3 py-2 text-start font-normal">
              Value (light / dark)
            </th>
            <th scope="col" className="px-3 py-2 text-start font-normal">
              Contrast
            </th>
            <th scope="col" className="px-3 py-2 text-start font-normal">
              Used by
            </th>
          </tr>
        </thead>
        {family.groups.map((group) => (
          <tbody key={group.id} data-colour-group={group.id}>
            <tr>
              <th
                scope="colgroup"
                colSpan={5}
                className="px-3 pt-4 pb-2 text-start text-caption font-medium tracking-wide text-muted-foreground uppercase"
              >
                {group.label}
              </th>
            </tr>
            {group.rows.map((row) => (
              <tr
                key={row.role}
                data-colour-role={row.role}
                data-differs={row.differs ? "" : undefined}
                className="border-t border-border align-middle"
              >
                <td className="px-3 py-2">
                  <Swatch row={row} />
                </td>
                <td className="px-3 py-2">
                  <span className="block text-body font-medium text-foreground">
                    {row.label}
                  </span>
                  {row.purpose ? (
                    <span className="block text-caption text-muted-foreground">
                      {row.purpose}
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  <ValueLine
                    value={row.light}
                    format={format}
                    scheme="light"
                    onCopy={onCopy}
                  />
                  <ValueLine
                    value={row.dark}
                    format={format}
                    scheme="dark"
                    onCopy={onCopy}
                  />
                </td>
                <td className="px-3 py-2">
                  <ContrastCell row={row} isGround={grounds.has(row.role)} />
                </td>
                <td className="px-3 py-2">
                  {!row.usedBy.count && !row.usedBy.everywhere ? (
                    <span className="text-caption text-muted-foreground">
                      {usedByText(row.usedBy) ?? countsText(counts, "value")}
                    </span>
                  ) : (
                    <a
                      href={usageHref}
                      className="focus-ring rounded-sm text-caption underline"
                      data-used-by={row.role}
                    >
                      {usedByText(row.usedBy)}
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** Every text and graphic colour on every ground, light mode, as the server measured them. */
export function ContrastPairs({ pairs }: { pairs: ColoursPart["pairs"] }) {
  return (
    <Card className="gap-3 p-4" data-block="Contrast pairs">
      <h2 className="text-subtitle">Contrast pairs</h2>
      <p className="text-caption text-muted-foreground">
        Every text colour on every background, measured. Text needs 4.5:1,
        graphics 3:1.
      </p>
      {pairs.inks.length === 0 || pairs.grounds.length === 0 ? (
        <p className="text-caption text-muted-foreground">
          No pairs to measure.
        </p>
      ) : (
        <table className="w-full border-collapse" data-contrast-matrix="">
          <thead>
            <tr className="text-caption text-muted-foreground">
              <td />
              {pairs.grounds.map((ground) => (
                <th
                  key={ground.role}
                  scope="col"
                  className="px-1 pb-1 text-center font-medium"
                >
                  {ground.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pairs.inks.map((ink) => (
              <tr key={ink.role}>
                <th
                  scope="row"
                  className="py-1 pe-2 text-start text-caption font-normal"
                >
                  {ink.label}
                </th>
                {pairs.grounds.map((ground) => {
                  const cell = pairCell(pairs, ink.role, ground.role);
                  const measure = cell?.light;
                  return (
                    <td
                      key={ground.role}
                      className="px-1 py-1 text-center"
                      data-pair={`${ink.role} on ${ground.role}`}
                      data-passes={
                        measure?.passes === true
                          ? "yes"
                          : measure?.passes === false
                            ? "no"
                            : undefined
                      }
                    >
                      <span className="inline-flex items-center gap-1">
                        <PairSample ink={ink.role} ground={ground.role} />
                        <span
                          className={cn(
                            "text-caption tabular-nums",
                            measure?.passes === false
                              ? "text-destructive-text"
                              : measure?.passes === true
                                ? "text-success-text"
                                : "text-muted-foreground",
                          )}
                        >
                          {cellText(measure?.ratio ?? null)}
                        </span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** The "Aa" of a pair, drawn in the system's own colours through the page's role variables. */
function PairSample({ ink, ground }: { ink: string; ground: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-7 items-center justify-center rounded-sm text-caption font-semibold"
      style={{
        color: `var(--system-colour-${ink.replace(".", "-")})`,
        backgroundColor: `var(--system-colour-${ground.replace(".", "-")})`,
      }}
    >
      Aa
    </span>
  );
}

/** The role colours as custom properties (`--system-colour-brand-ink`), light mode. */
function roleVariables(colours: ColoursPart): Record<string, string> {
  const out: Record<string, string> = {};
  for (const family of colours.families)
    for (const group of family.groups)
      for (const row of group.rows) {
        // A colour without a hex (a `var()` that does not resolve, a `color-mix`) stays unset;
        // its raw text would name a variable of the app, not of this system.
        if (row.light.hex)
          out[`--system-colour-${row.role.replace(".", "-")}`] = row.light.hex;
      }
  return out;
}

export function WhereColoursComeFrom({
  systemLabel,
  base,
  href,
}: {
  systemLabel: string;
  base: ColoursPart["base"];
  /** The base system's page. */
  href: string;
}) {
  const note = baseNote(systemLabel, base);
  return (
    <Card
      className="gap-2 p-4"
      data-block="Where colours come from"
      data-base-note=""
    >
      <h2 className="text-subtitle">Where colours come from</h2>
      {note ? (
        <p className="text-body">
          {note.before}
          <a href={href} className="focus-ring rounded-sm underline">
            {note.base}
          </a>
          {note.after}
          {note.unchanged ? (
            <>
              {" "}
              Unchanged: <strong>{note.unchanged}</strong>.
            </>
          ) : null}
        </p>
      ) : (
        <p className="text-body">
          {systemLabel} ships with Atlas; every other design system starts from
          it.
        </p>
      )}
    </Card>
  );
}

export function SystemColoursPage({
  systemId,
  systemLabel,
  colours,
  onCopy = copyText,
  defaultFormat = "hex",
}: SystemColoursPageProps) {
  const counts = useSystemCounts();
  const [familyId, setFamilyId] = useState<string>(
    colours.families[0]?.id ?? "brand",
  );
  const [format, setFormat] = useState<Format>(defaultFormat);
  const family =
    colours.families.find((f) => f.id === familyId) ?? colours.families[0];
  const usageHref = `#m/design/${systemId}/usage`;
  const grounds = new Set(colours.pairs.grounds.map((ground) => ground.role));
  // The pairs panel stands beside the table only where the page itself is wide enough for both:
  // the table's 40rem, its card's border, the 20rem panel, the gap and the page's padding. A
  // screen width cannot tell, for the sidebar and the system's own navigation take their share
  // (at 1440 px the table had 534 px of the 640 it needs).
  return (
    <div
      className="@container"
      data-surface="system-colours"
      style={roleVariables(colours)}
    >
      <div className="grid grid-cols-1 gap-4 p-4 md:p-6 @min-[65rem]:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              type="single"
              value={family?.id ?? ""}
              onValueChange={(next) => {
                if (next) setFamilyId(next);
              }}
              aria-label="Colour family"
              variant="segmented"
              size="sm"
              data-colour-families=""
            >
              {colours.families.map((f) => (
                <ToggleGroupItem
                  key={f.id}
                  value={f.id}
                  data-colour-family={f.id}
                >
                  {f.id === "brand" ? `${f.label} ${f.count}` : f.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <div className="flex items-center gap-2">
              <ToggleGroup
                type="single"
                value={format}
                onValueChange={(next) => {
                  if (next === "hex" || next === "oklch") setFormat(next);
                }}
                aria-label="Colour format"
                variant="segmented"
                size="sm"
                data-colour-format={format}
              >
                <ToggleGroupItem value="hex">HEX</ToggleGroupItem>
                <ToggleGroupItem value="oklch">OKLCH</ToggleGroupItem>
              </ToggleGroup>
              <IconButton
                label="Download colours"
                icon={<Download />}
                variant="ghost"
                size="icon-sm"
                // The file holds each colour's count: it waits for them.
                disabled={counts === "loading"}
                onClick={() =>
                  downloadFile(
                    `${systemId}-colours.json`,
                    jsonBody(colours),
                    "application/json",
                  )
                }
              />
            </div>
          </div>
          <Card className="p-0">
            {family ? (
              <ColourTable
                family={family}
                grounds={grounds}
                format={format}
                usageHref={usageHref}
                onCopy={onCopy}
              />
            ) : (
              <p className="p-4 text-caption text-muted-foreground">
                No colours yet.
              </p>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <ContrastPairs pairs={colours.pairs} />
          <WhereColoursComeFrom
            systemLabel={systemLabel}
            base={colours.base}
            href="#m/design/base"
          />
        </div>
      </div>
    </div>
  );
}
