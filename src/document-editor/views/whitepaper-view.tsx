/**
 * DG-167: a whitepaper block inside the visual editor: drawn as the page draws it
 * (`WhitepaperBlock`, its editable body in place of the text). The form edits the directive's
 * attributes: a field per key the grammar lists (`directiveSpecOf`), a choice list for every
 * enumerated key, the icon as an icon name of the pack's illustration set with suggestions. A field writes on change (a
 * choice) or when it is left or Enter is pressed (text); an empty field removes its key, and a
 * key already written keeps its place on the line.
 *
 * DG-193: the block carries no label bar any more. Its name is the block handle's tooltip, and
 * its form is shown by the Block panel (`../block-panel.tsx`), opened from the handle's Edit.
 */
import { useNodeViewContext } from "@prosemirror-adapter/react";
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from "@elabs-ai/components-ui";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { directiveSpecOf } from "../../../server/managed/document-references.mjs";
import iconIndex from "../../icons/icon-index";
import {
  ILLUSTRATION_ICON_SET,
  illustrationIcon,
} from "../../icons/illustration-icon-set";
import { BASE_LINE_ICON_SET } from "../../../server/catalog-hierarchy.mjs";
import { LUCIDE_NAMES } from "../../icons/lucide-names";
import { organizationShortName } from "../../pack/wording";
import {
  WhitepaperBlock,
  type WhitepaperBlockName,
} from "../../managed/blocks/whitepaper-blocks";
import { withAttribute } from "../engine/whitepaper";
import type { DirectiveAttributes } from "../engine/schema";

export const WHITEPAPER_FORM_LABELS = {
  edit: "Edit",
  done: "Done",
  fields: {
    icon: "Icon",
    tone: "Colour",
    by: "Name",
    role: "Role",
    columns: "Columns",
    layout: "Layout",
    title: "Heading",
    page: "On a page of its own",
    href: "Web address",
    label: "Button text",
    size: "Text size",
    ratio: "Column widths",
    divider: "Divider",
    placement: "Placement",
  } as Record<string, string>,
  values: {
    teal: "Teal",
    green: "Green",
    navy: "Navy",
    light: "Light",
    dark: "Dark",
    small: "Small",
    normal: "Normal",
    large: "Large",
    grid: "Grid",
    list: "List",
    "1": "One",
    "2": "Two",
    true: "Yes",
    false: "No",
    inline: "In the text",
    margin: "As a side note",
  } as Record<string, string>,
  standard: "Standard",
  required: "required",
  /**
   * The organization's icons, such as one of its illustration set; no set, a base line icon
   * (DG-356).
   */
  iconHint: ILLUSTRATION_ICON_SET
    ? `A ${organizationShortName} icon, such as ${illustrationIcon("cloud-tech")}`
    : `A line icon, such as ${BASE_LINE_ICON_SET}/sparkles`,
  hrefHint: "Starts with https:// or http://",
  addFeature: "Add a feature",
} as const;

/** The icon names a form suggests: the pack's illustration set, else the base line icons. */
const ICON_NAMES: readonly string[] = ILLUSTRATION_ICON_SET
  ? Object.entries(iconIndex as Record<string, { pack: string }>)
      .filter(([, entry]) => entry.pack === ILLUSTRATION_ICON_SET)
      .map(([key]) => key)
      .sort()
  : LUCIDE_NAMES.map((name) => `${BASE_LINE_ICON_SET}/${name}`).sort();

/** A Select item may not have an empty value: this stands for "no value written". */
const STANDARD = "__standard";

export interface WhitepaperFormProps {
  name: WhitepaperBlockName;
  attributes: DirectiveAttributes;
  readOnly: boolean;
  onChange(next: DirectiveAttributes): void;
  /** DG-193: only these of the grammar's keys (a Block panel tab); every key when absent. */
  keys?: readonly string[];
}

function TextField({
  id,
  label,
  hint,
  required,
  value,
  list,
  readOnly,
  onCommit,
}: {
  id: string;
  label: string;
  hint?: string;
  required: boolean;
  value: string;
  list?: string;
  readOnly: boolean;
  onCommit(value: string): void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next !== value) onCommit(next);
  };
  return (
    <div className="flex min-w-40 flex-1 flex-col gap-1">
      <Label htmlFor={id} className="text-caption">
        {label}
        {required ? (
          <span className="text-muted-foreground">
            {" "}
            ({WHITEPAPER_FORM_LABELS.required})
          </span>
        ) : null}
      </Label>
      <Input
        id={id}
        value={draft}
        list={list}
        disabled={readOnly}
        placeholder={hint}
        aria-required={required || undefined}
        aria-invalid={(required && draft.trim() === "") || undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            setDraft(value);
          }
        }}
        className="h-8"
      />
    </div>
  );
}

/** The in-place form of a whitepaper block's attributes. */
export function WhitepaperForm({
  name,
  attributes,
  readOnly,
  onChange,
  keys: only,
}: WhitepaperFormProps) {
  const base = useId();
  const spec = directiveSpecOf(name);
  const keys = (spec?.keys ?? []).filter(
    (key: string) => !only || only.includes(key),
  );
  if (!spec || keys.length === 0) return null;
  const t = WHITEPAPER_FORM_LABELS;
  const listId = `${base}-icons`;
  const set = (key: string, value: string) =>
    onChange(withAttribute(attributes, key, value));
  return (
    <div
      data-slot="atlas-whitepaper-form"
      className="flex flex-wrap items-end gap-3"
    >
      {keys.map((key) => {
        const id = `${base}-${key}`;
        const label = t.fields[key] ?? key;
        const required = spec.required.includes(key);
        const value = attributes[key] ?? "";
        const choices = spec.enums[key];
        if (choices)
          return (
            <div key={key} className="flex min-w-32 flex-col gap-1">
              <Label htmlFor={id} className="text-caption">
                {label}
              </Label>
              <Select
                value={choices.includes(value) ? value : STANDARD}
                disabled={readOnly}
                onValueChange={(next) =>
                  set(key, next === STANDARD ? "" : next)
                }
              >
                <SelectTrigger id={id} className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={STANDARD}>{t.standard}</SelectItem>
                  {choices.map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {t.values[choice] ?? choice}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        return (
          <TextField
            key={key}
            id={id}
            label={label}
            required={required}
            value={value}
            readOnly={readOnly}
            {...(key === "icon" ? { list: listId, hint: t.iconHint } : {})}
            {...(key === "href" ? { hint: t.hrefHint } : {})}
            onCommit={(next) => set(key, next)}
          />
        );
      })}
      {keys.includes("icon") ? (
        <datalist id={listId}>
          {ICON_NAMES.map((icon) => (
            <option key={icon} value={icon} />
          ))}
        </datalist>
      ) : null}
    </div>
  );
}

/** The editor's view of a whitepaper block (`ContainerDirectiveView` hands it over). */
export function WhitepaperDirectiveView({
  name,
}: {
  name: WhitepaperBlockName;
}) {
  const { node, contentRef, selected } = useNodeViewContext();
  const attributes = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  return (
    <div
      data-slot="atlas-directive-container"
      data-directive={name}
      data-selected={selected || undefined}
      className={cn(
        "atlas-directive atlas-directive--whitepaper my-2 rounded-md",
        selected && "ring-2 ring-ring ring-offset-2",
      )}
    >
      <WhitepaperBlock
        name={name}
        attributes={attributes}
        editing
        decode={false}
      >
        <div ref={contentRef} className="atlas-directive__body" />
      </WhitepaperBlock>
    </div>
  );
}
