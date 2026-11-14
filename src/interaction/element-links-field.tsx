/**
 * DG-286 M6a: the element edit modal's links list (concept §7.3). It sits under the Reference
 * tab's Links heading: each link with its title, Move up / Move down and Remove; Add link…
 * opens the reference picker in its choose-only mode over the link kinds; a web address (or an
 * Atlas link copied from a document section) is typed below. A diagram link opens the diagram
 * or its story. The links are staged as text (`encodeLinks`, `src/state/element-edit.ts`); the
 * patch writes them as the file's `links:` list.
 */
import { useState } from "react";
import {
  Button,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldRoot,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  type FormValue,
} from "@elabs-ai/components-ui";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import type { ChosenPick } from "../managed/reference-picker/model";
import { ReferencePickerDialog } from "../managed/reference-picker/reference-picker-dialog";
import type { DocumentKind } from "../managed/guards";
import { linkTarget, type ElementLink } from "../spec/dialect/element-links";
import {
  ELEMENT_EDIT_LABELS as L,
  encodeLinks,
  stagedLinks,
  type EditField,
} from "../state/element-edit";
import { linkIcon } from "./element-link-items";

/** What Add link… offers (concept §7.1); an illustration is a diagram. */
export const LINK_KINDS: readonly DocumentKind[] = [
  "diagram",
  "doc",
  "image",
  "project",
  "product",
];

/** The target with its story fragment set or removed (a diagram link, §7.3). */
function withStory(to: string, story: boolean): string {
  const base = to.split("#")[0] ?? to;
  if (!story) return base;
  return to.startsWith(`${base}#story`) ? to : `${base}#story`;
}

export function LinksField({
  field,
  value,
  disabled,
  onChange,
}: {
  field: EditField;
  value: FormValue | undefined;
  disabled: boolean;
  onChange: (value: FormValue) => void;
}) {
  const links = stagedLinks(value);
  const [choosing, setChoosing] = useState(false);
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState(false);
  // The kinds of the documents chosen in this modal: a diagram offers its story (§7.3).
  const [kinds, setKinds] = useState<Readonly<Record<string, DocumentKind>>>(
    {},
  );
  const slot = `element-edit-field-${field.key}`;
  const listId = `${slot}-list`;
  const write = (next: readonly ElementLink[]) => onChange(encodeLinks(next));
  const add = (link: ElementLink) => {
    if (links.some((one) => one.to === link.to)) return;
    write([...links, link]);
  };
  const move = (from: number, to: number) => {
    const next = [...links];
    const [item] = next.splice(from, 1);
    if (item) next.splice(to, 0, item);
    write(next);
  };
  const addAddress = () => {
    const text = address.trim();
    if (linkTarget(text) === null) {
      setProblem(true);
      return;
    }
    add({ to: text });
    setAddress("");
    setProblem(false);
  };
  // A picker without `catalog` offers workspace items only (DG-259 widened the callback).
  const choose = (pick: ChosenPick) => {
    if (pick.source !== "ws") return;
    setKinds((now) => ({ ...now, [pick.documentId]: pick.kind }));
    add({ to: `ws/${pick.documentId}`, title: pick.title });
  };

  return (
    <section
      className="flex flex-col gap-2"
      aria-label={field.label}
      data-slot={slot}
    >
      {field.help ? (
        <Text variant="caption" tone="muted">
          {field.help}
        </Text>
      ) : null}
      {links.length === 0 ? (
        <Text tone="muted" data-slot="element-edit-links-none">
          {L.linksNone}
        </Text>
      ) : (
        <ul id={listId} className="flex flex-col gap-1.5">
          {links.map((link, index) => {
            const target = linkTarget(link.to);
            const id = target && target.kind !== "web" ? target.id : undefined;
            const kind = id ? kinds[id] : undefined;
            const Mark = linkIcon(target, kind);
            const title = link.title || link.to;
            const diagram = kind === "diagram" || target?.kind === "story";
            return (
              <li
                key={`${link.to}-${index}`}
                className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-2 py-1.5"
                data-slot="element-edit-link"
                data-to={link.to}
              >
                <Mark
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <Text as="span" className="truncate">
                    {title}
                  </Text>
                  {link.title ? (
                    <Text
                      as="span"
                      variant="caption"
                      tone="muted"
                      className="truncate"
                    >
                      {link.to}
                    </Text>
                  ) : null}
                </div>
                {diagram ? (
                  <Select
                    value={target?.kind === "story" ? "story" : "diagram"}
                    disabled={disabled}
                    onValueChange={(next) =>
                      write(
                        links.map((one, i) =>
                          i === index
                            ? {
                                ...one,
                                to: withStory(one.to, next === "story"),
                              }
                            : one,
                        ),
                      )
                    }
                  >
                    <SelectTrigger
                      className="h-8 w-36"
                      aria-label={`${L.linkOpens}: ${title}`}
                      data-slot="element-edit-link-opens"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="diagram">
                        {L.linkWholeDiagram}
                      </SelectItem>
                      <SelectItem value="story">{L.linkStory}</SelectItem>
                    </SelectContent>
                  </Select>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={disabled || index === 0}
                  aria-label={L.linkMoveUp(title)}
                  data-slot="element-edit-link-up"
                  onClick={() => move(index, index - 1)}
                >
                  <ChevronUp aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={disabled || index === links.length - 1}
                  aria-label={L.linkMoveDown(title)}
                  data-slot="element-edit-link-down"
                  onClick={() => move(index, index + 1)}
                >
                  <ChevronDown aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={disabled}
                  aria-label={L.linkRemove(title)}
                  data-slot="element-edit-link-remove"
                  onClick={() => write(links.filter((_, i) => i !== index))}
                >
                  <X aria-hidden="true" className="size-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          data-slot="element-edit-add-link"
          onClick={() => setChoosing(true)}
        >
          {L.addLink}
        </Button>
      </div>
      <FieldRoot invalid={problem} data-slot="element-edit-link-address-field">
        <div className="flex flex-col gap-1.5">
          <FieldLabel>{L.linkAddress}</FieldLabel>
          <div className="flex gap-2">
            <FieldControl>
              <Input
                value={address}
                inputMode="url"
                placeholder="https://"
                disabled={disabled}
                data-slot="element-edit-link-address"
                onChange={(event) => {
                  setAddress(event.target.value);
                  setProblem(false);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  addAddress();
                }}
              />
            </FieldControl>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || address.trim() === ""}
              data-slot="element-edit-link-address-add"
              onClick={addAddress}
            >
              {L.linkAddressAdd}
            </Button>
          </div>
        </div>
        {problem ? (
          <FieldError role="alert">{L.linkAddressProblem}</FieldError>
        ) : null}
        <FieldDescription>{L.linkAddressHelp}</FieldDescription>
      </FieldRoot>
      <ReferencePickerDialog
        open={choosing}
        selfId={null}
        onClose={() => setChoosing(false)}
        choose={{ kinds: LINK_KINDS, title: L.addLinkTitle, onChoose: choose }}
      />
    </section>
  );
}
