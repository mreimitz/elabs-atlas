/**
 * DG-605: a design system's Artwork page (`#m/design/<system>/artwork`): the artwork grouped by
 * kind, a search, a light or dark ground switch, usage on every card and a detail drawer (both
 * grounds, anchoring, colours, usage, download, who added it). The page draws the `artwork` part
 * handed in as `part`; a value the server could not measure (null colours, usage or author) hides
 * its row. Its one write is `onAdd` (the "+", lead decision 2026-12-19): the caller adds the picture
 * to the person's theme draft (`system-artwork-upload.ts`). `catalog` is the catalog's own design
 * pieces as one more kind group (option C), so Design › Artwork's pieces show here too.
 */
import { useId, useRef, useState, type CSSProperties } from "react";
import {
  Button,
  EmptyState,
  IconButton,
  Input,
  SideDock,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { Copy, Download, Moon, Plus, Search, Sun } from "lucide-react";
import { useLayer } from "../shell/layer-stack";
import { ArtworkPicture } from "./design-overview";
import type { ArtworkPiece as DesignArtworkPiece } from "./design-fixtures";
import { WithTooltip } from "../shell/with-tooltip";
import { PersonButton } from "../managed/person-card";
import {
  anchoringLabel,
  decorationSnippet,
  filterArtwork,
  groundNote,
  usageAssetHref,
  usageDetail,
  usageLabel,
  type ArtworkKindGroup,
  type ArtworkPart,
  type ArtworkPiece,
  type Ground,
} from "./system-artwork-logos-model";
import { countsText, useSystemCounts } from "./system-counts";

/** A bare icon link that downloads a picture; the tooltip is its name. */
export function DownloadLink({
  href,
  filename,
  label = "Download",
}: {
  href: string;
  filename: string;
  label?: string;
}) {
  return (
    <WithTooltip label={label}>
      <Button variant="ghost" size="icon-sm" asChild>
        <a href={href} download={filename} aria-label={label}>
          <Download aria-hidden="true" />
        </a>
      </Button>
    </WithTooltip>
  );
}

/**
 * A piece as the Design area's tiles draw it (`ArtworkPicture`, DG-325): the piece's anchor is its
 * slug ("top-right"), its panel share and mirror come from the catalog. Only a logo's kind matters
 * to the drawing (clear space), so every other kind is drawn as line art.
 */
function pictureOf(piece: ArtworkPiece, ground: Ground): DesignArtworkPiece {
  const position = piece.anchor.position
    ?.trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
  return {
    id: piece.id,
    label: piece.label,
    src: piece.grounds[ground].url,
    kind: piece.kind.toLowerCase() === "logo" ? "Logo" : "Line art",
    ground,
    ...(position ? { anchor: position } : {}),
    ...(piece.panelShare ? { panelShare: piece.panelShare } : {}),
    ...(piece.mirrored ? { mirrored: true } : {}),
  };
}

/**
 * One picture on a ground, drawn like a Design tile; the caller sets the border around it. The
 * ground is the viewed system's own surface role (`theme`), so a system never shows another
 * system's colours.
 */
function Picture({
  piece,
  ground,
  theme,
  className,
}: {
  piece: ArtworkPiece;
  ground: Ground;
  theme?: string;
  className?: string;
}) {
  return (
    <ArtworkPicture
      piece={pictureOf(piece, ground)}
      ground={ground}
      theme={theme}
      inset={piece.kind.toLowerCase() === "logo" ? "p-3" : "p-0"}
      className={className}
    />
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2 text-caption">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-center gap-2">{children}</dd>
    </div>
  );
}

/** The detail drawer's content for one piece. */
export function ArtworkDetail({
  piece,
  theme,
  shared = false,
}: {
  piece: ArtworkPiece;
  /** A catalog piece: no system counts it, so it never says that its count is coming. */
  shared?: boolean;
  /** The viewed system's theme, whose surface roles draw the grounds. */
  theme?: string;
}) {
  const note = groundNote(piece);
  const waiting = countsText(useSystemCounts(), "value");
  return (
    <div className="flex flex-col gap-4" data-artwork-detail={piece.id}>
      <div className="grid grid-cols-2 gap-2">
        {(["dark", "light"] as const).map((ground) => (
          <Picture
            key={ground}
            piece={piece}
            ground={ground}
            theme={theme}
            className="rounded-md border border-border"
          />
        ))}
      </div>
      <dl className="flex flex-col gap-2">
        <Row label="Kind">
          {piece.kind.replace(/^./, (c) => c.toUpperCase())}
        </Row>
        <Row label="Anchored">{anchoringLabel(piece.anchor)}</Row>
        {piece.colours ? (
          <Row label="Colours">
            {piece.colours.swatches.map((hex) => (
              <span
                key={hex}
                role="img"
                aria-label={hex}
                title={hex}
                // The swatch is data (a #rrggbb the server checked), handed over as a variable.
                className="size-4 rounded-full border border-border bg-(--swatch)"
                style={{ "--swatch": hex } as CSSProperties}
              />
            ))}
            {piece.colours.followsTheme ? <span>follow the theme</span> : null}
            {!piece.colours.followsTheme &&
            piece.colours.swatches.length === 0 ? (
              <span className="text-muted-foreground">Not listed</span>
            ) : null}
          </Row>
        ) : null}
        {piece.usage ? (
          <Row label="Used by">
            <span className="flex flex-col gap-1" data-artwork-usage="">
              <span>{usageDetail(piece.usage)}</span>
              {piece.usage.assets.map((asset) => (
                <a
                  key={asset.id}
                  href={usageAssetHref(asset)}
                  className="focus-ring truncate underline-offset-2 hover:underline"
                  data-usage-asset={asset.id}
                >
                  {asset.title}
                </a>
              ))}
            </span>
          </Row>
        ) : waiting && !shared ? (
          <Row label="Used by">
            <span className="text-muted-foreground" data-artwork-usage="">
              {waiting}
            </span>
          </Row>
        ) : null}
        {piece.author ? (
          <Row label="Added by">
            <PersonButton
              person={{
                subjectId: piece.author.id,
                name: piece.author.name,
              }}
              place="other"
              line="Added this artwork"
            />
            {piece.author.name}
          </Row>
        ) : null}
      </dl>
      {note ? (
        <p className="text-caption text-muted-foreground">{note}</p>
      ) : null}
    </div>
  );
}

/** The drawer's copy: the placement a document writes for the piece, onto the clipboard. */
function CopyReference({ snippet }: { snippet: string }) {
  return (
    <IconButton
      label="Copy reference"
      icon={<Copy />}
      variant="ghost"
      size="icon-sm"
      data-artwork-copy=""
      onClick={() => {
        void navigator.clipboard
          .writeText(snippet)
          .then(() => toast.success("Reference copied"))
          .catch(() => toast.error("The reference could not be copied."));
      }}
    />
  );
}

/** The "+": one hidden file input, the picture handed to `onAdd`; its refusal shows below. */
function AddArtwork({ onAdd }: { onAdd: (file: File) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await onAdd(file);
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "The picture could not be added. Try again.",
      );
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <>
      <IconButton
        label="Add artwork"
        icon={busy ? <Spinner /> : <Plus />}
        variant="ghost"
        size="icon-sm"
        disabled={busy}
        onClick={() => input.current?.click()}
      />
      <input
        ref={input}
        type="file"
        hidden
        tabIndex={-1}
        accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
        data-artwork-upload=""
        onChange={(event) => void choose(event.currentTarget.files?.[0])}
      />
    </>
  );
}

export function SystemArtworkPage({
  part,
  catalog = null,
  theme,
  onAdd,
  initialSelected = null,
  initialGround = "light",
}: {
  part: ArtworkPart;
  /** The viewed system's theme name; its surface roles draw the grounds (default: corporate). */
  theme?: string;
  /** The catalog's design pieces as one more group (`catalogArtworkGroup`), or null. */
  catalog?: ArtworkKindGroup | null;
  /** Adds a picture to the person's theme draft; absent where they may not (no "+"). */
  onAdd?: (file: File) => Promise<void>;
  initialSelected?: string | null;
  initialGround?: Ground;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [ground, setGround] = useState<Ground>(initialGround);
  const [selected, setSelected] = useState<string | null>(initialSelected);
  const searchId = useId();
  const kinds = catalog ? [...part.kinds, catalog] : part.kinds;
  const groups = filterArtwork(kinds, { query, kind });
  const piece =
    kinds.flatMap((group) => group.pieces).find((p) => p.id === selected) ??
    null;
  const waiting = countsText(useSystemCounts());
  const usageOf = (item: ArtworkPiece, group: string) =>
    usageLabel(item.usage) ?? (group === catalog?.kind ? null : waiting);
  const snippet = piece ? decorationSnippet(piece) : null;
  // The drawer is an app layer: Escape closes it, as it closes the details panel (keymap.ts).
  useLayer(piece !== null, "artwork-detail", () => setSelected(null));

  if (part.total === 0 && !catalog)
    return (
      <EmptyState
        title="No artwork yet"
        description="Artwork added to this design system's theme appears here."
        actions={onAdd ? <AddArtwork onAdd={onAdd} /> : undefined}
      />
    );

  return (
    <div className="flex min-h-0 flex-1" data-system-page="artwork">
      <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              aria-label="Find artwork"
              placeholder="Find artwork"
              value={query}
              autoComplete="off"
              className="ps-9"
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
          <ToggleGroup
            type="single"
            aria-label="Kind"
            value={kind ?? "all"}
            onValueChange={(value) =>
              // Re-pressing the chosen kind keeps it; "All" is a kind of its own.
              value && setKind(value === "all" ? null : value)
            }
          >
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            {kinds.map((group) => (
              <ToggleGroupItem key={group.kind} value={group.kind}>
                {group.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {/* A toggle: one fixed name, its state in aria-pressed (pressed: the dark ground). */}
          <IconButton
            label="Dark ground"
            icon={ground === "dark" ? <Moon /> : <Sun />}
            variant="ghost"
            size="icon-sm"
            aria-pressed={ground === "dark"}
            data-ground-switch={ground}
            onClick={() => setGround(ground === "dark" ? "light" : "dark")}
          />
          {onAdd ? <AddArtwork onAdd={onAdd} /> : null}
        </div>
        {groups.length === 0 ? (
          <EmptyState
            title="No artwork matches"
            description="Try another word or kind."
          />
        ) : (
          groups.map((group) => (
            <section
              key={group.kind}
              aria-labelledby={`${searchId}-${group.kind}`}
              data-artwork-kind={group.kind}
              className="flex flex-col gap-2"
            >
              <h2
                id={`${searchId}-${group.kind}`}
                className="flex items-baseline gap-2 text-subtitle"
              >
                {group.label}
                <span className="text-caption text-muted-foreground">
                  {group.pieces.length === group.count
                    ? group.count
                    : `${group.count} · showing ${group.pieces.length}`}
                </span>
              </h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
                {group.pieces.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-artwork-card={item.id}
                      aria-pressed={selected === item.id}
                      onClick={() =>
                        setSelected(selected === item.id ? null : item.id)
                      }
                      className={cn(
                        "focus-ring flex w-full flex-col overflow-hidden rounded-lg border border-border bg-card text-start",
                        selected === item.id && "border-primary",
                      )}
                    >
                      <Picture
                        piece={item}
                        ground={ground}
                        theme={theme}
                        className="border-b border-border"
                      />
                      <span className="flex flex-col p-2">
                        <span className="text-label">{item.label}</span>
                        {usageOf(item, group.kind) ? (
                          <span className="text-caption text-muted-foreground">
                            {usageOf(item, group.kind)}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
      <SideDock
        title={piece?.label ?? "Artwork"}
        open={piece !== null}
        onOpenChange={(open) => !open && setSelected(null)}
        headerActions={
          piece ? (
            <>
              <DownloadLink
                href={piece.download.url}
                filename={piece.download.filename}
              />
              {snippet ? <CopyReference snippet={snippet} /> : null}
            </>
          ) : null
        }
      >
        {piece ? (
          <ArtworkDetail
            piece={piece}
            theme={theme}
            shared={catalog?.pieces.includes(piece)}
          />
        ) : null}
      </SideDock>
    </div>
  );
}
