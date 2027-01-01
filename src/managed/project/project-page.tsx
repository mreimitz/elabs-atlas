/**
 * The project page (DG-260 to DG-263; owner decision 2026-11-02, "a document with a margin",
 * the product page's family, DG-311): one column read like a document, with its facts in a
 * margin. No tabs: everything a visitor asks of a project is on the one page.
 *
 * The header is a document's hero: the logo (while editing, a menu behind it: Upload a logo…,
 * Choose a logo…, Remove the logo), the name with its type badge, the summary as the dek, and
 * a byline (the owner with their avatar, the stage, the followers, when it last changed). Below
 * 58 rem the margin follows the text, and the byline offers the way down to it.
 *
 * The text column holds About (the document that describes the project, read in place), the
 * pictures and the releases. While editing, a part not set is one quiet row (its kind icon, what
 * it is, Choose… and New…), and a part that is set keeps its section with Replace…, New…, Open
 * and Remove on the document's row. The margin holds People (the owner, the contributors with
 * the date they joined, the open applications, the followers with Follow), Stage (the four
 * stages in a column, Archive… for the owner), Links, Products, Related, Tags, Attributes and
 * Used in; while editing, the same sections take their fields.
 *
 * YAML is the source of truth: a field written here goes through `writeProjectKeys` into the
 * document text (`markdownTextActions`), so Source and the Form stay one document and undo
 * works; the server resolves names and pictures (`getProject`) once the head is saved.
 */
import {
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type ReactNode,
} from "react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  Textarea,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import {
  ArrowDown,
  ImagePlus,
  LibraryBig,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { PROJECT_TYPES, type DocumentKind, type ProjectType } from "../guards";
import { usePageRead } from "../page-cache";
import { useDocumentChanges } from "../document-changes";
import { IMAGE_PAGE_LABELS } from "../image-asset-page";
import { managedClient } from "../store";
import { useManagedSession } from "../session";
import { PersonButton } from "../person-card";
import { isAdministratorSession } from "../../settings/settings-tabs";
import { useShownManagedDocument } from "../document-store";
import { useMarkdownText } from "../markdown-document-workspace";
import {
  markdownTextActions,
  markdownTextStore,
} from "../editing/use-managed-editing";
import { ASSET_ACCEPT } from "../document-assets";
import { kindListIcon } from "../asset-kinds";
import { createPromoteKeys } from "../authoring/image-promote";
import { afterCreate, documentCreateBody } from "../create-target";
import { USED_IN_LABELS, usedInHref } from "../used-in";
import {
  FigureGalleryScope,
  PictureFigureButton,
} from "../figures/figure-lightbox";
import { UsedInSection } from "../used-in-panel";
import type { ProfilePageProps } from "../profile/profile-area";
import {
  PROFILE_EMPTY_ROW,
  PROFILE_EMPTY_ROW_ICON,
  PROFILE_EMPTY_ROW_LABEL,
  PROFILE_FACTS_GRID,
  PROFILE_FACT_LABEL,
  PROFILE_FACT_VALUE,
  PROFILE_COLUMNS,
  PROFILE_INLINE_FIELD,
  PROFILE_MARGIN_BESIDE,
  PROFILE_MARGIN_PANEL,
  PROFILE_LOGO_MARK,
  PROFILE_PHONE_TARGET,
  PROFILE_ROW_ACTIONS,
  PROFILE_TEXT_ACTION,
  PROFILE_UNDERLINE_FIELD,
  ProfileHeader,
  ProfilePageFrame,
  ProfileSection,
} from "../profile/profile-page";
import { Organizer } from "../profile/organizer";
import { WithTooltip } from "../../shell/with-tooltip";
import { appendUnique } from "../profile/organizer-order";
import { ProfileGlyph } from "../profile/profile-picture";
import { listedProductIcon } from "../profile/product-icon";
import { ResolvePending, assetVersion, useAssetPicture } from "./asset-read";
import { uploadIntoFolder } from "../profile/profile-upload";
import { usePickDocument } from "../profile/use-pick-document";
import { updatedOn } from "../product/product-page-model";
import { releaseNotesDocument } from "../../settings/release-notes-document";
import { prefersReducedMotion } from "../../motion";
import { projectPickRequest, type ProjectPickField } from "./project-pick";
import { TagEditor, useItemTags } from "../item-tags";
import {
  PROJECT_LIMITS,
  PROJECT_LINK_KINDS,
  PROJECT_LINK_KIND_LABELS,
  PROJECT_STAGE_LABELS,
  PROJECT_TYPE_LABELS,
  readProjectDraft,
  writeProjectKeys,
  type ProjectDraft,
  type ProjectLink,
  type ProjectLinkKind,
  type ProjectPatch,
} from "./project-descriptor";
import type { ProjectResolved } from "./project-guards";
import { InlineDocument } from "./inline-document";
import { ProjectPeople } from "./project-people";
import { ProjectFollowButton } from "./project-follow";
import { ProjectReleases } from "./project-releases";
import { mayMoveStage } from "./project-board-model";
import {
  ProjectStageStepper,
  useProjectStage,
  type ProjectStageState,
} from "./project-stage-stepper";
import {
  attributeText,
  projectPageModel,
  type AssetView,
  type PersonView,
  type PictureView,
  type ProjectPageModel,
} from "./project-view";

export const PROJECT_PAGE_LABELS = {
  page: (name: string) => `Project ${name}`,
  untitled: "Untitled project",
  /** DG-665: the line on the byline owner's card. */
  ownerLine: "Owner",
  stage: "Stage",
  type: "Type",
  name: "Project name",
  namePlaceholder: "Project name",
  summary: "Summary",
  summaryPlaceholder: "Add one or two sentences about the project",
  someone: "someone",
  owner: (name: string) => `Owner ${name}`,
  followers: (n: number) => (n === 1 ? "1 follower" : `${n} followers`),
  updated: (when: string) => `Updated ${when}`,
  factsJump: "People, stage and facts",
  nothingYet:
    "Nothing here yet. Edit in the toolbar adds a logo, a summary, documentation, pictures and releases; people, links and tags live in the margin.",
  unreadable:
    "The project file cannot be read as it stands. Fix it in Source; the page shows the last version that could be read.",
  unwritable:
    "This change could not be written into the project file. Fix the file in Source first.",
  logo: "Logo",
  logoMenu: "Change the logo",
  uploadLogo: "Upload a logo…",
  chooseLogo: "Choose a logo…",
  removeLogo: "Remove the logo",
  uploading: "Uploading…",
  links: "Links",
  linkLabel: "Label",
  linkUrl: "Address",
  linkKind: "Kind",
  linkKindNone: "No kind",
  removeLink: (n: number) => `Remove link ${n}`,
  noLinks: "No links yet.",
  addLink: "Add a link…",
  about: "About",
  aboutSlot: "About: a document that describes the project",
  openDocument: "Open the document",
  choose: "Choose…",
  replace: "Replace…",
  create: "New…",
  open: "Open",
  remove: "Remove",
  createName: (project: string, slot: string) => `${project} – ${slot}`,
  createFailed: "The new document could not be made. Try again.",
  releases: "Releases",
  releasesSlot: "Releases: the document that holds the release notes",
  pictures: "Pictures",
  picturesSlot: "Pictures: screenshots and figures, in the order shown",
  addPictures: "Add pictures…",
  galleryOrder: "The page shows the pictures in this order.",
  products: "Products",
  noProducts: "No products yet.",
  addProduct: "Add a product…",
  tags: "Tags",
  addTag: "Add tag",
  related: "Related",
  noRelated: "Nothing related yet.",
  addRelated: "Add a diagram or document…",
  attributes: "Attributes",
  attributesInSource: "Attributes are edited in Source.",
  untitledAsset: "Untitled document",
  restricted: "You cannot open this document.",
} as const;

const L = PROJECT_PAGE_LABELS;

/** A later resolve arrives a moment after the head changes: coalesce quick edits. */
const RESOLVE_DELAY_MS = 400;

/** The resolve as the page cache keeps it: the answer and its read tag (none after a command). */
interface ResolvedAnswer {
  value: ProjectResolved;
  etag: string | null;
}

/**
 * The server's resolved project. DG-338: the first read starts at once; only a later one (a new
 * head revision or reference) waits for the pause. The answer is remembered (`page-cache.ts`),
 * so a page shown again paints at once and asks again in the background with the answer's read
 * tag (the `ETag` header; the body's `etag` stays the edits' `If-Match` token); `replace` keeps a
 * command's answer as the remembered one, untagged, so the next read is a whole one.
 */
function useProjectResolved(
  documentId: string | null,
  key: string,
): {
  resolved: ProjectResolved | null;
  pending: boolean;
  replace: (value: ProjectResolved) => void;
  reload: () => void;
} {
  const { state, retry, replace } = usePageRead<ResolvedAnswer>(
    documentId === null ? null : ["project", documentId],
    {
      read: (signal) =>
        managedClient().getProjectTagged(documentId ?? "", signal),
      readIfChanged: (etag, signal) =>
        managedClient().getProjectIfChanged(documentId ?? "", etag, signal),
      etagOf: (answer) => answer.etag,
    },
    { version: key, delayMs: RESOLVE_DELAY_MS },
  );
  const replaceValue = useCallback(
    (value: ProjectResolved) => replace({ value, etag: null }),
    [replace],
  );
  return {
    resolved: state.kind === "ready" ? state.value.value : null,
    pending: state.kind === "loading",
    replace: replaceValue,
    reload: retry,
  };
}

const textPath = () => markdownTextStore.get().path;

/**
 * The resolve's version: the head revision, and the references only once they differ from the
 * ones the head's text first named. DG-338: the page mounts before its text is shown, and the
 * server resolves the head, not the shown text, so the text's arrival asks nothing more; a new
 * head or an edited reference asks again (after the pause).
 */
function useResolveVersion(
  path: string,
  head: string,
  references: string,
): string {
  const shownPath = useSyncExternalStore(
    markdownTextStore.subscribe,
    textPath,
    textPath,
  );
  // The references the head's text first named, kept per head in state: a new head (or the
  // first shown text) records its own during render, React's way of adjusting state to a
  // changed prop, so no render ever writes outside React and none waits a commit to ask.
  const [first, setFirst] = useState<{
    head: string;
    references: string;
  } | null>(null);
  const shown = shownPath === path;
  if (shown && first?.head !== head) setFirst({ head, references });
  if (!shown || first?.head !== head) return `${head}|`;
  return first.references === references ? `${head}|` : `${head}|${references}`;
}

/** The last draft that could be read, so a half-typed Source line does not empty the page. */
function useDraft(text: string): { draft: ProjectDraft; unreadable: boolean } {
  const good = useRef<ProjectDraft | null>(null);
  return useMemo(() => {
    const draft = readProjectDraft(text);
    if (draft.problem === null) {
      good.current = draft;
      return { draft, unreadable: false };
    }
    return { draft: good.current ?? draft, unreadable: true };
  }, [text]);
}

function assetTitle(asset: AssetView): string {
  return asset.title ?? L.untitledAsset;
}

/**
 * DG-338 (pages in one hop): the `atlasKind` a page link hands the link layer for `asset`. The
 * kind the resolve names; while the resolve is on its way and has not named this asset yet,
 * `null` (the generic Atlas icon, no read, never a guessed kind's); only an asset no resolve
 * named (the route unavailable) is left to the layer, which reads its document for the icon.
 */
export function assetLinkKind(
  asset: Pick<AssetView, "kind" | "status">,
  resolvePending: boolean,
): DocumentKind | null | undefined {
  if (asset.kind !== null) return asset.kind;
  return resolvePending && asset.status === null ? null : undefined;
}

/** A referenced document by its title, through the shared link layer. */
export function AssetLink({ asset }: { asset: AssetView }) {
  // DG-338: the icon draws the kind the resolve names, so a related page reads no document.
  const pending = useContext(ResolvePending);
  if (asset.status === "restricted")
    return <Text tone="muted">{L.restricted}</Text>;
  return (
    <SurfaceLink
      href={usedInHref(asset.documentId)}
      data-project-asset={asset.documentId}
      atlasKind={assetLinkKind(asset, pending)}
      className="inline-flex max-w-full min-w-0 items-center rounded-sm text-body"
    >
      <span className="truncate">{assetTitle(asset)}</span>
    </SurfaceLink>
  );
}

/** One picture of the gallery: the image on a 4:3 tile, its caption under it. */
export function PictureTile({
  picture,
  link = true,
  at = 0,
}: {
  picture: PictureView;
  /** Opens the picture in the lightbox (the read page); the organizer draws it without. */
  link?: boolean;
  /** Its place in the gallery. */
  at?: number;
}) {
  // DG-338: one request at the version the project's resolve names.
  const { picture: shown } = useAssetPicture(picture);
  const src = shown.status === "ready" ? shown.src : null;
  const caption = picture.caption || picture.title || "";
  const body = (
    <>
      <span className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md bg-muted">
        {src ? (
          <img
            src={src}
            alt={picture.alt ?? ""}
            draggable={false}
            className="size-full object-cover"
          />
        ) : null}
      </span>
      {caption ? (
        <Text variant="meta" tone="muted" className="truncate">
          {caption}
        </Text>
      ) : null}
    </>
  );
  if (!link)
    return (
      <div
        data-project-picture={picture.documentId}
        className="flex min-w-0 flex-col gap-1.5"
      >
        {body}
      </div>
    );
  return (
    <PictureFigureButton
      at={at}
      src={src}
      alt={picture.alt ?? ""}
      title={caption || undefined}
      // DG-314 (owner 2026-11-04): the credit shows in the full-size view, not on the tile.
      provenance={
        picture.credit ? IMAGE_PAGE_LABELS.credit(picture.credit) : undefined
      }
      href={usedInHref(picture.documentId)}
      data-project-picture={picture.documentId}
      label={caption || L.untitledAsset}
      className="flex w-full min-w-0 flex-col gap-1.5 rounded-md font-normal no-underline"
    >
      {body}
    </PictureFigureButton>
  );
}

/**
 * The links while editing: per link its label, its address and its kind, each an underlined
 * field of the margin as the product page's facts are (DG-311), the × beside the label.
 */
function LinksEditor({
  links,
  onChange,
  disabled,
}: {
  links: readonly ProjectLink[];
  onChange: (links: ProjectLink[]) => void;
  disabled?: boolean;
}) {
  const set = (index: number, patch: Partial<ProjectLink>) =>
    onChange(
      links.map((link, i) => (i === index ? { ...link, ...patch } : link)),
    );
  return (
    <div data-slot="project-links-editor" className="flex flex-col gap-3">
      {links.length > 0 ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {links.map((link, index) => (
            <li
              key={index}
              className="flex min-w-0 flex-col gap-1 border-t border-rule py-3 first:border-t-0 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 items-start gap-1">
                <Input
                  aria-label={`${L.linkLabel} ${index + 1}`}
                  placeholder={L.linkLabel}
                  value={link.label}
                  maxLength={PROJECT_LIMITS.linkLabel}
                  disabled={disabled}
                  className={cn(PROFILE_UNDERLINE_FIELD, "min-w-0 flex-1")}
                  onChange={(event) =>
                    set(index, { label: event.target.value })
                  }
                />
                <WithTooltip label={L.removeLink(index + 1)}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="-me-2 max-sm:-my-2.5 max-sm:size-11"
                    aria-label={L.removeLink(index + 1)}
                    disabled={disabled}
                    onClick={() =>
                      onChange(links.filter((_, i) => i !== index))
                    }
                  >
                    <X aria-hidden="true" />
                  </Button>
                </WithTooltip>
              </div>
              <Input
                aria-label={`${L.linkUrl} ${index + 1}`}
                placeholder="https://"
                type="url"
                inputMode="url"
                value={link.url}
                maxLength={PROJECT_LIMITS.linkUrl}
                disabled={disabled}
                className={cn(
                  PROFILE_UNDERLINE_FIELD,
                  "min-w-0 text-muted-foreground",
                )}
                onChange={(event) => set(index, { url: event.target.value })}
              />
              <Select
                value={link.kind ?? "none"}
                disabled={disabled}
                onValueChange={(value) =>
                  set(index, {
                    kind: value === "none" ? null : (value as ProjectLinkKind),
                  })
                }
              >
                <SelectTrigger
                  aria-label={`${L.linkKind} ${index + 1}`}
                  className={cn(
                    PROFILE_UNDERLINE_FIELD,
                    "w-auto min-w-0 gap-1 self-start text-muted-foreground",
                  )}
                >
                  <SelectValue>
                    {link.kind
                      ? PROJECT_LINK_KIND_LABELS[link.kind]
                      : L.linkKindNone}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{L.linkKindNone}</SelectItem>
                  {PROJECT_LINK_KINDS.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {PROJECT_LINK_KIND_LABELS[kind]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </li>
          ))}
        </ul>
      ) : (
        <Text variant="caption" tone="muted">
          {L.noLinks}
        </Text>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn("-ms-2 self-start", PROFILE_PHONE_TARGET)}
        disabled={disabled || links.length >= PROJECT_LIMITS.links}
        onClick={() => onChange([...links, { label: "", url: "", kind: null }])}
      >
        <Plus aria-hidden="true" />
        {L.addLink}
      </Button>
    </div>
  );
}

/** Whether a link's label already says its kind ("GitHub", a GitHub link): the kind is not repeated. */
function labelNamesKind(link: ProjectLink): boolean {
  return (
    link.kind !== null &&
    link.label.trim().toLowerCase() ===
      PROJECT_LINK_KIND_LABELS[link.kind].toLowerCase()
  );
}

/** The links read: each through the shared link layer, its kind after it unless the label says it. */
export function LinkList({ links }: { links: readonly ProjectLink[] }) {
  return (
    <ul className="m-0 flex min-w-0 list-none flex-col gap-1.5 p-0">
      {links.map((link, index) => (
        <li key={`${index}-${link.url}`} className="min-w-0">
          <SurfaceLink
            href={link.url}
            className="inline-flex max-w-full items-center rounded-sm text-body"
          >
            <span className="truncate">{link.label || link.url}</span>
          </SurfaceLink>
          {link.kind && !labelNamesKind(link) ? (
            <Text variant="meta" tone="muted" as="span" className="ms-1.5">
              {PROJECT_LINK_KIND_LABELS[link.kind]}
            </Text>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** A quiet button that opens the file chooser (the gallery's Add pictures…). */
function PictureButton({
  label,
  multiple,
  busy,
  disabled,
  onFiles,
}: {
  label: string;
  multiple?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={ASSET_ACCEPT}
        multiple={multiple}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={PROFILE_PHONE_TARGET}
        disabled={disabled || busy}
        onClick={() => input.current?.click()}
      >
        <ImagePlus aria-hidden="true" />
        {busy ? L.uploading : label}
      </Button>
    </>
  );
}

/**
 * The header's logo while editing: the logo as the page shows it (or the kind's glyph), and
 * behind it a menu with Upload a logo… (an Image asset in the project folder), Choose a logo…
 * (any picture the person may read) and Remove the logo.
 */
function LogoMenu({
  image,
  uploading,
  onUpload,
  onChoose,
  onRemove,
}: {
  image: PictureView | null;
  uploading: boolean;
  onUpload: (files: File[]) => void;
  onChoose: () => void;
  onRemove: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const set = image !== null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-slot="project-logo-menu"
            data-state={set ? "set" : "empty"}
            aria-label={L.logoMenu}
            aria-busy={uploading || undefined}
            className={cn(
              PROFILE_LOGO_MARK,
              "cursor-pointer outline-1 outline-offset-4 outline-[color:var(--rule-strong)] outline-dashed hover:bg-accent focus-visible:focus-ring",
            )}
          >
            <ProjectLogo image={image} />
            {/* The pencil says the mark is the control (the mock's badge). */}
            <span
              aria-hidden="true"
              className="absolute -end-2 -bottom-2 flex size-5.5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs"
            >
              <Pencil className="size-3" />
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            disabled={uploading}
            onSelect={() => file.current?.click()}
          >
            <Upload aria-hidden="true" />
            {uploading ? L.uploading : L.uploadLogo}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onChoose}>
            <LibraryBig aria-hidden="true" />
            {L.chooseLogo}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {/* P4: library gap — DropdownMenuItem has no destructive variant; Remove the logo
              relies on its icon and its words, and Undo brings the logo back. */}
          <DropdownMenuItem disabled={!set} onSelect={onRemove}>
            <Trash2 aria-hidden="true" />
            {L.removeLogo}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={file}
        type="file"
        accept={ASSET_ACCEPT}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) onUpload(files.slice(0, 1));
        }}
      />
    </>
  );
}

/** The project's logo at the hero's size, or the kind's glyph while it has none. */
function ProjectLogo({ image }: { image: PictureView | null }) {
  // DG-338: while the resolve is on its way the logo waits for the version it names, instead of
  // asking the document first and then reading again; once named, that version is its one read.
  const pending = useContext(ResolvePending);
  return (
    <ProfileGlyph
      mark="any"
      profile={{
        iconDocumentId:
          image !== null &&
          image.status !== "restricted" &&
          !(pending && image.status === null)
            ? image.documentId
            : null,
        iconPublicationId: image?.publicationId ?? null,
        iconVersion: image !== null ? assetVersion(image) : null,
        kind: "project",
      }}
    />
  );
}

/** The quiet line under the title: the owner, the stage, the followers, when it last changed. */
export function Byline({
  owner,
  stage,
  followerCount,
  updatedAt,
}: {
  owner: PersonView | null;
  stage: ProjectStageState | null;
  followerCount: number | null;
  updatedAt: string | undefined;
}) {
  const updated = updatedOn(updatedAt);
  const items: ReactNode[] = [];
  if (owner)
    items.push(
      <span key="owner" data-part="owner">
        {L.owner(owner.displayName ?? L.someone)}
      </span>,
    );
  if (stage)
    items.push(
      <span key="stage" data-project-stage={stage.shown}>
        {PROJECT_STAGE_LABELS[stage.shown]}
      </span>,
    );
  if (followerCount !== null)
    items.push(
      <span key="followers" data-part="followers">
        {L.followers(followerCount)}
      </span>,
    );
  if (updated) items.push(<span key="updated">{L.updated(updated)}</span>);
  if (items.length === 0) return null;
  return (
    <p
      data-part="byline"
      className="m-0 flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground"
    >
      {owner ? (
        <PersonButton
          person={{
            subjectId: owner.id,
            name: owner.displayName ?? L.someone,
          }}
          place="owner"
          line={L.ownerLine}
        />
      ) : null}
      {items.map((item, index) => (
        <span key={index} className="flex items-center">
          {index > 0 ? (
            <span aria-hidden="true" className="me-2">
              ·
            </span>
          ) : null}
          {item}
        </span>
      ))}
    </p>
  );
}

function jumpToFacts(from: HTMLElement) {
  const aside = from
    .closest("[data-slot='project-page']")
    ?.querySelector<HTMLElement>("[data-slot='project-facts']");
  if (!aside) return;
  aside.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "start",
  });
  aside.focus({ preventScroll: true });
}

type MainSlot = "about" | "gallery" | "releases";

const SLOT_KIND = { about: "doc", gallery: "image", releases: "doc" } as const;

/** A part of the text column not set yet: one quiet row with what it is and how to set it. */
function EmptySlotRow({
  slot,
  label,
  actions,
}: {
  slot: MainSlot;
  label: string;
  actions: ReactNode;
}) {
  const Icon = kindListIcon(SLOT_KIND[slot]);
  return (
    <div
      data-slot="project-slot"
      data-field={slot}
      data-state="empty"
      className={PROFILE_EMPTY_ROW}
    >
      <Icon aria-hidden="true" className={PROFILE_EMPTY_ROW_ICON} />
      <span className={PROFILE_EMPTY_ROW_LABEL}>{label}</span>
      <div className={PROFILE_ROW_ACTIONS}>{actions}</div>
    </div>
  );
}

/** While editing, the document a part names: its icon, its title, and the ways to change it. */
function DocumentRow({
  asset,
  label,
  actions,
}: {
  asset: AssetView;
  label: string;
  actions: ReactNode;
}) {
  const Icon = kindListIcon(asset.kind ?? "doc");
  return (
    <div
      data-slot="project-document-row"
      className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1"
    >
      <Icon aria-hidden="true" className={PROFILE_EMPTY_ROW_ICON} />
      <span className="min-w-0 flex-1 truncate text-body">
        <span className="sr-only">{label}: </span>
        {asset.status === "restricted" ? L.restricted : assetTitle(asset)}
      </span>
      <div className={PROFILE_ROW_ACTIONS}>{actions}</div>
    </div>
  );
}

/** A text-column action of the edit rows: a quiet button with a hidden suffix naming the part. */
function RowAction({
  label,
  part,
  disabled,
  onClick,
}: {
  label: string;
  part: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={PROFILE_PHONE_TARGET}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
      <span className="sr-only"> {part}</span>
    </Button>
  );
}

export default function ProjectPage({
  path,
  form,
  readOnly,
}: ProfilePageProps) {
  const shown = useShownManagedDocument(path);
  const session = useManagedSession();
  const text = useMarkdownText();
  const { draft, unreadable } = useDraft(text);
  const document = shown?.document ?? null;
  const references = [
    draft.image,
    draft.about,
    draft.releases,
    ...draft.gallery,
    ...draft.products,
    ...draft.related,
    draft.owner,
    ...draft.contributors.map((c) => c.subject),
  ].join(",");
  const {
    resolved,
    pending: resolvePending,
    replace: replaceResolved,
    reload: reloadResolved,
  } = useProjectResolved(
    document?.id ?? null,
    useResolveVersion(path, document?.headRevisionId ?? "", references),
  );
  const model: ProjectPageModel = useMemo(
    () => projectPageModel(draft, resolved?.project ?? null),
    [draft, resolved],
  );
  // DG-338: the About document shown inline changed elsewhere: ask the resolve again.
  useDocumentChanges([model.about?.documentId], reloadResolved);
  const edit = form && !readOnly && !unreadable;
  const canEdit = !readOnly && !unreadable;
  // DG-319: a project's tags are its folder's tags, edited like every item's; the page reads
  // them for whoever may edit it (a reader sees the tags the project read returns).
  const folderTags = useItemTags(
    canEdit && document ? { kind: "folder", id: document.folderId } : null,
  );
  const shownTags =
    folderTags.status === "ready" ? folderTags.tags : model.tags;
  const me = session?.subject.id ?? null;
  const member = mayMoveStage(me, false, resolved?.project ?? null);
  const mayChange = mayMoveStage(
    me,
    isAdministratorSession(session),
    resolved?.project ?? null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState<"logo" | "gallery" | null>(null);
  const [creating, setCreating] = useState<"about" | "releases" | null>(null);
  const keys = useMemo(() => createPromoteKeys(() => crypto.randomUUID()), []);
  const { pick, dialog } = usePickDocument(document?.id ?? null);
  const name = model.name || L.untitled;

  const write = (patch: ProjectPatch) => {
    const next = writeProjectKeys(markdownTextStore.get().text, patch);
    if (next === null) {
      setNotice(L.unwritable);
      return;
    }
    setNotice(null);
    markdownTextActions.setText(next);
  };
  const current = () => readProjectDraft(markdownTextStore.get().text);

  const upload = async (files: File[], into: "logo" | "gallery") => {
    if (!document) return;
    setUploading(into);
    try {
      const outcome = await uploadIntoFolder(managedClient(), keys, {
        documentId: document.id,
        folderId: document.folderId,
        files,
      });
      const problems = [...outcome.problems];
      if (into === "logo") {
        const first = outcome.documentIds[0];
        if (first) write({ image: first });
      } else {
        const { list, skipped } = appendUnique(
          current().gallery,
          outcome.documentIds,
          PROJECT_LIMITS.gallery,
        );
        if (outcome.documentIds.length > 0) write({ gallery: list });
        if (skipped > 0)
          problems.push(
            `${skipped} more did not fit: a gallery holds at most ${PROJECT_LIMITS.gallery} pictures.`,
          );
      }
      setNotice(problems.length > 0 ? problems.join(" ") : null);
    } finally {
      setUploading(null);
    }
  };

  const pickFor = (field: ProjectPickField) =>
    document ? pick(projectPickRequest(field, document.folderId)) : null;
  const pickInto = (key: "image" | "about" | "releases") => {
    void pickFor(key)?.then((id) => {
      if (id !== null) write({ [key]: id });
    });
  };
  const pickAppend = (key: "products" | "related") => {
    void pickFor(key)?.then((id) => {
      if (id === null) return;
      const { list } = appendUnique(current()[key], [id], PROJECT_LIMITS[key]);
      write({ [key]: list });
    });
  };
  const swapIn = (field: ProjectPickField) => () =>
    pickFor(field) ?? Promise.resolve(null);

  /** New…: a document in the project's folder, named after the project, opened to write. */
  const create = async (slot: "about" | "releases") => {
    if (!document || creating !== null) return;
    const title = L.createName(name, slot === "about" ? L.about : L.releases);
    setCreating(slot);
    try {
      const created = await managedClient().createDocument(
        documentCreateBody(
          title,
          document.folderId,
          slot === "releases" ? releaseNotesDocument([], title) : undefined,
        ),
      );
      write({ [slot]: created.id });
      afterCreate(document.folderId, created.id).open();
    } catch {
      toast.error(L.createFailed);
    } finally {
      setCreating(null);
    }
  };

  const stage = useProjectStage(
    document && model.stage
      ? {
          documentId: document.id,
          name,
          stage: model.stage,
          etag: resolved?.etag ?? null,
        }
      : null,
  );

  if (!document) return null;
  const movable = !edit && !readOnly && mayChange;
  const owner: PersonView | null = model.owner;
  const titleOf = (id: string, list: readonly AssetView[]) => {
    const found = list.find((asset) => asset.documentId === id);
    return found ? assetTitle(found) : L.untitledAsset;
  };

  const bodyContent =
    model.about !== null || model.gallery.length > 0 || model.releases !== null;
  const main = edit || bodyContent || canEdit;

  const docActions = (
    slot: "about" | "releases",
    asset: AssetView,
  ): ReactNode => {
    const part = slot === "about" ? L.about : L.releases;
    return (
      <>
        <RowAction
          label={L.replace}
          part={part}
          onClick={() => pickInto(slot)}
        />
        <RowAction
          label={L.create}
          part={part}
          disabled={creating !== null}
          onClick={() => void create(slot)}
        />
        {asset.status !== "restricted" ? (
          <Button
            asChild
            variant="ghost"
            size="sm"
            className={PROFILE_PHONE_TARGET}
          >
            <a href={usedInHref(asset.documentId)}>
              {L.open}
              <span className="sr-only"> {part}</span>
            </a>
          </Button>
        ) : null}
        <RowAction
          label={L.remove}
          part={part}
          onClick={() => write({ [slot]: null })}
        />
      </>
    );
  };

  const about = model.about ? (
    <div
      data-slot="project-slot"
      data-field="about"
      data-state="set"
      className="min-w-0"
    >
      <ProfileSection variant="eyebrow" title={L.about}>
        {edit ? (
          <DocumentRow
            asset={model.about}
            label={L.about}
            actions={docActions("about", model.about)}
          />
        ) : null}
        <div data-slot="project-about" className="min-w-0">
          <InlineDocument asset={model.about} retry />
        </div>
        {!edit && model.about.status !== "restricted" ? (
          <SurfaceLink
            href={usedInHref(model.about.documentId)}
            // DG-338 (pages in one hop): the link's icon draws the kind the resolve names, and
            // while the resolve is on its way the generic Atlas icon (no guessed kind), so the
            // section's one read stays its text; only an About no resolve named reads its
            // document for it.
            atlasKind={assetLinkKind(model.about, resolvePending)}
            className="self-start rounded-sm text-meta"
          >
            {L.openDocument}
          </SurfaceLink>
        ) : null}
      </ProfileSection>
    </div>
  ) : null;

  const pictures =
    model.gallery.length > 0 ? (
      <div
        data-slot="project-slot"
        data-field="gallery"
        data-state="set"
        className="min-w-0"
      >
        <ProfileSection
          variant="eyebrow"
          title={L.pictures}
          action={
            edit ? (
              <PictureButton
                label={L.addPictures}
                multiple
                busy={uploading === "gallery"}
                disabled={uploading !== null}
                onFiles={(files) => void upload(files, "gallery")}
              />
            ) : null
          }
        >
          {edit ? (
            <>
              <Text variant="meta" tone="muted">
                {L.galleryOrder}
              </Text>
              <Organizer
                ids={model.gallery.map((picture) => picture.documentId)}
                label={L.pictures}
                layout="grid"
                variant="row"
                nameOf={(id) => titleOf(id, model.gallery)}
                render={(id) => {
                  const picture = model.gallery.find(
                    (item) => item.documentId === id,
                  );
                  return picture ? (
                    <PictureTile picture={picture} link={false} />
                  ) : null;
                }}
                onChange={(gallery) => write({ gallery })}
                pick={swapIn("gallery")}
                disabled={uploading !== null}
              />
            </>
          ) : (
            <FigureGalleryScope at={-1}>
              <ul
                aria-label={L.pictures}
                data-slot="project-gallery"
                className="m-0 grid list-none grid-cols-2 gap-4 p-0 sm:grid-cols-3"
              >
                {model.gallery.map((picture, at) => (
                  <li key={picture.documentId} className="min-w-0">
                    <PictureTile picture={picture} at={at} />
                  </li>
                ))}
              </ul>
            </FigureGalleryScope>
          )}
        </ProfileSection>
      </div>
    ) : null;

  const releases = model.releases ? (
    <div
      data-slot="project-slot"
      data-field="releases"
      data-state="set"
      className="min-w-0"
    >
      <ProjectReleases
        name={name}
        releases={model.releases}
        mayAdd={!edit && !readOnly && mayChange}
        limit={3}
        lead={
          edit ? (
            <DocumentRow
              asset={model.releases}
              label={L.releases}
              actions={docActions("releases", model.releases)}
            />
          ) : null
        }
      />
    </div>
  ) : null;

  const emptySlots: MainSlot[] = edit
    ? (
        [
          model.about === null ? "about" : null,
          model.gallery.length === 0 ? "gallery" : null,
          model.releases === null ? "releases" : null,
        ] as const
      ).filter((slot): slot is MainSlot => slot !== null)
    : [];

  const emptyRows =
    emptySlots.length > 0 ? (
      <div
        data-slot="project-empty-slots"
        className="flex min-w-0 flex-col border-b border-rule"
      >
        {emptySlots.map((slot) =>
          slot === "gallery" ? (
            <EmptySlotRow
              key={slot}
              slot={slot}
              label={L.picturesSlot}
              actions={
                <PictureButton
                  label={L.addPictures}
                  multiple
                  busy={uploading === "gallery"}
                  disabled={uploading !== null}
                  onFiles={(files) => void upload(files, "gallery")}
                />
              }
            />
          ) : (
            <EmptySlotRow
              key={slot}
              slot={slot}
              label={slot === "about" ? L.aboutSlot : L.releasesSlot}
              actions={
                <>
                  <RowAction
                    label={L.choose}
                    part={slot === "about" ? L.about : L.releases}
                    onClick={() => pickInto(slot)}
                  />
                  <RowAction
                    label={L.create}
                    part={slot === "about" ? L.about : L.releases}
                    disabled={creating !== null}
                    onClick={() => void create(slot)}
                  />
                </>
              }
            />
          ),
        )}
      </div>
    ) : null;

  const products =
    edit || model.products.length > 0 ? (
      <ProfileSection slot="project-products-section" title={L.products}>
        {edit ? (
          <>
            {model.products.length === 0 ? (
              <Text variant="caption" tone="muted">
                {L.noProducts}
              </Text>
            ) : (
              <Organizer
                ids={model.products.map((product) => product.documentId)}
                label={L.products}
                variant="row"
                nameOf={(id) =>
                  model.products.find((product) => product.documentId === id)
                    ?.name ?? L.untitledAsset
                }
                render={(id) => {
                  const product = model.products.find(
                    (item) => item.documentId === id,
                  );
                  return product ? (
                    <div className="flex min-w-0 items-center gap-2">
                      <ProfileGlyph
                        mark="square"
                        profile={{
                          // DG-338: the icon at the version the resolve names.
                          ...listedProductIcon(product),
                          kind: "product",
                          catalog: product.catalog,
                        }}
                      />
                      <Text className="truncate">
                        {product.name ?? L.untitledAsset}
                      </Text>
                    </div>
                  ) : null;
                }}
                onChange={(products) => write({ products })}
                pick={swapIn("products")}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn("-ms-2 self-start", PROFILE_PHONE_TARGET)}
              disabled={model.products.length >= PROJECT_LIMITS.products}
              onClick={() => pickAppend("products")}
            >
              <Plus aria-hidden="true" />
              {L.addProduct}
            </Button>
          </>
        ) : (
          <ul
            data-slot="project-products"
            className="m-0 flex list-none flex-col gap-1.5 p-0"
          >
            {model.products.map((product) => (
              <li
                key={product.documentId}
                className="flex min-w-0 items-center gap-2"
              >
                <ProfileGlyph
                  mark="square"
                  profile={{
                    // DG-338: the icon at the version the resolve names.
                    ...listedProductIcon(product),
                    kind: "product",
                    catalog: product.catalog,
                  }}
                />
                <SurfaceLink
                  href={usedInHref(product.documentId)}
                  withoutIcon
                  className="min-w-0 truncate rounded-sm text-body"
                >
                  {product.name ?? L.untitledAsset}
                </SurfaceLink>
              </li>
            ))}
          </ul>
        )}
      </ProfileSection>
    ) : null;

  const related =
    edit || model.related.length > 0 ? (
      <ProfileSection slot="project-related" title={L.related}>
        {edit ? (
          <>
            {model.related.length === 0 ? (
              <Text variant="caption" tone="muted">
                {L.noRelated}
              </Text>
            ) : (
              <Organizer
                ids={model.related.map((asset) => asset.documentId)}
                label={L.related}
                variant="row"
                nameOf={(id) => titleOf(id, model.related)}
                render={(id) => {
                  const asset = model.related.find(
                    (item) => item.documentId === id,
                  );
                  if (!asset) return null;
                  const Icon = kindListIcon(asset.kind ?? "doc");
                  return (
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <Text className="truncate">{assetTitle(asset)}</Text>
                    </div>
                  );
                }}
                onChange={(related) => write({ related })}
                pick={swapIn("related")}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn("-ms-2 self-start", PROFILE_PHONE_TARGET)}
              disabled={model.related.length >= PROJECT_LIMITS.related}
              onClick={() => pickAppend("related")}
            >
              <Plus aria-hidden="true" />
              {L.addRelated}
            </Button>
          </>
        ) : (
          <ul className="m-0 flex min-w-0 list-none flex-col gap-1.5 p-0">
            {model.related.map((asset) => {
              const Icon = kindListIcon(asset.kind ?? "doc");
              return (
                <li
                  key={asset.documentId}
                  className="flex min-w-0 items-center gap-2"
                >
                  <Icon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <AssetLink asset={asset} />
                </li>
              );
            })}
          </ul>
        )}
      </ProfileSection>
    ) : null;

  const tags =
    edit || shownTags.length > 0 ? (
      <ProfileSection slot="project-tags-section" title={L.tags}>
        {edit ? (
          <TagEditor
            label={L.tags}
            value={shownTags}
            disabled={!folderTags.editable}
            onValueChange={folderTags.change}
          />
        ) : (
          <ul
            data-slot="project-tags"
            className="m-0 flex list-none flex-wrap gap-1.5 p-0"
          >
            {shownTags.map((tag) => (
              <li key={tag} className="min-w-0 max-w-full">
                <Badge
                  variant="secondary"
                  className="max-w-full truncate"
                  title={tag}
                >
                  {tag}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </ProfileSection>
    ) : null;

  const attributes =
    edit || model.attributes.length > 0 ? (
      <ProfileSection slot="project-attributes-section" title={L.attributes}>
        {model.attributes.length > 0 ? (
          <dl data-slot="project-attributes" className={PROFILE_FACTS_GRID}>
            {model.attributes.map(([key, value]) => (
              <div key={key} className="contents">
                <dt className={PROFILE_FACT_LABEL}>{key}</dt>
                <dd className={PROFILE_FACT_VALUE}>{attributeText(value)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {edit ? (
          <Text variant="meta" tone="muted">
            {L.attributesInSource}
          </Text>
        ) : null}
      </ProfileSection>
    ) : null;

  return (
    <ResolvePending.Provider value={resolvePending}>
      <ProfilePageFrame
        kind="project"
        slot="project-page"
        label={L.page(name)}
        form={edit}
        width="document"
        busy={resolved === null}
      >
        {notice || (form && unreadable) ? (
          <Alert
            variant={notice ? "destructive" : "warning"}
            role="alert"
            data-slot="project-notice"
          >
            <AlertDescription>{notice ?? L.unreadable}</AlertDescription>
          </Alert>
        ) : null}
        <div
          data-slot="project-body"
          data-editing={edit ? "" : undefined}
          className={PROFILE_COLUMNS}
        >
          {/* The header heads the text column, so the margin starts on the title's line. */}
          <div className="flex min-w-0 flex-col gap-11">
            <ProfileHeader
              layout="stacked"
              logoTile={!edit}
              logo={
                edit ? (
                  <LogoMenu
                    image={model.image}
                    uploading={uploading === "logo"}
                    onUpload={(files) => void upload(files, "logo")}
                    onChoose={() => pickInto("image")}
                    onRemove={() => write({ image: null })}
                  />
                ) : (
                  <ProjectLogo image={model.image} />
                )
              }
              title={
                edit ? (
                  <Textarea
                    aria-label={L.name}
                    data-slot="project-name-input"
                    data-part="title"
                    placeholder={L.namePlaceholder}
                    value={model.name}
                    maxLength={PROJECT_LIMITS.name}
                    rows={1}
                    className={cn(
                      PROFILE_INLINE_FIELD,
                      "min-w-0 resize-none overflow-hidden text-display font-semibold field-sizing-content",
                    )}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.preventDefault();
                    }}
                    onChange={(event) =>
                      write({
                        name: event.target.value.replace(/[\r\n]+/g, " "),
                      })
                    }
                  />
                ) : (
                  // A document's title (`document-hero.tsx`): the Web grid's title rule types it.
                  <h1
                    data-part="title"
                    className="min-w-0 break-words text-display text-balance"
                  >
                    {name}
                  </h1>
                )
              }
              badge={
                edit ? (
                  <Select
                    value={model.type ?? undefined}
                    onValueChange={(value) =>
                      write({ type: value as ProjectType })
                    }
                  >
                    <SelectTrigger aria-label={L.type} className="w-40">
                      <SelectValue>
                        {model.type ? PROJECT_TYPE_LABELS[model.type] : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {PROJECT_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {PROJECT_TYPE_LABELS[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null
              }
              summary={
                edit ? (
                  <Textarea
                    aria-label={L.summary}
                    data-part="dek"
                    placeholder={L.summaryPlaceholder}
                    value={model.summary}
                    maxLength={PROJECT_LIMITS.summary}
                    rows={2}
                    className={cn(
                      PROFILE_INLINE_FIELD,
                      "max-w-prose resize-none text-muted-foreground field-sizing-content",
                    )}
                    onChange={(event) =>
                      write({ summary: event.target.value || null })
                    }
                  />
                ) : model.summary ? (
                  // The hero's dek: the Web grid's dek rule gives it its type.
                  <Text
                    variant="lead"
                    tone="muted"
                    data-part="dek"
                    className="max-w-prose break-words"
                  >
                    {model.summary}
                  </Text>
                ) : null
              }
              meta={
                <>
                  <Byline
                    owner={owner}
                    stage={stage}
                    followerCount={resolved?.followerCount ?? null}
                    updatedAt={resolved?.document.updatedAt}
                  />
                  {main ? (
                    // Below 58 rem the margin follows the text: the way there from the top.
                    <Button
                      type="button"
                      variant="link"
                      className={`${PROFILE_TEXT_ACTION} self-start max-sm:min-h-11 @min-[58rem]:hidden`}
                      onClick={(event) => jumpToFacts(event.currentTarget)}
                    >
                      {L.factsJump}
                      <ArrowDown aria-hidden="true" />
                    </Button>
                  ) : null}
                </>
              }
            />
            {main ? (
              <div
                data-slot="project-main"
                className="flex min-w-0 flex-col gap-11"
              >
                {about}
                {pictures}
                {releases}
                {emptyRows}
                {!edit && !bodyContent ? (
                  <p
                    data-slot="project-empty"
                    className="m-0 max-w-[48ch] text-body text-muted-foreground"
                  >
                    {L.nothingYet}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
          <aside
            id="project-facts"
            data-slot="project-facts"
            tabIndex={-1}
            aria-label={L.factsJump}
            className={cn(PROFILE_MARGIN_PANEL, PROFILE_MARGIN_BESIDE)}
          >
            <ProjectPeople
              documentId={document.id}
              folderId={document.folderId}
              owner={
                resolved ? (resolved.project.owner ?? model.owner) : model.owner
              }
              contributors={
                resolved ? resolved.project.contributors : model.contributors
              }
              applications={resolved?.applications.open ?? []}
              followerCount={resolved?.followerCount ?? null}
              etag={resolved?.etag ?? null}
              open
              onResolved={replaceResolved}
              onChanged={reloadResolved}
              follow={
                resolved && session ? (
                  <ProjectFollowButton
                    documentId={document.id}
                    name={name}
                    following={resolved.following}
                    followerCount={resolved.followerCount}
                    member={member}
                    showCount
                    onChange={(next) =>
                      replaceResolved({ ...resolved, ...next })
                    }
                  />
                ) : null
              }
            />
            {stage ? (
              <ProfileSection slot="project-stage" title={L.stage}>
                <ProjectStageStepper state={stage} movable={movable} archive />
              </ProfileSection>
            ) : null}
            {edit || model.links.length > 0 ? (
              <ProfileSection slot="project-links" title={L.links}>
                {edit ? (
                  <LinksEditor
                    links={model.links}
                    onChange={(links) => write({ links })}
                  />
                ) : (
                  <LinkList links={model.links} />
                )}
              </ProfileSection>
            ) : null}
            {products}
            {related}
            {tags}
            {attributes}
            <ProfileSection slot="project-used-in" title={USED_IN_LABELS.menu}>
              <UsedInSection open documentId={document.id} />
            </ProfileSection>
          </aside>
        </div>
        {edit ? dialog : null}
        {stage?.dialog}
      </ProfilePageFrame>
    </ResolvePending.Provider>
  );
}
