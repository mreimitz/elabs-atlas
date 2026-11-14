import { DocumentationReaderAction } from "../documentation/documentation-reader";
import { CatalogEntryActions, EntryProduct } from "../catalog/entry-view";
import { useCatalogEntryEditable } from "../catalog/use-catalog-editable";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Badge,
  Button,
  Heading,
  StatePanel,
  Text,
  toast,
  useCopyToClipboard,
} from "@elabs-ai/components-ui";
import { Copy, ExternalLink, FilePlus } from "lucide-react";
import { ArchMark } from "../nodes/arch-mark";
import { entrySnippets } from "../catalog/entry-snippet";
import { CompiledPreview } from "../interaction/component-preview";
import { activateSearchIndex, indexStore } from "../workspace/search-index";
import { componentStem } from "./component-usage";
import { assetKind, kindListIcon } from "../managed/asset-kinds";
import { useBrowseCompiled } from "./browser-compiled";
import { toHash } from "../routes/use-hash";
import { isManagedPath, managedDocumentId } from "../state/managed-path";
import { makeCopy, templateCopySource } from "../managed/copy-document";
import { useManagedNav } from "../managed/store";
import { openDoc } from "../shell/mode-store";
import { useGateSession } from "../shell/sign-in-screen";
import { useWorkspace } from "../workspace/workspace-store";
import { createAndOpen, copyTemplate } from "./start-from";
import type { BrowseItem } from "./browser-model";
import {
  hasBrowseDocumentation,
  isDocumentItem,
  itemAssetKind,
  type ItemAssetKind,
} from "./browser-model";

const LABELS = {
  alsoKnownAs: "Also known as",
  newTab: "(opens in a new tab)",
  usage: "Used in",
  noUsage: "Not used in any indexed diagrams.",
  usageLoading: "Finding component usage…",
  usagePartial: "Some files could not be read; this list may be incomplete.",
  noProductIcon: "No product icon",
  copyReference: "Copy reference",
  openDocs: "Open docs",
  documentationLinkHasNotBeenVerified:
    "Documentation link has not been verified.",
  useInADiagram: "Use in a diagram",
  useIn: "Use in",
  allKinds: "All diagram kinds",
  copyYaml: "Copy YAML",
  createFromTemplate: "Create from template",
  openDiagram: "Open diagram",
  loadingPreview: "Loading preview…",
  previewUnavailable: "Preview unavailable",
  yamlSnippet: "YAML snippet",
} as const;

function CopyAction({ text, children }: { text: string; children: string }) {
  const { copied, copy } = useCopyToClipboard();
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() =>
        void copy(text).then((ok) => {
          if (!ok)
            toast.error("Could not copy", {
              description:
                "Select the reference or YAML below and copy it manually.",
            });
        })
      }
    >
      <Copy aria-hidden="true" />
      {copied ? "Copied" : children}
    </Button>
  );
}

/** A Markdown document's stand-in for the canvas: its kind glyph and label (DG-136). */
function DocumentGlyph({ kind }: { kind: ItemAssetKind }) {
  const Icon = kindListIcon(kind);
  return (
    <div
      data-slot="document-glyph"
      className="flex min-h-44 flex-col items-center justify-center gap-3 rounded-lg border border-border bg-surface-muted/50"
    >
      <Icon aria-hidden="true" className="size-10 text-muted-foreground" />
      <Text variant="meta" tone="muted">
        {assetKind(kind).label}
      </Text>
    </div>
  );
}

/** A single live canvas, mounted only after a deliberate preview action. */
function DocumentPreview({
  item,
}: {
  item: Extract<BrowseItem, { source: "workspace" }>;
}) {
  // A workspace file or a hosted document (DG-111 step 2), read from the source it names.
  // A Markdown document (DG-136) has no drawing: it reads nothing here and shows its glyph.
  const markdown = isDocumentItem(item);
  const { result, identity } = useBrowseCompiled(item, !markdown);
  if (markdown) return <DocumentGlyph kind={itemAssetKind(item)} />;
  if (result.status === "loading")
    return (
      <StatePanel
        kind="loading"
        title={LABELS.loadingPreview}
        className="min-h-44"
      />
    );
  if (result.status === "error")
    return (
      <StatePanel
        kind="error"
        title={LABELS.previewUnavailable}
        description={result.error}
      />
    );
  return (
    <>
      <CompiledPreview
        compiled={result.compiled}
        title={item.title}
        identity={identity}
      />
      {result.description && !item.description ? (
        <Text className="whitespace-pre-wrap break-words">
          {result.description}
        </Text>
      ) : null}
    </>
  );
}

function ComponentUsage({ path }: { path: string }) {
  const index = useSyncExternalStore(indexStore.subscribe, indexStore.get);
  useEffect(() => {
    activateSearchIndex();
  }, []);
  const reference = `ws/components/${componentStem(path)}`;
  const usage = index.entries.filter(
    (entry) =>
      entry.path !== path &&
      entry.boxes.some(
        (box) =>
          (box.ref ?? box.component ?? "").replace(/\.ya?ml$/i, "") ===
          reference,
      ),
  );
  return (
    <section className="flex flex-col gap-3">
      <Heading level={3} size="subtitle">
        {LABELS.usage}
        {index.ready
          ? ` ${usage.length} ${usage.length === 1 ? "diagram" : "diagrams"}`
          : ""}
      </Heading>
      {!index.ready ? (
        <Text role="status" variant="caption" tone="muted">
          {LABELS.usageLoading}
        </Text>
      ) : usage.length === 0 ? (
        <Text variant="caption" tone="muted">
          {LABELS.noUsage}
        </Text>
      ) : (
        <ul className="flex flex-col gap-2">
          {usage.map((entry) => (
            <li key={entry.path}>
              <a
                href={toHash({ kind: "doc", path: entry.path })}
                onClick={(event) => {
                  if (
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey
                  ) {
                    event.preventDefault();
                    openDoc(entry.path, { mode: "view" });
                  }
                }}
                className="focus-ring block rounded-sm text-body underline underline-offset-4"
              >
                {entry.title}
              </a>
              <Text variant="meta" tone="muted">
                {entry.folder || "Workspace"}
              </Text>
            </li>
          ))}
        </ul>
      )}
      {index.errors.length > 0 ? (
        <Text variant="caption" tone="muted">
          {LABELS.usagePartial}
        </Text>
      ) : null}
    </section>
  );
}

export function BrowserPreview({
  item,
  onDeleted,
}: {
  item: BrowseItem;
  /** A catalog entry was deleted from the drawer: the caller closes it. */
  onDeleted?: () => void;
}) {
  const tree = useWorkspace((state) => state.tree);
  const [pending, setPending] = useState(false);
  const catalog = item.source === "catalog" ? item.catalog : null;
  // DG-129: in the hosted Mine view, Edit is offered on the person's own catalog files only.
  const editable = useCatalogEntryEditable(catalog ?? undefined);
  // A hosted document (DG-111 step 2): read through the managed API, located by its folder.
  const hosted = item.source === "workspace" && isManagedPath(item.path);
  const snippets = useMemo(
    () => (catalog ? entrySnippets(catalog) : []),
    [catalog],
  );
  // Seam for DG-109 step 3: a hosted template's "Use template" (a private copy in Personal,
  // then open it) is not wired yet, so its drawer shows the template read-only, with no copy
  // action. Supply the hosted copy here; the button below appears once this is set.
  const gateSession = useGateSession();
  const hostedDocuments = useManagedNav((state) => state.documents);
  const templateSource =
    hosted && item.kind === "template" && item.source === "workspace"
      ? templateCopySource(
          gateSession,
          hostedDocuments,
          managedDocumentId(item.path) ?? "",
        )
      : null;
  const copyHostedTemplate: (() => void) | undefined = templateSource
    ? () => {
        if (pending) return;
        setPending(true);
        void makeCopy(templateSource).finally(() => setPending(false));
      }
    : undefined;
  const useTemplate = () => {
    if (pending || item.source !== "workspace") return;
    const file = tree?.files.find((file) => file.path === item.path);
    if (!file) {
      toast.error("Template is no longer available");
      return;
    }
    setPending(true);
    void createAndOpen(() =>
      copyTemplate({
        file,
        label: item.title,
        description: item.description,
        text: null,
      }),
    ).finally(() => setPending(false));
  };
  return (
    <div data-slot="entry-view" className="flex min-w-0 flex-col gap-6">
      {catalog ? (
        <div
          data-slot="preview-identity"
          data-vendor={catalog.vendor}
          className="relative flex items-center gap-4 overflow-hidden rounded-lg border border-border bg-card p-5 shadow-sm"
        >
          <div className="relative flex size-20 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-elevated shadow-xs">
            <ArchMark icon={catalog.icon} size={56} />
          </div>
          <div className="min-w-0">
            <Text variant="caption" tone="muted">
              {item.source === "catalog" ? item.vendorLabel : catalog.vendor}
            </Text>
            <Text className="break-words">
              {catalog.capability ||
                catalog.kind ||
                (catalog.part ? "Reusable part" : "Catalog product")}
            </Text>
          </div>
        </div>
      ) : (
        <DocumentPreview
          item={item as Extract<BrowseItem, { source: "workspace" }>}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">
          {isDocumentItem(item)
            ? assetKind(itemAssetKind(item)).label
            : catalog
              ? catalog.part
                ? "Part"
                : "Product"
              : item.kind === "template"
                ? "Template"
                : item.kind === "component"
                  ? "Component"
                  : "Diagram"}
        </Badge>
        {catalog?.kind ? <Badge variant="outline">{catalog.kind}</Badge> : null}
        {catalog?.generic ? (
          <Badge variant="outline">{LABELS.noProductIcon}</Badge>
        ) : null}
        <DocumentationReaderAction
          title={item.title}
          hasDocumentation={hasBrowseDocumentation(item)}
          documentation={catalog?.documentation}
          target={
            // A hosted document has no documentation source yet (its listing says none).
            hosted
              ? undefined
              : {
                  kind: item.source === "catalog" ? "catalog" : "workspace",
                  id: item.source === "catalog" ? item.referenceId : item.path,
                }
          }
        />
      </div>
      {item.description ? (
        <Text
          data-slot="preview-description"
          className="whitespace-pre-wrap break-words leading-relaxed"
        >
          {item.description}
        </Text>
      ) : null}
      <div
        data-slot="preview-reference"
        className="flex flex-col gap-2 rounded-lg border border-border bg-surface-muted/50 p-3"
      >
        <Text variant="eyebrow" tone="muted">
          {catalog ? "Reference" : "Location"}
        </Text>
        <Text variant="code" className="break-all" translate="no">
          {catalog
            ? `catalog/${catalog.name}`
            : item.source === "workspace"
              ? hosted
                ? item.folder
                : item.path
              : ""}
        </Text>
        {catalog ? <EntryProduct entry={catalog} /> : null}
      </div>
      {item.source === "workspace" && item.kind === "component" ? (
        <>
          <Badge variant="outline">
            {item.file.componentState === "published" ? "Published" : "Draft"}
          </Badge>
          {/* Usage comes from the local content index; hosted has no index of diagram text. */}
          {hosted ? null : <ComponentUsage path={item.path} />}
        </>
      ) : null}
      {catalog ? (
        <>
          {catalog.tags.length ? (
            <div className="flex flex-wrap gap-1.5">
              {catalog.tags.map((tag) => (
                <Badge key={tag} variant="outline">
                  {tag}
                </Badge>
              ))}
            </div>
          ) : null}
          {/* DG-93: the kinds that can place this entry; no `usableIn` means every kind. */}
          <div
            data-slot="entry-use-in"
            className="flex flex-wrap items-center gap-1.5"
          >
            <Text variant="caption" tone="muted">
              {LABELS.useIn}:
            </Text>
            {catalog.usableIn ? (
              catalog.usableIn.map((kind) => (
                <Badge key={kind} variant="outline">
                  {kind}
                </Badge>
              ))
            ) : (
              <Badge variant="outline">{LABELS.allKinds}</Badge>
            )}
          </div>
          {catalog.aliases.length ? (
            <Text variant="caption" tone="muted">
              {LABELS.alsoKnownAs} {catalog.aliases.join(", ")}
            </Text>
          ) : null}
          {/* DG-190: the same actions as the Explorer's and the Details panel's entry: Create
              component first, the rest in "..." (Copy reference, Open docs, Delete entry). */}
          <div
            data-slot="preview-actions"
            className="border-y border-border py-4"
          >
            <CatalogEntryActions
              entry={catalog}
              readOnly={!editable}
              onDeleted={onDeleted}
            />
          </div>
          {catalog.docsUnverified ? (
            <Text variant="caption" tone="muted">
              {LABELS.documentationLinkHasNotBeenVerified}
            </Text>
          ) : null}
          {snippets.map((snippet) => {
            const named = snippets.length > 1;
            const form = `${snippet.kind} ${snippet.form}`;
            return (
              <section
                key={snippet.kind}
                data-slot="entry-snippet"
                data-kind={snippet.kind}
                className="flex min-w-0 flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <Heading level={3} size="subtitle">
                    {named
                      ? `${LABELS.useInADiagram}: ${form}`
                      : LABELS.useInADiagram}
                  </Heading>
                  <CopyAction text={snippet.text}>{LABELS.copyYaml}</CopyAction>
                </div>
                <pre
                  tabIndex={0}
                  aria-label={
                    named
                      ? `${LABELS.yamlSnippet} (${form})`
                      : LABELS.yamlSnippet
                  }
                  className="focus-ring overflow-x-auto rounded-md border border-border bg-surface-muted/50 p-4 text-code font-mono leading-relaxed shadow-xs"
                >
                  {snippet.text}
                </pre>
              </section>
            );
          })}
        </>
      ) : hosted && item.kind === "template" && !copyHostedTemplate ? null : (
        <Button
          onClick={
            item.kind === "template"
              ? (copyHostedTemplate ?? useTemplate)
              : () => {
                  if (item.source === "workspace")
                    openDoc(item.path, { mode: "view" });
                }
          }
          aria-disabled={pending}
        >
          {item.kind === "template" ? (
            <>
              <FilePlus aria-hidden="true" />
              {LABELS.createFromTemplate}
            </>
          ) : (
            <>
              {LABELS.openDiagram}
              <ExternalLink aria-hidden="true" />
            </>
          )}
        </Button>
      )}
    </div>
  );
}
