/**
 * DG-328: the artwork editor of a theme draft. Artwork belongs to a theme: published Design ›
 * Artwork is a read-only view (owner decision recorded in the DG-327 log), and a theme draft is
 * edited on its own page. A design owner there adds a piece (an SVG or PNG file and a name),
 * replaces a piece's picture, or retires a piece after confirming; a retired card stays marked
 * Retired, with Undo, while it is in the draft. Nothing reaches stories or documents until the
 * theme version is approved; a piece retired in an approved version flags the documents naming it.
 *
 * Files are read in the browser only here (the prototype's object URLs); the hosted source stores
 * them in the draft. The editor is data-driven: `useDesignData().artwork` is the published list.
 */
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  cardVariants,
  cn,
} from "@elabs-ai/components-ui";
import {
  CircleCheck,
  FileCode2,
  Images,
  Plus,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useDesignData } from "./design-data";
import type { ArtworkPiece } from "./design-fixtures";
import {
  changeSummary,
  draftVersions,
  plural,
  shortVersion,
} from "./design-model";
import { ArtworkPicture, GRID, ListSkeleton } from "./design-overview";
import { PieceImage } from "./document-look";
import {
  artworkSlug,
  type ArtworkFormat,
  type ArtworkKind,
} from "../spec/artwork-splice.mjs";
import { THEME_ARTWORK_KINDS } from "../spec/theme-artwork-rules.mjs";
import { RowCheck, useRowChecks } from "./row-checks";
import { artworkMark } from "./row-checks-model";
import { matchesQuery } from "./theme-editor-view";
import {
  addArtwork,
  ARTWORK_KIND_WORDS,
  artworkFileRefusal,
  artworkKindOf,
  artworkPiecesOf,
  likelyArtworkKind,
  replaceArtwork,
  retireArtwork,
  themeArtworkSrc,
  undoRetireArtwork,
  artworkIsSourceOnly,
  retiredMemoryOf,
  type ArtworkOutcome,
  type ArtworkTarget,
  type DraftArtworkPiece,
} from "./theme-artwork-client";
import {
  BlockedAction,
  DesignBar,
  DesignError,
  PartError,
  PersonName,
  PhoneReadOnlyNote,
  ProposeDialog,
  ReadOnlyNotice,
  RestrictedNotice,
  SuggestDialog,
  TextSkeleton,
  UndoRedoButtons,
  useDesignView,
  useReturnFocus,
  useUndoHistory,
} from "./design-shared";

/** One piece in the draft, and what the draft did to it. */
export interface DraftPiece {
  piece: ArtworkPiece;
  change?: "added" | "replaced" | "retired";
  /** The published picture of a replaced piece (so Undo and the proposal can say what changed). */
  was?: string;
}

const KINDS: readonly ArtworkPiece["kind"][] = [
  "Cover",
  "Divider",
  "Logo",
  "Line art",
  "Band",
  "Wash",
];
const ACCEPT = ".svg,.png,image/svg+xml,image/png";
/** What a theme draft's dialog offers to choose from (DG-551). */
const DRAFT_ACCEPT = `${ACCEPT},.jpg,.jpeg,.webp,image/jpeg,image/webp`;
const MAX_BYTES = 1_000_000;
/** What a colleague published while the draft was open (the conflict state). */
const THEIRS_RETIRED = "streak";

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

/** Why a chosen file is refused, in words; null when it is fine. */
export function fileRefusal(file: File | null | undefined): string | null {
  if (!file) return "Choose an SVG or PNG file.";
  if (
    !/\.(svg|png)$/i.test(file.name) &&
    !/^image\/(svg\+xml|png)$/.test(file.type)
  )
    return "Only SVG and PNG files can be artwork.";
  if (file.size > MAX_BYTES) return "The file is larger than 1 MB.";
  return null;
}

export function ArtworkDraftEditor({ name }: { name: string }) {
  const { themes, artwork, conflictBy, artworkDraftTheme } = useDesignData();
  const { state, canEdit, phone } = useDesignView();
  const theme = themes.find((entry) => entry.name === name);
  const initial = (): DraftPiece[] => {
    const pieces: DraftPiece[] =
      state === "empty" ? [] : artwork.map((piece) => ({ piece }));
    // The part-failure and conflict states start from a draft already under way.
    if (state === "part-error" || state === "conflict")
      return pieces.map((entry, index) =>
        index === 0
          ? { ...entry, change: "replaced", was: entry.piece.src }
          : entry,
      );
    return pieces;
  };
  const [pieces, setPieces] = useState<DraftPiece[]>(initial);
  // Pictures chosen from disk live as object URLs (undo and redo may bring any back); all are
  // released when the editor goes.
  const made = useRef(new Set<string>());
  useEffect(() => {
    const urls = made.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const [dialog, setDialog] = useState<
    { mode: "add" } | { mode: "replace"; id: string } | null
  >(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [rebased, setRebased] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendFailed, setSendFailed] = useState(state === "part-error");
  const focus = useReturnFocus();
  // DG-328: artwork is edited in a theme draft on its own page (ThemeDraftArtwork below). Where
  // no draft opens from here (hosted Atlas), this page shows the published theme's artwork and
  // nothing else: it draws the area's real data and never a local draft that goes nowhere.
  const readOnly = state === "readonly" || artworkDraftTheme === undefined;
  const editable = canEdit && !phone && state !== "restricted" && !readOnly;
  const history = useUndoHistory<DraftPiece[]>({
    snapshot: () => pieces,
    restore: (next) => {
      setPieces(next);
      setSent(false);
    },
    enabled: editable,
  });
  const change = (next: DraftPiece[]) => {
    history.record();
    setPieces(next);
    setSent(false);
  };
  const update = (id: string, patch: (entry: DraftPiece) => DraftPiece) =>
    change(
      pieces.map((entry) => (entry.piece.id === id ? patch(entry) : entry)),
    );

  const label = theme?.label ?? name;
  const version = theme?.version ?? "1.0.0";
  const versions = draftVersions(version, state === "conflict");
  const proposed = shortVersion(versions.proposed);
  const theirs = versions.theirs ? shortVersion(versions.theirs) : proposed;
  const blocked = state === "conflict" && !rebased;
  const changed = pieces.filter((entry) => entry.change);
  const trail = [
    { label: "Design", route: { surface: "overview" as const } },
    { label: "Themes", route: { surface: "themes" as const } },
    { label, route: { surface: "theme" as const, name } },
    { label: "Artwork" },
  ];
  const openDialog = (open: () => void) => {
    focus.remember();
    open();
  };

  if (!theme) return <DesignError what="This theme" />;
  if (state === "loading")
    return (
      <div
        className="flex min-h-0 flex-1 flex-col"
        data-surface="artwork-editor"
      >
        <DesignBar
          trail={trail.map((c, i) => (i === 2 ? { label: c.label } : c))}
        />
        <div className="flex flex-col gap-5 overflow-y-auto p-4 md:p-6">
          <TextSkeleton className="max-w-prose text-pretty">
            {artworkIntro(label)}
          </TextSkeleton>
          <ListSkeleton />
        </div>
      </div>
    );
  if (state === "error")
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DesignBar trail={trail} />
        <DesignError what={`The ${label} artwork`} />
      </div>
    );

  const retiringPiece = pieces.find((entry) => entry.piece.id === retiring);
  const propose = (
    <Button
      size="sm"
      disabled={blocked}
      onClick={() => openDialog(() => setProposeOpen(true))}
    >
      Propose version {proposed}
    </Button>
  );
  const sayChange = (entry: DraftPiece) =>
    entry.change === "added"
      ? "Added"
      : entry.change === "replaced"
        ? "Picture replaced"
        : "Retired";

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-surface="artwork-editor">
      <DesignBar
        trail={trail}
        status={
          readOnly ? (
            <Badge variant="outline">Published {shortVersion(version)}</Badge>
          ) : sent ? (
            <Badge variant="info">In review · {proposed}</Badge>
          ) : editable ? (
            <Badge variant="outline" data-draft-badge="">
              Draft {proposed} · {changeSummary(changed.length)}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              data-draft-badge={changed.length ? "" : undefined}
            >
              {changed.length
                ? `Draft ${proposed} · ${changeSummary(changed.length)}`
                : `Version ${shortVersion(version)}`}
            </Badge>
          )
        }
        actions={
          editable ? (
            <>
              <UndoRedoButtons controls={history} />
              {pieces.length ? (
                <Button
                  size="sm"
                  variant="outline"
                  data-action="add-artwork"
                  onClick={() => openDialog(() => setDialog({ mode: "add" }))}
                >
                  <Plus aria-hidden="true" />
                  Add artwork
                </Button>
              ) : null}
              {changed.length && !sent ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      change(initial().map((e) => ({ piece: e.piece })))
                    }
                  >
                    Discard draft
                  </Button>
                  {blocked ? (
                    <BlockedAction reason={`Build on version ${theirs} first`}>
                      {propose}
                    </BlockedAction>
                  ) : (
                    propose
                  )}
                </>
              ) : null}
            </>
          ) : null
        }
      />
      <div className="relative flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 md:p-6">
        <Text className="max-w-prose text-pretty text-muted-foreground">
          {artworkIntro(label)}
          {state === "restricted" || readOnly || phone ? "" : DRAFT_NOTE}
        </Text>
        {state === "restricted" ? (
          <RestrictedNotice
            onPropose={() => openDialog(() => setSuggestOpen(true))}
          />
        ) : null}
        {readOnly ? (
          <ReadOnlyNotice version={shortVersion(version)}>
            {phone
              ? "Published versions are read-only. To add, replace or retire artwork, start a draft of the theme on a larger screen."
              : "Published versions are read-only. Start a draft of the theme to add, replace or retire artwork."}
          </ReadOnlyNotice>
        ) : null}
        {phone && canEdit && !readOnly ? (
          <PhoneReadOnlyNote>
            Change artwork on a larger screen. Here you can look through it.
          </PhoneReadOnlyNote>
        ) : null}
        {blocked ? (
          <Alert variant="warning" data-design-notice="conflict">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>
              {conflictBy?.themes ? (
                <>
                  <PersonName
                    person={conflictBy.themes}
                    line={`Published version ${theirs}`}
                  />{" "}
                  published version {theirs} while you were editing
                </>
              ) : (
                <>Version {theirs} was published while you were editing</>
              )}
            </AlertTitle>
            <AlertDescription>
              <p>
                Version {theirs} retired Streak. Your draft is kept and will be
                proposed as {proposed}.{" "}
                {phone
                  ? `On a larger screen you can build on ${theirs} to take its change in before you propose.`
                  : `Build on ${theirs} to take its change in before you propose.`}
              </p>
              {phone ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    history.record();
                    setPieces((current) =>
                      current.map((entry) =>
                        entry.piece.id === THEIRS_RETIRED && !entry.change
                          ? { ...entry, change: "retired" }
                          : entry,
                      ),
                    );
                    setRebased(true);
                  }}
                >
                  Build on version {theirs}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        ) : null}
        {state === "conflict" && rebased ? (
          <Alert variant="success">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>Your draft now builds on version {theirs}</AlertTitle>
            <AlertDescription>
              Streak is retired as in {theirs}. Nothing of yours was
              overwritten.
            </AlertDescription>
          </Alert>
        ) : null}
        {sendFailed && !sent ? (
          <PartError
            title={`Version ${proposed} was not sent for review`}
            description="Atlas could not reach the design store. Your artwork changes are kept here; nothing was lost."
            onRetry={() => {
              setSendFailed(false);
              setSent(true);
            }}
          />
        ) : null}
        {sent ? (
          <Alert variant="success">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>Version {proposed} is waiting for review</AlertTitle>
            <AlertDescription>
              Nothing changes for stories or documents until it is published.
            </AlertDescription>
          </Alert>
        ) : null}
        {pieces.length === 0 ? (
          <div className="grid place-items-center py-10" data-design-empty="">
            <EmptyState
              icon={<Images aria-hidden="true" />}
              title="No artwork in this theme yet"
              description={
                <span className="block text-pretty">
                  Story and document designs draw without pictures until artwork
                  is added.
                </span>
              }
              actions={
                editable ? (
                  <Button
                    data-action="add-artwork"
                    onClick={() => openDialog(() => setDialog({ mode: "add" }))}
                  >
                    <Plus aria-hidden="true" />
                    Add artwork
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className={GRID} aria-label="Artwork of this draft">
            {pieces.map((entry) => {
              const retired = entry.change === "retired";
              return (
                <li
                  key={entry.piece.id}
                  className={cn(
                    cardVariants(),
                    "flex flex-col overflow-hidden rounded-sm",
                  )}
                  data-artwork={entry.piece.id}
                  data-retired={retired ? "" : undefined}
                >
                  <div className={cn(retired && "opacity-50")}>
                    <ArtworkPicture
                      piece={entry.piece}
                      inset={entry.piece.kind === "Logo" ? "p-3" : "p-0"}
                      className="border-b border-border"
                    />
                  </div>
                  <span className="flex flex-col gap-0.5 p-3">
                    <span className="flex min-h-6 items-center justify-between gap-2">
                      <span
                        className={cn(
                          "text-body font-medium text-foreground",
                          retired && "line-through",
                        )}
                      >
                        {entry.piece.label}
                      </span>
                      {entry.change ? (
                        <Badge
                          variant={retired ? "warning" : "secondary"}
                          data-change-badge={entry.change}
                        >
                          {sayChange(entry)}
                        </Badge>
                      ) : blocked && entry.piece.id === THEIRS_RETIRED ? (
                        <Badge variant="warning" data-change-badge="theirs">
                          Retired in {theirs}
                        </Badge>
                      ) : null}
                    </span>
                    <span className="text-caption text-muted-foreground">
                      {entry.piece.usedBy === undefined
                        ? entry.piece.kind
                        : retired
                          ? `${entry.piece.kind} · ${plural(entry.piece.usedBy, "layout", "layouts")} will be flagged`
                          : `${entry.piece.kind} · in ${plural(entry.piece.usedBy, "layout", "layouts")}`}
                    </span>
                  </span>
                  {editable ? (
                    <span className="flex flex-wrap gap-2 px-3 pb-3">
                      {retired ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            update(
                              entry.piece.id,
                              ({ change: _c, ...rest }) => rest,
                            )
                          }
                        >
                          Undo retire
                          <span className="sr-only"> {entry.piece.label}</span>
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              openDialog(() =>
                                setDialog({
                                  mode: "replace",
                                  id: entry.piece.id,
                                }),
                              )
                            }
                          >
                            Replace picture
                            <span className="sr-only">
                              {" "}
                              of {entry.piece.label}
                            </span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              openDialog(() => setRetiring(entry.piece.id))
                            }
                          >
                            Retire
                            <span className="sr-only">
                              {" "}
                              {entry.piece.label}
                            </span>
                          </Button>
                        </>
                      )}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <PieceDialog
        key={dialog ? (dialog.mode === "add" ? "add" : dialog.id) : "closed"}
        dialog={dialog}
        taken={(id) => pieces.some((entry) => entry.piece.id === id)}
        label={(id) => pieces.find((e) => e.piece.id === id)?.piece.label ?? id}
        onClose={() => setDialog(null)}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onAdd={(piece) => {
          made.current.add(piece.src);
          change([...pieces, { piece, change: "added" }]);
          setDialog(null);
        }}
        onReplace={(id, src) => {
          made.current.add(src);
          update(id, (entry) => ({
            ...entry,
            piece: { ...entry.piece, src },
            change: entry.change === "added" ? "added" : "replaced",
            was: entry.was ?? entry.piece.src,
          }));
          setDialog(null);
        }}
      />
      <AlertDialog
        open={retiring !== null}
        onOpenChange={(open) => !open && setRetiring(null)}
      >
        <AlertDialogContent
          onCloseAutoFocus={focus.onCloseAutoFocus}
          data-dialog="retire"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              Retire {retiringPiece?.piece.label}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Designs keep drawing it until the version is approved. After that
              the documents and stories that name it are flagged so their owners
              can choose another piece. You can undo this while it is in the
              draft.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (retiring)
                  update(retiring, (entry) => ({
                    ...entry,
                    change: "retired",
                  }));
                setRetiring(null);
              }}
            >
              Retire piece
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ProposeDialog
        open={proposeOpen}
        onOpenChange={setProposeOpen}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        version={proposed}
        placeholder="A new cover for the autumn campaign."
        changes={changed.map((entry) => (
          <li
            key={entry.piece.id}
            className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
            data-change={entry.piece.id}
          >
            <span className="text-body">{entry.piece.label}</span>
            <span className="text-caption text-muted-foreground">
              {sayChange(entry)}
            </span>
          </li>
        ))}
        onSend={() => {
          setSent(true);
          setSendFailed(false);
          setProposeOpen(false);
        }}
      />
      <SuggestDialog
        open={suggestOpen}
        onOpenChange={setSuggestOpen}
        subject={`${label} artwork`}
        noun="artwork piece"
        placeholder="The harbour cover needs a version for dark slides."
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />
    </div>
  );
}

/** Add (a file, a name, a kind) or replace (a file) one piece. */
function PieceDialog({
  dialog,
  taken,
  label,
  onClose,
  onCloseAutoFocus,
  onAdd,
  onReplace,
  draftMode,
}: {
  /**
   * A theme draft's dialog (DG-328): the piece takes a file, a name and a kind (the splice's
   * defaults place it), the file limit is its kind's (DG-551), and `run` stores the picture and
   * writes the draft; it answers the words of a failure, or null once the draft holds the piece.
   * `kindOf` is the kind a piece to replace has now.
   */
  draftMode?: {
    run: (input: {
      file: File;
      name: string;
      kind: ArtworkKind;
      replace: string | null;
    }) => Promise<string | null>;
    kindOf: (id: string) => ArtworkKind;
    maxName: number;
  };
  dialog: { mode: "add" } | { mode: "replace"; id: string } | null;
  taken: (id: string) => boolean;
  label: (id: string) => string;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
  onAdd?: (piece: ArtworkPiece) => void;
  onReplace?: (id: string, src: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<ArtworkPiece["kind"]>("Line art");
  // What the person chose; until then the file says what the piece most likely is.
  const [chosenKind, setChosenKind] = useState<ArtworkKind | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // A double submit in one task finds no new render: the latch, not the state, blocks it.
  const submitting = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const preview = useMemo(
    () => (file ? URL.createObjectURL(file) : null),
    [file],
  );
  // A submitted preview becomes the piece's picture: the editor owns it from then on.
  const kept = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (preview && kept.current !== preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const open = dialog !== null;
  useEffect(() => {
    if (open) return;
    setFile(null);
    setTitle("");
    setChosenKind(null);
    setSubmitted(false);
    setBusy(false);
    setFailed(null);
    submitting.current = false;
  }, [open]);
  const add = dialog?.mode === "add";
  const pieceKind: ArtworkKind =
    chosenKind ??
    (dialog?.mode === "replace" && draftMode
      ? draftMode.kindOf(dialog.id)
      : likelyArtworkKind(file));
  const fileProblem = draftMode
    ? artworkFileRefusal(file, pieceKind)
    : fileRefusal(file);
  const id = draftMode ? (artworkSlug(title) ?? "") : slug(title);
  const nameProblem = !add
    ? null
    : !id
      ? "Give the piece a name."
      : draftMode && title.trim().length > draftMode.maxName
        ? `Use a name of at most ${draftMode.maxName} characters.`
        : taken(id)
          ? "Another piece already has this name."
          : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || submitting.current) return;
    setSubmitted(true);
    if (fileProblem || nameProblem || !file || !dialog) return;
    if (draftMode) {
      submitting.current = true;
      setBusy(true);
      setFailed(null);
      void draftMode
        .run({
          file,
          name: title.trim(),
          kind: pieceKind,
          replace: dialog.mode === "replace" ? dialog.id : null,
        })
        .then((words) => {
          submitting.current = false;
          setBusy(false);
          setFailed(words);
        });
      return;
    }
    if (!preview || !onAdd || !onReplace) return;
    const src = preview;
    kept.current = src;
    if (dialog.mode === "add") onAdd({ id, label: title.trim(), src, kind });
    else onReplace(dialog.id, src);
  };
  return (
    <Dialog open={dialog !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        data-dialog="artwork-piece"
      >
        <form onSubmit={submit} noValidate className="contents">
          <DialogHeader>
            <DialogTitle>
              {add
                ? "Add artwork"
                : `Replace the picture of ${dialog ? label(dialog.id) : ""}`}
            </DialogTitle>
            <DialogDescription>
              {add
                ? "Choose a picture file and name the piece. It joins the theme’s draft."
                : "Layouts and documents that use the piece keep their place and show the new picture once the version is approved."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label id="artwork-file-label">File</Label>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  id="artwork-file-button"
                  type="button"
                  aria-labelledby="artwork-file-label artwork-file-button"
                  variant="outline"
                  aria-describedby="artwork-file-help"
                  onClick={() => fileInput.current?.click()}
                >
                  <Upload aria-hidden="true" />
                  {file ? "Choose another file" : "Choose a file"}
                </Button>
                <span
                  className="min-w-0 truncate text-caption text-muted-foreground"
                  data-file-name=""
                >
                  {file ? file.name : "No file chosen"}
                </span>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept={draftMode ? DRAFT_ACCEPT : ACCEPT}
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setFailed(null);
                  event.target.value = "";
                }}
              />
              <p
                id="artwork-file-help"
                className={cn(
                  "text-caption",
                  (submitted || file) && fileProblem
                    ? "text-destructive-text"
                    : "text-muted-foreground",
                )}
                role={(submitted || file) && fileProblem ? "alert" : undefined}
                data-file-note=""
              >
                {(submitted || file) && fileProblem
                  ? fileProblem
                  : draftMode
                    ? "SVG, PNG, JPEG or WebP, up to 512 KB. A background or a photo up to 8 MB."
                    : "SVG or PNG, up to 1 MB."}
              </p>
              {failed ? (
                <p
                  className="text-caption text-destructive-text"
                  role="alert"
                  data-upload-error=""
                >
                  {failed}
                </p>
              ) : null}

              {preview && !fileProblem ? (
                <span
                  className="grid h-28 place-items-center overflow-hidden rounded-sm border border-border bg-muted p-2"
                  data-file-preview=""
                >
                  <PieceImage
                    src={preview}
                    name={file?.name ?? "Picture"}
                    className="max-h-full max-w-full object-contain"
                  />
                </span>
              ) : null}
            </div>
            {add ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="artwork-name">Name</Label>
                  <Input
                    id="artwork-name"
                    value={title}
                    placeholder="For example, Cover, harbour"
                    autoComplete="off"
                    aria-invalid={submitted && nameProblem ? true : undefined}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                  {submitted && nameProblem ? (
                    <p
                      className="text-caption text-destructive-text"
                      role="alert"
                    >
                      {nameProblem}
                    </p>
                  ) : null}
                </div>
                {draftMode ? null : (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="artwork-kind">Kind</Label>
                    <Select
                      value={kind}
                      onValueChange={(next) =>
                        setKind(next as ArtworkPiece["kind"])
                      }
                    >
                      <SelectTrigger id="artwork-kind" className="w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {KINDS.map((entry) => (
                          <SelectItem key={entry} value={entry}>
                            {entry}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </>
            ) : null}
            {draftMode ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="artwork-kind">Kind</Label>
                <Select
                  value={pieceKind}
                  onValueChange={(next) => setChosenKind(next as ArtworkKind)}
                >
                  <SelectTrigger id="artwork-kind" className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {THEME_ARTWORK_KINDS.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {ARTWORK_KIND_WORDS[entry]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" aria-disabled={busy || undefined}>
              {busy
                ? "Storing picture…"
                : add
                  ? "Add to draft"
                  : "Replace picture"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const DRAFT_NOTE =
  " Changes here are a draft until a design owner approves the version.";

/** What a card says of its picture: its kind when it has one, and the format it is stored in, never a default as a fact. */
function pictureWords(stored: DraftArtworkPiece["stored"]): string {
  const format =
    stored?.format && Object.hasOwn(FORMAT_WORDS, stored.format)
      ? `${FORMAT_WORDS[stored.format]} picture`
      : "Picture";
  // An element is every piece that names no kind, so only another kind is worth saying.
  const kind = artworkKindOf(stored);
  return kind === "element"
    ? format
    : `${ARTWORK_KIND_WORDS[kind]} · ${format}`;
}
const FORMAT_WORDS: Readonly<Record<ArtworkFormat, string>> = {
  svg: "SVG",
  png: "PNG",
  jpeg: "JPEG",
  webp: "WebP",
};

/** What the artwork screen is about, in one line. */
function artworkIntro(label: string): string {
  return `Artwork of the ${label} theme: covers, dividers, logos and line art its designs place.`;
}

/**
 * DG-328: the artwork of a theme draft, on the draft's own page (inside the theme editor). The
 * pieces are those of the draft's text; a person who may change the draft adds a piece (a file
 * and a name), replaces a piece's picture, or retires a piece after confirming. Each change
 * stores the picture first and then writes the piece into the text as one splice, so the page's
 * autosave, If-Match and conflict banners apply. A failure writes nothing and says why; one only
 * Source can change offers Source at the place. Phones draw no control and say where to change.
 */
export function ThemeDraftArtwork({
  text,
  target,
  editable,
  note,
  phone,
  label,
  inUse,
  onOpenSource,
  query = "",
}: {
  /** The draft's text as the editor draws it. */
  text: string;
  /** The draft as the splices write it (`apply` records the editor's history). */
  target: ArtworkTarget;
  /** The Form changes the draft here, and not on a phone. */
  editable: boolean;
  /** Why nothing here changes (View, a reader), when it does not. */
  note: string | null;
  phone: boolean;
  label: string;
  inUse?: readonly string[];
  /** Opens the page's Source on the artwork block; absent without a Source. */
  onOpenSource?: () => void;
  /** DG-608: the editor's search; only the pieces it finds are listed. */
  query?: string;
}) {
  const pieces = useMemo(() => artworkPiecesOf(text), [text]);
  const [dialog, setDialog] = useState<
    { mode: "add" } | { mode: "replace"; id: string } | null
  >(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  const [refused, setRefused] = useState<
    (ArtworkOutcome & { ok: false; at: string }) | null
  >(null);
  // A piece retired in this page's life comes back as it was (until the page reloads, even
  // across a tab switch or a trip to Source); one retired before has no memory to restore.
  const was = { current: retiredMemoryOf(target.documentId) };
  // Bumped when the dialog closes: an upload that finishes after that writes nothing.
  const dialogRun = useRef(0);
  const focus = useReturnFocus();
  const all = pieces ?? [];
  const rowMarks = useRowChecks()?.marks ?? [];
  const shown = all.filter((entry) =>
    matchesQuery(query, [entry.slug, entry.label]),
  );
  // `artwork:` is written as something other than pieces: only Source can mend it, so the Form
  // offers neither the empty state nor Add (a picture would be stored for nothing).
  const sourceOnly = pieces !== null && artworkIsSourceOnly(text);
  const canAdd = editable && !sourceOnly;
  const taken = (id: string) => all.some((entry) => entry.slug === id);
  // A refusal speaks of the text it met; once the text moves on, so does the note.
  const refusal = refused && refused.at === text ? refused : null;
  const keep = (result: ArtworkOutcome): string | null => {
    if (result.ok) {
      setRefused(null);
      return null;
    }
    // A failed upload or file shows where it was chosen; a write the text refused shows here.
    if (
      result.kind === "upload" ||
      result.kind === "file" ||
      result.kind === "name" ||
      result.kind === "taken" ||
      result.kind === "no-document"
    )
      return result.message;
    setRefused({ ...result, at: target.text() });
    return null;
  };
  const run = async (input: {
    file: File;
    name: string;
    kind: ArtworkKind;
    replace: string | null;
  }) => {
    const mine = dialogRun.current;
    const cancelled = () => dialogRun.current !== mine;
    const result = input.replace
      ? await replaceArtwork(target, {
          slug: input.replace,
          file: input.file,
          kind: input.kind,
          cancelled,
        })
      : await addArtwork(target, {
          name: input.name,
          file: input.file,
          kind: input.kind,
          inUse,
          cancelled,
        });
    // A cancelled run is over whatever it answered: no note, no write, nothing left to close.
    // (Unmounting mid-upload, for example a tab switch, is not a cancel: the add still lands.)
    if (cancelled()) return null;
    const words = keep(result);
    // The text refused after the picture was stored: close the dialog and say so in the page.
    if (words === null) setDialog(null);
    return words;
  };
  const open = (next: NonNullable<typeof dialog>) => {
    focus.remember();
    setDialog(next);
  };
  const retiringPiece = all.find((entry) => entry.slug === retiring);

  return (
    <section
      className="mt-6 flex flex-col gap-3"
      aria-label="Artwork"
      data-artwork-section=""
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-2">
        <h3 className="text-subtitle font-semibold text-foreground">Artwork</h3>
        {canAdd && all.length ? (
          <Button
            size="sm"
            variant="outline"
            data-action="add-artwork"
            onClick={() => open({ mode: "add" })}
          >
            <Plus aria-hidden="true" />
            Add artwork
          </Button>
        ) : null}
      </div>
      <Text className="text-pretty text-caption text-muted-foreground">
        {artworkIntro(label)}
        {editable
          ? " Changes here are a draft until a design owner approves the version."
          : ""}
      </Text>
      {note ? <PhoneReadOnlyNote>{note}</PhoneReadOnlyNote> : null}
      {phone && !note ? (
        <PhoneReadOnlyNote>
          Change artwork on a larger screen. Here you can look through it.
        </PhoneReadOnlyNote>
      ) : null}
      {pieces === null && !editable && phone ? null : pieces === null &&
        !editable ? (
        <Alert variant="warning" data-artwork-unreadable="">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>
            The artwork of this draft cannot be read from its text.
          </AlertDescription>
        </Alert>
      ) : pieces === null ? (
        <Alert variant="warning" data-artwork-unreadable="">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>The artwork cannot be read from this text</AlertTitle>
          <AlertDescription>
            <p>The draft’s text has a mistake. Fix it in Source.</p>
            {onOpenSource ? (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={onOpenSource}
                data-open-source=""
              >
                <FileCode2 aria-hidden="true" />
                Open in Source
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {refusal ? (
        <Alert
          variant="warning"
          role="status"
          data-artwork-refusal={refusal.kind}
        >
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>The artwork was not changed</AlertTitle>
          <AlertDescription>
            <p>{refusal.message}</p>
            {refusal.kind !== "changed" && onOpenSource ? (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={onOpenSource}
                data-open-source=""
              >
                <FileCode2 aria-hidden="true" />
                Open in Source
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {sourceOnly && !editable && phone ? null : sourceOnly && !editable ? (
        <Alert variant="warning" data-artwork-source-only="">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>
            This draft writes its artwork in a way the Form cannot list.
          </AlertDescription>
        </Alert>
      ) : sourceOnly ? (
        <Alert variant="warning" data-artwork-source-only="">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>The artwork can only be changed in Source</AlertTitle>
          <AlertDescription>
            <p>
              The draft’s text writes its artwork in a way the Form cannot add
              to. Change it in Source.
            </p>
            {onOpenSource ? (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={onOpenSource}
                data-open-source=""
              >
                <FileCode2 aria-hidden="true" />
                Open in Source
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {pieces !== null && !sourceOnly && all.length === 0 ? (
        <div className="grid place-items-center py-6" data-design-empty="">
          <EmptyState
            icon={<Images aria-hidden="true" />}
            title="No artwork in this theme yet"
            description={
              <span className="block text-pretty">
                Story and document designs draw without pictures until artwork
                is added.
              </span>
            }
            actions={
              canAdd ? (
                <Button
                  data-action="add-artwork"
                  onClick={() => open({ mode: "add" })}
                >
                  <Plus aria-hidden="true" />
                  Add artwork
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : shown.length ? (
        <ul className={GRID} aria-label="Artwork of this draft">
          {shown.map((entry) => {
            const picture = entry.image ?? was.current.get(entry.slug)?.image;
            const remembered = was.current.get(entry.slug)?.label;
            const name =
              entry.retired &&
              typeof remembered === "string" &&
              remembered.trim()
                ? remembered
                : entry.label;
            return (
              <li
                key={entry.slug}
                className={cn(
                  cardVariants(),
                  "flex flex-col overflow-hidden rounded-sm",
                )}
                data-artwork={entry.slug}
                data-retired={entry.retired ? "" : undefined}
              >
                <div className={cn(entry.retired && "opacity-50")}>
                  {picture ? (
                    <ArtworkPicture
                      piece={{
                        id: entry.slug,
                        label: name,
                        src: themeArtworkSrc(picture),
                        kind: "Line art",
                      }}
                      inset="p-0"
                      className="border-b border-border"
                    />
                  ) : (
                    <span className="grid aspect-video place-items-center border-b border-border bg-muted text-muted-foreground">
                      <Images aria-hidden="true" />
                    </span>
                  )}
                </div>
                <span className="flex flex-col gap-0.5 p-3">
                  <span className="flex min-h-6 items-center justify-between gap-2">
                    <span
                      className={cn(
                        "text-body font-medium text-foreground",
                        entry.retired && "line-through",
                      )}
                    >
                      {name}
                    </span>
                    {entry.retired ? (
                      <Badge variant="warning" data-change-badge="retired">
                        Retired
                      </Badge>
                    ) : null}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {entry.retired
                      ? "Retired in this draft"
                      : pictureWords(entry.stored)}
                  </span>
                  <RowCheck
                    mark={artworkMark(rowMarks, entry.slug)}
                    name={name}
                    className="pt-1"
                  />
                </span>
                {editable ? (
                  <span className="flex flex-wrap gap-2 px-3 pb-3">
                    {entry.retired ? (
                      // Only a piece retired in this session can come back: once the text holds
                      // `null`, the piece's mapping lives nowhere else (Source or a revision).
                      was.current.has(entry.slug) ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const result = undoRetireArtwork(
                              target,
                              entry.slug,
                              was.current.get(entry.slug),
                            );
                            keep(result);
                          }}
                        >
                          Undo retire
                          <span className="sr-only"> {name}</span>
                        </Button>
                      ) : (
                        <>
                          <span className="text-caption text-muted-foreground">
                            Restore it in Source.
                          </span>
                          {onOpenSource ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={onOpenSource}
                              data-open-source=""
                            >
                              <FileCode2 aria-hidden="true" />
                              Open in Source
                            </Button>
                          ) : null}
                        </>
                      )
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            open({ mode: "replace", id: entry.slug })
                          }
                        >
                          Replace picture
                          <span className="sr-only"> of {name}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            focus.remember();
                            setRetiring(entry.slug);
                          }}
                        >
                          Retire
                          <span className="sr-only"> {name}</span>
                        </Button>
                      </>
                    )}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      <PieceDialog
        key={dialog ? (dialog.mode === "add" ? "add" : dialog.id) : "closed"}
        dialog={dialog}
        taken={taken}
        label={(id) => all.find((e) => e.slug === id)?.label ?? id}
        onClose={() => {
          dialogRun.current += 1;
          setDialog(null);
        }}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        draftMode={{
          run,
          maxName: 80,
          kindOf: (id) =>
            artworkKindOf(all.find((entry) => entry.slug === id)?.stored),
        }}
      />
      <AlertDialog
        open={retiring !== null}
        onOpenChange={(next) => !next && setRetiring(null)}
      >
        <AlertDialogContent
          onCloseAutoFocus={focus.onCloseAutoFocus}
          data-dialog="retire"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Retire {retiringPiece?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Designs keep drawing it until the version is approved. After that,
              documents that use this theme and name it, or whose design places
              it, show a warning in their problems. You can still undo this
              until you reload the page; after that, restore it in Source.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (retiringPiece) {
                  was.current.set(retiringPiece.slug, retiringPiece.stored);
                  const result = retireArtwork(target, retiringPiece.slug);
                  if (!result.ok) was.current.delete(retiringPiece.slug);
                  keep(result);
                }
                setRetiring(null);
              }}
            >
              Retire piece
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
