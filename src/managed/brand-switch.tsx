/**
 * DG-610: Properties › Design's switch that takes an asset off brand and back, the line edit
 * behind it, and the name of the design system the switch and the header chip speak of. The brand
 * mode is the text's own `brand:` line (`src/spec/brand-rules.mjs` reads it); the switch writes
 * that line and nothing else, through the window's `onChange`, so it saves and undoes like any
 * other edit.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { Label, Switch, Text, useIsMobile } from "@elabs-ai/components-ui";
import { isMap, isScalar, parseDocument, Parser, type Pair } from "yaml";
import { countedColours, readBrand } from "../spec/brand-rules.mjs";
import { storyFrontMatter } from "../../server/managed/story-envelope.mjs";
import { isColoursLeft } from "./client";
import { storyColours } from "./story-colours";
import { useChoiceSystems } from "./design-choice-panel";
import { DESIGN_PROPERTIES_LABELS } from "./design-properties-labels";
import type { SaveStatus } from "./editing/managed-editing";
import { useManagedEditing } from "./editing/use-managed-editing";
import {
  ownNamed,
  selectedChoice,
  type ChoiceKey,
} from "./folder-design-model";
import type { BrandColours } from "./guards";
import { managedClient } from "./store";

/** The kinds that carry a brand mode: a diagram's whole YAML, else the front matter. */
export type BrandKind = "diagram" | "story" | "doc";

export const brandKindOf = (kind: string | undefined): BrandKind | null =>
  kind === "diagram" || kind === "story" || kind === "doc" ? kind : null;

/** The part of `text` that holds the brand line, or null for a Markdown file without one. */
function brandPart(text: string, kind: BrandKind) {
  if (kind === "diagram") return { source: text, start: 0 };
  const front = storyFrontMatter(text);
  return front ? { source: front.source, start: front.start } : null;
}

/** The parsed top level, or undefined when it cannot be read (as the server reads it). */
function brandData(source: string, kind: BrandKind): unknown {
  const doc = parseDocument(source, { uniqueKeys: true, logLevel: "silent" });
  if (doc.errors.length > 0) return undefined;
  try {
    // A story's front matter may use aliases; diagrams and documents refuse them.
    return doc.toJS({ maxAliasCount: kind === "story" ? 100 : 0 });
  } catch {
    return undefined;
  }
}

/** The data that holds the text's brand line. */
function brandRead(text: string, kind: BrandKind): unknown {
  const part = brandPart(text, kind);
  if (!part) return {};
  const data = brandData(part.source, kind);
  // Empty front matter is no line; an empty diagram is no diagram.
  return data === null && kind !== "diagram" ? {} : data;
}

/** The text's brand state alone, without counting its colours. */
export const brandStateOf = (text: string, kind: BrandKind) =>
  readBrand(brandRead(text, kind)).state;

/**
 * The text's brand state, and the colours that keep it off brand: a diagram's fills, and what an
 * off-brand story holds (counted only off brand or with a wrong line, as the server's rule asks
 * there). A document takes none.
 */
export function brandOfText(text: string, kind: BrandKind) {
  const read = brandRead(text, kind);
  const brand = readBrand(read);
  const colours: string[] =
    kind === "diagram"
      ? countedColours(read)
      : kind === "story" && brand.state !== "on"
        ? // A wrong line goes with the switch, so a colour written in it keeps nothing off brand.
          storyColours(
            brand.state === "invalid"
              ? (setBrandLine(text, kind, false) ?? text)
              : text,
          )
        : [];
  return { brand, colours };
}

/** The list as the server's refusal cuts it: 20 values of at most 120 characters. */
const cut = (colours: readonly string[]): BrandColours => ({
  values: colours.slice(0, 20).map((value) => value.slice(0, 120)),
  more: colours.length > 20,
});

const isBrandKey = (key: unknown) =>
  isScalar(key) && String(key.value).trim().toLowerCase() === "brand";

/** Where the line holding offset `at` starts, and where the one ending at `at` ends. */
const lineStart = (source: string, at: number) =>
  source.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (source: string, at: number) => {
  if (source[at - 1] === "\n") return at;
  const next = source.indexOf("\n", at);
  return next < 0 ? source.length : next + 1;
};

type Ranged = { range?: [number, number, number] | null };

/** Where a pair's written text ends; an empty value ends with its key. */
function pairEnd(source: string, pair: Pair): number {
  const key = (pair.key as Ranged).range!;
  const value = pair.value as Ranged | null;
  const range = value?.range;
  if (!range || (isScalar(value) && range[0] === range[1])) return key[1];
  return key[1] + source.slice(key[1], range[1]).trimEnd().length;
}

/**
 * The text's comments with where each starts, as the YAML parser reads them: a `#` inside a
 * quoted or block value is none.
 */
function commentsOf(source: string): { offset: number; source: string }[] {
  const found: { offset: number; source: string }[] = [];
  const walk = (node: unknown) => {
    if (typeof node !== "object" || node === null) return;
    const token = node as { type?: unknown; offset: number; source: string };
    if (token.type === "comment") found.push(token);
    else Object.values(node).forEach(walk);
  };
  walk([...new Parser().parse(source)]);
  return found.sort((a, b) => a.offset - b.offset);
}

/** The brand line set to off, or taken out, in one YAML mapping; null when it cannot be done. */
function editSource(source: string, off: boolean): string | null {
  const doc = parseDocument(source, { uniqueKeys: false, logLevel: "silent" });
  const root = doc.contents;
  if (doc.errors.length > 0 || !isMap(root) || root.flow) return null;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const held = root.items.filter((pair) => isBrandKey(pair.key));
  const exact = held.find((p) => isScalar(p.key) && p.key.value === "brand");
  const kept = off ? (exact ?? held[0]) : undefined;
  const comments = commentsOf(source);
  let next = source;
  // From the end, so the offsets still ahead stay true.
  for (const pair of [...held].reverse()) {
    const start = (pair.key as Ranged).range![0];
    const end = pairEnd(source, pair);
    const from = lineStart(source, start);
    const to = lineEnd(source, end);
    const indent = source.slice(from, start);
    const value = pair.value;
    // Every comment on the lines that are taken out or written again.
    const notes = () =>
      comments
        .filter((c) => c.offset >= from && c.offset < to)
        .map((c) => indent + c.source.trimEnd());
    if (pair !== kept) {
      const left = notes()
        .map((note) => note + eol)
        .join("");
      next = next.slice(0, from) + left + next.slice(to);
      continue;
    }
    // One value on the key's own line: only it changes, so its comment stays.
    const range = pair === exact && isScalar(value) ? value.range : null;
    if (
      isScalar(value) &&
      !value.anchor &&
      !value.tag &&
      range &&
      range[1] > range[0] &&
      !source.slice(start, range[1]).includes("\n") &&
      !"|>".includes(source[range[0]]!)
    ) {
      next = next.slice(0, range[0]) + "off" + next.slice(range[1]);
      continue;
    }
    const lines = [...notes(), `${indent}brand: off`].join(eol);
    const closed = source[to - 1] === "\n" ? eol : "";
    next = next.slice(0, from) + lines + closed + next.slice(to);
  }
  if (!off || held.length > 0) return next;
  const anchor = ["theme", "kind", "diagram"]
    .map((name) =>
      root.items.find((p) => isScalar(p.key) && p.key.value === name),
    )
    .find(Boolean);
  const first = anchor ?? root.items[0];
  if (!first) return null;
  const start = (first.key as Ranged).range![0];
  const indent = source.slice(lineStart(source, start), start);
  const line = `${indent}brand: off`;
  if (!anchor) {
    const at = lineStart(source, start);
    return source.slice(0, at) + line + eol + source.slice(at);
  }
  const at = lineEnd(source, pairEnd(source, anchor));
  return source[at - 1] === "\n"
    ? source.slice(0, at) + line + eol + source.slice(at)
    : source.slice(0, at) + eol + line + source.slice(at);
}

/** Everything but the brand keys, to check that an edit changed nothing else. */
const rest = (data: unknown) =>
  JSON.stringify(
    Object.entries((data ?? {}) as object).filter(
      ([key]) => key.trim().toLowerCase() !== "brand",
    ),
  );

/**
 * `text` switched off brand (`brand: off`) or back on (no line). Only that line changes; a
 * malformed one is replaced, not doubled. Null when Atlas cannot change it safely (YAML that
 * does not parse, a one-line mapping, a merge key), so the person edits the source.
 */
export function setBrandLine(
  text: string,
  kind: BrandKind,
  off: boolean,
): string | null {
  // A byte order mark stays in front, whatever is written at the top.
  if (text.startsWith("\uFEFF")) {
    const next = setBrandLine(text.slice(1), kind, off);
    return next === null ? null : `\uFEFF${next}`;
  }
  const part = brandPart(text, kind);
  if (!part) return off ? null : text;
  const edited = editSource(part.source, off);
  if (edited === null) return null;
  // Taking out the only key leaves nothing, which reads as no line in front matter.
  const data = edited.trim() ? brandData(edited, kind) : {};
  if (data === undefined) return null;
  if (readBrand(data ?? {}).state !== (off ? "off" : "on")) return null;
  const before = brandData(part.source, kind);
  if (before !== undefined && rest(before) !== rest(data)) return null;
  return (
    text.slice(0, part.start) +
    edited +
    text.slice(part.start + part.source.length)
  );
}

/**
 * The label of the design system that draws the asset: its own choice, else the nearest folder's,
 * else the workspace default. Null while it is read, or when no readable system says. Reads
 * nothing unless `enabled` (DG-611: opening an on-brand asset reads no design system).
 */
export function useDrawingSystemLabel(
  text: string,
  key: ChoiceKey,
  folderId: string,
  enabled: boolean,
): string | null {
  const named = enabled ? ownNamed(text, key) : null;
  const { systems } = useChoiceSystems(named, key, enabled, false);
  const [folder, setFolder] = useState<{ id: string; system: string | null }>();
  useEffect(() => {
    if (!enabled || named !== null || !folderId) return;
    const controller = new AbortController();
    managedClient()
      .getFolderDesignSystem(folderId, controller.signal)
      .then(
        (read) => {
          if (!controller.signal.aborted)
            setFolder({
              id: folderId,
              system: read.nearest?.packageId ?? null,
            });
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [enabled, named, folderId]);
  if (!enabled) return null;
  if (named !== null) {
    const hit = selectedChoice(named, systems ?? [], new Map());
    const found =
      hit.kind === "system" ? systems?.find((s) => s.id === hit.id) : undefined;
    return found?.label ?? named;
  }
  if (!systems || folder?.id !== folderId) return null;
  const drawing = folder.system
    ? systems.find((s) => s.id === folder.system)
    : systems.find((s) => s.isDefault);
  return drawing?.label ?? null;
}

/**
 * What one press of the switch does: the new text, the colours that keep the asset off brand
 * (checked before anything is written), or `next: null` when the line cannot be changed.
 */
export function brandChange(
  text: string,
  kind: BrandKind,
  off: boolean,
): { next: string | null } | { held: BrandColours } {
  const { colours } = brandOfText(text, kind);
  if (!off && colours.length > 0) return { held: cut(colours) };
  return { next: setBrandLine(text, kind, off) };
}

export function BrandSwitchView({
  kind,
  system,
  state,
  problem,
  canChange,
  reason,
  status,
  blocked,
  whatToDo,
  onToggle,
}: {
  kind: BrandKind;
  system: string | null;
  state: "on" | "off" | "invalid" | "unreadable";
  /** The wrong brand line's message, or that Atlas cannot change the line. */
  problem: string | null;
  /** False for a reader, outside Edit and on a phone: the state is said in words. */
  canChange: boolean;
  reason: string | null;
  /** What the save of the choice is doing, or why it failed. */
  status: string | null;
  /** The colour values that keep the asset off brand. */
  blocked: BrandColours | null;
  /** False when the status line already says what to do about them. */
  whatToDo: boolean;
  onToggle: (off: boolean) => void;
}) {
  const L = DESIGN_PROPERTIES_LABELS.brand;
  const id = useId();
  const noun = kind === "doc" ? "document" : kind;
  // A document takes no custom colour: its switch only leads back on brand. Its wrong line, and
  // a story's, shows as on, so that the one press takes the line out.
  const off = state === "off" || (state === "invalid" && kind !== "diagram");
  const done = kind === "doc" && state === "on";
  const inert = done || state === "unreadable";
  // What to do, beside the switch; without one, the state is said instead.
  const hint =
    state === "unreadable"
      ? L.unreadable(noun)
      : kind === "diagram"
        ? L.darkMode
        : state === "invalid"
          ? L.wrongLine(noun, system)
          : kind === "story"
            ? L.storyColours
            : done
              ? L.stateOn(noun, system)
              : L.backOnly(noun, system);
  return (
    <section data-slot="brand-switch" className="flex min-w-0 flex-col gap-1.5">
      {canChange ? (
        <>
          <div className="flex items-center gap-2">
            <Switch
              id={id}
              checked={off}
              // `aria-disabled`, not `disabled`: the keyboard's place stays on the switch.
              aria-disabled={inert || undefined}
              aria-describedby={`${id}-hint`}
              onCheckedChange={(next) => {
                if (!inert) onToggle(next);
              }}
            />
            <Label htmlFor={id}>{L.allow(system)}</Label>
          </div>
          <Text variant="caption" tone="muted" id={`${id}-hint`}>
            {hint}
          </Text>
        </>
      ) : (
        <>
          <Text variant="body" data-slot="brand-state">
            {state === "unreadable"
              ? L.unreadable(noun)
              : state === "invalid"
                ? L.stateInvalid(noun)
                : state === "off"
                  ? L.stateOff(noun, system)
                  : L.stateOn(noun, system)}
          </Text>
          {reason ? (
            <Text variant="caption" tone="muted">
              {reason}
            </Text>
          ) : null}
        </>
      )}
      <div
        role="status"
        data-slot="brand-switch-status"
        className="flex min-w-0 flex-col gap-1.5"
      >
        {problem ? <Text variant="caption">{problem}</Text> : null}
        {blocked ? (
          <div data-slot="brand-colours" className="flex flex-col gap-1">
            <Text variant="caption">{L.coloursLeft(system)}</Text>
            <ul className="flex flex-col">
              {blocked.values.map((value, at) => (
                // Other people's text: shown as text, never as a style.
                <li key={at} className="break-all text-caption">
                  <code>{value}</code>
                </li>
              ))}
              {blocked.more ? (
                <li className="text-caption">{L.andMore}</li>
              ) : null}
            </ul>
            {whatToDo ? (
              <Text variant="caption">{L.whatToDo(noun)}</Text>
            ) : null}
          </div>
        ) : null}
        {status ? <Text variant="caption">{status}</Text> : null}
      </div>
    </section>
  );
}

/** The save status in the switch's words, or null when there is nothing to say. */
export function brandSaveWords(status: SaveStatus | null): string | null {
  const L = DESIGN_PROPERTIES_LABELS.brand;
  switch (status?.kind) {
    case "pending":
    case "saving":
      return L.saving;
    case "saved":
      return L.saved;
    case "conflict":
      return L.conflict;
    case "failed":
    case "invalid":
    case "read-only":
      return L.notSaved(status.message);
    default:
      return null;
  }
}

export function BrandSwitch({
  text,
  documentId,
  kind,
  folderId,
  canWrite,
  mayEdit,
  reason,
  onChange,
}: {
  text: string;
  documentId: string;
  kind: BrandKind;
  folderId: string;
  canWrite: boolean;
  /** The person may edit this asset, in Edit or not: on a phone only a wider screen helps them. */
  mayEdit: boolean;
  /** Why it cannot change here: who may, or what to switch to. */
  reason: string | null;
  onChange: (next: string) => void;
}) {
  const L = DESIGN_PROPERTIES_LABELS.brand;
  const phone = useIsMobile(600);
  const { brand, colours } = useMemo(
    () => brandOfText(text, kind),
    [text, kind],
  );
  const status = useManagedEditing((s) =>
    s.documentId === documentId ? s.status : null,
  );
  const savedText = useManagedEditing((s) =>
    s.documentId === documentId ? s.savedText : null,
  );
  const system = useDrawingSystemLabel(
    text,
    kind === "doc" ? "design" : kind === "story" ? "template" : "theme",
    folderId,
    true,
  );
  // A document shows the switch only once it has been off brand, or wrong, here.
  const notOn = brand.state === "off" || brand.state === "invalid";
  const [shown, setShown] = useState(notOn);
  if (!shown && notOn) setShown(true);
  // The save of what this switch wrote: its words end with the first change after it is stored.
  // Stored means the saved text reads as chosen: an earlier save still running is not this one.
  const [sent, setSent] = useState<{
    before: string;
    chose: "on" | "off";
    stored: boolean;
  } | null>(null);
  if (sent?.stored) {
    if (status && status.kind !== "saved") setSent(null);
  } else if (sent && text !== sent.before) {
    // Taken back in the source before it was stored.
    if (brand.state !== sent.chose) setSent(null);
    else if (
      status?.kind === "saved" &&
      savedText !== null &&
      brandStateOf(savedText, kind) === sent.chose
    )
      setSent({ ...sent, stored: true });
  }
  // A press that the colours stopped, for as long as colours keep it off brand.
  const [asked, setAsked] = useState(false);
  const stopped =
    (brand.state === "off" ||
      (brand.state === "invalid" && kind === "story")) &&
    colours.length > 0;
  if (asked && !stopped) setAsked(false);
  // The text whose line could not be changed.
  const [stuck, setStuck] = useState<string | null>(null);
  // The server refused a save that still held colours: they are listed from the text, which
  // still has them; without any there, the refusal's own sentence stands alone.
  const coloursLeft =
    status?.kind === "failed" && isColoursLeft(status.message);
  // That refusal is only ever of a text on brand. Switched on since, the text held here is not the
  // one refused, and the next save takes it: nothing is said of the earlier one.
  const refused = coloursLeft && brand.state === "on";
  // A refused story whose line was taken out reads on brand, so it is counted here.
  const uncounted = refused && kind === "story";
  const left = useMemo(
    () => (uncounted ? storyColours(text) : colours),
    [uncounted, text, colours],
  );
  if (kind === "doc" && !shown) return null;

  const canChange = canWrite && !phone;
  const listed = refused && left.length > 0;
  const savedState =
    listed && savedText !== null ? brandStateOf(savedText, kind) : null;
  const notSaved =
    savedState === "invalid" || savedState === "unreadable"
      ? L.refusedWrongLine
      : L.refused;
  const held = canChange && asked && stopped;
  const toggle = (off: boolean) => {
    const change = brandChange(text, kind, off);
    setAsked("held" in change);
    if ("held" in change) return;
    setStuck(change.next === null ? text : null);
    if (change.next === null) return;
    setSent({ before: text, chose: off ? "off" : "on", stored: false });
    onChange(change.next);
  };
  return (
    <BrandSwitchView
      kind={kind}
      system={system}
      state={brand.state}
      problem={
        stuck === text
          ? L.cannotChange
          : // Only a diagram's message, which names `brand: off`, is shown.
            brand.state === "invalid" && kind === "diagram" && canChange
            ? (brand.message ?? null)
            : null
      }
      canChange={canChange}
      reason={phone && mayEdit ? L.widerScreen : reason}
      status={
        held
          ? L.unchanged
          : listed
            ? canChange
              ? `${notSaved} ${L.refusedAdvice}`
              : notSaved
            : refused || (sent && !coloursLeft)
              ? brandSaveWords(status)
              : null
      }
      blocked={held || listed ? cut(left) : null}
      whatToDo={held}
      onToggle={toggle}
    />
  );
}
