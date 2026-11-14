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
import { designSrc } from "../../server/managed/design-files.mjs";
import {
  STAGE_ROLES,
  STAGE_TRANSITIONS,
  storyStage,
  storyStageStyle,
  type StageBackground,
  type StageRole,
  type StageTransition,
} from "../spec/story-stage.mjs";
import type { StoryDesignModel } from "./design-model";
import { humanize } from "./design-source";

const TRANSITIONS: Record<StageTransition, string> = {
  none: "None",
  fade: "Gentle fade",
  slide: "Slide",
  zoom: "Zoom",
};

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
  variables,
  editable,
  preview,
  notice,
  onBackground,
  onTransition,
}: {
  model: StoryDesignModel;
  variables: Record<string, string>;
  editable: boolean;
  preview: ReactNode;
  notice?: ReactNode;
  onBackground: (value: StageBackground) => void;
  onTransition: (value: StageTransition) => void;
}) {
  const { background, transition } = storyStage(model);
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
      ref.startsWith("design/") ? designSrc(ref.slice(7)) : null,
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
        <Choice
          label="Slide transition"
          value={transition}
          editable={editable}
          choices={STAGE_TRANSITIONS.map((value) => ({
            value,
            label: TRANSITIONS[value],
          }))}
          onChange={(next) => onTransition(next as StageTransition)}
        />
        <p className="text-caption text-muted-foreground">
          This is the default for slides without their own transition. Reduced
          motion switches slides instantly.
        </p>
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
