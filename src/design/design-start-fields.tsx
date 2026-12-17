/**
 * DG-548: what every dialog that starts a design under a new name shares: the name with the id it
 * gives, the sentence of a refused name, and the choice between two ways to start.
 */
import { useId } from "react";
import {
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
} from "@elabs-ai/components-ui";
import { isManagedApiError, managedErrorMessage } from "../managed/client";
import { THEME_NAME_MAX, themeIdFromName } from "./new-theme-id";

/** A refused start: its sentence, and the id when the refusal is that another design has it. */
export interface DesignNameRefusal {
  text: string;
  takenId: string | null;
}

const takenText = (noun: string, id: string) =>
  `Another ${noun} already uses the id ${id}. Choose another name.`;

/**
 * What a refused start says: a taken id named as the id (the server's sentence calls it a name,
 * and names the design that has it: starting a package checks three), the server's own sentence
 * for a reserved id, `refused` when the person may no longer start designs here, and otherwise
 * the shared message for an outage or a lost connection.
 */
export function designNameRefusal(
  caught: unknown,
  id: string,
  words: { noun: string; refused: string },
): DesignNameRefusal {
  if (isManagedApiError(caught)) {
    if (caught.status === 409) {
      const taken =
        /^Another ([a-z ]+?) already uses(?: the name ([a-z][a-z0-9-]*))?/.exec(
          caught.message,
        );
      if (caught.message && !taken)
        return { text: caught.message, takenId: null };
      const takenId = taken?.[2] ?? id;
      return {
        text: takenText(taken?.[1] ?? words.noun, takenId),
        takenId,
      };
    }
    if (caught.status === 403 || caught.status === 404)
      return { text: words.refused, takenId: null };
  }
  return { text: managedErrorMessage(caught), takenId: null };
}

/** The name and id a typed name gives; null until it gives an id. */
export function typedDesignName(
  typed: string,
): { name: string; label: string } | null {
  const label = typed.trim();
  const name = themeIdFromName(label);
  return label && name ? { name, label } : null;
}

const NO_ID = "Start the name with a letter.";

/** The name field, the id it gives, and below them the help or the refusal. */
export function DesignNameField({
  slot,
  label,
  idLabel,
  help,
  placeholder,
  value,
  onValue,
  refusal,
}: {
  /** Prefix of the field's `data-slot`s, one per dialog. */
  slot: string;
  label: string;
  idLabel: string;
  help: string;
  placeholder: string;
  value: string;
  onValue: (value: string) => void;
  refusal: DesignNameRefusal | null;
}) {
  const id = useId();
  const typed = value.trim();
  const designId = themeIdFromName(typed);
  const at = refusal?.takenId
    ? refusal.text.lastIndexOf(` ${refusal.takenId}.`) + 1
    : 0;
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${id}-name`}>{label}</Label>
        <Input
          id={`${id}-name`}
          data-slot={`${slot}-name`}
          value={value}
          maxLength={THEME_NAME_MAX}
          autoComplete="off"
          placeholder={placeholder}
          aria-describedby={`${id}-id ${refusal ? `${id}-refused` : `${id}-help`}`}
          aria-invalid={refusal ? true : undefined}
          onChange={(event) => onValue(event.target.value)}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <div id={`${id}-id`} data-slot={`${slot}-id`} aria-live="polite">
          <Text variant="meta" tone="muted">
            {idLabel}:{" "}
            {designId ? (
              <code
                className="font-mono text-foreground"
                data-slot={`${slot}-id-value`}
              >
                {designId}
              </code>
            ) : typed ? (
              <span data-slot={`${slot}-no-id`}>{NO_ID}</span>
            ) : (
              "—"
            )}
          </Text>
        </div>
        {/* The help and a refusal share one place, so a refusal never grows the dialog (it is
            centred, and would move): the one not shown keeps its height. */}
        <div className="grid min-w-0 [&>*]:col-start-1 [&>*]:row-start-1">
          <Text
            id={`${id}-help`}
            variant="meta"
            tone="muted"
            className={refusal ? "invisible" : undefined}
            aria-hidden={refusal ? true : undefined}
          >
            {help}
          </Text>
          {refusal ? (
            <p
              id={`${id}-refused`}
              role="alert"
              className="text-meta text-destructive-text"
              data-slot={`${slot}-refused`}
            >
              {refusal.takenId && at > 0 ? (
                <>
                  {refusal.text.slice(0, at)}
                  {/* leading-none: the code face's taller line would add a pixel to the line. */}
                  <code className="font-mono leading-none text-foreground">
                    {refusal.takenId}
                  </code>
                  {refusal.text.slice(at + refusal.takenId.length)}
                </>
              ) : (
                refusal.text
              )}
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}

/** Two ways to start, each with the sentence that tells them apart. */
export function StartChoice<Value extends string>({
  slot,
  label,
  options,
  value,
  onValue,
}: {
  slot: string;
  label: string;
  options: readonly { value: Value; label: string; hint: string }[];
  value: Value;
  onValue: (value: Value) => void;
}) {
  const id = useId();
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => {
        const chosen = options.find((option) => option.value === next);
        if (chosen) onValue(chosen.value);
      }}
      aria-label={label}
      className="flex flex-col gap-3"
      data-slot={slot}
    >
      {options.map((option) => (
        <div
          key={option.value}
          className="flex items-start gap-3"
          data-start-choice={option.value}
        >
          <RadioGroupItem
            id={`${id}-${option.value}`}
            value={option.value}
            aria-describedby={`${id}-${option.value}-hint`}
            className="mt-0.5"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <Label htmlFor={`${id}-${option.value}`} className="font-medium">
              {option.label}
            </Label>
            <Text id={`${id}-${option.value}-hint`} variant="meta" tone="muted">
              {option.hint}
            </Text>
          </div>
        </div>
      ))}
    </RadioGroup>
  );
}
