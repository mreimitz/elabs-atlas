/** DG-140 D3: the unfilled placeholders of a document as fields the author fills one by one. */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import { Button, Input, Label, Text } from "@elabs-ai/components-ui";
import { fillPlaceholder, findPlaceholders } from "./document-placeholders";

/** "customer" becomes "Customer"; dashes and underscores become spaces. */
export function placeholderLabel(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const FIELDS_LABELS = {
  heading: "Fields to fill in",
  allFilled: "All fields are filled in.",
  none: "This document has no fields to fill in.",
} as const;

export const REFUSED_FILL =
  "This value can't be placed here. Edit the source instead.";

/** The field just filled and the text the fill produced; focus moves on only when that text arrives. */
export interface PendingFocus {
  index: number;
  expected: string;
}

/** The next text and focus plan of filling \`name\`, or null when the value is refused (nothing changes). */
export function fillOutcome(
  text: string,
  name: string,
  value: string,
  index: number,
): { next: string; pending: PendingFocus } | null {
  const next = fillPlaceholder(text, name, value);
  return next === null ? null : { next, pending: { index, expected: next } };
}

/**
 * Where focus goes once \`text\` arrives after a fill: the input now at the same index (clamped), the
 * heading when no field remains, or nowhere when the text is not the one the fill produced (an
 * unrelated edit must never move focus into the panel).
 */
export function focusAfterFill(
  pending: PendingFocus | null,
  text: string,
  remaining: number,
): { target: "input" | "heading" | null; index: number } {
  if (!pending || text !== pending.expected) return { target: null, index: 0 };
  if (remaining === 0) return { target: "heading", index: 0 };
  return { target: "input", index: Math.min(pending.index, remaining - 1) };
}

function Field({
  name,
  count,
  readOnly,
  inputRef,
  onApply,
}: {
  name: string;
  count: number;
  readOnly: boolean;
  inputRef: Ref<HTMLInputElement>;
  onApply: (name: string, value: string) => boolean;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const [refused, setRefused] = useState(false);
  const apply = () => {
    const clean = value.trim();
    if (clean === "") return;
    if (onApply(name, clean)) setValue("");
    else setRefused(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    apply();
  };
  const label = placeholderLabel(name);
  const times = count === 1 ? "used once" : `used ${count} times`;
  return (
    <li className="flex flex-col gap-1" data-placeholder={name}>
      {readOnly ? (
        <span className="text-body font-medium">
          {label}{" "}
          <span className="font-normal text-muted-foreground">({times})</span>
        </span>
      ) : (
        <Label htmlFor={id}>
          {label}{" "}
          <span className="font-normal text-muted-foreground">({times})</span>
        </Label>
      )}
      {readOnly ? null : (
        <div className="flex gap-2">
          <Input
            ref={inputRef}
            id={id}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setRefused(false);
            }}
            onKeyDown={onKeyDown}
            aria-describedby={refused ? `${id}-refused` : undefined}
            aria-invalid={refused || undefined}
            autoComplete="off"
          />
          <Button
            type="button"
            variant="outline"
            aria-label={`Apply ${label}`}
            disabled={value.trim() === ""}
            onClick={apply}
          >
            Apply
          </Button>
        </div>
      )}
      {refused ? (
        <p
          id={`${id}-refused`}
          role="alert"
          className="text-body text-destructive"
        >
          {REFUSED_FILL}
        </p>
      ) : null}
    </li>
  );
}

export function DocumentFieldsPanel({
  text,
  onChange,
  readOnly = false,
  alwaysShown = false,
}: {
  text: string;
  /** Called with the whole next text; the parent saves it. Not called when a value is refused. */
  onChange: (next: string) => void;
  readOnly?: boolean;
  /** Drawn also when the text has no fields, saying so (the Properties window). */
  alwaysShown?: boolean;
}) {
  // One scan per text, shared by the render and the focus effect.
  const uses = useMemo(() => findPlaceholders(text), [text]);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const pending = useRef<PendingFocus | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const where = focusAfterFill(pending.current, text, uses.length);
    pending.current = null;
    if (where.target === "input") inputs.current[where.index]?.focus();
    else if (where.target === "heading") {
      setDone(true);
      heading.current?.focus();
    }
  }, [text, uses]);
  useEffect(() => {
    if (done) heading.current?.focus();
  }, [done]);

  if (!uses.length && !done && !alwaysShown) return null;
  const apply = (index: number) => (name: string, value: string) => {
    const outcome = fillOutcome(text, name, value, index);
    if (!outcome) return false;
    pending.current = outcome.pending;
    onChange(outcome.next);
    return true;
  };
  return (
    <section
      aria-label={FIELDS_LABELS.heading}
      data-slot="document-fields"
      className="flex flex-col gap-3"
    >
      <h3
        ref={heading}
        tabIndex={-1}
        className="text-body font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onBlur={() => setDone(false)}
      >
        {FIELDS_LABELS.heading}
      </h3>
      {uses.length ? null : (
        <Text tone="muted">
          {done ? FIELDS_LABELS.allFilled : FIELDS_LABELS.none}
        </Text>
      )}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {uses.map((use, index) => (
          <Field
            key={use.name}
            name={use.name}
            count={use.count}
            readOnly={readOnly}
            inputRef={(el) => {
              inputs.current[index] = el;
            }}
            onApply={apply(index)}
          />
        ))}
      </ul>
    </section>
  );
}
