/**
 * DG-224 (P16, UI concept scene 3): the reference picker's "How it appears" step for a diagram
 * placed on a slide. Four options, one radio group (arrow keys move, Space chooses): a static
 * figure, the diagram's story stepping on this slide, one slide per story step, and a live
 * canvas. The step count comes from the diagram's story as the slide draws it (the figure
 * pipeline's story, `steppingStepCount`, one beat per step), so "1 / 3" and "+3 slides" are what
 * the deck will do. A diagram without a story offers figure and live only. "As a scene" is not
 * offered (concept section 7).
 */
import {
  Badge,
  Label,
  RadioGroup,
  RadioGroupItem,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { useEffect, useId, useState } from "react";
import { steppingStepCount } from "../../story-player/slide/slide-embeds";
import type { FigurePart } from "../figures/figure-renderer";
import { figureRenderer } from "../figures/render-figure";
import {
  SLIDE_APPEARANCES,
  type EmbedForm,
  type SlideAppearance,
} from "./model";

export const SLIDE_APPEARANCE_LABELS = {
  heading: "How it appears",
  lens: "Lens",
  technical: "Technical",
  visual: "Visual",
  noStory: "This diagram has no story to step through.",
  notice:
    "Shows the diagram's latest publication. Readers without access to it see a neutral placeholder.",
  options: {
    figure: {
      title: "Figure",
      text: "Static picture of the whole diagram, in the chosen lens.",
    },
    stepping: {
      title: "Story stepping on this slide",
      text: (steps: number) =>
        `Each click shows the next step with its callouts. ${steps} build step${steps === 1 ? "" : "s"}.`,
    },
    expand: {
      title: "One slide per step",
      text: (steps: number) =>
        `Expands to ${steps} slide${steps === 1 ? "" : "s"} after this one; the source keeps one directive.`,
    },
    live: {
      title: "Live canvas",
      text: "Pan and zoom the real diagram during the talk. Prints as the figure.",
    },
  },
  badge: {
    stepping: (steps: number) => `1 / ${steps}`,
    expand: (steps: number) => `+${steps} slides`,
  },
} as const;

type SlideForm = Extract<EmbedForm, { form: "slide" }>;

/** The diagram's story step count, as a slide draws it; null while read or when unreadable. */
function useStorySteps(part: FigurePart | null): number | null {
  const [answer, setAnswer] = useState<{ key: string; steps: number } | null>(
    null,
  );
  const key = part
    ? `${part.documentId}|${part.revisionId}|${part.publicationId ?? ""}`
    : null;
  useEffect(() => {
    if (!part || !key) return;
    const controller = new AbortController();
    figureRenderer()
      .story(part, controller.signal)
      .then(
        (story) => {
          if (!controller.signal.aborted)
            setAnswer({ key, steps: steppingStepCount(story) });
        },
        () => {
          if (!controller.signal.aborted) setAnswer({ key, steps: 0 });
        },
      );
    return () => controller.abort();
    // `key` names the part; a new object for the same part reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return answer && answer.key === key ? answer.steps : null;
}

export function SlideAppearanceField({
  form,
  onForm,
  part,
}: {
  form: SlideForm;
  onForm: (form: EmbedForm) => void;
  /** The chosen diagram, as read; null while it loads. */
  part: FigurePart | null;
}) {
  const id = useId();
  const steps = useStorySteps(part);
  const t = SLIDE_APPEARANCE_LABELS;
  const storyless = steps === 0;
  // A diagram without a story cannot step: a chosen stepping mode falls back to the figure.
  useEffect(() => {
    if (storyless && (form.mode === "stepping" || form.mode === "expand"))
      onForm({ ...form, mode: "figure" });
  }, [storyless, form, onForm]);
  const shown = steps ?? 0;
  const describe = (mode: SlideAppearance): string => {
    const option = t.options[mode];
    return typeof option.text === "function" ? option.text(shown) : option.text;
  };
  const badge = (mode: SlideAppearance): string | null =>
    steps && steps > 0 && (mode === "stepping" || mode === "expand")
      ? t.badge[mode](steps)
      : null;
  return (
    <div className="flex flex-col gap-3" data-slot="slide-appearance">
      <Label id={`${id}-heading`} className="text-body font-medium">
        {t.heading}
      </Label>
      <RadioGroup
        value={form.mode}
        onValueChange={(value) => {
          if ((SLIDE_APPEARANCES as readonly string[]).includes(value))
            onForm({ ...form, mode: value as SlideAppearance });
        }}
        aria-labelledby={`${id}-heading`}
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {SLIDE_APPEARANCES.map((mode) => {
          const optionId = `${id}-${mode}`;
          const needsStory = mode === "stepping" || mode === "expand";
          const disabled = needsStory && (steps === null || storyless);
          const tag = badge(mode);
          return (
            <div
              key={mode}
              className={cn(
                "relative flex min-w-0 items-start gap-3 rounded-md border border-border bg-surface p-3",
                form.mode === mode && "border-primary",
                disabled && "opacity-60",
              )}
              data-appearance={mode}
              data-checked={form.mode === mode ? "true" : undefined}
            >
              <RadioGroupItem
                id={optionId}
                value={mode}
                disabled={disabled}
                aria-describedby={`${optionId}-text`}
                className="mt-0.5"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <Label
                    htmlFor={optionId}
                    className="min-w-0 text-body font-medium after:absolute after:inset-0"
                  >
                    {t.options[mode].title}
                  </Label>
                  {tag ? (
                    <Badge
                      variant="outline"
                      className="shrink-0 font-mono tabular-nums"
                      data-slot="slide-appearance-badge"
                    >
                      {tag}
                    </Badge>
                  ) : null}
                </div>
                <span
                  id={`${optionId}-text`}
                  className="text-caption text-muted-foreground"
                >
                  {needsStory && storyless ? t.noStory : describe(mode)}
                </span>
              </div>
            </div>
          );
        })}
      </RadioGroup>
      <div className="flex flex-col gap-1">
        <Label id={`${id}-lens`}>{t.lens}</Label>
        <ToggleGroup
          type="single"
          size="sm"
          variant="segmented"
          className="self-start"
          aria-labelledby={`${id}-lens`}
          value={form.lens}
          onValueChange={(value) => {
            if (value === "technical" || value === "visual")
              onForm({ ...form, lens: value });
          }}
        >
          <ToggleGroupItem value="technical">{t.technical}</ToggleGroupItem>
          <ToggleGroupItem value="visual">{t.visual}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <p
        className="text-caption text-muted-foreground"
        data-slot="slide-appearance-notice"
      >
        {t.notice}
      </p>
    </div>
  );
}
