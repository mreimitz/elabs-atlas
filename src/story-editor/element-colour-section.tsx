/**
 * DG-610: the Slide tab's Colours of a selected box or element, in a story whose own text says
 * `brand: off`. Each of Text colour and Background is one attribute of it (`color`,
 * `background-color`), written by one splice through `onSourceEdit`; "From the design" removes it.
 * Only a colour is ever written: what is typed and is none yet stays in the field. Not shown to a
 * reader, on a phone, or on brand.
 */
import { useMemo, useRef, useState } from "react";
import { Alert, AlertDescription, useIsMobile } from "@elabs-ai/components-ui";
import { brandStateOf } from "../managed/brand-switch";
import { ColourChoiceField } from "../shell/colour-choice-field";
import { canonicalColour, parseCustomColour } from "../spec/brand-rules.mjs";
import {
  readElementColours,
  setElementColour,
  type ElementColourKey,
} from "../spec/story-ops/slide-element-ops";
import { ELEMENT_EDIT_LABELS } from "../state/element-edit";
import type { SourceEdit } from "./types";

export const ELEMENT_COLOUR_LABELS = {
  section: "Colours",
  fields: [
    ["color", "Text colour"],
    ["background-color", "Background"],
  ] as const satisfies readonly (readonly [ElementColourKey, string])[],
  unset: "From the design",
  // The words of the fill colour control of an element (DG-610).
  custom: ELEMENT_EDIT_LABELS.fillCustom,
  note: ELEMENT_EDIT_LABELS.fillCustomNote,
  value: ELEMENT_EDIT_LABELS.fillValue,
  problem: ELEMENT_EDIT_LABELS.fillUnreadable,
};

/**
 * Whether typing may stop here. A short hex is also the start of a longer one (`#1f5` of
 * `#1f5f32`): it is written only on Enter or on leaving the field.
 */
const typedOut = (value: string) => !/^#[0-9a-f]{3,4}$/i.test(value);

interface Props {
  source: string;
  onSourceEdit: SourceEdit;
  slideId: string;
  elementId: string;
  editable: boolean;
}

export function ElementColourSection(props: Props) {
  const { source, slideId, elementId, editable } = props;
  const phone = useIsMobile(600);
  const offBrand = useMemo(
    () => brandStateOf(source, "story") === "off",
    [source],
  );
  if (!editable || phone || !offBrand) return null;
  const colours = readElementColours(source, slideId, elementId);
  if (!colours) return null;
  // Another element starts with fields of its own.
  return (
    <ColourFields
      key={`${slideId}:${elementId}`}
      {...props}
      colours={colours}
    />
  );
}

function ColourFields({
  source,
  onSourceEdit,
  slideId,
  elementId,
  colours,
}: Props & { colours: Record<ElementColourKey, string | null> }) {
  const L = ELEMENT_COLOUR_LABELS;
  const [refusal, setRefusal] = useState<string | null>(null);
  const write = (key: ElementColourKey, value: string | null) => {
    const result = setElementColour(source, slideId, elementId, key, value);
    if (!result.ok) return setRefusal(result.message);
    setRefusal(null);
    if (result.text !== source) onSourceEdit(result.text);
  };
  return (
    <section
      data-slot="story-slide-tab-colours"
      aria-label={L.section}
      className="flex flex-col gap-2 border-t border-border pt-3"
    >
      <h4 className="text-meta font-medium text-foreground">{L.section}</h4>
      {L.fields.map(([key, label]) => (
        <ColourField
          key={key}
          slot={`story-element-${key}`}
          label={label}
          written={colours[key]}
          onWrite={(value) => write(key, value)}
        />
      ))}
      {refusal ? (
        <Alert variant="destructive" data-slot="story-colour-refusal">
          <AlertDescription>{refusal}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}

function ColourField({
  slot,
  label,
  written,
  onWrite,
}: {
  slot: string;
  label: string;
  /** The attribute's value in the source, null without one. */
  written: string | null;
  onWrite: (value: string | null) => void;
}) {
  const L = ELEMENT_COLOUR_LABELS;
  // What the field holds and the source does not; dropped once the source changes under it.
  const [draft, setDraft] = useState<{ text: string; over: string | null }>();
  const value = draft && draft.over === written ? draft.text : written;
  const parsed = value === null ? null : parseCustomColour(value);
  const typing = useRef(false);
  const take = (next: string | null) => {
    setDraft(undefined);
    onWrite(next);
  };
  const finish = () => {
    if (value !== null && value !== written && parsed) take(value);
  };
  return (
    // The field's own events, heard here: whether a change was typed, and when typing ends.
    <div
      onChangeCapture={(event) => {
        typing.current = event.target instanceof HTMLInputElement;
      }}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement)
          finish();
      }}
    >
      <ColourChoiceField
        slot={slot}
        label={label}
        value={value}
        names={[]}
        allowCustom
        customColour={parsed ? canonicalColour(parsed) : undefined}
        unsetLabel={L.unset}
        customLabel={L.custom}
        customNote={L.note}
        valueLabel={L.value(label)}
        problem={value === null || parsed ? undefined : L.problem}
        onChange={(next) => {
          const typed = typing.current;
          typing.current = false;
          if (
            next === null ||
            (parseCustomColour(next) && (!typed || typedOut(next)))
          )
            take(next);
          else setDraft({ text: next, over: written });
        }}
      />
    </div>
  );
}
