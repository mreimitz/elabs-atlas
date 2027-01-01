/**
 * DG-610: one colour of a thing. A list of colour names, each with its swatch, and, where custom
 * colours are allowed, "Custom colour" with one hex field under the list. It knows nothing of
 * what is coloured: the caller gives the names with their painted colours and judges the value.
 */
import { useId, useState } from "react";
import {
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldRoot,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  cn,
} from "@elabs-ai/components-ui";

export interface ColourName {
  value: string;
  label: string;
  /** What the swatch paints. */
  colour: string;
}

/** List values that are not colour names. */
const NOT_SET = "__colour-not-set";
const OTHER = "__colour-other";

// The frame of `Swatch` (design/design-shared.tsx), which would bring the Design area along.
function Chip({ colour, className }: { colour?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-colour-swatch=""
      className={cn(
        "inline-block size-4 shrink-0 rounded-sm border border-border-strong",
        className,
      )}
      style={colour ? { background: colour } : undefined}
    />
  );
}

export function ColourChoiceField({
  label,
  value,
  names,
  allowCustom,
  customColour,
  unsetLabel,
  customLabel,
  customNote,
  valueLabel,
  explanation,
  problem,
  disabled,
  slot,
  onChange,
}: {
  label: string;
  /** A name, a colour value as written, `""` (custom, nothing typed) or null (not set). */
  value: string | null;
  names: readonly ColourName[];
  allowCustom: boolean;
  /** What a value that is no name paints; undefined when it is no colour. */
  customColour: string | undefined;
  unsetLabel: string;
  customLabel: string;
  customNote: string;
  /** The hex field's accessible name. */
  valueLabel: string;
  explanation?: string;
  problem?: string;
  disabled?: boolean;
  slot?: string;
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  const [left, setLeft] = useState(false);
  // The custom value a name replaced, offered again by "Custom colour".
  const [replaced, setReplaced] = useState("");
  const other = value !== null && !names.some((name) => name.value === value);
  const custom = other && allowCustom;
  // A field just opened is not scolded for being empty.
  const shownProblem = custom && value === "" && !left ? undefined : problem;
  const problemId = `${id}-problem`;
  const noteId = `${id}-note`;
  return (
    <FieldRoot invalid={shownProblem !== undefined} data-slot={slot}>
      <div className="flex flex-col gap-1.5">
        <FieldLabel>{label}</FieldLabel>
        <Select
          value={value === null ? NOT_SET : other ? OTHER : value}
          disabled={disabled}
          onValueChange={(next) => {
            if (next === OTHER) {
              onChange(other ? value : replaced);
              return;
            }
            if (other) setReplaced(value);
            if (next === NOT_SET) onChange(null);
            else onChange(next);
          }}
        >
          <FieldControl>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
          </FieldControl>
          <SelectContent>
            <SelectItem value={NOT_SET}>{unsetLabel}</SelectItem>
            {names.map((name) => (
              <SelectItem key={name.value} value={name.value}>
                <span className="flex items-center gap-2">
                  <Chip colour={name.colour} />
                  {name.label}
                </span>
              </SelectItem>
            ))}
            {allowCustom || other ? <SelectSeparator /> : null}
            {allowCustom || other ? (
              // Without custom colours, a value that is no name is listed as it stands.
              <SelectItem value={OTHER}>
                <span className="flex items-center gap-2">
                  <Chip colour={other ? customColour : undefined} />
                  {allowCustom ? customLabel : value}
                </span>
              </SelectItem>
            ) : null}
          </SelectContent>
        </Select>
        {custom ? (
          <div className="flex items-center gap-2" data-colour-custom="">
            <Chip colour={customColour} className="size-8" />
            <Input
              aria-label={valueLabel}
              aria-invalid={shownProblem !== undefined || undefined}
              aria-describedby={shownProblem ? problemId : noteId}
              className="font-mono"
              spellCheck={false}
              autoComplete="off"
              value={value}
              disabled={disabled}
              onBlur={() => setLeft(true)}
              onChange={(event) => onChange(event.target.value)}
            />
          </div>
        ) : null}
      </div>
      {shownProblem ? (
        <div id={problemId}>
          <FieldError role="alert">{shownProblem}</FieldError>
        </div>
      ) : null}
      {custom ? (
        <FieldDescription id={noteId}>{customNote}</FieldDescription>
      ) : explanation ? (
        <FieldDescription>{explanation}</FieldDescription>
      ) : null}
    </FieldRoot>
  );
}
