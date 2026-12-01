/**
 * The Access dialog's General access section (DG-197, owner decision 2026-10-24: general access
 * points to Public). It says who can see the item beyond the people listed:
 *
 * - "Everyone signed in, via Public" with the Public location, for a folder or document inside
 *   Public and for a Personal document that has a Public copy (`publishedAs`);
 * - "Only chosen people, in Public" when such a folder, or a folder above it, is a hidden Public
 *   folder (owner request 2026-11-06: a folder published for chosen people), and likewise for a
 *   Public copy in one;
 * - otherwise "Only people listed above", with Publish to Public… for a person allowed to
 *   propose it. The button opens the existing Publish to Public flow (`action-host.tsx`), the
 *   same one the File menu and the folder menus open; this section decides nothing new about
 *   who may.
 */
import { useId } from "react";
import { EyeOff, Folder, Globe, Lock, Users } from "lucide-react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@elabs-ai/components-ui";
import { isAbort, type ManagedClient } from "./client";
import type {
  GeneralAccessValue,
  ManagedDocument,
  ManagedFolder,
} from "./guards";
import type { GeneralOption } from "./access-choice";
import { AREA_LABELS, mayBePersonalRoot } from "./areas";
import { publishToPublicOffered } from "./publish-to-public";
import { offered, type managesFolder } from "./session";
import { PUBLISH_COPY } from "../shell/copy";

export const GENERAL_LABELS = {
  title: "General access",
  listed: "Only people listed above",
  listedHint:
    "Nobody else can open it. Publishing to Public makes a copy everyone signed in can read.",
  publicTitle: "Everyone signed in, via Public",
  inPublic: (path: string) =>
    `Everyone signed in to Atlas can read it in ${path}.`,
  publicCopy: (path: string) =>
    `Its Public copy is in ${path}, where everyone signed in to Atlas can read it.`,
  hiddenTitle: "Only chosen people, in Public",
  inHidden: (path: string) =>
    `${path} is hidden in Public: only the people it is shared with, its owners and administrators can read it.`,
  hiddenCopy: (path: string) =>
    `Its Public copy is in ${path}, which only the people it is shared with, its owners and administrators can read.`,
  publicCopyUnknown:
    "It has a Public copy, which everyone signed in to Atlas can read.",
  publish: PUBLISH_COPY.toPublic,
} as const;

/** The existing request Publish to Public… opens. */
export type PublishRequest =
  | { kind: "publish"; document: ManagedDocument }
  | { kind: "publish-folder"; folder: ManagedFolder };

export type GeneralAccess =
  | { kind: "public"; via: "here" | "copy"; location: string | null }
  | { kind: "hidden"; via: "here" | "copy"; location: string }
  | { kind: "listed"; publish: PublishRequest | null };

type Walkable = Pick<ManagedFolder, "id" | "parentId" | "name" | "slot">;

/** "Public / Diagrams / Team": the folder's place in Public, or `null` when it is not there. */
export function publicLocation(
  folderId: string,
  folders: readonly Walkable[],
): string | null {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current.slot === "public-root") {
      names.unshift(AREA_LABELS.public);
      return names.join(" / ");
    }
    names.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}

/** Read a folder and the folders above it, as far as the person may (a refusal ends the walk). */
async function withAncestors(
  client: Pick<ManagedClient, "getFolder">,
  folderId: string,
  known: readonly ManagedFolder[],
  signal: AbortSignal,
): Promise<ManagedFolder[]> {
  const byId = new Map(known.map((f) => [f.id, f]));
  let id: string | null = folderId;
  for (let depth = 0; id && depth < 64; depth += 1) {
    let folder: ManagedFolder | undefined = byId.get(id);
    if (!folder) {
      const read: { value: ManagedFolder } | null = await client
        .getFolder(id, signal)
        .catch((error: unknown) => {
          if (isAbort(error)) throw error;
          return null;
        });
      if (!read) break;
      folder = read.value;
      byId.set(read.value.id, read.value);
    }
    id = folder.parentId;
  }
  return [...byId.values()];
}

/**
 * What General access says for a target, read as the dialog opens. `document` is the target
 * document as it is now (`null` for a folder); `inPersonal`: the target's folder is in the
 * person's own Personal tree; `manages`: they manage that folder.
 */
export async function readGeneralAccess({
  client,
  session,
  folder,
  folders,
  inPublic,
  inPersonal,
  manages,
  document,
  signal,
}: {
  client: Pick<ManagedClient, "getFolder" | "getDocument">;
  session: Parameters<typeof managesFolder>[0];
  folder: ManagedFolder;
  folders: readonly ManagedFolder[];
  inPublic: boolean;
  inPersonal: boolean;
  manages: boolean;
  document: ManagedDocument | null;
  signal: AbortSignal;
}): Promise<GeneralAccess> {
  const hidden = inPublic ? hiddenPublicFolder(folder.id, folders) : null;
  if (hidden)
    return {
      kind: "hidden",
      via: "here",
      location: publicLocation(hidden, folders) ?? AREA_LABELS.public,
    };
  if (inPublic)
    return {
      kind: "public",
      via: "here",
      location: publicLocation(folder.id, folders),
    };
  const copyId = document?.publishedAs ?? null;
  if (copyId) {
    const copy = await client
      .getDocument(copyId, signal)
      .catch((error: unknown) => {
        if (isAbort(error)) throw error;
        return null;
      });
    const known = copy
      ? await withAncestors(client, copy.value.folderId, folders, signal)
      : folders;
    const hiddenCopy = copy
      ? hiddenPublicFolder(copy.value.folderId, known)
      : null;
    if (hiddenCopy)
      return {
        kind: "hidden",
        via: "copy",
        location: publicLocation(hiddenCopy, known) ?? AREA_LABELS.public,
      };
    const location = copy ? publicLocation(copy.value.folderId, known) : null;
    return { kind: "public", via: "copy", location };
  }
  const proposes = offered(session, "proposal.submit");
  if (document)
    return {
      kind: "listed",
      publish:
        proposes && publishToPublicOffered(document, inPersonal)
          ? { kind: "publish", document }
          : null,
    };
  // A folder: the folder menus' rule for Publish to Public… (`folderMenuItems`).
  return {
    kind: "listed",
    publish:
      proposes &&
      inPersonal &&
      manages &&
      folder.slot === undefined &&
      !mayBePersonalRoot(folder)
        ? { kind: "publish-folder", folder }
        : null,
  };
}

/**
 * The hidden Public folder `folderId` is in, or is: the nearest ordinary folder on the walk up
 * to the Public root whose access is restricted (a folder published for chosen people,
 * migration 075). `null` when there is none, or the walk does not reach the root.
 */
export function hiddenPublicFolder(
  folderId: string,
  folders: readonly Pick<
    ManagedFolder,
    "id" | "parentId" | "slot" | "accessMode"
  >[],
): string | null {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let found: string | null = null;
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current.slot === "public-root") return found;
    if (
      found === null &&
      current.slot === undefined &&
      current.accessMode === "restricted"
    )
      found = current.id;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}

/**
 * DG-506: outside Public, Catalog and Design the section is one choice (`access-choice.ts`):
 * Only people listed (folders only), Everyone signed in to Atlas, or Same as the folder above.
 * `onChange` absent: the person may not change it, and the choice only shows it.
 */
export interface GeneralChoice {
  value: GeneralAccessValue;
  options: readonly GeneralOption[];
  onChange?: (value: GeneralAccessValue) => void;
  /**
   * The choice's own confirmation, while one is open: choosing away from a saved Everyone signed
   * in removes that grant, so it asks first, as removing a saved row does (DG-197).
   */
  ask?: GeneralAsk | null;
}

/** A confirmation under the choice: its sentence, the confirming and the safe answer. */
export interface GeneralAsk {
  message: string;
  confirm: string;
  keep: string;
  onConfirm: () => void;
  onKeep: () => void;
}

const CHOICE_ICONS: Record<GeneralAccessValue, typeof Lock> = {
  listed: Lock,
  everyone: Users,
  parent: Folder,
};

/** What the section says under its title when there is no choice to show. */
function generalText(general: GeneralAccess): { title: string; hint: string } {
  if (general.kind === "listed")
    return { title: GENERAL_LABELS.listed, hint: GENERAL_LABELS.listedHint };
  return {
    title:
      general.kind === "hidden"
        ? GENERAL_LABELS.hiddenTitle
        : GENERAL_LABELS.publicTitle,
    hint: copyText(general),
  };
}

/** Where its Public copy (or the item in Public) is, and who reads it there. */
function copyText(general: Exclude<GeneralAccess, { kind: "listed" }>) {
  if (general.kind === "hidden")
    return general.via === "here"
      ? GENERAL_LABELS.inHidden(general.location)
      : GENERAL_LABELS.hiddenCopy(general.location);
  if (general.location === null) return GENERAL_LABELS.publicCopyUnknown;
  return general.via === "here"
    ? GENERAL_LABELS.inPublic(general.location)
    : GENERAL_LABELS.publicCopy(general.location);
}

/**
 * The section itself; `onPublish` opens the Publish to Public flow. With a `choice` (outside
 * Public, Catalog and Design) the section is that choice, labelled by its title; a Public copy is
 * still named under it, and Publish to Public… stays where it was.
 */
export function GeneralAccessSection({
  general,
  onPublish,
  choice,
}: {
  general: GeneralAccess;
  onPublish: (request: PublishRequest) => void;
  choice?: GeneralChoice;
}) {
  const id = useId();
  const chosen =
    choice && choice.options.length > 0
      ? (choice.options.find((option) => option.value === choice.value) ?? null)
      : null;
  const Icon = chosen
    ? CHOICE_ICONS[chosen.value]
    : general.kind === "public"
      ? Globe
      : general.kind === "hidden"
        ? EyeOff
        : Lock;
  const text = generalText(general);
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-slot="access-general"
      data-general={general.kind}
      data-choice={chosen?.value}
      className="flex flex-col gap-2 border-t border-rule pt-3"
    >
      <h3 id={`${id}-title`} className="font-medium">
        {GENERAL_LABELS.title}
      </h3>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {chosen && choice ? (
            <>
              <Select
                value={chosen.value}
                disabled={!choice.onChange}
                onValueChange={(next) =>
                  choice.onChange?.(next as GeneralAccessValue)
                }
              >
                <SelectTrigger
                  aria-labelledby={`${id}-title ${id}-value`}
                  aria-describedby={`${id}-hint`}
                  data-slot="access-general-choice"
                  className="w-full sm:w-72"
                >
                  <SelectValue>
                    <span id={`${id}-value`}>{chosen.label}</span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {choice.options.map((option) => (
                    <SelectItem
                      key={option.value}
                      value={option.value}
                      textValue={option.label}
                    >
                      <span className="flex flex-col">
                        <span>{option.label}</span>
                        <span className="text-meta text-muted-foreground">
                          {option.hint}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Text variant="meta" tone="muted" id={`${id}-hint`}>
                {chosen.hint}
              </Text>
              {choice.ask ? (
                <div
                  role="alert"
                  data-slot="access-row-confirm"
                  className="flex flex-col items-start gap-2"
                >
                  <Text variant="meta">{choice.ask.message}</Text>
                  <span className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={choice.ask.onConfirm}>
                      {choice.ask.confirm}
                    </Button>
                    {/* The safe answer takes focus: Enter right away keeps it as it is. */}
                    <Button
                      size="sm"
                      variant="secondary"
                      autoFocus
                      onClick={choice.ask.onKeep}
                    >
                      {choice.ask.keep}
                    </Button>
                  </span>
                </div>
              ) : null}
              {general.kind !== "listed" ? (
                <Text variant="meta" tone="muted">
                  {copyText(general)}
                </Text>
              ) : null}
            </>
          ) : (
            <>
              <span className="font-medium">{text.title}</span>
              <Text variant="meta" tone="muted">
                {text.hint}
              </Text>
            </>
          )}
          {general.kind === "listed" && general.publish ? (
            <Button
              variant="secondary"
              size="sm"
              className="self-start"
              data-slot="access-publish-to-public"
              onClick={() => general.publish && onPublish(general.publish)}
            >
              {GENERAL_LABELS.publish}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
