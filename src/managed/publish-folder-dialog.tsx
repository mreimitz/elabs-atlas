/**
 * DG-181 "Publish folder to Public…", as steps (owner request 2026-11-06, mock approved the
 * same day): Where (a searchable tree of the Public folders it may go into: Assets, Templates,
 * Examples and their subfolders), Who can see it (everyone, or only chosen people: a hidden
 * Public folder) and Review and send. A folder published before skips Where (its copy stays
 * where it is) and shows its audience read-only; a product's or a project's folder goes to
 * Public/Products or Public/Projects, visible to everyone, so it has the Review step alone.
 *
 * Atlas checks what gets published (`previewFolderPublication`) as soon as the destination is
 * known and again after each change; there is no Check button. The Review step lists the
 * problems by name with a way to fix each, and Send stays disabled while any remains. The
 * server decides again on submit; a refusal there re-runs the check so the dialog shows why.
 *
 * DG-341: a big folder publishes in batches. When Publish now answers `publishing`, the dialog
 * keeps the batches going (`FolderBatchProgress`) and ends in the same success as before.
 * Closing it mid-run loses nothing; opening it again on the folder shows the running
 * publication with Continue publishing, and a failed batch with Try again or Stop here.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CircleAlert,
  CircleCheck,
  CircleMinus,
  File,
  FileText,
  Folder,
  Globe,
  RefreshCw,
  Users,
  X,
} from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
  Textarea,
  Tree,
  cn,
  toast,
  type TreeNode,
} from "@elabs-ai/components-ui";
import { toHash } from "../routes/use-hash";
import { DialogShell } from "../shell/dialog-shell";
import { TWO_PANE_HEIGHT_CLASS } from "../shell/dialog-sizes";
import {
  explainedConflict,
  isManagedApiError,
  managedErrorMessage,
} from "./client";
import { childFolders, type PublicArea } from "./areas";
import {
  blockerFix,
  blockerTarget,
  blockerText,
  earlierCandidates,
  FOLDER_BATCH_LABELS,
  confirmVariant,
  heldByUnfinished,
  FOLDER_PUBLISH_LABELS as L,
  fileProblem,
  fixInFile,
  reviewPlan,
  reviewShows,
  reviewTree,
  runningPublication,
  findRunningPublication,
  folderBatchState,
  submitAction,
  unfinishedStories,
  type FolderPublication,
  type ReviewTreeNode,
  type FolderPublicationAccess,
  type FolderPublicationPreview,
  type FolderPublicationSummary,
} from "./folder-publications";
import {
  PLAIN_TEXT,
  type FolderSlot,
  type ManagedFolder,
  type PrincipalDisplay,
} from "./guards";
import {
  destinationOptions,
  type DestinationOption,
} from "./move-destinations";
import {
  FolderBatchProgress,
  useFolderBatches,
} from "./folder-publish-progress";
import { PersonButton } from "./person-card";
import { PROPOSAL_LABELS, UnfinishedSubmitWarning } from "./proposals";
import {
  KindIcon,
  PublicFolderChooser,
  PublishSide,
  PublishStepper,
  PUBLISH_STEPS_LABELS as S,
  StepHeading,
  STEPS_FULL_BODY,
  STEPS_MAIN_PANE,
  STEPS_SPLIT_BODY,
  type CoOwner,
  type PublishStepId,
} from "./publish-steps";
import { formatWhen, useManagedSession } from "./session";
import { colleagueOptions, useColleagueSearch } from "./share-dialog";
import { PeoplePicker } from "./people-picker";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "./store";
import { OVER_THE_DIALOG, reviewsActions } from "../reviews/reviews-store";

/** Sections only a product's or a project's own folder goes to (owner request 2026-11-06). */
const KIND_SECTIONS: ReadonlySet<FolderSlot | undefined> = new Set([
  "public-products",
  "public-projects",
]);

/**
 * The Public folders a folder may be published into, as far as they are loaded: the Public
 * area's top folders and everything below them, except Public/Catalog (the server refuses it).
 * DG-298: a project folder goes only under Public/Projects and a product folder only under
 * Public/Products, where the server places them. Any other folder goes into the other sections
 * (Assets, Templates, Examples): what a folder is decides Products and Projects, not a choice
 * in the dialog (owner request 2026-11-06).
 */
export function folderPublishDestinations(
  area: PublicArea | null,
  folders: readonly ManagedFolder[],
  source?: Pick<ManagedFolder, "profile"> | null,
): DestinationOption[] {
  if (area?.status !== "ready") return [];
  const only = onlySlot(source);
  const tops = childFolders(folders, area.root.id).filter((folder) =>
    only ? folder.slot === only : !KIND_SECTIONS.has(folder.slot),
  );
  return destinationOptions(folders, tops, new Set());
}

/** The one Public section a project or product folder goes to; `null` for any other folder. */
function onlySlot(
  source?: Pick<ManagedFolder, "profile"> | null,
): FolderSlot | null {
  const profile = source?.profile?.kind;
  return profile === "project"
    ? "public-projects"
    : profile === "product"
      ? "public-products"
      : null;
}

/** The server's limit on chosen people (migration 075). */
const MAX_PEOPLE = 50;

/**
 * One chosen colleague, by directory object ID, as the people search finds
 * them: the server makes an Atlas record for someone who never signed in.
 */
interface Person {
  objectId: string;
  subjectId: string | null;
  displayName: string;
}

/** The names from Public's root down to `id`, as far as the folders are loaded. */
function folderPath(
  folders: readonly ManagedFolder[],
  rootName: string | null,
  id: string | null,
): string[] {
  if (!id) return [];
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  let reachedRoot = false;
  for (
    let folder = byId.get(id), guard = 0;
    folder && guard < 64;
    folder = folder.parentId ? byId.get(folder.parentId) : undefined, guard++
  ) {
    names.unshift(folder.name);
    if (folder.slot === "public-root") reachedRoot = true;
  }
  return rootName && !reachedRoot && names.length > 0
    ? [rootName, ...names]
    : names;
}

type Phase =
  /** Reading whether this folder was published before. */
  "starting" | "ready" | "sending";

type Check =
  | { kind: "idle" }
  | { kind: "checking"; last: FolderPublicationPreview | null }
  | { kind: "done"; preview: FolderPublicationPreview }
  | { kind: "failed"; message: string };

export function PublishFolderDialog({
  folder,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
}: {
  folder: ManagedFolder | null;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
  /** Where focus goes on close; the dialog is opened from a menu item, which is gone by then. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const folders = useKnownFolders();
  const area = useManagedNav((s) => s.public.area);
  const areaStatus = useManagedNav((s) => s.public.status);
  const session = useManagedSession();
  const [destination, setDestination] = useState("");
  /** The earlier publication: publishing again names no destination and keeps its audience. */
  const [earlier, setEarlier] = useState<FolderPublicationSummary | null>(null);
  const [phase, setPhase] = useState<Phase>("starting");
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  const [access, setAccess] = useState<FolderPublicationAccess>("everyone");
  const [people, setPeople] = useState<Person[]>([]);
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const inFlight = useRef(false);
  /** The latest check: an answer to an older one is dropped. */
  const checks = useRef(0);
  /** DG-341: the publication whose batches the dialog shows instead of its steps. */
  const [batching, setBatching] = useState(false);
  /** Bumped to start over after a stop ("Publish the rest…"). */
  const [restart, setRestart] = useState(0);

  /** The success the dialog always had: a toast, the Public tree reloaded, the review opened. */
  const finished = (value: FolderPublication) => {
    const direct = value.status === "approved";
    toast.success(direct ? L.published : L.requested, OVER_THE_DIALOG);
    onDone?.();
    onOpenChange(false);
    if (direct) void managedNavActions.refreshAll();
    // DG-215: the request opens in the Reviews modal, over the page.
    reviewsActions.open({ selection: { kind: "folder", id: value.id } });
  };
  const batches = useFolderBatches((last) => {
    if (last.value.status === "approved") finished(last.value);
  });
  const { pause, adopt } = batches;
  // Closing stops asking for more batches once the call in flight answers; nothing is lost.
  useEffect(() => {
    if (!folder) void pause();
  }, [folder, pause]);

  useEffect(() => {
    if (!folder) return;
    const controller = new AbortController();
    setDestination("");
    setEarlier(null);
    setAccess("everyone");
    setPeople([]);
    setSummary("");
    setError(null);
    setStep(0);
    setCheck({ kind: "idle" });
    setBatching(false);
    inFlight.current = false;
    setPhase("starting");
    // As in Move to… and Publish to Public…: the area may never have loaded, and subfolders
    // deeper than the area list come from the folder index.
    if (managedNavStore.get().public.status === "idle")
      void managedNavActions.loadPublic();
    void managedNavActions.loadIndex();
    const client = managedClient();
    client
      .listFolderPublications("requester", controller.signal)
      .then(async (own) => {
        // DG-341: a publication of this folder still publishing is shown, to continue it.
        const running = runningPublication(own, folder.id);
        if (running) {
          const tagged = await client.getFolderPublication(
            running.id,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setDestination(running.destinationFolderId);
          adopt(tagged);
          setBatching(true);
          setPhase("ready");
          return;
        }
        // Publishing again goes where the last one put the folder; a stopped one counts once
        // its first folder went, as the server decides.
        for (const entry of earlierCandidates(own, folder.id)) {
          if (entry.status === "stopped") {
            const { value } = await client.getFolderPublication(
              entry.id,
              controller.signal,
            );
            if (value.progress.foldersDone === 0) continue;
          }
          if (controller.signal.aborted) return;
          setEarlier(entry);
          setDestination(entry.destinationFolderId);
          break;
        }
        if (!controller.signal.aborted) setPhase("ready");
      })
      .catch(() => {
        // Without the list the person chooses; the server refuses a different destination.
        if (!controller.signal.aborted) setPhase("ready");
      });
    return () => controller.abort();
  }, [folder, restart, adopt]);

  const republish = earlier !== null;
  const only = onlySlot(folder);
  const steps: PublishStepId[] = republish
    ? ["who", "review"]
    : only
      ? ["review"]
      : ["where", "who", "review"];
  const stepsKey = steps.join(",");
  const current = steps[Math.min(step, steps.length - 1)]!;
  // Learning that the folder was published before changes the steps: start at the first.
  useEffect(() => setStep(0), [stepsKey]);

  const options = useMemo(
    () => folderPublishDestinations(area, folders, folder),
    [area, folders, folder],
  );
  const rootName = area?.status === "ready" ? area.root.name : null;

  // A product's or a project's folder goes to its own section; nothing to choose.
  useEffect(() => {
    if (phase !== "ready" || republish || !only || destination) return;
    const top = options.find(
      (option) => option.depth === 0 && option.folder.slot === only,
    );
    if (top) setDestination(top.folder.id);
  }, [phase, republish, only, destination, options]);

  const destinationFolder = useMemo(
    () => folders.find((f) => f.id === destination) ?? null,
    [folders, destination],
  );
  const destinationPath = useMemo(
    () => folderPath(folders, rootName, destination || null),
    [folders, rootName, destination],
  );
  /** The owner of the Public folder it goes into becomes a co-owner (a section has none). */
  const coOwner: CoOwner | null =
    destinationFolder &&
    !destinationFolder.slot &&
    destinationFolder.owner &&
    destinationFolder.owner.id !== session?.subject.id
      ? {
          subjectId: destinationFolder.owner.id,
          name: destinationFolder.owner.displayName,
          folder: destinationFolder.name,
        }
      : null;

  const lastPreview =
    check.kind === "done"
      ? check.preview
      : check.kind === "checking"
        ? check.last
        : null;
  /** Everyone, without a choice: products, projects, and sections the server says so for. */
  const lockedEveryone =
    !republish && (only !== null || lastPreview?.accessChoice === false);
  const effectiveAccess: FolderPublicationAccess = republish
    ? (lastPreview?.access ?? "everyone")
    : lockedEveryone
      ? "everyone"
      : access;

  const runCheck = useCallback(
    async (
      source: ManagedFolder,
      to: string,
      again: boolean,
      audience: FolderPublicationAccess,
    ) => {
      const mine = ++checks.current;
      setCheck((was) => ({
        kind: "checking",
        last:
          was.kind === "done"
            ? was.preview
            : was.kind === "checking"
              ? was.last
              : null,
      }));
      try {
        const preview = await managedClient().previewFolderPublication(
          source.id,
          again
            ? {}
            : {
                destinationFolderId: to,
                ...(audience === "people" ? { access: "people" } : {}),
              },
        );
        if (mine === checks.current) setCheck({ kind: "done", preview });
      } catch (caught) {
        if (mine === checks.current)
          setCheck({ kind: "failed", message: managedErrorMessage(caught) });
      }
    },
    [],
  );

  // The check runs on its own: when the destination is known, and after each change of where
  // the copy goes or who sees it. The chosen people do not change what is published.
  const checkAudience = republish ? "everyone" : effectiveAccess;
  useEffect(() => {
    if (!folder || phase !== "ready" || !destination) return;
    void runCheck(folder, destination, republish, checkAudience);
  }, [folder, phase, destination, republish, checkAudience, runCheck]);

  const preview = check.kind === "done" ? check.preview : null;
  const action = preview ? submitAction(preview, phase === "sending") : null;
  const needsPeople =
    !republish && effectiveAccess === "people" && people.length === 0;
  const plan = lastPreview ? reviewPlan(lastPreview) : null;

  const choose = (value: string) => {
    if (value === destination) return;
    setDestination(value);
    setError(null);
  };
  const go = (to: PublishStepId) => {
    const index = steps.indexOf(to);
    if (index >= 0) {
      setStep(index);
      setError(null);
    }
  };
  const retry = () => {
    if (folder && destination)
      void runCheck(folder, destination, republish, checkAudience);
  };
  /** The preview's `publishing` blocker: show the running publication, to continue it. */
  const resume = async () => {
    if (!folder) return;
    try {
      const found = await findRunningPublication(managedClient(), folder.id);
      if (!found) return setError(FOLDER_BATCH_LABELS.runningMissing);
      adopt(found);
      setBatching(true);
      setError(null);
    } catch (caught) {
      setError(managedErrorMessage(caught));
    }
  };

  const send = async () => {
    if (!folder || !preview || !action?.enabled || inFlight.current) return;
    if (needsPeople) return setError(L.noneChosen);
    const text = summary.trim();
    if (!PLAIN_TEXT.test(text)) return setError(PROPOSAL_LABELS.invalidText);
    if ([...text].length > 4000) return setError(PROPOSAL_LABELS.tooLong);
    inFlight.current = true;
    setPhase("sending");
    setError(null);
    try {
      const { value, etag } = await managedClient().createFolderPublication({
        sourceFolderId: folder.id,
        ...(republish
          ? {}
          : {
              destinationFolderId: preview.destinationFolderId,
              ...(effectiveAccess === "people"
                ? {
                    access: "people" as const,
                    readers: people.map((person) => person.objectId),
                  }
                : {}),
            }),
        ...(text ? { summary: text } : {}),
        ...(action.leaveOut ? { leaveOut: true } : {}),
      });
      if (value.status === "publishing") {
        // DG-341: the first batch went; the rest follow, batch by batch.
        setPhase("ready");
        setBatching(true);
        adopt({ value, etag }, true);
        return;
      }
      finished(value);
    } catch (caught) {
      setPhase("ready");
      const explained = explainedConflict(caught);
      if (
        !explained &&
        isManagedApiError(caught) &&
        caught.code === "conflict"
      ) {
        // Something changed since the check: check again, so the problems show by name.
        await runCheck(folder, destination, republish, checkAudience);
        setError(L.changed);
      } else setError(explained ?? managedErrorMessage(caught));
    } finally {
      inFlight.current = false;
    }
  };

  const starting = phase === "starting";
  const sending = phase === "sending";
  const checking = check.kind === "checking";
  const subject = session?.subject ?? null;
  const last = step >= steps.length - 1;

  const title = !folder
    ? ""
    : republish
      ? L.titleAgain
      : only === "public-products"
        ? L.titleProduct
        : only === "public-projects"
          ? L.titleProject
          : L.titleFolder;
  const shows = plan ? reviewShows(plan) : null;
  const documents = lastPreview?.items.length ?? 0;
  const changedSince = lastPreview
    ? lastPreview.items.filter((item) => item.action !== "unchanged").length
    : 0;
  const meta = !(lastPreview && shows?.contents)
    ? null
    : earlier
      ? L.publishedOn(
          formatWhen(earlier.decisionAt ?? earlier.createdAt),
          changedSince,
        )
      : only === "public-products"
        ? L.productContents(documents)
        : L.contents(documents, lastPreview.folders.length);
  const whoText =
    effectiveAccess === "people"
      ? L.peopleShort(
          republish ? (lastPreview?.people.length ?? 0) : people.length,
        )
      : L.everyone;

  const nextBlocked =
    current === "where"
      ? !destination || starting
      : current === "who"
        ? needsPeople || starting || !lastPreview
        : false;
  const hint =
    current === "where"
      ? destinationFolder
        ? S.footerGoesTo(destinationFolder.name)
        : S.footerChoose
      : current === "who"
        ? effectiveAccess === "people"
          ? needsPeople
            ? L.noneChosen
            : L.peopleSee(
                republish ? (lastPreview?.people.length ?? 0) : people.length,
              )
          : L.everyoneSees
        : plan && plan.folderBlockers.length > 0
          ? shows?.contents && !shows.counts
            ? L.blockersFooterCut
            : L.blockersFooter(plan.folderBlockers.length)
          : plan && plan.bad > 0 && (plan.ok === 0 || plan.nothing)
            ? plan.fix > 0
              ? L.noneFooter
              : L.stayFooter
            : lastPreview && heldByUnfinished(lastPreview)
              ? L.unfinishedHeldFooter
              : lastPreview?.mode === "direct"
                ? L.direct
                : S.reviewFooter;

  const side = (
    <PublishSide
      icon={<Folder aria-hidden="true" className="size-4" />}
      name={folder?.name ?? ""}
      meta={meta}
      goesToLabel={republish ? S.updates : S.goesTo}
      path={destinationPath.length > 0 ? destinationPath : null}
      coOwner={coOwner}
      again={republish}
      who={step >= 1 ? whoText : null}
    />
  );

  const shown = batching ? batches.current : null;
  if (shown) {
    // DG-341: the batches of the publication sent (or found running), in the dialog's look.
    const { progress } = shown.value;
    const again = shown.value.folders.some(
      (entry) => entry.depth === 0 && entry.action === "existing",
    );
    return (
      <Dialog open={folder !== null} onOpenChange={onOpenChange}>
        <DialogShell
          variant="read-only"
          data-slot="managed-publish-folder"
          data-step="publishing"
          size="xl"
          className={TWO_PANE_HEIGHT_CLASS}
          title={again ? L.titleAgain : title}
          description={L.description}
          bodyClassName={STEPS_SPLIT_BODY}
          onCloseAutoFocus={onCloseAutoFocus}
          footerStart={
            // Only while batches run; paused and failed say what to do in the body.
            folderBatchState(shown.value, batches.running) === "running" ? (
              <Text
                variant="meta"
                tone="muted"
                data-slot="managed-publish-folder-footer"
              >
                {FOLDER_BATCH_LABELS.closeHint}
              </Text>
            ) : undefined
          }
        >
          <PublishSide
            icon={<Folder aria-hidden="true" className="size-4" />}
            name={folder?.name ?? ""}
            meta={L.contents(progress.documents, progress.folders)}
            goesToLabel={again ? S.updates : S.goesTo}
            path={destinationPath.length > 0 ? destinationPath : null}
            coOwner={again ? null : coOwner}
            again={again}
          />
          <section
            key="publishing"
            data-slot="managed-publish-folder-batches"
            className={cn(STEPS_MAIN_PANE, "overflow-y-auto")}
          >
            <StepHeading title={FOLDER_BATCH_LABELS.heading} />
            <FolderBatchProgress
              batches={batches}
              subjectId={subject?.id ?? null}
              onPublishRest={() => setRestart((n) => n + 1)}
            />
          </section>
        </DialogShell>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={folder !== null}
      onOpenChange={(open) => {
        if (!sending) onOpenChange(open);
      }}
    >
      <DialogShell
        data-slot="managed-publish-folder"
        data-step={current}
        size="xl"
        className={TWO_PANE_HEIGHT_CLASS}
        title={title}
        description={L.description}
        headerContent={
          <PublishStepper
            steps={steps}
            step={step}
            onStep={(index) => {
              setStep(index);
              setError(null);
            }}
          />
        }
        bodyClassName={
          current === "review" ? STEPS_FULL_BODY : STEPS_SPLIT_BODY
        }
        onCloseAutoFocus={onCloseAutoFocus}
        footerStart={
          error ? (
            <p
              role="alert"
              data-slot="managed-publish-folder-footer"
              className="text-meta text-destructive"
            >
              {error}
            </p>
          ) : (
            <Text
              variant="meta"
              tone="muted"
              data-slot="managed-publish-folder-footer"
            >
              {hint}
            </Text>
          )
        }
        secondary={
          step === 0
            ? { label: L.cancel, disabled: sending }
            : {
                label: S.back,
                closes: false,
                disabled: sending,
                onClick: () => {
                  setStep((at) => Math.max(0, at - 1));
                  setError(null);
                },
              }
        }
        primary={
          last
            ? {
                label: action?.label ?? L.sendRequest,
                variant: confirmVariant(lastPreview),
                disabled:
                  !action?.enabled || checking || needsPeople || starting,
                busy: sending,
                onClick: () => void send(),
              }
            : {
                label: S.next,
                disabled: nextBlocked,
                onClick: () => {
                  setStep((at) => Math.min(steps.length - 1, at + 1));
                  setError(null);
                },
              }
        }
      >
        {starting && current !== "review" ? (
          <Text tone="muted">{L.loading}</Text>
        ) : current === "where" ? (
          <>
            {side}
            <section
              key="where"
              data-slot="managed-publish-folder-choices"
              className={STEPS_MAIN_PANE}
            >
              <StepHeading title={S.whereTitle} hint={S.whereHint("folder")} />
              <PublicFolderChooser
                options={options}
                value={destination}
                onChange={choose}
                disabled={sending}
                status={
                  areaStatus === "error"
                    ? "failed"
                    : areaStatus === "idle" || areaStatus === "loading"
                      ? "loading"
                      : "ready"
                }
              />
            </section>
          </>
        ) : current === "who" ? (
          <>
            {side}
            <section
              key="who"
              className={cn(STEPS_MAIN_PANE, "overflow-y-auto")}
            >
              <StepHeading
                title={L.whoTitle}
                hint={lockedEveryone ? undefined : L.whoHint}
              />
              <Audience
                folderId={folder?.id ?? ""}
                republish={republish}
                locked={lockedEveryone}
                known={lastPreview !== null}
                access={effectiveAccess}
                kept={lastPreview?.people ?? []}
                onAccess={(next) => {
                  setAccess(next);
                  setError(null);
                }}
                people={people}
                onPeople={setPeople}
                disabled={starting || sending}
                you={subject}
                coOwner={coOwner}
              />
            </section>
          </>
        ) : (
          <Review
            key="review"
            check={check}
            preview={lastPreview}
            checking={starting || checking}
            republish={republish}
            path={destinationPath}
            canChangeWhere={steps.includes("where")}
            canChangeWho={steps.includes("who") && !republish}
            onGo={go}
            whoText={whoText}
            people={
              effectiveAccess === "people"
                ? republish
                  ? (lastPreview?.people ?? []).map((p) => ({
                      subjectId: p.subjectId,
                      displayName: p.displayName,
                    }))
                  : people
                : []
            }
            you={subject}
            coOwner={coOwner}
            onOpen={() => onOpenChange(false)}
            onRetry={retry}
            onContinue={() => void resume()}
            summary={summary}
            onSummary={setSummary}
            sending={sending}
          />
        )}
      </DialogShell>
    </Dialog>
  );
}

/** Who can see it: everyone, or only chosen people with the ones who always see it. */
function Audience({
  folderId,
  republish,
  locked,
  known,
  access,
  kept,
  onAccess,
  people,
  onPeople,
  disabled,
  you,
  coOwner,
}: {
  folderId: string;
  republish: boolean;
  locked: boolean;
  /** Whether a check answered yet: until then the choice waits. */
  known: boolean;
  access: FolderPublicationAccess;
  /** On a republication, the people the Public copy is limited to. */
  kept: readonly { subjectId: string; displayName: string }[];
  onAccess: (access: FolderPublicationAccess) => void;
  people: readonly Person[];
  onPeople: (people: Person[]) => void;
  disabled: boolean;
  you: { id: string; displayName: string } | null;
  coOwner: CoOwner | null;
}) {
  const id = useId();
  const choices: {
    value: FolderPublicationAccess;
    title: string;
    hint: string;
    icon: typeof Globe;
  }[] = [
    { value: "everyone", title: L.everyone, hint: L.everyoneHint, icon: Globe },
    { value: "people", title: L.people, hint: L.peopleHint, icon: Users },
  ];
  const fixed = republish || locked;
  return (
    <div
      className="flex flex-col gap-3"
      data-slot="managed-publish-folder-audience"
      data-access={access}
    >
      {fixed ? (
        <div className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 rounded-md border border-border bg-muted/50 px-3 py-2.5">
          {access === "people" ? (
            <Users
              aria-hidden="true"
              className="row-span-2 mt-0.5 size-4 text-muted-foreground"
            />
          ) : (
            <Globe
              aria-hidden="true"
              className="row-span-2 mt-0.5 size-4 text-muted-foreground"
            />
          )}
          <span className="font-semibold">
            {access === "people" ? L.people : L.everyone}
          </span>
          <span className="text-meta text-muted-foreground">
            {republish ? L.kept : L.locked}
          </span>
        </div>
      ) : (
        <RadioGroup
          value={access}
          onValueChange={(value) => onAccess(value as FolderPublicationAccess)}
          aria-label={L.who}
          disabled={disabled || !known}
          className="grid gap-2"
        >
          {choices.map((choice) => {
            const Icon = choice.icon;
            return (
              <Label
                key={choice.value}
                htmlFor={`${id}-${choice.value}`}
                className={cn(
                  "grid cursor-pointer grid-cols-[auto_auto_1fr] items-start gap-x-2.5 gap-y-0.5 rounded-md border border-border bg-background px-3 py-2.5 font-normal has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  access === choice.value &&
                    "border-primary shadow-[inset_0_0_0_1px_var(--primary)]",
                )}
              >
                <RadioGroupItem
                  id={`${id}-${choice.value}`}
                  value={choice.value}
                  className="row-span-2 mt-0.5"
                />
                <Icon
                  aria-hidden="true"
                  className="row-span-2 mt-0.5 size-4 text-muted-foreground"
                />
                <span className="font-semibold">{choice.title}</span>
                <span className="col-start-3 text-meta text-muted-foreground">
                  {choice.hint}
                </span>
              </Label>
            );
          })}
        </RadioGroup>
      )}
      {republish && access === "people" && kept.length > 0 ? (
        <ul
          aria-label={L.chosen}
          className="flex max-h-[13.75rem] flex-col overflow-y-auto rounded-md border border-border"
        >
          {kept.map((person) => (
            <PersonRow
              key={person.subjectId}
              subjectId={person.subjectId}
              name={person.displayName}
            />
          ))}
        </ul>
      ) : null}
      {!fixed && access === "people" ? (
        <PublicationPeople
          folderId={folderId}
          people={people}
          onPeople={onPeople}
          disabled={disabled}
          you={you}
          coOwner={coOwner}
        />
      ) : null}
    </div>
  );
}

function PersonRow({
  subjectId,
  name,
  detail,
  tag,
  children,
}: {
  subjectId: string | null;
  name: string;
  detail?: string;
  tag?: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2.5 px-2.5 py-1.5 [&+li]:border-t [&+li]:border-border">
      <PersonButton
        person={{ subjectId, name }}
        place="other"
        line={detail ?? tag ?? L.canSee}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate" title={name}>
          {name}
        </span>
        {detail ? (
          <span
            className="truncate text-meta text-muted-foreground"
            title={detail}
          >
            {detail}
          </span>
        ) : null}
      </span>
      {tag ? (
        <span className="shrink-0 rounded bg-muted px-1.5 text-meta text-muted-foreground">
          {tag}
        </span>
      ) : null}
      {children}
    </li>
  );
}

/** The colleague search, the chosen people and who always sees the folder. */
function PublicationPeople({
  folderId,
  people,
  onPeople,
  disabled,
  you,
  coOwner,
}: {
  folderId: string;
  people: readonly Person[];
  onPeople: (people: Person[]) => void;
  disabled: boolean;
  you: { id: string; displayName: string } | null;
  coOwner: CoOwner | null;
}) {
  const [text, setText] = useState("");
  const { search, available } = useColleagueSearch(folderId, text);
  const chosen = new Set(people.map((person) => person.objectId));
  const full = people.length >= MAX_PEOPLE;
  const add = (item: PrincipalDisplay) => {
    if (chosen.has(item.objectId) || full) return;
    onPeople([
      ...people,
      {
        objectId: item.objectId,
        subjectId: item.subjectId,
        displayName: item.displayName,
      },
    ]);
    setText("");
  };
  const status = !available
    ? L.searchUnavailable
    : search.kind === "searching"
      ? L.searching
      : search.kind === "results" && search.items.length === 0
        ? L.noMatch(search.query)
        : search.kind === "error"
          ? search.message
          : search.kind === "busy"
            ? PROPOSAL_LABELS.failed
            : full
              ? L.tooMany
              : search.kind === "results" || text.trim().length >= 2
                ? ""
                : L.searchHint;
  const results =
    search.kind === "results"
      ? search.items.filter((item) => item.subjectId !== you?.id)
      : [];
  return (
    <div
      data-slot="managed-publish-folder-people"
      className="flex flex-col gap-2"
    >
      <PeoplePicker
        label={L.findPerson}
        labelHidden
        placeholder={L.findPerson}
        listLabel={L.findPerson}
        disabled={disabled || !available || full}
        value={text}
        onValueChange={setText}
        options={colleagueOptions(
          results,
          (item) => (chosen.has(item.objectId) ? L.addedBadge : null),
          L.add,
        )}
        onPick={(key) => {
          const item = results.find((result) => result.objectId === key);
          if (item) add(item);
        }}
        status={status}
      />
      <h4 className="mt-1 text-meta font-semibold uppercase tracking-wide text-muted-foreground">
        {L.chosenCount(people.length)}
      </h4>
      {people.length > 0 ? (
        <ul
          aria-label={L.chosen}
          className="flex max-h-[13.75rem] flex-col overflow-y-auto rounded-md border border-border"
        >
          {people.map((person) => (
            <PersonRow
              key={person.objectId}
              subjectId={person.subjectId}
              name={person.displayName}
            >
              <Button
                size="icon"
                variant="ghost"
                className="size-7 shrink-0"
                aria-label={L.removePerson(person.displayName)}
                disabled={disabled}
                onClick={() =>
                  onPeople(people.filter((p) => p.objectId !== person.objectId))
                }
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            </PersonRow>
          ))}
        </ul>
      ) : (
        <Text variant="meta" tone="muted">
          {L.noneChosen}
        </Text>
      )}
      <h4 className="mt-1 text-meta font-semibold uppercase tracking-wide text-muted-foreground">
        {L.always}
      </h4>
      <ul className="flex flex-col rounded-md border border-border bg-muted/50">
        {you ? (
          <PersonRow
            subjectId={you.id}
            name={L.youNamed(you.displayName)}
            tag={L.owner}
          />
        ) : null}
        {coOwner ? (
          <PersonRow
            subjectId={coOwner.subjectId}
            name={coOwner.name}
            detail={L.coOwnerOf(`“${coOwner.folder}”`)}
            tag={L.owner}
          />
        ) : null}
      </ul>
    </div>
  );
}

/** Owner request 2026-11-06: the tree rows wrap long titles and sit at the top of the row. */
const REVIEW_TREE_CLASS = cn(
  "[&_[role=treeitem]]:cursor-default [&_[role=treeitem]]:flex-wrap [&_[role=treeitem]]:items-start [&_[role=treeitem]]:gap-x-1.5 [&_[role=treeitem]]:gap-y-1 [&_[role=treeitem]]:rounded-none [&_[role=treeitem]]:pr-3",
  "[&_[role=treeitem]>span[aria-hidden]]:mt-0.5",
  "[&_[role=treeitem]>span[id]]:min-w-[12rem] [&_[role=treeitem]>span[id]]:flex-1 [&_[role=treeitem]>span[id]]:whitespace-normal",
  "[&_[data-slot=tree-item-accessory]]:min-h-5 [&_[data-slot=tree-item-accessory]]:gap-3",
);

/** One row of the Review tree, as the brand-ui Tree draws it. */
function reviewRow(node: ReviewTreeNode, onOpen: () => void): TreeNode {
  const folder = node.type === "folder";
  const problem = node.problems[0];
  const shown = problem ? fileProblem(problem) : null;
  const target = problem ? blockerTarget(problem) : null;
  const state =
    node.state === "new-folder"
      ? L.stateNewFolder
      : node.state === "new"
        ? L.stateNew
        : node.state === "updated"
          ? L.stateUpdated
          : node.state === "unchanged"
            ? L.stateUnchanged
            : "";
  const flag = shown
    ? node.problems.length > 1
      ? `${shown.label} · +${node.problems.length - 1}`
      : shown.label
    : folder && node.fix > 0
      ? L.toFixCount(node.fix)
      : folder && node.bad > 0
        ? L.leftOutCount(node.bad)
        : null;
  // Owner report 2026-11-06: red only for a problem fixed in the file; a file that never goes with
  // a folder (an editing copy, say) is flagged quietly.
  const toFix = folder
    ? node.fix > 0
    : node.problems.length > 0 && node.problems.every(fixInFile);
  return {
    id: node.id,
    icon: folder ? (
      <Folder aria-hidden="true" className="size-4 text-muted-foreground" />
    ) : node.kind ? (
      <KindIcon kind={node.kind} />
    ) : (
      <File aria-hidden="true" className="size-4 text-muted-foreground" />
    ),
    label: (
      <span
        data-preview-row={node.type}
        data-state={node.state}
        data-document-id={folder ? undefined : node.id}
        className="flex min-w-0 flex-col"
      >
        <span
          className={cn(
            "[overflow-wrap:anywhere]",
            folder && "font-medium",
            shown && "text-muted-foreground",
          )}
        >
          {node.name}
        </span>
        {shown ? (
          <span className="text-meta text-muted-foreground [overflow-wrap:anywhere]">
            <span className="sr-only">{`${shown.label}. `}</span>
            {shown.why}
            {node.problems.slice(1).map((more, index) => (
              <span key={`${more.code}-${index}`} className="block">
                {fileProblem(more).why}
              </span>
            ))}
          </span>
        ) : flag ? (
          <span className="sr-only">{flag}</span>
        ) : null}
        {node.kept ? (
          <span className="text-meta text-muted-foreground">{L.keptCopy}</span>
        ) : null}
        {state ? <span className="sr-only">{`, ${state}`}</span> : null}
      </span>
    ),
    accessory: (
      <>
        {flag ? (
          <span
            data-slot="managed-publish-folder-flag"
            data-tone={toFix ? "fix" : "stays-out"}
            className={cn(
              "inline-flex items-center gap-1 text-meta font-medium",
              toFix ? "text-destructive-text" : "text-muted-foreground",
            )}
          >
            {toFix ? (
              <CircleAlert
                aria-hidden="true"
                className="size-3.5 text-destructive"
              />
            ) : (
              <CircleMinus aria-hidden="true" className="size-3.5" />
            )}
            {flag}
          </span>
        ) : null}
        {state ? (
          <span className="text-meta text-muted-foreground">{state}</span>
        ) : null}
        {target && !folder ? (
          <Button asChild size="sm" variant="outline" className="h-6 px-2">
            <a
              href={toHash(target)}
              data-slot="managed-publish-folder-open"
              aria-label={
                target.view === "reviews"
                  ? L.openReviews
                  : L.openNamed(`“${node.name}”`)
              }
              onClick={onOpen}
            >
              {L.open}
            </a>
          </Button>
        ) : null}
      </>
    ),
    children: folder
      ? node.children.map((child) => reviewRow(child, onOpen))
      : undefined,
  };
}

/**
 * Owner ruling 2026-11-09: a direct publication is the approval, so a story with an unfinished
 * stop holds it. Each story is named with its stops and a way to open it; Publish stays disabled
 * and never says "anyway". The server refuses it too (422).
 */
export function UnfinishedPublishHeld({
  stories,
  onOpen,
  onRetry,
  checking = false,
}: {
  stories: readonly {
    id: string;
    title: string;
    sentences: readonly string[];
  }[];
  onOpen?: () => void;
  onRetry?: () => void;
  checking?: boolean;
}) {
  if (!stories.length) return null;
  return (
    <Alert
      variant="destructive"
      role="status"
      data-slot="managed-publish-folder-unfinished"
      data-held="true"
      className="shrink-0"
    >
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{L.unfinishedHeldTitle(stories.length)}</AlertTitle>
      <AlertDescription className="text-foreground">
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {stories.map((story) => (
            <li
              key={story.id}
              data-story={story.id}
              className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium [overflow-wrap:anywhere]">
                  {story.title}
                </span>
                {story.sentences.map((sentence) => (
                  <span
                    key={sentence}
                    className="block text-meta text-muted-foreground"
                  >
                    {sentence}
                  </span>
                ))}
              </span>
              <Button asChild size="sm" variant="outline" className="h-6 px-2">
                <a
                  href={toHash({
                    kind: "managed",
                    view: "document",
                    id: story.id,
                  })}
                  aria-label={L.openStory(story.title)}
                  data-slot="managed-publish-folder-open-story"
                  onClick={onOpen}
                >
                  {L.open}
                </a>
              </Button>
            </li>
          ))}
        </ul>
        <p className="mt-2">{L.unfinishedHeldWhy}</p>
        {onRetry ? (
          <Button
            size="sm"
            variant="outline"
            className="mt-3"
            onClick={onRetry}
            disabled={checking}
          >
            <RefreshCw aria-hidden="true" />
            {L.checkAgain}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/**
 * N9: a request warns as the submit dialogs do, one row per story with an unfinished stop, and may
 * be sent; a direct publication is the approval, so those stories hold it (owner ruling 2026-11-09).
 */
export function UnfinishedCheck({
  direct,
  unfinished,
  onOpen,
  onRetry,
  checking = false,
}: {
  direct: boolean;
  unfinished: ReturnType<typeof unfinishedStories>;
  onOpen?: () => void;
  onRetry?: () => void;
  checking?: boolean;
}) {
  return direct ? (
    <UnfinishedPublishHeld
      stories={unfinished.stories}
      onOpen={onOpen}
      onRetry={onRetry}
      checking={checking}
    />
  ) : (
    <UnfinishedSubmitWarning
      stories={unfinished.stories}
      stops={unfinished.stops}
      slot="managed-publish-folder-unfinished"
    />
  );
}

/** The last step: the facts, the folder as a tree with each file's problem, and the note. */
function Review({
  check,
  preview,
  checking,
  republish,
  path,
  canChangeWhere,
  canChangeWho,
  onGo,
  whoText,
  people,
  you,
  coOwner,
  onOpen,
  onRetry,
  onContinue,
  summary,
  onSummary,
  sending,
}: {
  check: Check;
  preview: FolderPublicationPreview | null;
  checking: boolean;
  republish: boolean;
  path: readonly string[];
  canChangeWhere: boolean;
  canChangeWho: boolean;
  onGo: (step: PublishStepId) => void;
  whoText: string;
  people: readonly { subjectId: string | null; displayName: string }[];
  you: { id: string; displayName: string } | null;
  coOwner: CoOwner | null;
  onOpen: () => void;
  onRetry: () => void;
  /** DG-341: the `publishing` blocker shows the running publication, to continue it. */
  onContinue: () => void;
  summary: string;
  onSummary: (text: string) => void;
  sending: boolean;
}) {
  const plan = useMemo(() => (preview ? reviewPlan(preview) : null), [preview]);
  const tree = useMemo(() => (preview ? reviewTree(preview) : null), [preview]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const folderIds = useMemo(
    () => (preview ? preview.folders.map((f) => f.sourceFolderId) : []),
    [preview],
  );
  const nodes = useMemo(
    () => (tree ? tree.root.map((node) => reviewRow(node, onOpen)) : []),
    [tree, onOpen],
  );
  const along = useMemo(
    () => (tree ? tree.along.map((node) => reviewRow(node, onOpen)) : []),
    [tree, onOpen],
  );
  const unfinished = useMemo(
    () => (preview ? unfinishedStories(preview) : { stops: 0, stories: [] }),
    [preview],
  );

  if (check.kind === "failed")
    return (
      <div className="flex flex-col items-start gap-2">
        <Text>{L.checkFailed}</Text>
        <Text variant="meta" tone="muted">
          {check.message}
        </Text>
        <Button size="sm" variant="outline" onClick={onRetry}>
          {L.checkAgain}
        </Button>
      </div>
    );
  if (!preview || !plan) return <Text tone="muted">{L.checking}</Text>;

  const where = path.slice(0, -1);
  const direct = preview.mode === "direct";
  const shows = reviewShows(plan);
  // A folder blocker keeps the button disabled, so the others cannot be published "now".
  const held = plan.folderBlockers.length > 0;
  const total = plan.ok + plan.bad;
  const noneGoes = plan.bad > 0 && (plan.ok === 0 || plan.nothing);
  const change = (label: string, to: PublishStepId) => (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="h-auto p-0"
      aria-label={S.changeNamed(label.toLocaleLowerCase())}
      onClick={() => onGo(to)}
    >
      {S.change}
    </Button>
  );
  const fact = "min-w-0 border-b border-border py-2.5";
  const term = cn(
    fact,
    "text-meta font-medium text-muted-foreground max-sm:col-span-2 max-sm:border-b-0 max-sm:pb-0",
  );

  return (
    <>
      <dl className="m-0 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] border-t border-border sm:grid-cols-[6rem_minmax(0,1fr)_auto]">
        <dt className={term}>{republish ? L.staysAt : S.goesTo}</dt>
        <dd
          data-slot="managed-publish-folder-path"
          className={cn(fact, "m-0 [overflow-wrap:anywhere]")}
        >
          {where.length > 0 ? (
            <span className="text-muted-foreground">
              {where.join(" › ")} ›{" "}
            </span>
          ) : null}
          <b className="font-semibold">{path[path.length - 1] ?? ""}</b>
        </dd>
        <dd className={cn(fact, "m-0 pl-4 text-right")}>
          {canChangeWhere ? change(S.goesTo, "where") : null}
        </dd>
        <dt className={term}>{L.seenBy}</dt>
        <dd
          data-slot="managed-publish-folder-seen-by"
          className={cn(fact, "m-0")}
        >
          {people.length > 0 ? (
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {people.map((person, index) => (
                <span
                  key={`${person.subjectId ?? index}`}
                  className="inline-flex min-w-0 items-center gap-1.5"
                >
                  {/* The button is 24 px; the margin takes the room back. */}
                  <span className="-m-0.5 inline-flex">
                    <PersonButton
                      size="xs"
                      person={{
                        subjectId: person.subjectId,
                        name: person.displayName,
                      }}
                      place="other"
                      line={L.canSee}
                    />
                  </span>
                  <span className="[overflow-wrap:anywhere]">
                    {person.displayName}
                  </span>
                </span>
              ))}
              <span className="text-muted-foreground">{L.andOwners}</span>
            </span>
          ) : whoText === L.everyone ? (
            L.everyoneAtlas
          ) : (
            whoText
          )}
        </dd>
        <dd className={cn(fact, "m-0 pl-4 text-right")}>
          {canChangeWho ? change(L.who, "who") : null}
        </dd>
        <dt className={term}>{S.owners}</dt>
        <dd
          data-slot="managed-publish-folder-owners"
          className={cn(fact, "m-0 max-sm:col-span-2 sm:col-span-2")}
        >
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5">
              {you ? (
                <span className="-m-0.5 inline-flex">
                  <PersonButton
                    size="xs"
                    person={{ subjectId: you.id, name: you.displayName }}
                    place="other"
                    line={L.owner}
                  />
                </span>
              ) : null}
              {L.you}
            </span>
            {coOwner ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="-m-0.5 inline-flex">
                  <PersonButton
                    size="xs"
                    person={{
                      subjectId: coOwner.subjectId,
                      name: coOwner.name,
                    }}
                    place="other"
                    line={L.coOwnerCard(coOwner.folder)}
                  />
                </span>
                <span className="[overflow-wrap:anywhere]">
                  {L.coOwnerChip(coOwner.name, coOwner.folder)}
                </span>
              </span>
            ) : null}
          </span>
        </dd>
      </dl>

      {plan.folderBlockers.length > 0 ? (
        <Alert
          variant="destructive"
          role="status"
          data-slot="managed-publish-folder-blockers"
          className="shrink-0"
        >
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{L.folderBlockedTitle}</AlertTitle>
          <AlertDescription className="text-foreground">
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {plan.folderBlockers.map((blocker, index) => {
                const target = blockerTarget(blocker);
                return (
                  <li
                    key={`${blocker.code}-${blocker.folderId ?? ""}-${index}`}
                    data-blocker={blocker.code}
                    className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block [overflow-wrap:anywhere]">
                        {blockerText(blocker)}
                      </span>
                      <span
                        data-slot="managed-publish-folder-fix"
                        className="block text-meta text-muted-foreground [overflow-wrap:anywhere]"
                      >
                        {blockerFix(blocker)}
                      </span>
                    </span>
                    {blocker.code === "publishing" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2"
                        data-slot="managed-publish-folder-continue"
                        onClick={onContinue}
                      >
                        {FOLDER_BATCH_LABELS.continue}
                      </Button>
                    ) : target ? (
                      <Button
                        asChild
                        size="sm"
                        variant="outline"
                        className="h-6 px-2"
                      >
                        <a
                          href={toHash(target)}
                          data-slot="managed-publish-folder-open"
                          onClick={onOpen}
                        >
                          {target.view === "reviews" ? L.openReviews : L.open}
                        </a>
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={onRetry}
              disabled={checking}
            >
              <RefreshCw aria-hidden="true" />
              {L.checkAgain}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <UnfinishedCheck
        direct={direct}
        unfinished={unfinished}
        onOpen={onOpen}
        onRetry={onRetry}
        checking={checking}
      />

      {shows.contents ? (
        <section
          aria-live="polite"
          aria-busy={checking}
          aria-labelledby="managed-publish-folder-contents"
          data-slot="managed-publish-folder-preview"
          data-mode={preview.mode}
          className={cn(
            "relative flex shrink-0 flex-col gap-2.5 transition-opacity",
            checking && "opacity-60",
          )}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h3 id="managed-publish-folder-contents" className="font-semibold">
              {S.whatGetsPublished}
            </h3>
            {shows.counts ? (
              <span
                data-slot="managed-publish-folder-counts"
                className="text-meta tabular-nums text-muted-foreground"
              >
                {plan.bad > 0 ? (
                  <>
                    {L.filesOf(plan.ok, total)} ·{" "}
                    <span
                      className={cn(
                        "font-medium",
                        plan.fix > 0 && "text-destructive-text",
                      )}
                    >
                      {L.leftOutCount(plan.bad)}
                    </span>
                  </>
                ) : (
                  L.files(total)
                )}
              </span>
            ) : null}
          </div>
          {plan.nothing && plan.bad === 0 ? (
            <Alert
              variant="info"
              role="status"
              data-slot="managed-publish-folder-nothing"
            >
              <CircleCheck aria-hidden="true" />
              <AlertTitle>{L.nothingTitle}</AlertTitle>
              <AlertDescription>{L.nothingDetail}</AlertDescription>
            </Alert>
          ) : shows.counts && plan.bad > 0 && plan.fix === 0 ? (
            <Alert
              variant="info"
              role="status"
              data-slot="managed-publish-folder-left-out"
              data-tone="stays-out"
            >
              <CircleMinus aria-hidden="true" />
              <AlertTitle>
                {noneGoes
                  ? plan.ok === 0
                    ? L.stayNoneTitle
                    : L.nothingTitle
                  : L.stayTitle(plan.bad)}
              </AlertTitle>
              <AlertDescription>
                {noneGoes
                  ? plan.ok === 0
                    ? L.stayNoneDetail
                    : L.stayNothingDetail
                  : held
                    ? L.stayNoneDetail
                    : L.stayDetail(plan.ok, direct)}
              </AlertDescription>
            </Alert>
          ) : shows.counts && plan.bad > 0 ? (
            <Alert
              variant="destructive"
              role="status"
              data-slot="managed-publish-folder-left-out"
              data-tone="fix"
            >
              <CircleAlert aria-hidden="true" />
              <AlertTitle>
                {noneGoes
                  ? plan.ok === 0
                    ? L.noneTitle
                    : L.nothingElseTitle
                  : L.someBadTitle(plan.fix)}
              </AlertTitle>
              <AlertDescription className="text-foreground">
                {noneGoes || held
                  ? L.noneDetail
                  : L.someBadDetail(plan.ok, direct)}
              </AlertDescription>
            </Alert>
          ) : null}
          <div
            data-slot="managed-publish-folder-tree"
            className="rounded-md border border-border py-1"
          >
            <Tree
              aria-labelledby="managed-publish-folder-contents"
              nodes={nodes}
              selectionMode="none"
              expandOn="chevron"
              expandedIds={folderIds.filter((id) => !collapsed.has(id))}
              onExpandedChange={(ids) => {
                const open = new Set(ids);
                setCollapsed(new Set(folderIds.filter((id) => !open.has(id))));
              }}
              className={REVIEW_TREE_CLASS}
            />
            {along.length > 0 ? (
              <div
                data-slot="managed-publish-folder-along"
                className="mt-1 border-t border-border pt-1"
              >
                <p
                  id="managed-publish-folder-along"
                  className="px-3 pb-0.5 pt-1.5 text-meta font-medium text-muted-foreground"
                >
                  {L.along}
                </p>
                <Tree
                  aria-labelledby="managed-publish-folder-along"
                  nodes={along}
                  selectionMode="none"
                  className={REVIEW_TREE_CLASS}
                />
              </div>
            ) : null}
            {preview.removed.length > 0 ? (
              <div
                data-slot="managed-publish-folder-removed"
                className="mt-1 border-t border-border pt-1"
              >
                <p className="px-3 pb-0.5 pt-1.5 text-meta font-medium text-muted-foreground">
                  {L.removed}
                </p>
                <ul className="m-0 list-none p-0">
                  {preview.removed.map((gone) => (
                    <li
                      key={gone.documentId}
                      className="flex items-start gap-1.5 px-2 py-1.5 pl-8"
                    >
                      <FileText
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        {gone.title}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {preview.mode === "request" ? (
        <section className="flex shrink-0 flex-col gap-1.5">
          <Label htmlFor="managed-publish-folder-summary">{S.note}</Label>
          <Textarea
            id="managed-publish-folder-summary"
            rows={3}
            value={summary}
            placeholder={S.notePlaceholder}
            disabled={sending}
            aria-describedby="managed-publish-folder-hint"
            onChange={(event) => onSummary(event.target.value)}
          />
          <Text variant="meta" tone="muted" id="managed-publish-folder-hint">
            {S.noteHint}
          </Text>
        </section>
      ) : null}
    </>
  );
}
