/**
 * DG-225 D2: the controls of a slide embed (`::diagram`, `::story`, `::element`, `::image`,
 * `::scene`, …), in the bubble over the embed and in the Slide tab both (owner decision P35:
 * the bubble for speed, the panel for completeness). One control model (`embedControls`) feeds
 * the two, so the bubble's choice and the panel's field always show the same value: both read
 * the embed's attributes from the current source and write through `setEmbedAttribute` (`embed-source.ts`).
 *
 * The bubble is the document editor's (DG-194) `FloatingToolbar` with tool groups over this
 * context, floated by the embed's rectangle on the slide; the panel's fields are the published
 * `@elabs-ai/components-ui` controls the Block panel uses.
 *
 * Reading and writing the embed's attributes in the source is `embed-source.ts`.
 */
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import type { VirtualElement } from "@floating-ui/react-dom";
import { Glasses, Layers, SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { FloatingToolbar } from "../document-editor/toolbar/floating-toolbar";
import type { ToolGroup } from "../document-editor/toolbar/tools";
import {
  EMBED_SETTINGS,
  LENSES,
  readEmbed,
  type EmbedState,
} from "./embed-source";

export const EMBED_LABELS = {
  bubble: "Embed controls",
  mode: "How it appears",
  lens: "Lens",
  step: "Step",
  caption: "Caption",
  alt: "Alternative text",
  reference: "Shows",
  settings: "All settings",
  standard: "Standard",
  section: (kind: string) => `${kind} settings`,
  modes: {
    figure: "Figure",
    live: "Live",
    stepping: "Stepping",
    expand: "One slide per step",
  } as Record<string, string>,
  lenses: { technical: "Technical", visual: "Visual" } as Record<
    string,
    string
  >,
  kinds: {
    diagram: "Diagram",
    story: "Diagram walkthrough",
    element: "Diagram element",
    image: "Picture",
    include: "Document excerpt",
    slide: "Slide",
    catalog: "Catalog part",
    scene: "Story scene",
    chart: "Chart",
    datatable: "Data table",
  } as Record<string, string>,
  noId: "This embed gets its id when the story is saved; save once to change it here.",
} as const;

const L = EMBED_LABELS;

/** One control of an embed: what it sets, its choices (none: free text), its value. */
export interface EmbedControl {
  key: "mode" | "lens" | "step" | "caption" | "alt";
  label: string;
  choices: readonly string[] | null;
  value: string;
  /** Shown in the bubble (P35: the most used ones); every control shows in the panel. */
  bubble: boolean;
}

/** The controls an embed offers, in order, with their current values. */
export function embedControls(embed: EmbedState): EmbedControl[] {
  const settings = EMBED_SETTINGS[embed.name] ?? {};
  const a = embed.attributes;
  const controls: EmbedControl[] = [];
  if (settings.mode)
    controls.push({
      key: "mode",
      label: L.mode,
      choices: settings.mode,
      value: a.mode ?? "",
      bubble: true,
    });
  if (settings.lens)
    controls.push({
      key: "lens",
      label: L.lens,
      choices: LENSES,
      value: a.lens ?? "",
      bubble: true,
    });
  if (settings.step)
    controls.push({
      key: "step",
      label: L.step,
      choices: null,
      value: a.step ?? "",
      bubble: false,
    });
  if (settings.alt)
    controls.push({
      key: "alt",
      label: L.alt,
      choices: null,
      value: a.alt ?? "",
      bubble: false,
    });
  controls.push({
    key: "caption",
    label: L.caption,
    choices: null,
    value: a.caption ?? "",
    bubble: false,
  });
  return controls;
}

const choiceLabel = (key: string, choice: string) =>
  (key === "mode" ? L.modes[choice] : L.lenses[choice]) ?? choice;

interface EmbedToolContext {
  controls: EmbedControl[];
  set: (key: string, value: string) => void;
  openSettings?: () => void;
}

const ICONS = { mode: Layers, lens: Glasses } as const;

/** The bubble's tool groups: a select per enumerated bubble control, then All settings. */
function embedToolGroups(
  controls: EmbedControl[],
  withSettings: boolean,
): ToolGroup<EmbedToolContext>[] {
  const selects = controls.filter((c) => c.bubble && c.choices);
  return [
    {
      id: "embed",
      label: L.bubble,
      floating: true,
      tools: selects.map((control) => ({
        id: `embed-${control.key}`,
        label: control.label,
        icon: ICONS[control.key as "mode" | "lens"] ?? Layers,
        kind: "select" as const,
        choices: control.choices!.map((choice) => ({
          id: choice,
          label: choiceLabel(control.key, choice),
          isActive: (c: EmbedToolContext) =>
            c.controls.find((x) => x.key === control.key)?.value === choice,
          run: (c: EmbedToolContext) => c.set(control.key, choice),
        })),
      })),
    },
    ...(withSettings
      ? [
          {
            id: "embed-more",
            label: L.settings,
            floating: true,
            tools: [
              {
                id: "embed-settings",
                label: L.settings,
                icon: SlidersHorizontal,
                kind: "button" as const,
                run: (c: EmbedToolContext) => c.openSettings?.(),
              },
            ],
          },
        ]
      : []),
  ];
}

export interface EmbedBubbleProps {
  source: string;
  slideId: string;
  embedId: string;
  /** The embed's element on the slide (in the stage's shadow root); the bubble floats by it. */
  element: HTMLElement;
  /** Writes one setting; the caller shows a refusal's message. */
  onSet: (key: string, value: string) => void;
  /** Opens the panel's twin of these controls (the Slide tab). Absent: no All settings. */
  onOpenSettings?: () => void;
}

/** The bubble over a selected slide embed (DG-194's floating toolbar, P35's quick controls). */
export function EmbedBubble({
  source,
  slideId,
  embedId,
  element,
  onSet,
  onOpenSettings,
}: EmbedBubbleProps) {
  const embed = useMemo(
    () => readEmbed(source, slideId, embedId),
    [source, slideId, embedId],
  );
  const controls = useMemo(
    () => (embed.ok ? embedControls(embed) : []),
    [embed],
  );
  const groups = useMemo(
    () => embedToolGroups(controls, onOpenSettings !== undefined),
    [controls, onOpenSettings],
  );
  const anchor = useMemo<VirtualElement & { kind: "block" }>(
    () => ({
      kind: "block",
      contextElement: element,
      getBoundingClientRect: () => element.getBoundingClientRect(),
    }),
    [element],
  );
  const context = useMemo<EmbedToolContext>(
    () => ({ controls, set: onSet, openSettings: onOpenSettings }),
    [controls, onSet, onOpenSettings],
  );
  if (!embed.ok) return null;
  return (
    <FloatingToolbar
      groups={groups}
      context={context}
      label={`${L.kinds[embed.name] ?? embed.name}: ${L.bubble}`}
      anchor={anchor}
      open
      className="pointer-events-auto"
    />
  );
}

/** A free-text setting, written when it loses focus or on Enter; Escape restores it. */
function TextSetting({
  id,
  control,
  onSet,
}: {
  id: string;
  control: EmbedControl;
  onSet: (key: string, value: string) => void;
}) {
  const [draft, setDraft] = useState(control.value);
  useEffect(() => setDraft(control.value), [control.value]);
  const commit = () => {
    if (draft.trim() !== control.value) onSet(control.key, draft);
  };
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-caption">
        {control.label}
      </Label>
      <Input
        id={id}
        value={draft}
        data-embed-setting={control.key}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape" && draft !== control.value) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(control.value);
          }
        }}
        className="h-8"
      />
    </div>
  );
}

const STANDARD = "__standard";

/**
 * The panel's twin of the bubble (P35): every control of the embed, the bubble's selects
 * among them, with the same values. `readOnly` shows the values without editing.
 */
export function EmbedSettingsFields({
  embed,
  onSet,
  readOnly = false,
}: {
  embed: EmbedState;
  onSet: (key: string, value: string) => void;
  readOnly?: boolean;
}) {
  const base = useId();
  const controls = embedControls(embed);
  const reference = embed.attributes.ref ?? embed.attributes.scene ?? "";
  return (
    <div
      data-slot="story-embed-settings"
      data-embed-id={embed.id}
      className="flex flex-col gap-3"
    >
      {reference ? (
        <div className="flex flex-col gap-1">
          <span className="text-caption text-muted-foreground">
            {L.reference}
          </span>
          <span className="truncate text-body" title={reference}>
            {reference}
          </span>
        </div>
      ) : null}
      {controls.map((control) => {
        const id = `${base}-${control.key}`;
        if (!control.choices)
          return readOnly ? (
            <div key={control.key} className="flex flex-col gap-1">
              <span className="text-caption text-muted-foreground">
                {control.label}
              </span>
              <span className="text-body">{control.value}</span>
            </div>
          ) : (
            <TextSetting
              key={control.key}
              id={id}
              control={control}
              onSet={onSet}
            />
          );
        return (
          <div key={control.key} className="flex flex-col gap-1">
            <Label htmlFor={id} className="text-caption">
              {control.label}
            </Label>
            <Select
              value={
                control.choices.includes(control.value)
                  ? control.value
                  : STANDARD
              }
              disabled={readOnly}
              onValueChange={(next) =>
                onSet(control.key, next === STANDARD ? "" : next)
              }
            >
              <SelectTrigger
                id={id}
                className="h-8"
                data-embed-setting={control.key}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={STANDARD}>{L.standard}</SelectItem>
                {control.choices.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {choiceLabel(control.key, choice)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );
      })}
    </div>
  );
}
