/**
 * DG-168: the catalog page's Design shelf. The release's Design pieces (brand artwork for
 * documents, never diagram nodes), each on a page thumbnail where its defaults place it, with
 * its family, placement and the directive that places it. Read from the bundled release catalog,
 * the same text the hosted catalog API and the MCP catalog tools serve.
 *
 * DG-178 (owner decisions 2026-10-19): the shelf shows each piece's current picture (the
 * tenant's own once an administrator replaced it), and is also the Explorer's Design folder
 * (`DESIGN_VENDOR`). An administrator replaces a piece's picture with an SVG or PNG file, undoes
 * the last change or restores the release's picture; the change applies at once in every
 * document. Anyone else sees no control.
 *
 * An administrator also adds a piece (a picture and a name, `Add piece`, confirmed as a
 * replacement is) and retires one (`Retire`, confirmed): a retired piece leaves the shelf, the
 * Insert menu and the catalog, documents naming it draw nothing there and are flagged, and its
 * card stays on the shelf for administrators only, marked Retired, with Undo to bring it back.
 */
import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  ConfirmDialog,
  Heading,
  Input,
  Label,
  Text,
} from "@elabs-ai/components-ui";
import {
  Archive,
  ArrowRight,
  ImagePlus,
  ImageUp,
  RotateCcw,
  Sparkles,
  Undo2,
} from "lucide-react";
import { decorationSnippet } from "../../server/managed/design-catalog.mjs";
import { catalogHosted } from "./catalog-source";
import { DESIGN_PIECES, designPieces, type DesignPiece } from "./design-catalog";
import {
  designOverrides,
  designPictureUrl,
  useDesignOverrides,
  type DesignPieceChange,
  type DesignRetiredPiece,
} from "./design-overrides";
import { DesignPagePreview } from "./design-preview";
import { DECORATION_ANCHOR_LABELS } from "./design-labels";

/** The Explorer folder's name in the browser route (`vendor=design`); no catalog vendor uses it. */
export const DESIGN_VENDOR = "design";

export const DESIGN_SHELF_LABELS = {
  // Owner report 2026-10-19: one name everywhere (the Explorer folder, the sidebar, the
  // breadcrumb, the Insert menu): "Document artwork".
  title: "Document artwork",
  description:
    "Brand pictures placed on document pages: streaks, data lines, swooshes. Insert one from the editor's Insert menu.",
  families: {
    streak: "Streak",
    "data-lines": "Data lines",
    swoosh: "Swoosh",
    background: "Background",
    logo: "Logo",
  },
  bleeds: "runs to the edge",
  dark: "for dark pages",
  changed: "Changed",
  replace: "Replace picture",
  undo: "Undo",
  restore: "Restore original",
  saving: "Saving…",
  browseAll: "Browse all",
  openInDesign: "Open in Design",
  notice:
    "Changes apply at once to every document that uses a piece. Pictures are SVG or PNG.",
  confirmTitle: (label: string) => `Replace the picture of ${label}?`,
  confirmBody: (file: string) =>
    `${file} replaces it in every document that uses the piece, the templates included, as soon as you confirm. Undo brings the old picture back.`,
  confirmReplace: "Replace in every document",
  wrongType: "Choose an SVG or PNG file.",
  tooLarge: "The file is larger than 2 MB; use a smaller picture.",
  requirements:
    "SVG or PNG with a transparent background, at most 2 MB; drawn wide for a streak, square for a wash.",
  insertHint: "Insert › Document artwork in a document",
  add: "Add piece",
  addTitle: "Add a design piece?",
  addBody: (file: string) =>
    `${file} becomes a new piece of Document artwork, offered in every document's Insert menu as soon as you confirm. Retire takes it out again.`,
  addName: "Name",
  addConfirm: "Add to Document artwork",
  nameMissing: "Give the piece a name.",
  retire: "Retire",
  retired: "Retired",
  retireTitle: (label: string) => `Retire ${label}?`,
  retireBody:
    "It leaves Document artwork and the Insert menu. Documents that use it, the templates included, draw nothing in its place and show a warning. Undo brings it back.",
  retireConfirm: "Retire from every document",
} as const;

const L = DESIGN_SHELF_LABELS;

const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`;

/** A picked SVG or PNG file, or the reason it cannot be used. */
function pickedPicture(picked: File): { file: File } | { error: string } {
  if (!/^image\/(svg\+xml|png)$/.test(picked.type)) return { error: L.wrongType };
  if (picked.size > 2 * 1024 * 1024) return { error: L.tooLarge };
  return { file: picked };
}

/** Runs one change at a time, with its busy state and error message. */
function useChange() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (step: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await step();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function ChangeStatus({ busy, error }: { busy: boolean; error: string | null }) {
  return (
    <>
      {busy ? (
        <Text variant="caption" tone="muted" role="status">
          {L.saving}
        </Text>
      ) : null}
      {error ? (
        <Text variant="caption" role="alert" className="text-destructive">
          {error}
        </Text>
      ) : null}
    </>
  );
}

/**
 * A retired piece as its card shows it: the release's own entry, or an added piece's name and
 * the defaults every added piece has.
 */
function retiredCard(retired: DesignRetiredPiece): DesignPiece {
  const own = DESIGN_PIECES.find((piece) => piece.slug === retired.slug);
  if (own) return own;
  return {
    name: `design/${retired.slug}`,
    slug: retired.slug,
    label: retired.label ?? retired.slug,
    description: "",
    family: "background",
    anchor: "top-right",
    bleed: false,
    size: 0.4,
    tone: "light",
    format: retired.mediaType === "image/png" ? "png" : "svg",
    source: "Added by an administrator",
    curated: false,
    tags: [],
    aliases: [],
    src: designPictureUrl(retired.slug),
  };
}

function DesignCard({
  piece,
  change,
  editable,
  retired,
}: {
  piece: DesignPiece;
  change: DesignPieceChange | undefined;
  editable: boolean;
  /** The piece is retired (shown to administrators only, with Undo). */
  retired?: DesignRetiredPiece;
}) {
  const width = Math.round(piece.size * 100);
  const changed = Boolean(change?.revision);
  return (
    <li
      data-slot="design-piece"
      data-name={piece.name}
      data-changed={changed ? "true" : "false"}
      data-retired={retired ? "true" : undefined}
      className="flex min-w-0 flex-col gap-2"
    >
      <DesignPagePreview
        src={designPictureUrl(piece.slug)}
        at={piece.anchor}
        size={piece.size}
        bleed={piece.bleed}
        tone={piece.tone}
        label={`${piece.label}, ${DECORATION_ANCHOR_LABELS[piece.anchor].toLowerCase()}`}
        className="w-full"
      />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <Text className="truncate font-medium">{piece.label}</Text>
          {retired ? (
            <Badge variant="outline" data-slot="design-piece-retired">
              {L.retired}
            </Badge>
          ) : changed ? (
            <Badge variant="outline" data-slot="design-piece-changed">
              {L.changed}
            </Badge>
          ) : null}
        </div>
        <Text variant="meta" tone="muted">
          {L.families[piece.family]} · {DECORATION_ANCHOR_LABELS[piece.anchor]}{" "}
          · {width}%{piece.bleed ? `, ${L.bleeds}` : ""}
          {piece.tone === "dark" ? ` · ${L.dark}` : ""}
        </Text>
        <Text
          variant="caption"
          tone="muted"
          className="block truncate"
          title={decorationSnippet(piece.slug)}
        >
          {L.insertHint}
        </Text>
      </div>
      {editable && retired ? (
        <RetiredControls piece={piece} retired={retired} />
      ) : editable ? (
        <PieceControls piece={piece} change={change} />
      ) : null}
    </li>
  );
}

/** An administrator's controls for one piece's picture. */
function PieceControls({
  piece,
  change,
}: {
  piece: DesignPiece;
  change: DesignPieceChange | undefined;
}) {
  const file = useRef<HTMLInputElement>(null);
  const { busy, error, setError, run } = useChange();
  // Owner walk-through 2026-10-19: a chosen file is previewed on the page and confirmed before
  // it replaces the picture everywhere.
  const [chosen, setChosen] = useState<{ file: File; url: string } | null>(
    null,
  );
  const [retiring, setRetiring] = useState(false);
  useEffect(() => {
    if (!chosen) return;
    return () => URL.revokeObjectURL(chosen.url);
  }, [chosen]);
  return (
    <div data-slot="design-piece-controls" className="flex flex-col gap-1">
      <input
        ref={file}
        type="file"
        accept="image/svg+xml,image/png,.svg,.png"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-design-file={piece.slug}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (!picked) return;
          const usable = pickedPicture(picked);
          if ("error" in usable) {
            setError(usable.error);
            return;
          }
          setError(null);
          setChosen({ file: picked, url: URL.createObjectURL(picked) });
        }}
      />
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => file.current?.click()}
          aria-label={`${L.replace}: ${piece.label}`}
          data-design-action="replace"
        >
          <ImageUp aria-hidden="true" />
          {L.replace}
        </Button>
        {change?.canUndo ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(() => designOverrides.undoArt(piece.slug))}
            aria-label={`${L.undo}: ${piece.label}`}
            data-design-action="undo"
          >
            <Undo2 aria-hidden="true" />
            {L.undo}
          </Button>
        ) : null}
        {change?.revision ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(() => designOverrides.restoreArt(piece.slug))
            }
            aria-label={`${L.restore}: ${piece.label}`}
            data-design-action="restore"
          >
            <RotateCcw aria-hidden="true" />
            {L.restore}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => setRetiring(true)}
          aria-label={`${L.retire}: ${piece.label}`}
          data-design-action="retire"
        >
          <Archive aria-hidden="true" />
          {L.retire}
        </Button>
      </div>
      {retiring ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setRetiring(false)}
          tone="destructive"
          title={L.retireTitle(piece.label)}
          description={L.retireBody}
          confirmLabel={L.retireConfirm}
          onConfirm={() => {
            setRetiring(false);
            void run(() => designOverrides.retirePiece(piece.slug));
          }}
        />
      ) : null}
      {chosen ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setChosen(null)}
          title={L.confirmTitle(piece.label)}
          description={
            <span className="flex flex-col gap-3">
              <DesignPagePreview
                src={chosen.url}
                at={piece.anchor}
                size={piece.size}
                bleed={piece.bleed}
                tone={piece.tone}
                className="w-40"
              />
              <span>{L.confirmBody(chosen.file.name)}</span>
            </span>
          }
          confirmLabel={L.confirmReplace}
          onConfirm={() => {
            const { file: picked } = chosen;
            setChosen(null);
            void run(() => designOverrides.replaceArt(piece.slug, picked));
          }}
        />
      ) : null}
      <ChangeStatus busy={busy} error={error} />
    </div>
  );
}

/** An administrator's Undo for a retired piece's card. */
function RetiredControls({
  piece,
  retired,
}: {
  piece: DesignPiece;
  retired: DesignRetiredPiece;
}) {
  const { busy, error, run } = useChange();
  return (
    <div data-slot="design-piece-controls" className="flex flex-col gap-1">
      {retired.canUndo ? (
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(() => designOverrides.undoPiece(piece.slug))}
            aria-label={`${L.undo}: ${piece.label}`}
            data-design-action="undo-retire"
          >
            <Undo2 aria-hidden="true" />
            {L.undo}
          </Button>
        </div>
      ) : null}
      <ChangeStatus busy={busy} error={error} />
    </div>
  );
}

/**
 * An administrator's Add piece: a picked SVG or PNG file, previewed where an added piece starts
 * (top right), named and confirmed as a replacement is.
 */
function AddPiece() {
  const file = useRef<HTMLInputElement>(null);
  const { busy, error, setError, run } = useChange();
  const [chosen, setChosen] = useState<{ file: File; url: string } | null>(
    null,
  );
  const [name, setName] = useState("");
  useEffect(() => {
    if (!chosen) return;
    return () => URL.revokeObjectURL(chosen.url);
  }, [chosen]);
  const close = () => {
    setChosen(null);
    setName("");
    setError(null);
  };
  return (
    <div data-slot="design-add" className="flex flex-col gap-1">
      <input
        ref={file}
        type="file"
        accept="image/svg+xml,image/png,.svg,.png"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-design-file="new"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (!picked) return;
          const usable = pickedPicture(picked);
          if ("error" in usable) {
            setError(usable.error);
            return;
          }
          setError(null);
          setName(picked.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
          setChosen({ file: picked, url: URL.createObjectURL(picked) });
        }}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => file.current?.click()}
        data-design-action="add"
      >
        <ImagePlus aria-hidden="true" />
        {L.add}
      </Button>
      {chosen ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && close()}
          title={L.addTitle}
          description={
            <span className="flex flex-col gap-3">
              <DesignPagePreview
                src={chosen.url}
                at="top-right"
                size={0.4}
                bleed={false}
                tone="light"
                className="w-40"
              />
              <span>{L.addBody(chosen.file.name)}</span>
            </span>
          }
          confirmLabel={L.addConfirm}
          loading={busy}
          onConfirm={() => {
            if (!name.trim()) {
              setError(L.nameMissing);
              return;
            }
            const { file: picked } = chosen;
            void run(() => designOverrides.addPiece(name.trim(), picked)).then(
              (ok) => ok && close(),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="design-add-name">{L.addName}</Label>
            <Input
              id="design-add-name"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              data-design-field="name"
            />
            <ChangeStatus busy={false} error={error} />
          </div>
        </ConfirmDialog>
      ) : (
        <ChangeStatus busy={busy} error={error} />
      )}
    </div>
  );
}

/**
 * One piece as the Explorer's detail panel shows it: the shelf's own card and controls, never
 * the catalog entry editor, which refuses the reserved `design` vendor (owner report 2026-10-20).
 */
export function DesignPieceDetail({ name }: { name: string }) {
  const overrides = useDesignOverrides();
  const piece = designPieces().find((candidate) => candidate.name === name);
  if (!piece) return null;
  return (
    <div data-slot="design-piece-detail" className="flex flex-col gap-3">
      <ul className="flex flex-col">
        <DesignCard
          piece={piece}
          change={overrides.pieces.get(piece.slug)}
          editable={overrides.editable}
        />
      </ul>
      <Text variant="meta" tone="muted">
        {piece.description}
      </Text>
      {overrides.editable ? (
        <Text variant="caption" tone="muted" data-slot="design-shelf-notice">
          {L.notice} {L.requirements}
        </Text>
      ) : null}
    </div>
  );
}

/**
 * The Design shelf. On the catalog page (`browseHref`) it is one row, as every vendor's shelf, and
 * links to the Design folder; the folder itself (`all`) shows every piece.
 */
export function DesignShelf({
  all = false,
  browseHref,
}: {
  all?: boolean;
  browseHref?: string;
}) {
  const overrides = useDesignOverrides();
  const current = designPieces();
  // Retired pieces stay on the shelf for administrators, with Undo.
  const retired = overrides.editable ? [...overrides.retired.values()] : [];
  if (current.length === 0 && retired.length === 0 && !overrides.editable)
    return null;
  const headingId = "catalog-shelf-design";
  return (
    <section
      data-slot="catalog-shelf"
      data-vendor="design"
      data-shelf={all ? "all" : undefined}
      aria-labelledby={headingId}
      className="hairline-rails @container flex flex-col gap-4 px-6 py-8"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          data-slot="tile-plate"
          className="hairline-corners flex size-12 shrink-0 items-center justify-center"
        >
          <Sparkles className="size-6 text-muted-foreground" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <Heading id={headingId} level={3} size="subtitle">
            {L.title}
          </Heading>
          <Text variant="meta" tone="muted" className="tabular-nums">
            {pieces(current.length)} · {L.description}
          </Text>
          {overrides.editable ? (
            <Text variant="caption" tone="muted" data-slot="design-shelf-notice">
              {L.notice} {L.requirements}
            </Text>
          ) : null}
        </div>
        {overrides.editable ? <AddPiece /> : null}
        {/* DG-325: the artwork's home is the Design area (hosted Atlas only has one). */}
        {catalogHosted() ? (
          <Button asChild variant="ghost" size="sm" className="shrink-0">
            <a href="#m/design/artwork" data-slot="design-shelf-open-design">
              {L.openInDesign}
              <ArrowRight aria-hidden="true" />
            </a>
          </Button>
        ) : null}
        {browseHref && !all ? (
          <Button asChild variant="ghost" size="sm" className="shrink-0">
            <a href={browseHref} data-slot="design-shelf-browse">
              {L.browseAll}
              <ArrowRight aria-hidden="true" />
            </a>
          </Button>
        ) : null}
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-5">
        {current.map((piece) => (
          <DesignCard
            key={piece.name}
            piece={piece}
            change={overrides.pieces.get(piece.slug)}
            editable={overrides.editable}
          />
        ))}
        {retired.map((gone) => {
          const piece = retiredCard(gone);
          return (
            <DesignCard
              key={piece.name}
              piece={piece}
              change={overrides.pieces.get(piece.slug)}
              editable
              retired={gone}
            />
          );
        })}
      </ul>
    </section>
  );
}
