// DG-283: the surfaces that draw the shared link layer, in the same module graph as the layer
// tests' entry (`links-entry.ts`), so they share its managed client seam and route switch. The
// layer is handed in as the hosted app does at start-up (`src/main.tsx`).
import { AtlasAwareLink } from "../../../src/links/index";
import { provideLinkLayer } from "../../../src/interaction/surface-link";

provideLinkLayer(AtlasAwareLink);

export { provideLinkLayer, AtlasAwareLink as LayerLink };
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { StoryMarkdown } from "../../../src/story/story-markdown";
export { DetailsCardBody } from "../../../src/interaction/details-card-body";
export { WhitepaperBlock } from "../../../src/managed/blocks/whitepaper-blocks";
export {
  LinkList as ProjectLinkList,
  AssetLink as ProjectAssetLink,
  PictureTile as ProjectPictureTile,
} from "../../../src/managed/project/project-page";
export { ProductFacts } from "../../../src/managed/product/product-page";
export { DocumentHero } from "../../../src/managed/document-web/document-hero";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { IncludeProvenance } from "../../../src/managed/figures/include-provenance";
