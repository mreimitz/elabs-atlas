/** Theme-aware document previews; catalog entries retain their capability illustration. */
import { Text } from "@elabs-ai/components-ui";
import { ArchMark } from "../nodes/arch-mark";
import { assetKind } from "../managed/asset-kinds";
import {
  isDocumentItem,
  itemAssetKind,
  type BrowseItem,
  type WorkspaceBrowseItem,
} from "./browser-model";
import { useBrowseCompiled } from "./browser-compiled";
import { AssetCoverById } from "./asset-cover";
import { managedDocumentId } from "../state/managed-path";
import { DiagramCardPreview } from "./diagram-card-preview";
import { CoverFrame, CoverPlaceholder } from "./landing-parts";
import { usePreviewVisible } from "./use-preview-visible";

/** A document's cover: a workspace file or a hosted document, drawn by the same canvas. */
function WorkspaceCover({ item }: { item: WorkspaceBrowseItem }) {
  const { ref, visible } = usePreviewVisible();
  const markdown = isDocumentItem(item);
  const { result, identity } = useBrowseCompiled(item, visible && !markdown);
  const hostedId = managedDocumentId(item.path);
  if (markdown && hostedId)
    return <AssetCoverById id={hostedId} kind={itemAssetKind(item)} />;
  if (markdown)
    return (
      <CoverFrame>
        <CoverPlaceholder
          icon={assetKind(itemAssetKind(item)).icon}
          label={assetKind(itemAssetKind(item)).label}
        />
      </CoverFrame>
    );
  return (
    <div ref={ref} className="size-full">
      <DiagramCardPreview
        compiled={result.compiled}
        title={item.title}
        identity={identity}
        loading={result.status === "loading"}
      />
    </div>
  );
}

export function BrowserCover({ item }: { item: BrowseItem }) {
  if (item.source === "workspace") return <WorkspaceCover item={item} />;
  return (
    <CoverFrame>
      <div className="flex size-full items-center justify-center gap-5 px-6">
        <div className="flex size-24 shrink-0 items-center justify-center rounded-xl border border-border bg-card shadow-sm">
          <ArchMark icon={item.icon} size={64} />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <Text variant="eyebrow" tone="muted">
            {item.vendorLabel}
          </Text>
          <Text variant="caption" className="line-clamp-3 max-w-48 break-words">
            {item.capability ||
              item.catalog.kind ||
              "Architecture building block"}
          </Text>
        </div>
      </div>
    </CoverFrame>
  );
}
