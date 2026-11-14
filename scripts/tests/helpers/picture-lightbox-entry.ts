// Owner report 2026-11-03: the surfaces whose pictures open in the shared lightbox, in the same
// module graph as the link layer tests' entry (`links-entry.ts`), so they share its managed
// client seam and route switch. The layer is handed in as the hosted app does at start-up.
import { AtlasAwareLink } from "../../../src/links/index";
import { provideLinkLayer } from "../../../src/interaction/surface-link";

provideLinkLayer(AtlasAwareLink);

export { PictureTile } from "../../../src/managed/project/project-page";
export { Gallery as ProductGallery } from "../../../src/managed/product/product-page";
export { FigureLightboxProvider } from "../../../src/managed/figures/figure-lightbox-dialog";
export {
  ExpandablePicture,
  FIGURE_LIGHTBOX_LABELS,
  FigureGalleryScope,
  usePresentPicture,
  useWebFigures,
  figureRootProps,
} from "../../../src/managed/figures/figure-lightbox";
export { FramedPicture } from "../../../src/managed/figures/framed-picture";
export {
  GalleryBlock,
  GalleryItemView,
} from "../../../src/managed/blocks/gallery-block";
export { pagedPicture, pagedPictures } from "../../../src/managed/paged-view";
export { FigureDisplayContext } from "../../../src/managed/figures/figure-display";
