/**
 * One small form dialog for "New diagram" and "New folder" in a managed folder. The server
 * decides; a refusal stays in the dialog as an alert and nothing is assumed created.
 */
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Dialog, Input, Label } from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { managedErrorMessage } from "./client";
import { PLAIN_TEXT } from "./guards";

export const NAME_DIALOG_LABELS = {
  cancel: "Cancel",
  working: "Creating…",
  tooLong: (max: number) => `Use at most ${max} characters.`,
  required: "Enter a name.",
} as const;

export function NameDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  submitLabel,
  maxLength,
  onSubmit,
  errorMessage = managedErrorMessage,
  initialValue = "",
  workingLabel = NAME_DIALOG_LABELS.working,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  label: string;
  submitLabel: string;
  maxLength: number;
  /** Resolve when created; throw to keep the dialog open with the error shown. */
  onSubmit: (name: string) => Promise<void>;
  /**
   * The sentence for a refusal; default: the managed API's sentence for its code. Null: the
   * caller shows the refusal beside its own field, and the name field is not marked.
   */
  errorMessage?: (error: unknown) => string | null;
  /** The field's starting text (a rename's current name); selected on focus. */
  initialValue?: string;
  /** The submit button's text while the request is out. */
  workingLabel?: string;
  /** Extra fields under the name field. */
  children?: ReactNode;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setError(null);
      inFlight.current = false;
      setPending(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opened
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // One request per submit, even if the form is submitted twice in one tick.
    if (pending || inFlight.current) return;
    const name = value.trim();
    if (!name || !PLAIN_TEXT.test(name))
      return setError(NAME_DIALOG_LABELS.required);
    if ([...name].length > maxLength)
      return setError(NAME_DIALOG_LABELS.tooLong(maxLength));
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await onSubmit(name);
      onOpenChange(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="md"
        title={title}
        description={description}
        onSubmit={(event) => void submit(event)}
        secondary={{ label: NAME_DIALOG_LABELS.cancel }}
        primary={{
          label: pending ? workingLabel : submitLabel,
          busy: pending,
        }}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="managed-name">{label}</Label>
            <Input
              id="managed-name"
              onFocus={(event) => event.currentTarget.select()}
              autoComplete="off"
              value={value}
              aria-invalid={error !== null || undefined}
              aria-describedby={error ? "managed-name-error" : undefined}
              onChange={(event) => setValue(event.target.value)}
            />
            {error ? (
              <p
                id="managed-name-error"
                role="alert"
                className="text-meta text-destructive"
              >
                {error}
              </p>
            ) : null}
          </div>
          {children}
        </div>
      </DialogShell>
    </Dialog>
  );
}
