/** Presentation settings belong to the reusable design, outside its slide layouts. */
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { useId, type ReactNode } from "react";
import { storyArtworkUrl } from "../managed/story-artwork";
import {
  STAGE_ROLES,
  storyStage,
  storyStageStyle,
  type StageBackground,
  type StageRole,
  type StageTransition,
} from "../spec/story-stage.mjs";
import type { StoryDesignModel } from "./design-model";
import { humanize } from "./design-source";
import { TransitionPicker } from "./transition-picker";
import {
  inheritedTransition,
  MEANING_NAMES,
  offeredTransitions,
} from "./transition-model";
import {
  NAV_MEANINGS,
  type NavMeaning,
} from "../story-player/stage/transition-resolve";

/** The design's `motion` block as the settings read it (the text's plain parse). */
export interface PresentationMotion {
  /** `motion.transitions`: the names a story of this design may use. */
  readonly transitions?: unknown;
  /** `motion.meaning`: a transition per navigation meaning. */
  readonly meaning?: Readonly<Partial<Record<NavMeaning, unknown>>> | null;
}

function Choice({
  label,
  value,
  choices,
  editable,
  onChange,
}: {
  label: string;
  value: string;
  choices: readonly { value: string; label: string; disabled?: boolean }[];
  editable: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={editable ? id : undefined}>{label}</Label>
      {editable ? (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger id={id} aria-label={label} className="w-full">
            <SelectValue>
              {choices.find((choice) => choice.value === value)?.label ??
                humanize(value)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {choices.map((choice) => (
              <SelectItem
                key={choice.value}
                value={choice.value}
                disabled={choice.disabled}
              >
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <p className="text-body text-foreground">
          {choices.find((choice) => choice.value === value)?.label ??
            humanize(value)}
        </p>
      )}
    </div>
  );
}

const ROLES = STAGE_ROLES.map((value) => ({ value, label: humanize(value) }));

export function StoryPresentationSettings({
  model,
  artwork,
  variables,
  editable,
  preview,
  notice,
  motion,
  onBackground,
  onTransition,
  onMeaning,
}: {
  model: StoryDesignModel;
  artwork?: Record<string, Record<string, unknown> | null>;
  variables: Record<string, string>;
  editable: boolean;
  preview: ReactNode;
  notice?: ReactNode;
  onBackground: (value: StageBackground) => void;
  onTransition: (value: StageTransition) => void;
  /** The design's motion block, when its text is at hand (a draft); absent: every name is offered. */
  motion?: PresentationMotion;
  /** Sets (a name) or removes (null) the transition the design plays for a navigation meaning. */
  onMeaning?: (meaning: NavMeaning, value: StageTransition | null) => void;
}) {
  const { background, transition } = storyStage(model);
  const offered = offeredTransitions(motion?.transitions);
  const images = Object.entries(model.artwork ?? {})
    .filter(([, piece]) => piece.ref.startsWith("design/"))
    .map(([value]) => ({ value, label: humanize(value) }));
  const colour = (
    label: string,
    value: StageRole,
    onChange: (value: StageRole) => void,
  ) => (
    <Choice
      label={label}
      value={value}
      choices={ROLES}
      editable={editable}
      onChange={(next) => onChange(next as StageRole)}
    />
  );
  const stageStyle = storyStageStyle(model, {
    colour: (role) => `var(--atlas-brand-${role})`,
    resolve: (ref) =>
      storyArtworkUrl(ref, { theme: "design-preview", artwork }),
  });
  return (
    <section
      data-story-presentation-settings=""
      className="mx-auto grid w-full max-w-6xl gap-8 lg:grid-cols-[18rem_minmax(0,1fr)]"
    >
      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h2 className="text-title font-semibold">Presentation</h2>
          <p className="text-body text-muted-foreground">
            The background surrounds slides during presenting. A small margin
            and a soft shadow keep each slide distinct. Diagrams, demos and
            other scenes keep their own view.
          </p>
        </div>
        {notice}
        <Choice
          label="Background"
          value={background.kind}
          editable={editable}
          choices={[
            { value: "colour", label: "Colour" },
            { value: "gradient", label: "Gradient" },
            { value: "image", label: "Image", disabled: images.length === 0 },
          ]}
          onChange={(kind) => {
            if (kind === "colour")
              onBackground({ kind, colour: "surface-dark-deep" });
            else if (kind === "gradient")
              onBackground({
                kind,
                from: "surface-dark",
                to: "surface-dark-deep",
                angle: 135,
              });
            else if (kind === "image" && images[0])
              onBackground({
                kind,
                artwork: images[0].value,
                colour: "surface-dark-deep",
              });
          }}
        />
        {background.kind === "colour"
          ? colour("Background colour", background.colour, (value) =>
              onBackground({ ...background, colour: value }),
            )
          : null}
        {background.kind === "gradient" ? (
          <>
            {colour("Starting colour", background.from, (value) =>
              onBackground({ ...background, from: value }),
            )}
            {colour("Ending colour", background.to, (value) =>
              onBackground({ ...background, to: value }),
            )}
            <Choice
              label="Gradient direction"
              value={String(background.angle)}
              editable={editable}
              choices={[...new Set([0, 90, 135, 180, 270, background.angle])]
                .sort((a, b) => a - b)
                .map((value) => ({ value: String(value), label: `${value}°` }))}
              onChange={(angle) =>
                onBackground({ ...background, angle: Number(angle) })
              }
            />
          </>
        ) : null}
        {background.kind === "image" ? (
          <>
            <Choice
              label="Background image"
              value={background.artwork}
              choices={images}
              editable={editable}
              onChange={(artwork) => onBackground({ ...background, artwork })}
            />
            {colour("Fallback colour", background.colour, (value) =>
              onBackground({ ...background, colour: value }),
            )}
            <p className="text-caption text-muted-foreground">
              Choose artwork already in this design. An unavailable image uses
              the fallback colour.
            </p>
          </>
        ) : null}
        {!images.length ? (
          <p className="text-caption text-muted-foreground">
            Add artwork to this design in Source to use an image background.
          </p>
        ) : null}
        <TransitionPicker
          label="Slide transition"
          value={transition}
          offered={offered}
          inherited={inheritedTransition("stage", {})}
          canInherit={false}
          editable={editable}
          onChange={(next) => {
            if (next) onTransition(next);
          }}
          hint="This is the default for slides without their own transition. Reduced motion switches slides instantly."
        />
        {onMeaning ? (
          <fieldset
            data-transition-meanings=""
            className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
          >
            <legend className="mb-1 p-0 text-meta font-medium text-foreground">
              Transition for each kind of step
            </legend>
            {NAV_MEANINGS.map((meaning) => {
              const set = motion?.meaning?.[meaning];
              return (
                <TransitionPicker
                  key={meaning}
                  label={`${MEANING_NAMES[meaning]} step`}
                  value={typeof set === "string" ? set : null}
                  offered={offered}
                  inherited={inheritedTransition("meaning", {
                    design: { stage: { transition } },
                  })}
                  editable={editable}
                  onChange={(next) => onMeaning(meaning, next)}
                />
              );
            })}
            <p className="text-caption text-muted-foreground">
              A story's own transition, a scene's or a connection's wins over
              these. A step along a route with no connection counts as Continue.
            </p>
          </fieldset>
        ) : editable ? (
          <p
            data-transition-meanings-note=""
            className="text-caption text-muted-foreground"
          >
            The transition for each kind of step (Continue, Explore, Go to) is
            set on a draft of this design, not on the published one.
          </p>
        ) : null}
      </div>
      <figure className="flex min-w-0 flex-col gap-3">
        <div
          data-story-stage-preview=""
          className="grid min-h-52 place-items-center overflow-hidden rounded-lg p-6 sm:p-10"
          style={{ ...variables, ...stageStyle }}
        >
          <div className="w-full min-w-0 shadow-[0_10px_32px_rgb(0_0_0_/_0.35)]">
            {preview}
          </div>
        </div>
        <figcaption className="text-caption text-muted-foreground">
          Audience view · background, spacing and slide shadow
        </figcaption>
      </figure>
    </section>
  );
}
