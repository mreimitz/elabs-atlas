/**
 * DG-533: the Whiteboard step of the Create dialog: the starters as cards, blank first, then the
 * whiteboards of Public › Templates the person can read. The text a choice writes is built by
 * `whiteboardStartText` (pure), so the preview and Create send the same text.
 */
import type { ReactNode } from "react";
import { LayoutTemplate, Network, Scale, Square } from "lucide-react";
import { ChoiceCards, type ChoiceCard } from "../home/choice-cards";
import type { DocumentTemplate } from "../managed/document-kinds";
import { WHITEBOARD_LABELS } from "./labels";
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
const ICONS: Record<string, typeof Square> = {
  blank: Square,
  "architecture-review": Network,
  "decision-board": Scale,
};

/** A card's ID for a template: never one of the built-in starters' IDs. */
export const templateStartId = (id: string) => `template:${id}`;

/** Every start the step offers, in order: the built-in starters (blank first), then templates. */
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

/** The starter cards: a radio group, arrow keys move the selection. */
export function WhiteboardStarterPicker({
  templates,
  value,
  onChange,
  labelId,
  titleEnd,
}: {
  templates: readonly DocumentTemplate[];
  value: string;
  onChange: (id: string) => void;
  labelId: string;
  titleEnd?: ReactNode;
}) {
  const cards: ChoiceCard<string>[] = whiteboardStarts(templates).map(
    (start) => {
      const Icon = start.template
        ? LayoutTemplate
        : (ICONS[start.id] ?? Square);
      return {
        id: start.id,
        label: start.label,
        caption: start.caption,
        illustration: (
          <span className="flex size-full items-center justify-center bg-surface-muted text-muted-foreground">
            <Icon aria-hidden="true" className="size-8" />
          </span>
        ),
      };
    },
  );
  return (
    <ChoiceCards
      title={WHITEBOARD_LABELS.starters}
      labelId={labelId}
      cards={cards}
      value={value}
      onChange={onChange}
      dataAttribute="data-whiteboard-starter"
      titleEnd={titleEnd}
    />
  );
}
