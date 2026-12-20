/**
 * DG-611: Properties › Design as radio cards (RS-50 prototype "scope-picker"): follow the folder's
 * design system, pick an official one, or pick another readable one. The choice is written through
 * the existing path, the text's front matter (`setDesignName`): following removes the key, so the
 * nearest folder's design system (else the workspace default) draws the asset. A change says so in
 * a toast with Undo. A reader without write access sees the choice read-only.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Skeleton,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import {
  choiceNamed,
  choiceWrite,
  FOLDER_DESIGN_LABELS,
  ownNamed,
  type ChoiceKey,
  ownChoiceName,
  searchSystems,
  selectedChoice,
} from "./folder-design-model";
import type { DesignSystemSummary, FolderDesignSystem } from "./guards";
import { lastChoiceCards, rememberChoiceCards } from "./design-count";
import { managedClient } from "./store";

const L = FOLDER_DESIGN_LABELS;
const FOLLOW_VALUE = "follow";
const ANOTHER = "another";

/** The resolver kind of the choice key (`CHOICE_KEY` in the spec). */
const KIND = {
  design: "document",
  template: "story",
  theme: "diagram",
} as const;

/** The package member kind that carries the choice, per key. */
const MEMBER = {
  design: "document-design",
  template: "story-template",
  theme: "theme",
} as const;

/** The loaded design systems with each one's member names (for the key), filled when needed. */
export function useChoiceSystems(
  named: string | null,
  key: ChoiceKey,
  enabled = true,
  readMembers = true,
) {
  const [systems, setSystems] = useState<DesignSystemSummary[] | null>(null);
  const [members, setMembers] = useState<Map<string, string[]>>(new Map());
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** Which choice the members were last read for (so "unknown" is not said while reading). */
  const [readFor, setReadFor] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    managedClient()
      .getDesignSystems(controller.signal)
      .then(
        (list) => {
          if (!controller.signal.aborted)
            setSystems(list.systems.filter((s) => s.id !== "base"));
        },
        () => {
          if (!controller.signal.aborted) setFailed(true);
        },
      );
    return () => controller.abort();
  }, [enabled, attempt]);
  // A member's name can differ from its system's: read the members once an own choice names
  // something no system is called.
  useEffect(() => {
    if (!readMembers || !systems || !named || named === FOLLOW_VALUE) return;
    if (systems.some((s) => s.name === named)) return;
    const controller = new AbortController();
    void Promise.all(
      systems.map((system) =>
        managedClient()
          .getDesignSystem(system.id)
          .then(
            (full) =>
              [
                system.id,
                full.members
                  .filter((m) => m.kind === MEMBER[key])
                  .map((m) => m.name),
              ] as const,
          )
          .catch(() => null),
      ),
    ).then((rows) => {
      if (controller.signal.aborted) return;
      const read = new Map<string, string[]>();
      for (const row of rows) if (row) read.set(row[0], [...row[1]]);
      setMembers(read);
      setReadFor(`${key}:${named}`);
    });
    return () => controller.abort();
  }, [systems, named, key, readMembers]);
  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };
  return {
    systems,
    members,
    failed,
    retry,
    membersRead: readFor === `${key}:${named}`,
  };
}

/**
 * The label of the system an own choice names: matched by system name in the one design-systems
 * list, else null (the badge then shows the member name). Opening a document reads no
 * per-system data; the server's document `design.name` (DG-611 server item 611-c) replaces this
 * match in the wiring round that follows.
 */
export function useChosenLabel(
  text: string,
  key: ChoiceKey,
  enabled = true,
): (name: string) => string | null {
  const named = ownNamed(text, key);
  const { systems, members } = useChoiceSystems(
    named,
    key,
    enabled && named !== null,
    false,
  );
  return (name) => {
    if (!systems) return null;
    const hit = selectedChoice(name, systems, members);
    return hit.kind === "system" && hit.id
      ? (systems.find((s) => s.id === hit.id)?.label ?? null)
      : null;
  };
}

export function DesignChoicePanel({
  text,
  designKey,
  folderId,
  canWrite,
  reason = null,
  onChange,
}: {
  text: string;
  designKey: ChoiceKey;
  folderId: string;
  canWrite: boolean;
  /** Why the cards cannot change: who may, or what to switch to. */
  reason?: string | null;
  onChange: (next: string) => void;
}) {
  const [folder, setFolder] = useState<FolderDesignSystem | null>(null);
  const [query, setQuery] = useState("");
  const named = choiceNamed(text, designKey);
  const loaded = useChoiceSystems(named, designKey);
  const state = loaded.systems ? { systems: loaded.systems } : null;
  const failed = loaded.failed;
  useEffect(() => {
    const controller = new AbortController();
    managedClient()
      .getFolderDesignSystem(folderId, controller.signal)
      .then(
        (read) => {
          if (!controller.signal.aborted) setFolder(read);
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [folderId]);
  const latest = useRef(text);
  latest.current = text;
  const systems = state?.systems ?? [];
  const current = selectedChoice(named, systems, loaded.members);
  const official = systems.filter((s) => s.official);
  const others = useMemo(
    () =>
      searchSystems(
        systems.filter((s) => !s.official),
        query,
      ),
    [systems, query],
  );
  // The read has not come: draw the cards the last read found, as bars, so nothing moves.
  const reading = state === null && !failed;
  const [shape] = useState(lastChoiceCards);
  useEffect(() => {
    if (!state) return;
    rememberChoiceCards({
      official: official.length,
      others: systems.filter((s) => !s.official).length,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const folderSystem = systems.find((s) => s.id === folder?.nearest?.packageId);
  const value =
    current.kind === "follow" ? FOLLOW_VALUE : (current.id ?? ANOTHER);
  const apply = (next: string, message: string) => {
    if (next === text) return;
    const previous = choiceNamed(text, designKey);
    onChange(next);
    // Undo puts the previous choice back (not the whole text): edits made since stay.
    toast(message, {
      action: {
        label: L.choice.undo,
        onClick: () =>
          onChange(choiceWrite(latest.current, designKey, previous)),
      },
    });
  };
  const choose = async (pick: string) => {
    if (!canWrite) return;
    if (pick === FOLLOW_VALUE)
      return apply(
        choiceWrite(text, designKey, null),
        L.choice.changed(folderSystem?.label ?? L.choice.follow),
      );
    const system = systems.find((s) => s.id === pick);
    if (!system) return;
    try {
      const full = await managedClient().getDesignSystem(system.id);
      const name = ownChoiceName(KIND[designKey], full);
      if (!name) return void toast.error(L.choice.loadFailed);
      apply(choiceWrite(text, designKey, name), L.choice.changed(system.label));
    } catch {
      toast.error(L.choice.loadFailed);
    }
  };
  if (failed)
    return (
      <div
        data-slot="design-choice-failed"
        className="flex flex-wrap items-center gap-2"
      >
        <Text variant="caption" tone="muted">
          {L.choice.loadFailed}
        </Text>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={loaded.retry}
        >
          {L.choice.retry}
        </Button>
      </div>
    );
  // An own choice no readable system carries: say so (no radio is selected).
  const unknown =
    state !== null &&
    current.kind === "system" &&
    current.id === null &&
    (systems.some((s) => s.name === current.name) ? false : loaded.membersRead);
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
      {!canWrite && reason ? (
        <Text variant="caption" tone="muted" data-slot="design-choice-reason">
          {reason}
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
              ? L.choice.followHint(
                  folderSystem.lives.path.join(" / "),
                  folderSystem.label,
                )
              : L.choice.followNone}
          </Text>
        </Card>
        {reading
          ? Array.from({ length: shape.official }, (_, at) => (
              <Card key={`wait-${at}`} id={`wait-${at}`} label={null}>
                <Badge variant="secondary">{L.choice.official}</Badge>
              </Card>
            ))
          : official.map((system) => (
              <Card key={system.id} id={system.id} label={system.label}>
                <Badge variant="secondary">{L.choice.official}</Badge>
              </Card>
            ))}
        <Card id={ANOTHER} label={L.choice.another} disabled>
          <Input
            type="search"
            aria-label={L.choice.search}
            placeholder={L.choice.search}
            value={query}
            disabled={!canWrite}
            onChange={(event) => setQuery(event.target.value)}
          />
          {reading ? (
            <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto">
              {Array.from({ length: Math.min(shape.others, 5) }, (_, at) => (
                <li key={at} className="flex items-center gap-2">
                  <RadioGroupItem id={`dc-wait-o${at}`} value={`wait-o${at}`} />
                  <Label className="font-normal">
                    <Skeleton className="h-4 w-24" />
                  </Label>
                </li>
              ))}
            </ul>
          ) : others.length === 0 ? (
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
      {unknown && current.kind === "system" ? (
        <Text
          variant="caption"
          tone="muted"
          data-slot="design-choice-unknown"
          role="status"
        >
          {L.choice.unknown(current.name)}
        </Text>
      ) : null}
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
  /** Null while the read is out: a bar stands for the name. */
  label: string | null;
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
          {label ?? <Skeleton className="h-4 w-28" />}
        </Label>
      </div>
      {children}
    </div>
  );
}
