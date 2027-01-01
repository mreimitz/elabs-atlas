/**
 * DG-294 studio: reusable sections as studio extensions. `sectionStudio()` returns the parts the
 * shell plugs in (`src/story-studio/extensions.ts`); nothing here edits the shell:
 *
 * - `panels`: the Scene tab, wrapping the scene panel it is given. A linked instance selected
 *   shows its source (title, owner with the shared avatar, Open source), where each exit leads
 *   (named options), its declared inputs (text and asset references, set per instance; a
 *   required one left empty marks the instance incomplete with the field named), its scenes read
 *   only, and the exceptional, confirmed "Make a copy". A scene or nothing selected adds "Make
 *   shared section…": the boundary dialog (entry, continuation, details, every link that leaves
 *   or enters, the parts linked to none of the rest named, the interface).
 * - `linkedSection`: what an instance's map card shows of its source this session, never a
 *   cached copy: its title and scenes, "Content unavailable", or "Source unavailable".
 * - `sectionInputs`: the card's inputs state, a button to the inputs (the panel, or on a phone a
 *   sheet, since a phone has no side panel).
 *
 * Every change is a shared section operation run through `context.apply` (one undoable step).
 */
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  ConfirmDialog,
  Dialog,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatePanel,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
  Tree,
  type TreeNode,
  toast,
  useLocale,
} from "@elabs-ai/components-ui";
import {
  Check,
  ChevronsUpDown,
  ExternalLink,
  Lock,
  Plus,
  TriangleAlert,
  Trash2,
  Unlink,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { StorySection } from "../../server/managed/story-envelope.mjs";
import { sectionRemovalPlan } from "../spec/story-ops/section-ops";
import type { SectionInputDeclaration } from "../spec/story-ops/section-ops";
import { ListCutLine } from "../managed/list-cut-line";
import { NAV_LABELS } from "../managed/nav-labels";
import { PersonCardAvatar } from "../managed/person-card";
import { DialogShell } from "../shell/dialog-shell";
import { TWO_PANE_HEIGHT_CLASS } from "../shell/dialog-sizes";
import type {
  LinkedSectionView,
  StudioContext,
  StudioExtensions,
  StudioIssue,
  StudioPanel,
} from "./extensions";
import { SOURCE_UNAVAILABLE } from "./card-preview";
import {
  ASSET_REFERENCE,
  COMPLETION_EXIT,
  copyIdsOf,
  crossingOf,
  exitNameFor,
  exitTitle,
  inputName,
  isExitName,
  islandSentence,
  missingInputs,
  sectionBoundaryOf,
  sourceInterfaceOf,
  type BoundaryLink,
  type ReusableSectionEntry,
  type SectionLibrary,
  type SectionUsage,
} from "./section-model";
import type { StudioChooserProps } from "./studio-chooser";
import { TypeGlyph } from "./studio-map";
import { returnStudioFocus } from "./studio-focus";
import { pageOutlineNeighbour } from "./studio-outline";
import { CONTENT_UNAVAILABLE, freshId, titleOf } from "./studio-model";
import { studioActions, studioState } from "./studio-store";
import {
  leaveMessages,
  sayUndoGone,
  sectionRemoveToastId,
  STUDIO_CHANGE_TOAST_CLASS,
  STUDIO_TOAST_POSITION,
  studioChangeStands,
  studioRefusedToast,
} from "./studio-toast";

export const SECTION_STUDIO_LABELS = {
  sharedSection: "Shared section",
  sharedScene: "Stop from another story",
  sharedRoute: "Route from another story",
  fromStory: (story: string) => `From “${story}”`,
  owner: "Owns the source story",
  openSource: "Open source",
  openSourceLabel: (title: string) =>
    `Open the source of ${title} in a new tab`,
  internals: "Its stops",
  internalsWhy:
    "These stops belong to the source and follow its approved publication.",
  /** Where Open source shows above (the panel); the phone sheet puts the button here (P10). */
  internalsChange: "To change them, open the source.",
  exits: "Where it leads",
  completion: "When it ends",
  exit: (name: string) => `If it leaves at “${exitTitle(name)}”`,
  /** An unmapped completion: presenting goes on along the route, or ends off it. */
  storyEnds: "The route’s next stop, or the end",
  /** An unmapped exit: presenting does not offer the link that leaves through it. */
  notMapped: "Not offered when presenting",
  inputs: "Inputs",
  required: "Required",
  assetHint: "An asset reference, such as ws/assets/logo.png",
  assetPick: "Choose an asset",
  assetSearch: "Search assets, or type a ws/ reference",
  assetNone: "No asset matches. Type a reference that starts with ws/.",
  assetPickHint:
    "Choose an Atlas asset, or type a reference that starts with ws/.",
  assetInvalid: "Use an asset reference that starts with ws/.",
  incomplete: (names: readonly string[]) =>
    `Incomplete: ${names.join(", ")} ${names.length === 1 ? "is" : "are"} required.`,
  incompleteShort: (names: readonly string[]) =>
    `Incomplete: ${names.join(", ")}`,
  inputsSet: "Inputs",
  openInputs: (title: string) => `Set the inputs of ${title}`,
  inputsSheet: "Set for this story; its stops follow the source.",
  copy: "Make a copy…",
  copyNote: "The copy stops following the source.",
  copyTitle: (title: string) => `Make a copy of “${title}”?`,
  copyWhy: (source: string) =>
    `The copy stops following “${source}”: later changes there no longer reach this story, and you will not be told about them. Its stops get new ids here; pictures and diagrams they show stay linked.`,
  copyConfirm: "Make a copy",
  copyFailed: "The source could not be read; nothing changed.",
  copied: (title: string) => `“${title}” is now a copy in this story.`,
  unavailableWhy:
    "What this links to was removed from its story, withdrawn or deleted, so nothing of it is shown. Presenting shows it as unavailable and continues where its completion leads.",
  restrictedWhy:
    "You cannot read this section’s source. Presenting shows it as unavailable and continues where its completion leads.",
  recover: "What to do with it",
  recoverReplace: "Replace…",
  recoverRemove: "Remove",
  recoverKeep: "Keep as unavailable",
  recoverOpen: "Replace or remove…",
  kept: "Kept as unavailable. Presenting shows it as unavailable and continues where its completion leads.",
  removeConfirm: "Remove",
  removed: "Removed the shared section. Undo brings it back.",
  removedTitle: "Removed the shared section",
  /** What became of the links that led to it, under the Undo message; none when no link did. */
  removedLinks: (moved: number, dropped: number, to: string | null) =>
    moved && to
      ? `${moved === 1 ? "The link that led to it now leads" : `The ${moved} links that led to it now lead`} to “${to}”${dropped ? `; ${dropped === 1 ? "1 other was" : `${dropped} others were`} removed` : ""}.`
      : dropped
        ? `${dropped === 1 ? "The link that led to it was" : `The ${dropped} links that led to it were`} removed.`
        : undefined,
  undo: "Undo",
  undoGone: "The story changed since that removal, so it was not undone.",
  make: "Make shared section…",
  makeTitle: "Make shared section",
  makeDescription:
    "Choose connected stops. Links that leave them become exits, are included, or stay as written.",
  makeScenes: "Stops in the section",
  makeName: "Name",
  starts: (title: string) => `Starts at “${title}”.`,
  continues: (n: number) =>
    n === 1 ? "1 stop in its sequence." : `${n} stops in its sequence.`,
  details: (n: number) =>
    n === 1 ? "1 reached by explore." : `${n} reached by explore.`,
  pickScenes: "Choose at least one stop.",
  linksOut: "Links that leave the section",
  linksIn: "Links into the section",
  link: (from: string, to: string, label: string | null) =>
    `“${from}” to “${to}”${label ? ` (${label})` : ""}`,
  leave: "Leave as is",
  asExit: "Make an exit",
  include: "Include",
  exitName: "Exit name",
  exitNameBad: "An exit name is a lower-case word, such as deep.",
  exitDone: "done is the completion exit; choose another name.",
  purpose: "Purpose",
  audience: "Audience",
  estimate: "Minutes",
  estimateBad: "A number of minutes above 0.",
  declared: "Inputs each story fills",
  addInput: "Add input",
  inputKey: "Name",
  inputLabel: "Label",
  inputType: "Type",
  text: "Text",
  asset: "Asset reference",
  removeInput: (name: string) => `Remove input ${name || "without a name"}`,
  inputKeyBad: "A lower-case word, such as customer.",
  makeConfirm: "Make shared section",
  made: (title: string) => `“${title}” is a shared section.`,
  notMade: (reason: string) => `Not made: ${reason}`,
  ownedExits: (names: string) => `Exits: ${names}.`,
  ownedInputs: (names: string) => `Inputs: ${names}.`,
  usedBy: "Used by",
  usedByUntitled: "Untitled story",
  usedByOpen: (title: string) => `Open ${title}`,
  usedTimes: (n: number) => (n === 1 ? "Once" : `${n} times`),
  usedExits: (names: string) => `leaves at ${names}`,
  usedUnreadable: (n: number) =>
    n === 1
      ? "1 story you cannot open uses this story’s sections."
      : `${n} stories you cannot open use this story’s sections.`,
  usedCapped: "More stories use it than one look reads.",
  usedFailed: "Which stories use it could not be read.",
} as const;

export interface SectionStudioOptions {
  library: SectionLibrary;
  /** The Scene tab this one wraps (`scenePanel()`): shown for everything but a section. */
  scene: StudioPanel;
  /** A phone has no side panel: the card's inputs open in a sheet instead. */
  phone?: boolean;
  /**
   * The Atlas assets an asset input may pick from (the chooser's `findAssets`); without it an
   * asset input takes a typed `ws/` reference only.
   */
  findAssets?: FindAssets;
  /**
   * Opens the shared-section picker to replace an unavailable instance's source (the chooser's
   * `onReplace`); without it the recovery choices offer Remove and Keep only.
   */
  onReplace?(instance: string, context: StudioContext): void;
  /** A scene this person may not read: it is not offered as the start of a shared section. */
  restricted?(id: string | null): boolean;
}

type FindAssets = StudioChooserProps["findAssets"] & {
  /** An asset's title by its id, null where it cannot be read; without it the reference shows. */
  titleOf?(id: string, signal: AbortSignal): Promise<string | null>;
};

const NOT_MAPPED = "\u0000none";

/** The view the map card draws of a linked instance's source. */
function viewOf(
  library: SectionLibrary,
  section: StorySection,
): LinkedSectionView | null {
  if (section.kind !== "linked" || !section.link) return null;
  const source = library.sourceOf(section.link);
  if (source.state !== "available") return { state: source.state };
  return {
    state: "available",
    title: source.entry.title ?? "",
    scenes: source.entry.scenes ?? [],
    slides: source.entry.slides ?? [],
    // DG-613: a scene or a route names the story it plays from.
    ...(source.entry.story ? { source: source.entry.story } : {}),
  };
}

/**
 * The shared sections this story leaves a required input empty in, by section id, as the outline
 * flags them: the card's own "Incomplete: …" line, in the warning tone of an empty slide area (N5).
 * A source not read yet, restricted or withdrawn says nothing here.
 */
export function incompleteSectionIssues(
  sections: readonly StorySection[],
  library: Pick<SectionLibrary, "sourceOf">,
): Map<string, StudioIssue[]> {
  const out = new Map<string, StudioIssue[]>();
  for (const section of sections) {
    if (section.kind !== "linked" || !section.link || !section.id) continue;
    const source = library.sourceOf(section.link);
    if (source.state !== "available") continue;
    const missing = missingInputs(section, source.entry);
    if (missing.length)
      out.set(section.id, [
        {
          sentence: SECTION_STUDIO_LABELS.incompleteShort(missing),
          tone: "warning",
        },
      ]);
  }
  return out;
}

export function sectionStudio({
  library,
  scene,
  phone = false,
  findAssets,
  onReplace,
  restricted,
}: SectionStudioOptions): Required<
  Pick<StudioExtensions, "panels" | "linkedSection" | "sectionInputs">
> {
  return {
    panels: [
      {
        id: "scene",
        label: scene.label,
        render: (context) => (
          <SceneTab
            context={context}
            library={library}
            scene={scene}
            findAssets={findAssets}
            onReplace={onReplace}
            restricted={restricted}
          />
        ),
      },
    ],
    linkedSection: (section) => viewOf(library, section),
    sectionInputs: (section, context) => (
      <CardInputs
        section={section}
        context={context}
        library={library}
        phone={phone}
        findAssets={findAssets}
        onReplace={onReplace}
      />
    ),
  };
}

function SceneTab({
  context,
  library,
  scene,
  findAssets,
  onReplace,
  restricted,
}: {
  context: StudioContext;
  library: SectionLibrary;
  restricted?: SectionStudioOptions["restricted"];
  scene: StudioPanel;
  findAssets?: FindAssets;
  onReplace?: SectionStudioOptions["onReplace"];
}) {
  const section = context.model.story?.sections.find(
    (s) => s.id === context.selection,
  );
  if (section?.kind === "linked")
    return (
      <InstancePanel
        key={section.id}
        context={context}
        library={library}
        section={section}
        findAssets={findAssets}
        onReplace={onReplace}
      />
    );
  return (
    <div className="flex flex-col gap-3">
      {scene.render(context)}
      {section ? <OwnedInterface section={section} /> : null}
      {section?.id ? <UsedBy library={library} sectionId={section.id} /> : null}
      {!section &&
      context.editable &&
      context.model.story?.scenes.length &&
      !restricted?.(context.selection) ? (
        <>
          <Separator />
          <MakeSection context={context} />
        </>
      ) : null}
    </div>
  );
}

/** An owned section's declared interface, when it is reusable. */
function OwnedInterface({ section }: { section: StorySection }) {
  const inputs = section.inputSchema ?? [];
  if (!section.purpose && !inputs.length && section.exits.length <= 1)
    return null;
  return (
    <div
      className="flex flex-col gap-1 text-meta text-muted-foreground"
      data-slot="section-interface"
    >
      {section.purpose ? <p>{section.purpose}</p> : null}
      <p>
        {SECTION_STUDIO_LABELS.ownedExits(
          section.exits.map((e) => e.name).join(", "),
        )}
      </p>
      {inputs.length ? (
        <p>
          {SECTION_STUDIO_LABELS.ownedInputs(
            inputs
              .map((i) => inputName(i as SectionInputDeclaration))
              .join(", "),
          )}
        </p>
      ) : null}
    </div>
  );
}

/**
 * DG-294 "Used by": the stories that use this owned section, as the person may read them, each
 * with how often and the exits it leaves at; the others counted, never named. Only the story's
 * editors see it (the library answers null for anyone else), and nothing shows while no story
 * uses it.
 */
function UsedBy({
  library,
  sectionId,
}: {
  library: SectionLibrary;
  sectionId: string;
}) {
  const [usage, setUsage] = useState<SectionUsage | null | "failed">(null);
  useEffect(() => {
    setUsage(null);
    if (!library.usedBy) return;
    const controller = new AbortController();
    library.usedBy(sectionId, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) setUsage(answer);
      },
      () => {
        if (!controller.signal.aborted) setUsage("failed");
      },
    );
    return () => controller.abort();
  }, [library, sectionId]);
  if (usage === null) return null;
  if (usage === "failed")
    return (
      <p
        className="text-meta text-muted-foreground"
        data-slot="section-used-by"
      >
        {SECTION_STUDIO_LABELS.usedFailed}
      </p>
    );
  if (!usage.consumers.length && !usage.unreadable) return null;
  return (
    <section
      className="flex flex-col gap-1 text-meta"
      data-slot="section-used-by"
      aria-label={SECTION_STUDIO_LABELS.usedBy}
    >
      <h3 className="font-medium">{SECTION_STUDIO_LABELS.usedBy}</h3>
      {usage.consumers.length ? (
        <ul className="flex flex-col gap-1">
          {usage.consumers.map((consumer) => {
            const title =
              consumer.title || SECTION_STUDIO_LABELS.usedByUntitled;
            return (
              <li key={consumer.documentId} className="min-w-0">
                <a
                  href={consumer.href}
                  className="truncate underline-offset-2 hover:underline"
                  aria-label={SECTION_STUDIO_LABELS.usedByOpen(title)}
                >
                  {title}
                </a>
                <span className="text-muted-foreground">
                  {" · "}
                  {SECTION_STUDIO_LABELS.usedTimes(consumer.instanceCount)}
                  {consumer.exits.length
                    ? `, ${SECTION_STUDIO_LABELS.usedExits(
                        consumer.exits.map(exitTitle).join(", "),
                      )}`
                    : ""}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {usage.unreadable ? (
        <p className="text-muted-foreground">
          {SECTION_STUDIO_LABELS.usedUnreadable(usage.unreadable)}
        </p>
      ) : null}
      {usage.capped ? (
        <p className="text-muted-foreground">
          {SECTION_STUDIO_LABELS.usedCapped}
        </p>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// A linked instance

function InstancePanel({
  context,
  library,
  section,
  findAssets,
  onReplace,
}: {
  context: StudioContext;
  library: SectionLibrary;
  section: StorySection;
  findAssets?: FindAssets;
  onReplace?: SectionStudioOptions["onReplace"];
}) {
  const source = library.sourceOf(section.link ?? "");
  if (source.state !== "available")
    return (
      <div
        className="flex min-w-0 flex-col gap-3 outline-none"
        tabIndex={-1}
        data-slot="section-instance"
        data-source-state={source.state}
      >
        <UnavailableState state={source.state} />
        <RecoveryChoices
          context={context}
          section={section}
          onReplace={onReplace}
        />
      </div>
    );
  return (
    <InstanceDetails
      context={context}
      library={library}
      section={section}
      entry={source.entry}
      findAssets={findAssets}
    />
  );
}

/** What an instance whose source shows nothing says instead: its state, never its title. */
function UnavailableState({ state }: { state: "restricted" | "unavailable" }) {
  return (
    <StatePanel
      kind="empty"
      size="sm"
      icon={
        state === "restricted" ? (
          <Lock aria-hidden="true" />
        ) : (
          <Unlink aria-hidden="true" />
        )
      }
      title={state === "restricted" ? CONTENT_UNAVAILABLE : SOURCE_UNAVAILABLE}
      description={
        state === "restricted"
          ? SECTION_STUDIO_LABELS.restrictedWhy
          : SECTION_STUDIO_LABELS.unavailableWhy
      }
    />
  );
}

/**
 * What removing an instance does to the links into it: the count comes from the same
 * `sectionRemovalPlan` that `removeSection` runs, so the confirm says what removal does.
 */
export function removalOf(
  context: StudioContext,
  id: string,
): { moved: number; dropped: number; to: string | null } {
  const story = context.model.story;
  if (!story) return { moved: 0, dropped: 0, to: null };
  const plan = sectionRemovalPlan(story, id);
  return {
    moved: plan.led,
    dropped: plan.cut,
    to: plan.onward ? titleOf(context.model, plan.onward) : null,
  };
}

/**
 * The recovery choices for an instance whose source shows nothing (DG-294 "source withdrawn or
 * deleted"): replace its source, remove it, or keep it as unavailable, which writes nothing.
 * Only an editor sees them; each result is announced and undone with the studio's Undo.
 * Remove applies at once (owner rule, rescore 1): the app's message says what reconnected and
 * carries Undo, which brings the source text back byte for byte. Nothing shared is deleted.
 */
function RecoveryChoices({
  context,
  section,
  onReplace,
  onDone,
}: {
  context: StudioContext;
  section: StorySection;
  onReplace?: SectionStudioOptions["onReplace"];
  /** The phone sheet closes on any choice. */
  onDone?(): void;
}) {
  const ids = useId();
  const [kept, setKept] = useState(false);
  if (!context.editable || !section.id || kept) return null;
  const id = section.id;
  const remove = () => {
    const removal = removalOf(context, id);
    const fallback = pageOutlineNeighbour(id);
    const ok = context.apply(
      [{ op: "removeSection", instance: id }],
      SECTION_STUDIO_LABELS.removeConfirm,
    );
    if (!ok) return;
    context.select(null);
    context.announce(SECTION_STUDIO_LABELS.removed);
    // The message's Undo is the studio's own, and only while this removal is still the last
    // change; after another one it undoes nothing and says so (the toolbar's Undo stays).
    const entry = studioState(context.path).undo.at(-1) ?? null;
    const toastId = sectionRemoveToastId(context.path);
    toast(SECTION_STUDIO_LABELS.removedTitle, {
      id: toastId,
      // Leaves on the fast rung, as every change message does (studio-groups.css).
      className: STUDIO_CHANGE_TOAST_CLASS,
      // Bottom centre: clear of the map's zoom controls (bottom right) and the outline.
      position: STUDIO_TOAST_POSITION,
      description: SECTION_STUDIO_LABELS.removedLinks(
        removal.moved,
        removal.dropped,
        removal.to,
      ),
      duration: 8000,
      action:
        context.undo && entry
          ? {
              label: SECTION_STUDIO_LABELS.undo,
              onClick: (event: { preventDefault(): void }) => {
                if (!studioChangeStands(context.path, entry)) {
                  sayUndoGone(event, {
                    path: context.path,
                    id: toastId,
                    sentence: SECTION_STUDIO_LABELS.undoGone,
                    announce: context.announce,
                  });
                  return;
                }
                leaveMessages();
                context.undo?.();
              },
            }
          : undefined,
    });
    onDone?.();
    returnStudioFocus(fallback);
  };
  return (
    <div
      role="group"
      aria-labelledby={`${ids}-recover`}
      className="flex min-w-0 flex-col gap-2"
      data-slot="section-recover"
    >
      <span id={`${ids}-recover`} className="font-medium text-meta">
        {SECTION_STUDIO_LABELS.recover}
      </span>
      <div className="flex flex-wrap gap-2">
        {onReplace ? (
          <Button
            size="sm"
            variant="outline"
            className="max-sm:min-h-11"
            data-slot="section-recover-replace"
            onClick={() => {
              onDone?.();
              onReplace(id, context);
            }}
          >
            {SECTION_STUDIO_LABELS.recoverReplace}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          className="max-sm:min-h-11"
          data-slot="section-recover-remove"
          onClick={remove}
        >
          <Trash2 aria-hidden="true" />
          {SECTION_STUDIO_LABELS.recoverRemove}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="max-sm:min-h-11"
          data-slot="section-recover-keep"
          onClick={() => {
            setKept(true);
            context.announce(SECTION_STUDIO_LABELS.kept);
            onDone?.();
            returnStudioFocus(id);
          }}
        >
          {SECTION_STUDIO_LABELS.recoverKeep}
        </Button>
      </div>
    </div>
  );
}

function InstanceDetails({
  context,
  library,
  section,
  entry,
  findAssets,
}: {
  context: StudioContext;
  library: SectionLibrary;
  section: StorySection;
  entry: ReusableSectionEntry;
  findAssets?: FindAssets;
}) {
  const title = entry.title ?? "";
  const missing = missingInputs(section, entry);
  // DG-613: a scene or a route of another story; never copied (a copy takes an owned section).
  const part = entry.part ?? "section";
  return (
    <div
      className="flex min-w-0 flex-col gap-3"
      data-slot="section-instance"
      data-source-state="available"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-1.5 text-meta text-muted-foreground">
          <TypeGlyph type="section" />
          {part === "scene"
            ? SECTION_STUDIO_LABELS.sharedScene
            : part === "route"
              ? SECTION_STUDIO_LABELS.sharedRoute
              : SECTION_STUDIO_LABELS.sharedSection}
        </span>
        <span
          className="font-medium text-body"
          data-slot="section-source-title"
          role="heading"
          aria-level={3}
          tabIndex={-1}
          data-panel-heading
        >
          {title}
        </span>
        {entry.story ? (
          <span
            className="text-meta text-muted-foreground"
            data-slot="section-source-story"
          >
            {SECTION_STUDIO_LABELS.fromStory(entry.story)}
          </span>
        ) : null}
        {entry.purpose ? (
          <span className="text-meta text-muted-foreground">
            {entry.purpose}
          </span>
        ) : null}
        <div className="flex min-w-0 items-center gap-2">
          {entry.owner ? (
            <span
              className="flex min-w-0 items-center gap-1 text-meta"
              data-slot="section-owner"
            >
              <PersonCardAvatar
                person={entry.owner}
                label={NAV_LABELS.ownerCard(entry.owner.name)}
                detail={SECTION_STUDIO_LABELS.owner}
              />
              <span className="truncate">{entry.owner.name}</span>
            </span>
          ) : null}
          <Button
            asChild
            size="sm"
            variant="ghost"
            className="ml-auto"
            data-slot="section-open-source"
          >
            <a
              href={library.sourceHref(entry.link)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={SECTION_STUDIO_LABELS.openSourceLabel(title)}
            >
              <ExternalLink aria-hidden="true" />
              {SECTION_STUDIO_LABELS.openSource}
            </a>
          </Button>
        </div>
      </div>
      {missing.length ? (
        <p
          role="status"
          className="flex items-start gap-1.5 rounded-sm bg-warning/10 px-2 py-1.5 text-meta"
          data-slot="section-incomplete"
        >
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0 text-warning-text"
          />
          {SECTION_STUDIO_LABELS.incomplete(missing)}
        </p>
      ) : null}
      <InstanceInputs
        context={context}
        section={section}
        entry={entry}
        findAssets={findAssets}
      />
      <InstanceExits context={context} section={section} entry={entry} />
      <InstanceInternals entry={entry} />
      {context.editable && part === "section" ? (
        <MakeCopy
          context={context}
          library={library}
          section={section}
          entry={entry}
        />
      ) : null}
    </div>
  );
}

function InstanceExits({
  context,
  section,
  entry,
}: {
  context: StudioContext;
  section: StorySection;
  entry: ReusableSectionEntry;
}) {
  const ids = useId();
  const { model } = context;
  const exits = entry.exits?.length ? entry.exits : [COMPLETION_EXIT];
  const places = [
    ...(model.story?.scenes ?? []).flatMap((s) => (s.id ? [s.id] : [])),
    ...(model.story?.sections ?? []).flatMap((s) =>
      s.id && s.id !== section.id ? [s.id] : [],
    ),
  ];
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-slot="section-exits">
      <legend className="mb-1 font-medium text-meta">
        {SECTION_STUDIO_LABELS.exits}
      </legend>
      {exits.map((name) => {
        const to = section.exits.find((e) => e.name === name)?.to ?? null;
        return (
          <div
            key={name}
            className="flex min-w-0 flex-col gap-1"
            data-slot="section-exit"
            data-exit={name}
          >
            <Label htmlFor={`${ids}-${name}`} className="font-normal">
              {name === COMPLETION_EXIT
                ? SECTION_STUDIO_LABELS.completion
                : SECTION_STUDIO_LABELS.exit(name)}
            </Label>
            <Select
              value={to ?? NOT_MAPPED}
              disabled={!context.editable}
              onValueChange={(value) => {
                const next = value === NOT_MAPPED ? null : value;
                if (next === to) return;
                context.apply(
                  [
                    {
                      op: "mapSectionExit",
                      instance: section.id!,
                      exit: name,
                      to: next,
                      source: sourceInterfaceOf(entry),
                    },
                  ],
                  SECTION_STUDIO_LABELS.exits,
                );
              }}
            >
              <SelectTrigger
                id={`${ids}-${name}`}
                size="sm"
                className="min-w-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NOT_MAPPED}>
                  {name === COMPLETION_EXIT
                    ? SECTION_STUDIO_LABELS.storyEnds
                    : SECTION_STUDIO_LABELS.notMapped}
                </SelectItem>
                {places.map((id) => (
                  <SelectItem key={id} value={id}>
                    {titleOf(model, id)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );
      })}
    </fieldset>
  );
}

function InstanceInputs({
  context,
  section,
  entry,
  findAssets,
}: {
  context: StudioContext;
  section: StorySection;
  entry: ReusableSectionEntry;
  findAssets?: FindAssets;
}) {
  const inputs = entry.inputs ?? [];
  if (!inputs.length) return null;
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      data-slot="section-inputs"
    >
      <legend className="mb-1 font-medium text-meta">
        {SECTION_STUDIO_LABELS.inputs}
      </legend>
      {inputs.map((input) => (
        <InputField
          key={input.name}
          context={context}
          section={section}
          entry={entry}
          input={input}
          findAssets={findAssets}
        />
      ))}
    </fieldset>
  );
}

function InputField({
  context,
  section,
  entry,
  input,
  findAssets,
}: {
  context: StudioContext;
  section: StorySection;
  entry: ReusableSectionEntry;
  input: SectionInputDeclaration;
  findAssets?: FindAssets;
}) {
  const id = useId();
  const stored = section.inputs?.[input.name];
  const written = typeof stored === "string" ? stored : "";
  const [value, setValue] = useState(written);
  const [bad, setBad] = useState(false);
  const picker = input.type === "asset" && findAssets ? findAssets : null;
  const commit = (typed: string = value) => {
    const next = typed.trim();
    if (next === written) return;
    if (input.type === "asset" && next && !ASSET_REFERENCE.test(next)) {
      setBad(true);
      return;
    }
    setBad(false);
    context.apply(
      [
        {
          op: "setSectionInput",
          instance: section.id!,
          name: input.name,
          value: next || null,
          source: sourceInterfaceOf(entry),
        },
      ],
      SECTION_STUDIO_LABELS.inputs,
    );
  };
  const hint =
    input.type !== "asset"
      ? null
      : picker
        ? // A read-only picker offers no choice, so it gets no hint about choosing.
          context.editable
          ? SECTION_STUDIO_LABELS.assetPickHint
          : null
        : SECTION_STUDIO_LABELS.assetHint;
  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-slot="section-input"
      data-input={input.name}
    >
      <Label htmlFor={id} className="font-normal">
        {inputName(input)}
        {input.required ? (
          <span className="text-muted-foreground">
            {" "}
            ({SECTION_STUDIO_LABELS.required})
          </span>
        ) : null}
      </Label>
      {picker ? (
        <AssetPicker
          id={id}
          value={written}
          findAssets={picker}
          disabled={!context.editable}
          bad={bad}
          describedBy={`${id}-hint`}
          onPick={(next) => {
            setValue(next);
            commit(next);
          }}
        />
      ) : (
        <Input
          id={id}
          value={value}
          disabled={!context.editable}
          aria-invalid={bad || undefined}
          aria-describedby={hint || bad ? `${id}-hint` : undefined}
          placeholder={input.type === "asset" ? "ws/" : undefined}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
        />
      )}
      {hint || bad ? (
        <p
          id={`${id}-hint`}
          className={
            bad
              ? "text-meta text-destructive-text"
              : "text-meta text-muted-foreground"
          }
          data-slot={bad ? "section-input-invalid" : undefined}
        >
          {bad ? SECTION_STUDIO_LABELS.assetInvalid : hint}
        </p>
      ) : null}
    </div>
  );
}

/** How long typing rests before the assets are searched, as in the chooser. */
const ASSET_SEARCH_WAIT_MS = 200;
/** The highlight value of the row that takes the typed text as it is. */
const TYPED_ASSET = "__typed-asset__";

/**
 * An asset input: the Atlas assets the person may read, found as the chooser finds them, picked
 * by title; typing searches them all, not only the ones listed first, and a typed `ws/` reference
 * stays possible as the fallback. A restricted asset is not offered. A list cut before its end
 * says so. Not the library's Combobox: that one only filters the options it was given.
 */
export function AssetPicker({
  id,
  value,
  findAssets,
  disabled,
  bad,
  describedBy,
  onPick,
}: {
  id: string;
  value: string;
  findAssets: FindAssets;
  disabled: boolean;
  bad: boolean;
  describedBy: string;
  onPick(value: string): void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState("");
  const [first, setFirst] = useState<Awaited<ReturnType<FindAssets>>>([]);
  const [answer, setAnswer] = useState<{
    query: string;
    assets: Awaited<ReturnType<FindAssets>>;
  } | null>(null);
  // The typed text whose search failed: it will get no answer.
  const [failed, setFailed] = useState("");
  // Titles met so far: the picked asset keeps its name when a later search does not list it.
  const titles = useRef(new Map<string, string>());
  // Whether the first list has been read, or failed to; and a redraw for each title read by id (a
  // count: two assets may carry the same title).
  const [firstRead, setFirstRead] = useState(false);
  const [, setTitlesRead] = useState(0);
  // The first list is read once per picker: a host that passes a fresh function each render does
  // not refetch, the latest one is used.
  const search = useRef(findAssets);
  search.current = findAssets;
  useEffect(() => {
    const controller = new AbortController();
    search.current("", controller.signal).then(
      (found) => {
        if (controller.signal.aborted) return;
        setFirst(found);
        setFirstRead(true);
      },
      // Unreadable: the typed reference still works.
      () => {
        if (!controller.signal.aborted) setFirstRead(true);
      },
    );
    return () => controller.abort();
  }, []);
  // A picked asset that the first list does not hold (found by searching) is read by its id.
  useEffect(() => {
    const titleOf = search.current.titleOf;
    if (!firstRead || !titleOf) return;
    if (!value.startsWith("ws/") || titles.current.has(value)) return;
    const controller = new AbortController();
    titleOf(value.slice(3), controller.signal).then(
      (title) => {
        if (controller.signal.aborted || title === null) return;
        titles.current.set(value, title);
        setTitlesRead((n) => n + 1);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [value, firstRead]);
  const typed = query.trim();
  useEffect(() => {
    if (!typed) return;
    const controller = new AbortController();
    setFailed("");
    const timer = setTimeout(() => {
      search.current(typed, controller.signal).then(
        (assets) => {
          if (!controller.signal.aborted) setAnswer({ query: typed, assets });
        },
        // Unreadable: what is listed and the typed reference still work.
        () => {
          if (!controller.signal.aborted) setFailed(typed);
        },
      );
    }, ASSET_SEARCH_WAIT_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [typed]);
  // The search's answer for what is typed now, once it is here.
  const answered = typed && answer?.query === typed ? answer.assets : null;
  const options = useMemo(() => {
    const lower = typed.toLocaleLowerCase();
    // Until the search answers, the first list is narrowed by title.
    return (
      answered ??
      first.filter((a) => a.title.toLocaleLowerCase().includes(lower))
    )
      .filter((a) => a.access === "available")
      .map((a) => ({ value: `ws/${a.id}`, label: a.title }));
  }, [typed, answered, first]);
  for (const option of options) titles.current.set(option.value, option.label);
  // Until the search answers, only a reference is taken: Enter must not write a name as one.
  const pending = typed !== "" && !answered && failed !== typed;
  const takesTyped =
    typed !== "" &&
    (!pending || typed.startsWith("ws/")) &&
    !options.some(
      (o) => o.label.trim().toLocaleLowerCase() === typed.toLocaleLowerCase(),
    );
  // The top match is highlighted again whenever the list changes, so Enter takes it.
  const top = options[0]?.value ?? (takesTyped ? TYPED_ASSET : "");
  useEffect(() => setHighlighted(top), [top, typed]);
  // As in the chooser, the answer for what is typed now says whether it was cut.
  const cut = (typed ? answered : first)?.cut === true;
  const close = (next: boolean) => {
    // Opened again, the first row is highlighted again, as in the library's Combobox.
    if (next) setHighlighted(top);
    setOpen(next);
    if (!next) setQuery("");
  };
  const pick = (next: string) => {
    close(false);
    onPick(next);
  };
  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(next) => {
        if (!disabled) close(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={bad || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          data-asset-picker
          data-slot="combobox"
          className="w-full min-w-0 justify-between font-normal"
        >
          <span className="min-w-0 truncate">
            {titles.current.get(value) ??
              (value || SECTION_STUDIO_LABELS.assetPick)}
          </span>
          <ChevronsUpDown
            aria-hidden="true"
            className="ms-2 size-4 shrink-0 opacity-50"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0"
        data-slot="combobox-content"
        aria-label={SECTION_STUDIO_LABELS.assetSearch}
      >
        <Command
          shouldFilter={false}
          value={highlighted}
          onValueChange={setHighlighted}
        >
          <CommandInput
            placeholder={SECTION_STUDIO_LABELS.assetSearch}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {cut || pending ? null : (
              <CommandEmpty>{SECTION_STUDIO_LABELS.assetNone}</CommandEmpty>
            )}
            <CommandGroup>
              {options.map((o) => (
                <CommandItem
                  key={o.value}
                  value={o.value}
                  onSelect={() => pick(o.value === value ? "" : o.value)}
                >
                  <Check
                    aria-hidden="true"
                    className={`me-2 size-4 ${o.value === value ? "opacity-100" : "opacity-0"}`}
                  />
                  {o.label}
                </CommandItem>
              ))}
              {takesTyped ? (
                <CommandItem
                  value={TYPED_ASSET}
                  data-slot="combobox-custom-value"
                  onSelect={() => pick(typed)}
                >
                  <Plus
                    aria-hidden="true"
                    className="me-2 size-4 shrink-0 opacity-50"
                  />
                  {t("ui.combobox.useCustomValue", { value: typed })}
                </CommandItem>
              ) : null}
            </CommandGroup>
          </CommandList>
          <ListCutLine cut={cut} />
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The instance's scenes, read only: they are the source's, edited there. Given `sourceHref` (the
 * phone sheet, which has no Open source above), the way to the source is a button where the
 * sentence would point to one (P10).
 */
function InstanceInternals({
  entry,
  sourceHref,
}: {
  entry: ReusableSectionEntry;
  sourceHref?: string;
}) {
  const nodes = useMemo<TreeNode[]>(
    () =>
      (entry.scenes ?? []).map((scene, index) => ({
        id: scene.id ?? `scene-${index}`,
        label: scene.title ?? "",
        icon: <TypeGlyph type={scene.type} className="text-muted-foreground" />,
      })),
    [entry.scenes],
  );
  if (!nodes.length) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1" data-slot="section-internals">
      <span className="font-medium text-meta">
        {SECTION_STUDIO_LABELS.internals}
      </span>
      <Tree
        aria-label={SECTION_STUDIO_LABELS.internals}
        nodes={nodes}
        selectionMode="none"
      />
      <p className="text-meta text-muted-foreground">
        {SECTION_STUDIO_LABELS.internalsWhy}
        {sourceHref ? null : ` ${SECTION_STUDIO_LABELS.internalsChange}`}
      </p>
      {sourceHref ? (
        <Button
          asChild
          size="sm"
          variant="outline"
          className="self-start"
          data-slot="section-internals-open-source"
        >
          <a
            href={sourceHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={SECTION_STUDIO_LABELS.openSourceLabel(
              entry.title ?? "",
            )}
          >
            <ExternalLink aria-hidden="true" />
            {SECTION_STUDIO_LABELS.openSource}
          </a>
        </Button>
      ) : null}
    </div>
  );
}

/** DG-557: a converted source's refusal carries its own sentence; any other failure the fixed one. */
export function copyRefusal(error: unknown): string {
  return error instanceof Error && error.name === "ConvertedSourceError"
    ? error.message
    : SECTION_STUDIO_LABELS.copyFailed;
}

function MakeCopy({
  context,
  library,
  section,
  entry,
}: {
  context: StudioContext;
  library: SectionLibrary;
  section: StorySection;
  entry: ReusableSectionEntry;
}) {
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = entry.title ?? "";
  const confirm = async () => {
    setBusy(true);
    try {
      const source = await library.readSource(entry.link);
      const fresh = copyIdsOf(context.text, source.text, section);
      if (!fresh) throw new Error("no section");
      const mapsDone = section.exits.some(
        (e) => e.name === COMPLETION_EXIT && e.to,
      );
      const ok = context.apply(
        [
          {
            op: "makeSectionCopy",
            instance: section.id!,
            confirm: true,
            source: { text: source.text, title: source.title ?? title },
            ids: fresh.ids,
            ...(mapsDone ? { completionId: fresh.completionId } : {}),
          },
        ],
        SECTION_STUDIO_LABELS.copyConfirm,
      );
      if (ok) context.announce(SECTION_STUDIO_LABELS.copied(title));
    } catch (error) {
      studioRefusedToast(context, copyRefusal(error));
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };
  return (
    <>
      <Separator />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <Button
          size="sm"
          variant="outline"
          data-slot="section-copy"
          aria-describedby={`${noteId}-note`}
          onClick={() => setOpen(true)}
        >
          {SECTION_STUDIO_LABELS.copy}
        </Button>
        <p
          id={`${noteId}-note`}
          className="text-meta text-muted-foreground"
          data-slot="section-copy-note"
        >
          {SECTION_STUDIO_LABELS.copyNote}
        </p>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={SECTION_STUDIO_LABELS.copyTitle(title)}
        description={SECTION_STUDIO_LABELS.copyWhy(title)}
        confirmLabel={SECTION_STUDIO_LABELS.copyConfirm}
        loading={busy}
        onConfirm={() => void confirm()}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// The card's inputs state

function CardInputs({
  section,
  context,
  library,
  phone,
  findAssets,
  onReplace,
}: {
  section: StorySection;
  context: StudioContext;
  library: SectionLibrary;
  phone: boolean;
  findAssets?: FindAssets;
  onReplace?: SectionStudioOptions["onReplace"];
}) {
  const [sheet, setSheet] = useState(false);
  if (section.kind !== "linked" || !section.link) return null;
  const source = library.sourceOf(section.link);
  // A phone has no side panel: an editor reaches the recovery choices from the card.
  if (source.state !== "available")
    return phone && context.editable ? (
      <>
        <Button
          size="sm"
          variant="ghost"
          className="nodrag h-auto min-w-0 px-1 py-0 text-caption max-sm:-my-5 max-sm:min-h-14"
          data-slot="section-card-recover"
          onClick={() => setSheet(true)}
        >
          {SECTION_STUDIO_LABELS.recoverOpen}
        </Button>
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent
            side="bottom"
            data-slot="section-recover-sheet"
            data-source-state={source.state}
            className="flex max-h-[85dvh] flex-col gap-4 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <SheetHeader className="p-0 pr-8">
              <SheetTitle>
                {source.state === "restricted"
                  ? CONTENT_UNAVAILABLE
                  : SOURCE_UNAVAILABLE}
              </SheetTitle>
              <SheetDescription>
                {source.state === "restricted"
                  ? SECTION_STUDIO_LABELS.restrictedWhy
                  : SECTION_STUDIO_LABELS.unavailableWhy}
              </SheetDescription>
            </SheetHeader>
            <RecoveryChoices
              context={context}
              section={section}
              onReplace={onReplace}
              onDone={() => setSheet(false)}
            />
          </SheetContent>
        </Sheet>
      </>
    ) : null;
  if (!source.entry.inputs?.length) return null;
  const missing = missingInputs(section, source.entry);
  const title = source.entry.title ?? "";
  const open = () => {
    if (phone) {
      setSheet(true);
      return;
    }
    context.select(section.id);
    studioActions.setPanel(context.path, "scene");
  };
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="nodrag h-auto min-w-0 px-1 py-0 text-caption max-sm:-my-5 max-sm:min-h-14"
        data-slot="section-card-inputs"
        data-incomplete={missing.length ? true : undefined}
        aria-label={SECTION_STUDIO_LABELS.openInputs(title)}
        onClick={open}
      >
        {missing.length ? (
          <>
            <TriangleAlert aria-hidden="true" className="text-warning-text" />
            <span className="truncate">
              {SECTION_STUDIO_LABELS.incompleteShort(missing)}
            </span>
          </>
        ) : (
          SECTION_STUDIO_LABELS.inputsSet
        )}
      </Button>
      {phone ? (
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent
            side="bottom"
            data-slot="section-inputs-sheet"
            // The sheet takes focus itself, not its first field: a phone keyboard would cover it
            // the moment it opens.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.target as HTMLElement).focus();
            }}
            className="flex max-h-[85dvh] flex-col gap-4 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <SheetHeader className="p-0 pr-8">
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>
                {SECTION_STUDIO_LABELS.inputsSheet}
              </SheetDescription>
            </SheetHeader>
            <InstanceInputs
              context={context}
              section={section}
              entry={source.entry}
              findAssets={findAssets}
            />
            <InstanceInternals
              entry={source.entry}
              sourceHref={library.sourceHref(source.entry.link)}
            />
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Make shared section

function MakeSection({ context }: { context: StudioContext }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        data-slot="section-make"
        onClick={() => setOpen(true)}
      >
        {SECTION_STUDIO_LABELS.make}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open ? (
          <MakeSectionDialog
            context={context}
            initial={context.selection ? [context.selection] : []}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </Dialog>
    </>
  );
}

type Decision = "leave" | "include" | "exit";
interface DraftInput {
  key: number;
  name: string;
  label: string;
  type: "text" | "asset";
  required: boolean;
}

export function MakeSectionDialog({
  context,
  initial,
  onClose,
}: {
  context: StudioContext;
  initial: readonly string[];
  onClose(): void;
}) {
  const ids = useId();
  const { model } = context;
  const story = model.story;
  const scenes = useMemo(() => {
    const stops = model.route?.stops ?? [];
    const all = (story?.scenes ?? []).flatMap((s) => (s.id ? [s.id] : []));
    return [
      ...stops.filter((id) => all.includes(id)),
      ...all.filter((id) => !stops.includes(id)),
    ];
  }, [story, model.route]);
  const [selected, setSelected] = useState<string[]>(
    initial.filter((id) => scenes.includes(id)),
  );
  const [title, setTitle] = useState(
    initial[0] ? titleOf(model, initial[0]) : "",
  );
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [purpose, setPurpose] = useState("");
  const [audience, setAudience] = useState("");
  const [estimate, setEstimate] = useState("");
  const [inputs, setInputs] = useState<DraftInput[]>([]);
  // The refusal's reason, shown in the footer: the dialog's own line, no message (critic r4).
  const [refused, setRefused] = useState<string | null>(null);

  const boundary = useMemo(
    () => sectionBoundaryOf(model, selected),
    [model, selected],
  );
  const island = islandSentence(model, boundary.islands);
  const nodes = useMemo<TreeNode[]>(
    () =>
      scenes.map((id) => {
        const scene = story?.scenes.find((s) => s.id === id);
        return {
          id,
          label: titleOf(model, id),
          icon: (
            <TypeGlyph
              type={scene?.type ?? "slide"}
              className="text-muted-foreground"
            />
          ),
        };
      }),
    [scenes, story, model],
  );
  const out = boundary.links.filter((l) => l.direction === "out");
  const into = boundary.links.filter(
    (l) => l.direction === "in" && l.inside !== boundary.entry,
  );
  const decisionOf = (link: BoundaryLink): Decision =>
    decisions[link.connection] ?? "leave";
  const exitOf = (link: BoundaryLink): string =>
    names[link.connection] ??
    exitNameFor(
      { label: link.label ?? titleOf(model, link.outside) },
      new Set([COMPLETION_EXIT]),
    );
  const exitProblem = (link: BoundaryLink): string | null => {
    const name = exitOf(link);
    if (name === COMPLETION_EXIT) return SECTION_STUDIO_LABELS.exitDone;
    return isExitName(name) ? null : SECTION_STUDIO_LABELS.exitNameBad;
  };
  const minutes = estimate.trim() ? Number(estimate.trim()) : undefined;
  const estimateBad =
    minutes !== undefined && !(Number.isFinite(minutes) && minutes > 0);
  const inputBad = (input: DraftInput) => !isExitName(input.name);
  const ready =
    Boolean(title.trim()) &&
    boundary.members.length > 0 &&
    !island &&
    !estimateBad &&
    out.every((l) => decisionOf(l) !== "exit" || !exitProblem(l)) &&
    inputs.every((i) => !inputBad(i));

  const make = () => {
    if (!ready) return;
    const exits: string[] = [COMPLETION_EXIT];
    const crossing: Record<string, "leave" | "include" | { exit: string }> = {};
    for (const link of boundary.links) {
      const decision = decisionOf(link);
      if (decision === "exit" && link.direction === "out") {
        const name = exitOf(link);
        if (!exits.includes(name)) exits.push(name);
        crossing[link.connection] = { exit: name };
      } else
        crossing[link.connection] =
          decision === "include" ? "include" : "leave";
    }
    const id = freshId(context.text, "se-");
    const ok = context.apply(
      [
        {
          op: "createReusableSection",
          id,
          title: title.trim(),
          members: boundary.members,
          ...(boundary.details.length ? { details: boundary.details } : {}),
          exits,
          crossing: crossingOf(boundary.links, crossing),
          ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
          ...(inputs.length
            ? {
                inputs: inputs.map((i) => ({
                  name: i.name,
                  type: i.type,
                  ...(i.label.trim() ? { label: i.label.trim() } : {}),
                  ...(i.required ? { required: true } : {}),
                })),
              }
            : {}),
          ...(minutes !== undefined ? { estimate: minutes } : {}),
          ...(audience.trim() ? { audience: audience.trim() } : {}),
        },
      ],
      SECTION_STUDIO_LABELS.makeTitle,
      setRefused,
    );
    if (!ok) return;
    context.select(id);
    context.announce(SECTION_STUDIO_LABELS.made(title.trim()));
    onClose();
  };

  const linkRow = (link: BoundaryLink, choices: readonly Decision[]) => {
    const decision = decisionOf(link);
    const from = link.direction === "out" ? link.inside : link.outside;
    const to = link.direction === "out" ? link.outside : link.inside;
    const labelId = `${ids}-${link.connection}`;
    const problem = decision === "exit" ? exitProblem(link) : null;
    return (
      <li
        key={link.connection}
        className="flex min-w-0 flex-col gap-1.5"
        data-slot="section-boundary-link"
        data-connection={link.connection}
      >
        <span id={labelId} className="text-meta">
          {SECTION_STUDIO_LABELS.link(
            titleOf(model, from),
            titleOf(model, to),
            link.label,
          )}
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-labelledby={labelId}
          value={decision}
          onValueChange={(value) => {
            if (!value) return;
            setDecisions((d) => ({
              ...d,
              [link.connection]: value as Decision,
            }));
            setRefused(null);
          }}
          className="flex flex-wrap justify-start"
        >
          {choices.map((choice) => (
            <ToggleGroupItem key={choice} value={choice} data-decision={choice}>
              {choice === "leave"
                ? SECTION_STUDIO_LABELS.leave
                : choice === "exit"
                  ? SECTION_STUDIO_LABELS.asExit
                  : SECTION_STUDIO_LABELS.include}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {decision === "exit" ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${labelId}-name`} className="font-normal">
              {SECTION_STUDIO_LABELS.exitName}
            </Label>
            <Input
              id={`${labelId}-name`}
              value={exitOf(link)}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${labelId}-bad` : undefined}
              onChange={(e) =>
                setNames((n) => ({ ...n, [link.connection]: e.target.value }))
              }
              data-slot="section-exit-name"
            />
            {problem ? (
              <p
                id={`${labelId}-bad`}
                className="text-meta text-destructive-text"
              >
                {problem}
              </p>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <DialogShell
      size="lg"
      className={TWO_PANE_HEIGHT_CLASS}
      bodyClassName="flex flex-col gap-4"
      title={SECTION_STUDIO_LABELS.makeTitle}
      description={SECTION_STUDIO_LABELS.makeDescription}
      data-slot="section-make-dialog"
      onSubmit={(event) => {
        event.preventDefault();
        make();
      }}
      primary={{
        label: SECTION_STUDIO_LABELS.makeConfirm,
        onClick: make,
        disabled: !ready,
        slot: "section-make-confirm",
      }}
      footerStart={
        refused ? (
          // Not an alert: the studio's live region already speaks the reason (critic r4).
          <span
            className="text-meta text-destructive-text"
            data-slot="section-make-refused"
          >
            {SECTION_STUDIO_LABELS.notMade(refused)}
          </span>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}-title`}>{SECTION_STUDIO_LABELS.makeName}</Label>
        <Input
          id={`${ids}-title`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          data-slot="section-make-title"
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span id={`${ids}-scenes`} className="font-medium text-meta">
          {SECTION_STUDIO_LABELS.makeScenes}
        </span>
        <div className="max-h-56 overflow-auto rounded-md border border-border p-1">
          <Tree
            aria-labelledby={`${ids}-scenes`}
            data-slot="section-make-scenes"
            nodes={nodes}
            selectionMode="multiple"
            checkboxes
            selectedIds={selected}
            onSelectionChange={(next) => {
              setSelected(next);
              setRefused(null);
            }}
          />
        </div>
      </div>
      <div
        aria-live="polite"
        className="flex flex-col gap-1 text-meta"
        data-slot="section-boundary"
      >
        {island ? (
          <p
            role="alert"
            className="flex items-start gap-1.5 rounded-sm bg-destructive/10 px-2 py-1.5"
            data-slot="section-island"
          >
            <TriangleAlert
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-destructive"
            />
            {island}
          </p>
        ) : boundary.entry ? (
          <p className="text-muted-foreground" data-slot="section-entry">
            {SECTION_STUDIO_LABELS.starts(titleOf(model, boundary.entry))}{" "}
            {SECTION_STUDIO_LABELS.continues(boundary.members.length)}
            {boundary.details.length
              ? ` ${SECTION_STUDIO_LABELS.details(boundary.details.length)}`
              : ""}
          </p>
        ) : (
          <p className="text-muted-foreground">
            {SECTION_STUDIO_LABELS.pickScenes}
          </p>
        )}
      </div>
      {!island && out.length ? (
        <section className="flex flex-col gap-2" aria-labelledby={`${ids}-out`}>
          <h3 id={`${ids}-out`} className="font-medium text-meta">
            {SECTION_STUDIO_LABELS.linksOut}
          </h3>
          <ul className="flex flex-col gap-3" data-slot="section-links-out">
            {out.map((link) => linkRow(link, ["leave", "exit", "include"]))}
          </ul>
        </section>
      ) : null}
      {!island && into.length ? (
        <section className="flex flex-col gap-2" aria-labelledby={`${ids}-in`}>
          <h3 id={`${ids}-in`} className="font-medium text-meta">
            {SECTION_STUDIO_LABELS.linksIn}
          </h3>
          <ul className="flex flex-col gap-3" data-slot="section-links-in">
            {into.map((link) => linkRow(link, ["leave", "include"]))}
          </ul>
        </section>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          id={`${ids}-purpose`}
          label={SECTION_STUDIO_LABELS.purpose}
          value={purpose}
          onChange={setPurpose}
        />
        <TextField
          id={`${ids}-audience`}
          label={SECTION_STUDIO_LABELS.audience}
          value={audience}
          onChange={setAudience}
        />
        <TextField
          id={`${ids}-estimate`}
          label={SECTION_STUDIO_LABELS.estimate}
          value={estimate}
          onChange={setEstimate}
          inputMode="decimal"
          problem={estimateBad ? SECTION_STUDIO_LABELS.estimateBad : null}
        />
      </div>
      <InputSchema inputs={inputs} onChange={setInputs} bad={inputBad} />
    </DialogShell>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  inputMode,
  problem = null,
}: {
  id: string;
  label: string;
  value: string;
  onChange(value: string): void;
  inputMode?: "decimal";
  problem?: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        inputMode={inputMode}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-bad` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {problem ? (
        <p id={`${id}-bad`} className="text-meta text-destructive-text">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function InputSchema({
  inputs,
  onChange,
  bad,
}: {
  inputs: readonly DraftInput[];
  onChange(next: DraftInput[]): void;
  bad(input: DraftInput): boolean;
}) {
  const ids = useId();
  const change = (key: number, patch: Partial<DraftInput>) =>
    onChange(inputs.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  return (
    <section
      className="flex flex-col gap-2"
      aria-labelledby={`${ids}-inputs`}
      data-slot="section-make-inputs"
    >
      <h3 id={`${ids}-inputs`} className="font-medium text-meta">
        {SECTION_STUDIO_LABELS.declared}
      </h3>
      {inputs.length ? (
        <ul className="flex flex-col gap-3">
          {inputs.map((input) => {
            const row = `${ids}-${input.key}`;
            return (
              <li
                key={input.key}
                className="grid min-w-0 gap-2 rounded-md border border-border p-2 sm:grid-cols-2"
                data-slot="section-make-input"
              >
                <TextField
                  id={`${row}-name`}
                  label={SECTION_STUDIO_LABELS.inputKey}
                  value={input.name}
                  onChange={(name) => change(input.key, { name })}
                  problem={
                    bad(input) ? SECTION_STUDIO_LABELS.inputKeyBad : null
                  }
                />
                <TextField
                  id={`${row}-label`}
                  label={SECTION_STUDIO_LABELS.inputLabel}
                  value={input.label}
                  onChange={(label) => change(input.key, { label })}
                />
                <div className="flex min-w-0 flex-col gap-1.5">
                  <span id={`${row}-type`} className="font-medium text-meta">
                    {SECTION_STUDIO_LABELS.inputType}
                  </span>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    aria-labelledby={`${row}-type`}
                    value={input.type}
                    onValueChange={(value) =>
                      value &&
                      change(input.key, { type: value as DraftInput["type"] })
                    }
                    className="flex flex-wrap justify-start"
                  >
                    <ToggleGroupItem value="text">
                      {SECTION_STUDIO_LABELS.text}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="asset">
                      {SECTION_STUDIO_LABELS.asset}
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
                <div className="flex items-end justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Switch
                      id={`${row}-required`}
                      checked={input.required}
                      onCheckedChange={(required) =>
                        change(input.key, { required })
                      }
                    />
                    <Label htmlFor={`${row}-required`} className="font-normal">
                      {SECTION_STUDIO_LABELS.required}
                    </Label>
                  </div>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={SECTION_STUDIO_LABELS.removeInput(input.name)}
                    onClick={() =>
                      onChange(inputs.filter((i) => i.key !== input.key))
                    }
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        data-slot="section-add-input"
        onClick={() =>
          onChange([
            ...inputs,
            {
              key: Math.max(0, ...inputs.map((i) => i.key)) + 1,
              name: "",
              label: "",
              type: "text",
              required: false,
            },
          ])
        }
      >
        <Plus aria-hidden="true" />
        {SECTION_STUDIO_LABELS.addInput}
      </Button>
    </section>
  );
}
