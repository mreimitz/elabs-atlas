/**
 * Owner walk-through 2026-10-19: the inspector's form for an illustration file (DG-174). A
 * click on the figure picks an element (`diagramStore.part`), or the list here does; the form
 * shows the keys that element's type reads (`ILLUSTRATION_ELEMENT_KEYS`), from the dialect's
 * own definition, and every change is a text edit of that element's mapping
 * (`setEntryKeys` on its `elements[i]` path), so the YAML stays the source of truth. The icon
 * is picked from the icon packs with a preview, never typed from memory.
 */
import { useMemo, useRef, useState } from "react";
import {
  Combobox,
  Label,
  SchemaFormFields,
  SchemaFormProvider,
  SchemaFormRoot,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  type FormValues,
} from "@elabs-ai/components-ui";
import iconIndex from "../icons/icon-index";
import { ILLUSTRATION_ELEMENT_DEF } from "../spec/dialect/illustration-definitions";
import {
  ILLUSTRATION_COMMON_KEYS,
  ILLUSTRATION_ELEMENT_KEYS,
  type IllustrationElementSpec,
  type IllustrationSpec,
} from "../spec/dialect/illustration-types";
import {
  entryFormPatch,
  entryFormSpec,
  entryFormValues,
  seedFormSpec,
} from "../spec/dialect/form-spec";
import { parseArchYaml } from "../spec/dialect/parse";
import { setEntryKeys, valueAt } from "../spec/dialect/write-back";
import { editActions, useDiagram } from "../state/diagram-store";

export const ILLUSTRATION_INSPECTOR_LABELS = {
  element: "Element",
  none: "Click an element on the drawing, or pick one here.",
  icon: "Icon",
  iconSearch: "Search icons…",
  iconNone: "No icon",
  iconEmpty: "No icon by that name.",
  advanced: "Advanced",
  unset: "Not set",
  kinds: {
    tile: "Tile",
    caption: "Caption",
    badge: "Badge",
    region: "Region",
    slab: "Slab",
    stack: "Stack",
    card: "Card",
    screen: "Screen",
    cube: "Cube",
    cylinder: "Cylinder",
    "disc-stack": "Disc stack",
    hexagon: "Hexagon",
    ring: "Ring",
    label: "Label",
    leader: "Leader",
    block: "Block",
    panel: "Panel",
    pipe: "Pipe",
    cone: "Cone",
  } as Record<string, string>,
} as const;

const L = ILLUSTRATION_INSPECTOR_LABELS;

/** Keys the form never shows: structure the canvas or the YAML owns. */
const STRUCTURAL = [
  "at",
  "to",
  "size",
  "layers",
  "segments",
  "icon",
  "details",
  "path",
];

/** The icon packs' entries, as the picker lists them ("aws/lambda" → "Lambda · aws"). */
const ICON_OPTIONS = Object.entries(
  iconIndex as Record<string, { path: string; label: string; pack: string }>,
)
  .map(([value, entry]) => ({ value, label: `${entry.label} · ${entry.pack}` }))
  .sort((a, b) => a.label.localeCompare(b.label));
const ICON_PATHS = new Map(
  Object.entries(iconIndex as Record<string, { path: string }>).map(
    ([key, entry]) => [key, entry.path],
  ),
);

const NONE = "__none";

/** The element's label, for the list: its label, title, text or letter, else its id. */
function elementName(element: IllustrationElementSpec): string {
  const text =
    element.label ?? element.title ?? element.text ?? element.letter ?? "";
  return text ? `${element.id} · ${text}` : element.id;
}

function specFor(type: string) {
  const keys = new Set([
    ...ILLUSTRATION_COMMON_KEYS,
    ...(ILLUSTRATION_ELEMENT_KEYS[
      type as keyof typeof ILLUSTRATION_ELEMENT_KEYS
    ] ?? []),
  ]);
  const omit = Object.keys(ILLUSTRATION_ELEMENT_DEF.fields).filter(
    (key) => !keys.has(key) || STRUCTURAL.includes(key),
  );
  return entryFormSpec(ILLUSTRATION_ELEMENT_DEF, {
    omit,
    readOnly: ["id", "type"],
    multiline: ["text"],
    advancedLabel: L.advanced,
    unsetLabel: L.unset,
  });
}

export function IllustrationInspector({
  illustration,
  disabled,
}: {
  illustration: IllustrationSpec;
  disabled: boolean;
}) {
  const part = useDiagram((s) => s.part);
  const compiledText = useDiagram((s) => s.compiledText);
  const element = illustration.elements.find((e) => e.id === part) ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor="illustration-element">{L.element}</Label>
        <Select
          value={element?.id ?? NONE}
          onValueChange={(id) =>
            editActions.selectPart(id === NONE ? null : id)
          }
        >
          <SelectTrigger id="illustration-element">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{L.unset}</SelectItem>
            {illustration.elements.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {L.kinds[e.type] ?? e.type} · {elementName(e)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {element ? (
        <ElementForm
          key={`${element.path}:${compiledText.length}`}
          element={element}
          text={compiledText}
          disabled={disabled}
        />
      ) : (
        <Text tone="muted">{L.none}</Text>
      )}
    </div>
  );
}

function ElementForm({
  element,
  text,
  disabled,
}: {
  element: IllustrationElementSpec;
  text: string;
  disabled: boolean;
}) {
  const spec = useMemo(() => specFor(element.type), [element.type]);
  const written = useMemo(() => {
    const raw = valueAt(parseArchYaml(text).raw ?? {}, element.path);
    return raw && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  }, [element.path, text]);
  const [seeded] = useState(() =>
    entryFormValues(spec, ILLUSTRATION_ELEMENT_DEF, written),
  );
  const last = useRef<FormValues>(seeded);
  const liveSpec = seedFormSpec(spec, seeded);
  const write = (
    patch: Record<string, string | number | boolean | undefined>,
  ) =>
    editActions.applyEdit((current) =>
      setEntryKeys(current, element.path, patch),
    );
  const onChange = (next: FormValues) => {
    if (disabled) return;
    // A tile's emptied label is written `""` (the icon alone), never removed (the id shows).
    const patch = entryFormPatch(
      ILLUSTRATION_ELEMENT_DEF,
      last.current,
      next,
      element.type === "tile" ? new Set(["label"]) : new Set(),
    );
    last.current = next;
    if (Object.keys(patch).length === 0) return;
    write(patch as Record<string, string | number | boolean | undefined>);
  };
  const icon = typeof written.icon === "string" ? written.icon : "";
  const takesIcon = ILLUSTRATION_ELEMENT_KEYS[element.type].includes("icon");
  return (
    <div className="flex flex-col gap-4">
      {takesIcon ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="illustration-icon">{L.icon}</Label>
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-sm border border-border bg-background"
            >
              {icon && ICON_PATHS.get(icon) ? (
                <img
                  src={ICON_PATHS.get(icon)}
                  alt=""
                  className="size-7"
                  draggable={false}
                />
              ) : null}
            </span>
            <Combobox
              options={ICON_OPTIONS}
              value={icon}
              disabled={disabled}
              placeholder={L.iconNone}
              searchPlaceholder={L.iconSearch}
              emptyText={L.iconEmpty}
              onValueChange={(value) => write({ icon: value || undefined })}
              className="min-w-0 flex-1"
            />
          </div>
        </div>
      ) : null}
      <SchemaFormProvider
        spec={liveSpec}
        onChange={onChange}
        disabled={disabled}
      >
        <fieldset disabled={disabled} className="contents">
          <SchemaFormRoot aria-label={L.kinds[element.type] ?? element.type}>
            <SchemaFormFields />
          </SchemaFormRoot>
        </fieldset>
      </SchemaFormProvider>
    </div>
  );
}
