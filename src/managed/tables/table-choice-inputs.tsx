/** The choices of a column, one line each: written, taken away, added (the column card, the map). */
import { Button, IconButton, Input } from "@elabs-ai/components-ui";
import { Plus, X } from "lucide-react";
import { COLUMN_LABELS } from "./labels";

export function ChoiceInputs({
  options,
  onOptions,
  hint,
}: {
  readonly options: readonly string[];
  readonly onOptions: (options: string[]) => void;
  /** Said under the choices: who else uses them. */
  readonly hint?: string;
}) {
  const more = () => onOptions([...options, ""]);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-label">{COLUMN_LABELS.choices}</legend>
      {hint ? (
        <p
          data-slot="table-choices-shared"
          className="text-caption text-muted-foreground"
        >
          {hint}
        </p>
      ) : null}
      {options.map((option, index) => (
        <div key={index} className="flex items-center gap-1">
          <Input
            value={option}
            aria-label={COLUMN_LABELS.choice(index + 1)}
            onChange={(event) =>
              onOptions(
                options.map((o, i) => (i === index ? event.target.value : o)),
              )
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" && index === options.length - 1) {
                event.preventDefault();
                more();
              }
            }}
          />
          <IconButton
            type="button"
            variant="ghost"
            size="icon-sm"
            label={COLUMN_LABELS.removeChoice}
            icon={<X />}
            onClick={() => onOptions(options.filter((_, i) => i !== index))}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={more}
      >
        <Plus aria-hidden />
        {COLUMN_LABELS.addChoice}
      </Button>
    </fieldset>
  );
}
