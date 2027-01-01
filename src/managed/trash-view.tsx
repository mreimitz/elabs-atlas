/**
 * DG-65 step 2: deleted documents the person may restore. The server lists only restorable
 * tombstones and never reveals counts of hidden ones, so this page shows no totals: it pages
 * with the server's cursor and says only whether more may exist.
 *
 * GitHub #16: deleted folders come first, in the same row style. A folder went to the Trash with
 * everything in it, so its contents are not listed one by one; restoring it brings all of that
 * back. Every person shown (the owner, who deleted it) carries their avatar.
 */
import { useEffect, useMemo, useState } from "react";
import { Folder, RotateCcw } from "lucide-react";
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatePanel,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { navigate } from "../routes/use-hash";
import { isManagedApiError, managedErrorMessage } from "./client";
import { ASSET_KINDS, kindLabel, kindListIcon } from "./asset-kinds";
import { PageEmptyState } from "./page-grid";
import { createPager, usePager } from "./pager";
import type { DeletedDocument, DeletedFolder, Page } from "./guards";
import { PersonButton } from "./person-card";
import { formatWhen } from "./session";
import { managedClient, managedNavActions, useKnownFolders } from "./store";
import { folderPath } from "./folder-path";
import {
  abortTrashSearch,
  searchTrashPages,
  trashItems,
  trashFolders,
  type TrashSort,
} from "./trash-model";

export const TRASH_PAGE_LIMIT = 50;

export const TRASH_LABELS = {
  title: "Trash",
  description:
    "Deleted folders and assets you can restore. Restoring puts them back where they were; a folder comes back with everything in it.",
  loading: "Loading Trash…",
  failed: "Trash could not be loaded",
  retry: "Try again",
  empty: "Trash is empty",
  emptyDetail:
    "Folders and assets you may restore appear here after they are deleted.",
  more: "Load more",
  moreLoading: "Loading…",
  budgetStop:
    "Atlas stopped looking before finding more items. Load more to continue.",
  list: "Deleted assets",
  folderList: "Deleted folders",
  folder: "Folder",
  moreFolders: "Load more folders",
  deletedBy: (name: string) => `Deleted by ${name}`,
  folderRestored: (name: string) => `“${name}” restored with everything in it`,
  folderRestoreFailed: "The folder was not restored.",
  owner: (name: string) => `Owner: ${name}`,
  /** The owner's card, which is titled with their name. */
  ownerCard: "Owner",
  deleted: (when: string) => `Deleted ${when}`,
  /** The card of the person who deleted it, which is titled with their name. */
  deletedCard: (when: string) => `Deleted this, ${when}`,
  shared: "Shared",
  private: "Private draft",
  restore: "Restore",
  restoreLabel: (title: string) => `Restore ${title}`,
  restoring: "Restoring…",
  restored: (title: string) => `“${title}” restored`,
  open: "Open",
  restoreFailed: "The asset was not restored.",
  notRestorable: {
    forbidden: "You cannot restore this asset.",
    unavailable: "Restore is not available right now.",
    "not-found": "This asset can no longer be restored.",
    "authentication-required": "Sign in again to restore.",
    "gate-closed": "Restore is not enabled yet.",
    "stale-base": "This asset changed; reload Trash.",
    "review-metadata-unavailable": "Restore is not available right now.",
    allowed: "",
  } as Record<string, string>,
} as const;

const KIND_LABEL: Record<DeletedDocument["kind"], string> = {
  diagram: kindLabel("diagram"),
  component: kindLabel("component"),
  "catalog-entry": kindLabel("catalog-entry"),
  doc: kindLabel("doc"),
  image: kindLabel("image"),
  story: kindLabel("story"),
  "story-template": kindLabel("story-template"),
  project: kindLabel("project"),
  product: kindLabel("product"),
  theme: kindLabel("theme"),
  "document-design": kindLabel("document-design"),
  whiteboard: kindLabel("whiteboard"),
  chart: kindLabel("chart"),
  "design-package": kindLabel("design-package"),
  table: kindLabel("table"),
  workbook: kindLabel("workbook"),
  form: kindLabel("form"),
};

/** A server from before GitHub #16 has no folder Trash: its absence is an empty list. */
async function deletedFolders(
  cursor: string | null,
  signal: AbortSignal,
): Promise<Page<DeletedFolder>> {
  try {
    return await managedClient().listDeletedFolders({
      cursor,
      limit: TRASH_PAGE_LIMIT,
      signal,
    });
  } catch (caught) {
    if (
      isManagedApiError(caught) &&
      (caught.status === 404 || caught.status === 405)
    ) {
      return { items: [], nextCursor: null };
    }
    throw caught;
  }
}

/** A refusal that names what blocks the restore is the server's own sentence. */
function folderRestoreMessage(caught: unknown): string {
  if (
    isManagedApiError(caught) &&
    caught.status === 409 &&
    caught.requestId !== null &&
    caught.message.length > 0 &&
    caught.message.length <= 2000
  ) {
    return caught.message;
  }
  return managedErrorMessage(caught);
}

function KindIcon({ kind }: { kind: DeletedDocument["kind"] }) {
  const Icon = kindListIcon(kind);
  return <Icon aria-hidden="true" className="size-5 shrink-0" />;
}

export function TrashContents() {
  const pager = useMemo(
    () =>
      createPager<DeletedDocument>((cursor, signal) =>
        managedClient().listDeleted({
          cursor,
          limit: TRASH_PAGE_LIMIT,
          signal,
        }),
      ),
    [],
  );
  const {
    items,
    cursor,
    status,
    error,
    emptyContinuation: lastPageEmpty,
  } = usePager<DeletedDocument>(pager);
  const folderPager = useMemo(
    () => createPager<DeletedFolder>(deletedFolders),
    [],
  );
  const folders = usePager<DeletedFolder>(folderPager);
  const [restoring, setRestoring] = useState<string | null>(null);
  const knownFolders = useKnownFolders();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [owner, setOwner] = useState("");
  const [sort, setSort] = useState<TrashSort>("newest");
  const [searchAll, setSearchAll] = useState(false);
  const [ready, setReady] = useState(false);
  const [continuation, setContinuation] = useState(0);
  const [searching, setSearching] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const filters = { query, kind, owner, sort };
  const shownItems = trashItems(items, filters, knownFolders);
  const shownFolders = trashFolders(folders.items, filters);
  const filtered = Boolean(query.trim() || owner.trim() || kind !== "all");

  useEffect(() => {
    if (!ready || (!filtered && !searchAll)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      setIncomplete(false);
      void (async () => {
        const documentsDone = await searchTrashPages(pager, controller.signal);
        if (controller.signal.aborted) return;
        const foldersDone = await searchTrashPages(
          folderPager,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setIncomplete(!documentsDone || !foldersDone);
        setSearching(false);
      })();
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
      abortTrashSearch(pager);
      abortTrashSearch(folderPager);
      setSearching(false);
    };
  }, [
    query,
    kind,
    owner,
    sort,
    searchAll,
    ready,
    continuation,
    filtered,
    pager,
    folderPager,
  ]);

  useEffect(() => {
    void Promise.all([pager.load(), folderPager.load()]).then(() =>
      setReady(true),
    );
    return () => {
      pager.abort();
      folderPager.abort();
    };
  }, [pager, folderPager]);

  const restoreFolder = async (item: DeletedFolder) => {
    setRestoring(item.id);
    try {
      // The entry's own ETag, read just before, is the restore's If-Match.
      const { etag } = await managedClient().getDeletedFolder(item.id);
      const folder = await managedClient().restoreDeletedFolder(item.id, etag);
      folderPager.remove(item.id);
      void managedNavActions.refreshAll();
      toast.success(TRASH_LABELS.folderRestored(folder.name));
    } catch (caught) {
      toast.error(TRASH_LABELS.folderRestoreFailed, {
        description: folderRestoreMessage(caught),
      });
    } finally {
      setRestoring(null);
    }
  };

  const foldersEmpty =
    folders.items.length === 0 && !folders.cursor && folders.status !== "error";
  const foldersPending =
    folders.status === "idle" ||
    (folders.status === "loading" && folders.items.length === 0);

  const restore = async (item: DeletedDocument) => {
    setRestoring(item.id);
    try {
      // The tombstone's own ETag, read just before, is the restore's If-Match.
      const { etag } = await managedClient().getDeleted(item.id);
      const document = await managedClient().restoreDeleted(item.id, etag);
      pager.remove(item.id);
      managedNavActions.refreshFolder(document.folderId);
      toast.success(TRASH_LABELS.restored(document.title), {
        action: {
          label: TRASH_LABELS.open,
          onClick: () =>
            navigate({ kind: "managed", view: "document", id: document.id }),
        },
      });
    } catch (caught) {
      toast.error(TRASH_LABELS.restoreFailed, {
        description: managedErrorMessage(caught),
      });
    } finally {
      setRestoring(null);
    }
  };

  return (
    <div
      data-slot="managed-trash"
      className="flex min-w-0 shrink-0 flex-col gap-4"
    >
      <Text tone="muted">{TRASH_LABELS.description}</Text>
      <div
        className="flex flex-wrap items-center gap-2"
        role="search"
        aria-label="Search Trash"
      >
        <Input
          aria-label="Search deleted assets and original locations"
          placeholder="Search title or original location…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-0 flex-1 basis-64"
        />
        <Input
          aria-label="Filter assets by owner"
          placeholder="Asset owner…"
          value={owner}
          onChange={(event) => setOwner(event.target.value)}
          className="w-40"
        />
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger aria-label="Asset kind" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All kinds</SelectItem>
            <SelectItem value="folder">Folders</SelectItem>
            {Object.values(ASSET_KINDS)
              // DG-590: no kind list offers a form until its page arrives.
              .filter((entry) => entry.id !== "form")
              .map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.plural}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Select
          value={sort}
          onValueChange={(value) => {
            setSort(value as TrashSort);
            setSearchAll(true);
          }}
        >
          <SelectTrigger aria-label="Sort Trash" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">Recently deleted first</SelectItem>
            <SelectItem value="oldest">Oldest deletion first</SelectItem>
            <SelectItem value="name">Name</SelectItem>
          </SelectContent>
        </Select>
        {(cursor || folders.cursor) && !searching ? (
          <Button
            variant="outline"
            disabled={!ready}
            onClick={() => {
              setSearchAll(true);
              setContinuation((value) => value + 1);
            }}
          >
            Search all Trash
          </Button>
        ) : null}
      </div>
      {owner.trim() ? (
        <Text variant="meta" tone="muted">
          Owner filters apply to individual assets; folder ownership is not
          available in Trash.
        </Text>
      ) : null}
      <Text variant="meta" tone="muted" role="status">
        {!ready
          ? "Loading Trash…"
          : status === "error" || folders.status === "error"
            ? "Trash search is incomplete because a page could not be loaded. Retry the failed list."
            : searching
              ? "Searching all authorized Trash pages… Results are still arriving."
              : incomplete
                ? "Search is incomplete. Continue searching to check the remaining pages."
                : cursor || folders.cursor
                  ? "Showing loaded items, sorted within each list. Search or choose Search all Trash to check every page."
                  : "All available Trash pages checked; each list uses the selected sort."}
      </Text>
      {incomplete && !searching ? (
        <Button
          variant="outline"
          onClick={() => setContinuation((value) => value + 1)}
        >
          Continue searching all Trash
        </Button>
      ) : null}
      {filtered && shownItems.length === 0 && shownFolders.length === 0 ? (
        <Text tone="muted">
          {searching || cursor || folders.cursor
            ? "No matches in the pages checked so far."
            : "No deleted items match these filters."}
        </Text>
      ) : null}
      {shownFolders.length > 0 ? (
        <ul
          aria-label={TRASH_LABELS.folderList}
          className="flex flex-col gap-2"
        >
          {shownFolders.map((item) => {
            const refusal = item.restore.allowed
              ? ""
              : (TRASH_LABELS.notRestorable[item.restore.reason] ??
                TRASH_LABELS.notRestorable.forbidden);
            return (
              <li
                key={item.id}
                data-slot="managed-trash-folder"
                className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-card p-3 text-card-foreground"
              >
                <Folder aria-hidden="true" className="size-5 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className="min-w-0 truncate font-medium"
                      title={item.name}
                    >
                      {item.name}
                    </span>
                    <Badge variant="outline">{TRASH_LABELS.folder}</Badge>
                  </div>
                  <Text
                    variant="meta"
                    tone="muted"
                    className="flex flex-wrap items-center gap-1"
                  >
                    {/* The button is 24 px; the margin takes the room back. */}
                    <span className="-m-1 inline-flex">
                      <PersonButton
                        person={{
                          subjectId: item.deletedBy.id,
                          name: item.deletedBy.displayName,
                        }}
                        size="2xs"
                        place="other"
                        line={TRASH_LABELS.deletedCard(
                          formatWhen(item.deletedAt),
                        )}
                      />
                    </span>
                    {TRASH_LABELS.deletedBy(item.deletedBy.displayName)}
                    {" · "}
                    <time dateTime={item.deletedAt}>
                      {TRASH_LABELS.deleted(formatWhen(item.deletedAt))}
                    </time>
                  </Text>
                  {refusal ? (
                    <Text variant="meta" tone="muted">
                      {refusal}
                    </Text>
                  ) : null}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!item.restore.allowed || restoring !== null}
                  aria-label={TRASH_LABELS.restoreLabel(item.name)}
                  onClick={() => void restoreFolder(item)}
                >
                  <RotateCcw aria-hidden="true" />
                  {restoring === item.id
                    ? TRASH_LABELS.restoring
                    : TRASH_LABELS.restore}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {folders.status === "error" ? (
        <div role="alert" className="flex flex-col gap-2">
          <Text tone="muted">{folders.error}</Text>
          <Button variant="outline" onClick={() => void folderPager.retry()}>
            {TRASH_LABELS.retry}
          </Button>
        </div>
      ) : null}
      {folders.cursor && folders.status !== "error" ? (
        <Button
          variant="outline"
          disabled={folders.status === "loading"}
          onClick={() => void folderPager.load(true)}
        >
          {folders.status === "loading"
            ? TRASH_LABELS.moreLoading
            : TRASH_LABELS.moreFolders}
        </Button>
      ) : null}
      {status === "error" && items.length === 0 ? (
        <StatePanel
          kind="error"
          title={TRASH_LABELS.failed}
          description={error}
          actions={
            <Button onClick={() => void pager.retry()}>
              {TRASH_LABELS.retry}
            </Button>
          }
        />
      ) : (status === "loading" || status === "idle") && items.length === 0 ? (
        folders.items.length === 0 ? (
          <StatePanel kind="loading" title={TRASH_LABELS.loading} />
        ) : null
      ) : items.length === 0 && !cursor ? (
        foldersPending ? (
          <StatePanel kind="loading" title={TRASH_LABELS.loading} />
        ) : foldersEmpty ? (
          <PageEmptyState
            title={TRASH_LABELS.empty}
            description={TRASH_LABELS.emptyDetail}
          />
        ) : null
      ) : (
        <ul aria-label={TRASH_LABELS.list} className="flex flex-col gap-2">
          {shownItems.map((item) => {
            const refusal = item.restore.allowed
              ? ""
              : (TRASH_LABELS.notRestorable[item.restore.reason] ??
                TRASH_LABELS.notRestorable.forbidden);
            return (
              <li
                key={item.id}
                data-slot="managed-trash-item"
                className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-card p-3 text-card-foreground"
              >
                <KindIcon kind={item.kind} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className="min-w-0 truncate font-medium"
                      title={item.title}
                    >
                      {item.title}
                    </span>
                    <Badge variant="outline">{KIND_LABEL[item.kind]}</Badge>
                    <Badge
                      variant={
                        item.visibility === "shared" ? "info" : "secondary"
                      }
                    >
                      {item.visibility === "shared"
                        ? TRASH_LABELS.shared
                        : TRASH_LABELS.private}
                    </Badge>
                  </div>
                  <Text
                    variant="meta"
                    tone="muted"
                    className="flex flex-wrap items-center gap-1"
                  >
                    {/* The button is 24 px; the margin takes the room back. */}
                    <span className="-m-1 inline-flex">
                      <PersonButton
                        person={{
                          subjectId: item.owner.id,
                          name: item.owner.displayName,
                        }}
                        size="2xs"
                        place="other"
                        line={`${TRASH_LABELS.ownerCard} · ${TRASH_LABELS.deleted(formatWhen(item.deletedAt))}`}
                      />
                    </span>
                    {TRASH_LABELS.owner(item.owner.displayName)}
                    {" · "}
                    <time dateTime={item.deletedAt}>
                      {TRASH_LABELS.deleted(formatWhen(item.deletedAt))}
                    </time>
                  </Text>
                  <Text variant="meta" tone="muted">
                    Restore to:{" "}
                    {folderPath(item.folderId, knownFolders) ??
                      "original folder (location unavailable)"}
                  </Text>
                  {refusal ? (
                    <Text variant="meta" tone="muted">
                      {refusal}
                    </Text>
                  ) : null}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!item.restore.allowed || restoring !== null}
                  aria-label={TRASH_LABELS.restoreLabel(item.title)}
                  onClick={() => void restore(item)}
                >
                  <RotateCcw aria-hidden="true" />
                  {restoring === item.id
                    ? TRASH_LABELS.restoring
                    : TRASH_LABELS.restore}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 0 && status === "error" ? (
        <div role="alert" className="flex flex-col gap-2">
          <Text tone="muted">{error}</Text>
          <Button variant="outline" onClick={() => void pager.retry()}>
            {TRASH_LABELS.retry}
          </Button>
        </div>
      ) : null}
      {lastPageEmpty && status === "ready" ? (
        <Text variant="meta" tone="muted" role="status">
          {TRASH_LABELS.budgetStop}
        </Text>
      ) : null}
      {cursor && status !== "error" ? (
        <Button
          variant="outline"
          disabled={status === "loading"}
          onClick={() => void pager.load(true)}
        >
          {status === "loading" ? TRASH_LABELS.moreLoading : TRASH_LABELS.more}
        </Button>
      ) : null}
    </div>
  );
}
