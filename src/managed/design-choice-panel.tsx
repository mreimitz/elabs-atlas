/**
 * DG-611: Properties › Design as radio cards (RS-50 prototype "scope-picker"): follow the folder's
 * design system, pick an official one, or pick another readable one. The choice is written through
 * the existing path, the text's front matter (`setDesignName`): following removes the key, so the
 * nearest folder's design system (else the workspace default) draws the asset. A change says so in
 * a toast with Undo. A reader without write access sees the choice read-only.
 */
import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import {
  namedDesign,
  setDesignName,
  type DesignKey,
} from "../story-player/compare/template-pin";
import {
  FOLDER_DESIGN_LABELS,
  ownChoiceName,
  searchSystems,
  selectedChoice,
} from "./folder-design-model";
import type { DesignSystemSummary, FolderDesignSystem } from "./guards";
import { managedClient } from "./store";

const L = FOLDER_DESIGN_LABELS;
const FOLLOW_VALUE = "follow";
const ANOTHER = "another";

/** The resolver kind of the choice key (`CHOICE_KEY` in the spec). */
const KIND = { design: "document", template: "story" } as const;

/** The badge "<name> · chosen" for the header; null while the asset follows. */
export function chosenBadge(text: string, key: DesignKey): string | null {
  const named = namedDesign(text, key);
  return named && named !== FOLLOW_VALUE ? L.card.chosen(named) : null;
}

export function DesignChoicePanel({
  text,
  designKey,
  folderId,
  canWrite,
  onChange,
}: {
  text: string;
  designKey: DesignKey;
  folderId: string;
  canWrite: boolean;
  onChange: (next: string) => void;
}) {
  const [state, setState] = useState<{
    systems: DesignSystemSummary[];
    folder: FolderDesignSystem | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const client = managedClient();
    Promise.all([
      client.getDesignSystems(controller.signal),
      client.getFolderDesignSystem(folderId, controller.signal).catch(() => null),
    ]).then(
      ([list, folder]) => {
        if (!controller.signal.aborted)
          setState({ systems: list.systems.filter((s) => s.id !== "base"), folder });
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [folderId]);
  const named = namedDesign(text, designKey);
  const systems = state?.systems ?? [];
  const current = selectedChoice(named, systems, new Map());
  const official = systems.filter((s) => s.official);
  const others = useMemo(
    () =>
      searchSystems(
        systems.filter((s) => !s.official),
        query,
      ),
    [systems, query],
  );
  const folderSystem = systems.find(
    (s) => s.id === state?.folder?.nearest?.packageId,
  );
  const value =
    current.kind === "follow"
      ? FOLLOW_VALUE
      : (current.id ?? ANOTHER);
  const apply = (next: string, message: string) => {
    if (next === text) return;
    const before = text;
    onChange(next);
    toast(message, {
      action: { label: L.choice.undo, onClick: () => onChange(before) },
    });
  };
  const choose = async (pick: string) => {
    if (!canWrite) return;
    if (pick === FOLLOW_VALUE)
      return apply(
        setDesignName(text, designKey, null),
        L.choice.changed(folderSystem?.label ?? L.choice.follow),
      );
    const system = systems.find((s) => s.id === pick);
    if (!system) return;
    try {
      const full = await managedClient().getDesignSystem(system.id);
      const name = ownChoiceName(KIND[designKey], full);
      if (!name) return void toast.error(L.choice.loadFailed);
      apply(setDesignName(text, designKey, name), L.choice.changed(system.label));
    } catch {
      toast.error(L.choice.loadFailed);
    }
  };
  if (failed)
    return (
      <Text variant="caption" tone="muted">
        {L.choice.loadFailed}
      </Text>
    );
  return (
    <section
      data-slot="design-choice-panel"
      className="flex min-w-0 flex-col gap-2"
    >
      {!canWrite ? (
        <Text variant="caption" tone="muted">
          {L.choice.readOnly}
        </Text>
      ) : null}
      <RadioGroup
        value={value}
        onValueChange={(pick) => void choose(pick)}
        disabled={!canWrite || state === null}
        aria-label={L.choice.heading}
        className="flex flex-col gap-2"
      >
        <Card id="follow" label={L.choice.follow}>
          <Text variant="caption" tone="muted">
            {folderSystem
              ? L.choice.followHint(folderSystem.lives.path.join(" / "), folderSystem.label)
              : L.choice.followNone}
          </Text>
        </Card>
        {official.map((system) => (
          <Card key={system.id} id={system.id} label={system.label}>
            <Badge variant="secondary">{L.choice.official}</Badge>
          </Card>
        ))}
        <Card id={ANOTHER} label={L.choice.another} disabled>
          <input
            type="search"
            aria-label={L.choice.search}
            placeholder={L.choice.search}
            value={query}
            disabled={!canWrite}
            onChange={(event) => setQuery(event.target.value)}
            className="focus-ring h-8 w-full rounded-md border border-border bg-background px-2 text-body"
          />
          {others.length === 0 ? (
            <Text variant="caption" tone="muted">
              {L.choice.none}
            </Text>
          ) : (
            <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto">
              {others.map((system) => (
                <li key={system.id} className="flex items-center gap-2">
                  <RadioGroupItem id={`dc-${system.id}`} value={system.id} />
                  <Label htmlFor={`dc-${system.id}`} className="font-normal">
                    {system.label}
                  </Label>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </RadioGroup>
    </section>
  );
}

function Card({
  id,
  label,
  disabled = false,
  children,
}: {
  id: string;
  label: string;
  /** The card holds a list: its own radios choose, the card itself does not. */
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      className="flex flex-col gap-1.5 rounded-md border border-border p-3"
      data-design-choice={id}
    >
      <div className="flex items-center gap-2">
        {disabled ? null : <RadioGroupItem id={`dc-${id}`} value={id} />}
        <Label htmlFor={`dc-${id}`} className="font-medium">
          {label}
        </Label>
      </div>
      {children}
    </div>
  );
}
