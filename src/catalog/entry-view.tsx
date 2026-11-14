/**
 * DG-24 — one catalog entry (`#catalog/<vendor>/<slug>`): the mark, the product name, what it
 * is, its docs, kind and tags, and a node to copy into a diagram. Read-only (R1): an icon's
 * entry is corrected and checked in `catalog/<vendor>.yaml`, a part in
 * `catalog/parts/<vendor>.yaml`, by hand.
 */
import {
  Badge,
  Button,
  DropdownMenuItem,
  Heading,
  Text,
  toast,
  useCopyToClipboard,
} from "@elabs-ai/components-ui";
import { Copy, CopyPlus, ExternalLink, FileText, Package } from "lucide-react";
import { CreateComponentButton } from "../components/component-workflow";
import { CLONE_LABELS, cloneCatalogFile } from "../managed/clone-catalog-file";
import {
  HostedCreateComponentButton,
  useEntryProductAction,
} from "../managed/create-component";
import { useGateSession } from "../shell/sign-in-screen";
import { catalogCloneSource, catalogFileOf } from "./catalog-access";
import { ArchMark } from "../nodes/arch-mark";
import { useCatalog, type CatalogEntry } from "./catalog-service";
import { entrySnippets, type KindSnippet } from "./entry-snippet";
import { EntryActions } from "./entry-editor";
import { navigate, toHash } from "../routes/use-hash";
import {
  CatalogCommentsPanel,
  useCatalogComments,
} from "../comments/catalog-comments";
import { CommentsToggle } from "../comments/comments-toggle";

export const ENTRY_LABELS = {
  noDescription: "No description yet.",
  docs: "Open docs",
  newTab: "(opens in a new tab)",
  docsUnverified: "Docs link not verified",
  curated: "Checked",
  notCurated: "Not checked yet",
  part: "Part",
  noIcon: "No product icon",
  snippetHeading: "Use it in a diagram",
  useIn: "Use in",
  allKinds: "All diagram kinds",
  snippetForm: (snippet: { kind: string; form: string }) => `${snippet.kind} ${snippet.form}`,
  snippetLabel: "YAML snippet",
  copy: "Copy YAML",
  copied: "Copied",
  aliases: "Also known as",
  tags: "Tags",
  copyReference: "Copy reference",
  reference: "Reference",
  product: "Product",
  createComponent: "Create component",
  moreActions: (name: string) => `More actions for ${name}`,
  fileHint: (vendor: string) =>
    `To correct this entry or mark it checked, edit catalog/${vendor}.yaml and set curated: true there.`,
  partHint: (vendor: string) =>
    `To correct this part or mark it checked, edit catalog/parts/${vendor}.yaml and set curated: true there.`,
} as const;

/** Only a public https page opens from the catalog (a hand-edited file may hold anything). */
function safeDocs(docs: string | undefined): string | undefined {
  return docs?.startsWith("https://") ? docs : undefined;
}

/**
 * The ids of the entries in the panel's "..." menu, in order (the button names them in
 * `data-menu-items`, as an item's menu does): Create component is the primary button, not here.
 */
export function entryMenuIds(has: {
  docs: boolean;
  clone: boolean;
  file: boolean;
  edit: boolean;
  /** DG-259: "Create product from this entry" is offered (`useEntryProductAction`). */
  product?: boolean;
}): string[] {
  return [
    "copy-reference",
    ...(has.docs ? ["open-docs"] : []),
    ...(has.clone ? ["clone"] : []),
    ...(has.file ? ["open-file"] : []),
    ...(has.product ? ["create-product"] : []),
    ...(has.edit ? ["edit", "delete"] : []),
  ];
}

/**
 * DG-190: the entry's actions as the Details panel has them: Create component as the one
 * primary button, and a "…" menu holding Copy reference, Open docs, Edit and Delete entry (the
 * last two where catalog editing is offered), and Clone to Personal / Open catalog file in a
 * hosted Mine view. DG-218: on a hosted entry, the Comments toggle follows them and the entry's
 * comments show below (`comments/catalog-comments.tsx`).
 */
export function CatalogEntryActions({
  entry,
  readOnly,
  onDeleted,
}: {
  entry: CatalogEntry;
  readOnly: boolean;
  onDeleted?: () => void;
}) {
  const managed = useGateSession()?.version === 2;
  const { scope, files } = useCatalog();
  const { copy } = useCopyToClipboard();
  const file = managed && scope === "mine" ? catalogFileOf(files, entry) : undefined;
  const cloneSource = catalogCloneSource({ hosted: managed, scope, file });
  const docs = safeDocs(entry.docs);
  const commentable = useCatalogComments(entry);
  // DG-259: an entry a product may be made from, into Public › Products, for those who create
  // products there (nobody without a hosted session: no action sets offer it).
  const product = useEntryProductAction(entry);
  const items = (
    <>
      <DropdownMenuItem
        onSelect={() =>
          void copy(`catalog/${entry.name}`).then((ok) => {
            if (!ok)
              toast.error("Could not copy", {
                description: "Select the reference below and copy it manually.",
              });
          })
        }
      >
        <Copy aria-hidden="true" />
        {ENTRY_LABELS.copyReference}
      </DropdownMenuItem>
      {docs ? (
        <DropdownMenuItem asChild>
          <a href={docs} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" />
            {ENTRY_LABELS.docs}
            <span className="sr-only"> {ENTRY_LABELS.newTab}</span>
          </a>
        </DropdownMenuItem>
      ) : null}
      {cloneSource !== null ? (
        <DropdownMenuItem onSelect={() => void cloneCatalogFile(cloneSource)}>
          <CopyPlus aria-hidden="true" />
          {CLONE_LABELS.action}
        </DropdownMenuItem>
      ) : null}
      {file ? (
        <DropdownMenuItem
          onSelect={() =>
            navigate({ kind: "managed", view: "document", id: file.documentId })
          }
        >
          <FileText aria-hidden="true" />
          {CLONE_LABELS.open}
        </DropdownMenuItem>
      ) : null}
      {product ? (
        <DropdownMenuItem onSelect={product.run}>
          <Package aria-hidden="true" />
          {product.label}
        </DropdownMenuItem>
      ) : null}
    </>
  );
  return (
    <>
      <div
        role="group"
        aria-label="Actions"
        data-slot="entry-actions"
        className="flex flex-wrap items-center gap-2"
      >
        {managed ? (
          <HostedCreateComponentButton entry={entry} variant="default" />
        ) : (
          <CreateComponentButton entry={entry} variant="default" />
        )}
        <EntryActions
          entry={entry}
          onDeleted={onDeleted}
          menu={{
            label: ENTRY_LABELS.moreActions(entry.label),
            items,
            edit: !readOnly,
            ids: entryMenuIds({
              docs: docs !== undefined,
              clone: cloneSource !== null,
              file: file !== undefined,
              edit: !readOnly,
              product: product !== null,
            }),
          }}
        />
        {commentable ? <CommentsToggle /> : null}
      </div>
      {commentable ? <CatalogCommentsPanel entry={entry} /> : null}
    </>
  );
}

/** One entry's mark, name, facts, actions and YAML snippets: the page's and the panel's body. */
/** DG-258: the Public product bound to `entry`, a link to its Product page; nothing when none. */
export function EntryProduct({ entry }: { entry: CatalogEntry }) {
  if (!entry.product) return null;
  return (
    <Text variant="caption" tone="muted" data-slot="entry-product">
      {ENTRY_LABELS.product}:{" "}
      <Button asChild variant="link" size="sm" className="h-auto px-0">
        <a href={toHash({ kind: "managed", view: "document", id: entry.product.documentId })}>
          {entry.product.name}
        </a>
      </Button>
    </Text>
  );
}

export function EntryContent({
  entry,
  readOnly,
  onDeleted,
}: {
  entry: CatalogEntry;
  readOnly: boolean;
  onDeleted?: () => void;
}) {
  return (
    <>
      <header
        data-slot="preview-identity"
        data-vendor={entry.vendor}
        className="flex items-start gap-4"
      >
        <ArchMark icon={entry.icon} size={64} />
        <div className="flex min-w-0 flex-col gap-1">
          <Heading level={2} size="title">
            {entry.label}
          </Heading>
          <Text variant="code" tone="muted">
            {entry.name}
          </Text>
          <Text
            variant="caption"
            tone="muted"
            data-slot="preview-reference"
            translate="no"
          >
            {ENTRY_LABELS.reference}: catalog/{entry.name}
          </Text>
          <EntryProduct entry={entry} />
          {/* Every badge is text: colour is never the only channel (N11). */}
          <div className="flex flex-wrap gap-2 pt-1">
            {entry.generic ? <Badge variant="outline">{ENTRY_LABELS.noIcon}</Badge> : null}
            {entry.part ? <Badge variant="secondary">{ENTRY_LABELS.part}</Badge> : null}
            {entry.kind ? <Badge variant="outline">{entry.kind}</Badge> : null}
            <Badge variant={entry.curated ? "success" : "outline"}>
              {entry.curated ? ENTRY_LABELS.curated : ENTRY_LABELS.notCurated}
            </Badge>
            {entry.docsUnverified ? (
              <Badge variant="warning">{ENTRY_LABELS.docsUnverified}</Badge>
            ) : null}
          </div>
        </div>
      </header>

      <section className="flex max-w-prose flex-col gap-3">
        <Text>{entry.description ?? ENTRY_LABELS.noDescription}</Text>
        {/* DG-93: the kinds that can place this entry; no `usableIn` means every kind. Text badges. */}
        <div className="flex flex-wrap items-center gap-2" data-slot="entry-use-in">
          <Text variant="caption" tone="muted">
            {ENTRY_LABELS.useIn}:
          </Text>
          {entry.usableIn ? (
            entry.usableIn.map((kind) => (
              <Badge key={kind} variant="outline">
                {kind}
              </Badge>
            ))
          ) : (
            <Badge variant="outline">{ENTRY_LABELS.allKinds}</Badge>
          )}
        </div>
        {entry.tags.length > 0 ? (
          <Text variant="caption" tone="muted">
            {ENTRY_LABELS.tags}: {entry.tags.join(", ")}
          </Text>
        ) : null}
        {entry.aliases.some((alias) => !alias.includes("/")) ? (
          <Text variant="caption" tone="muted">
            {ENTRY_LABELS.aliases}: {entry.aliases.filter((alias) => !alias.includes("/")).join(", ")}
          </Text>
        ) : null}
        {readOnly ? null : (
          <Text variant="caption" tone="muted">
            {entry.part ? ENTRY_LABELS.partHint(entry.vendor) : ENTRY_LABELS.fileHint(entry.vendor)}
          </Text>
        )}
      </section>


      <CatalogEntryActions entry={entry} readOnly={readOnly} onDeleted={onDeleted} />

      <Snippet entry={entry} />

      {/* Catalog-reference usage is deferred. Home's component usage list does not index
          catalog references. */}
    </>
  );
}

function Snippet({ entry }: { entry: CatalogEntry }) {
  const snippets = entrySnippets(entry);
  if (snippets.length === 0) return null;
  return (
    <>
      {snippets.map((snippet, index) => (
        <SnippetBlock
          key={snippet.kind}
          snippet={snippet}
          // The first block keeps today's heading and region name; further ones name their kind.
          named={snippets.length > 1}
          first={index === 0}
        />
      ))}
    </>
  );
}

function SnippetBlock({
  snippet,
  named,
  first,
}: {
  snippet: KindSnippet;
  named: boolean;
  first: boolean;
}) {
  const { copied, copy } = useCopyToClipboard();
  const headingId = `entry-snippet-${snippet.kind}`;
  const form = ENTRY_LABELS.snippetForm(snippet);
  return (
    <section
      aria-labelledby={headingId}
      className="flex max-w-prose flex-col gap-2"
      data-slot="entry-snippet"
      data-kind={snippet.kind}
    >
      <div className="flex items-center justify-between gap-2">
        <Heading id={headingId} level={3} size="subtitle">
          {first && !named ? ENTRY_LABELS.snippetHeading : `${ENTRY_LABELS.snippetHeading}: ${form}`}
        </Heading>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy(snippet.text)}>
          {copied ? ENTRY_LABELS.copied : ENTRY_LABELS.copy}
        </Button>
      </div>
      <pre
        role="region"
        aria-label={named ? `${ENTRY_LABELS.snippetLabel} (${form})` : ENTRY_LABELS.snippetLabel}
        tabIndex={0}
        className="focus-ring overflow-x-auto rounded-md bg-muted p-3 text-code font-mono"
      >
        {snippet.text}
      </pre>
    </section>
  );
}
