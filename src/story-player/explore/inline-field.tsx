/**
 * DG-360: a name or paragraph changed in place on the story page (title, description, a route's
 * name and audience, a scene's name, a detour's label).
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { Input, Textarea } from "@elabs-ai/components-ui";

/**
 * One line (or, `multiline`, one paragraph) changed in place: Enter or leaving the field keeps
 * it, Escape gives it back. Line breaks typed or pasted into a paragraph become spaces.
 */
export function InlineField({
  value,
  label,
  multiline = false,
  slot,
  className,
  onDone,
}: {
  value: string;
  label: string;
  multiline?: boolean;
  slot: string;
  className?: string;
  /** The kept text, or null when the edit was given back. */
  onDone(text: string | null): void;
}) {
  const [text, setText] = useState(value);
  const settled = useRef(false);
  const finish = (next: string | null) => {
    if (settled.current) return;
    settled.current = true;
    onDone(next === null ? null : next.replace(/\s*[\r\n]+\s*/g, " ").trim());
  };
  const onKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      finish(text);
    }
  };
  const shared = {
    autoFocus: true,
    "aria-label": label,
    "data-explore-edit": slot,
    value: text,
    onKeyDown,
    onBlur: () => finish(text),
    onFocus: (event: {
      currentTarget: HTMLInputElement | HTMLTextAreaElement;
    }) => event.currentTarget.select(),
  };
  return multiline ? (
    <Textarea
      {...shared}
      rows={3}
      className={className}
      onChange={(event) => setText(event.currentTarget.value)}
    />
  ) : (
    <Input
      {...shared}
      className={className}
      onChange={(event) => setText(event.currentTarget.value)}
    />
  );
}
