/**
 * DG-533: what a new whiteboard starts from: the starters, blank first, then the whiteboards of
 * Public › Templates the person can read. The text a choice writes is built by
 * `whiteboardStartText` (pure), so the preview and Create send the same text.
 */
import type { DocumentTemplate } from "../managed/document-kinds";
import {
  builtInWhiteboardStarters,
  namedWhiteboardText,
  type WhiteboardStarter,
} from "./starters";

const CAPTIONS: Record<string, string> = {
  blank: "An empty board.",
  "architecture-review": "Context, risks and decisions, each in a frame.",
  "decision-board": "Options, criteria and the outcome, each in a frame.",
};
/** A start's ID for a template: never one of the built-in starters' IDs. */
export const templateStartId = (id: string) => `template:${id}`;

/** Every start the Create window offers, in order: the built-in starters (blank first), then templates. */
export function whiteboardStarts(
  templates: readonly DocumentTemplate[],
): (WhiteboardStarter & { caption: string; template: boolean })[] {
  return [
    ...builtInWhiteboardStarters().map((starter) => ({
      ...starter,
      caption: CAPTIONS[starter.id] ?? "",
      template: false,
    })),
    ...templates.map((template) => ({
      id: templateStartId(template.id),
      label: template.title,
      text: template.text,
      caption: "From Public › Templates.",
      template: true,
    })),
  ];
}

/** The text Create sends for the start `id` and the author's `name`: blank when `id` is unknown. */
export function whiteboardStartText(
  templates: readonly DocumentTemplate[],
  id: string,
  name: string,
): string {
  const starts = whiteboardStarts(templates);
  const start = starts.find((entry) => entry.id === id) ?? starts[0]!;
  return namedWhiteboardText(start.text, name);
}
