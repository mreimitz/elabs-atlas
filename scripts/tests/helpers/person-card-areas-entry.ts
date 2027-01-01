// DG-665: one module graph for the card's places in the explorer, project, product, design, home,
// reader, table and search areas.
export {
  TrustStrip,
  MASTHEAD_LABELS,
} from "../../../src/managed/document-web/masthead";
export { DocumentHero } from "../../../src/managed/document-web/document-hero";
export {
  PersonLine,
  PersonName,
  RestrictedNotice,
  DesignViewProvider,
} from "../../../src/design/design-shared";
export { DesignOwners } from "../../../src/design/design-thumbnails";
export { DesignHome, OwnerFaces } from "../../../src/design/design-home";
export { ArtworkDetail } from "../../../src/design/system-artwork-page";
export {
  DesignDataProvider,
  FIXTURE_DESIGN_DATA,
} from "../../../src/design/design-data";
export { ProjectPeople } from "../../../src/managed/project/project-people";
export { ProjectPersonDialog } from "../../../src/managed/project/project-person-dialog";
export { Byline as ProjectByline } from "../../../src/managed/project/project-page";
export { ProjectList } from "../../../src/managed/project/projects-board";
export {
  Byline as ProductByline,
  People as ProductPeople,
} from "../../../src/managed/product/product-page";
export { PeopleEditor } from "../../../src/managed/product/product-edit";
export { SinceSlot } from "../../../src/managed/home/since-slot";
export { ResultPreview } from "../../../src/shell/search-modal/result-preview";
export { NewerVersion } from "../../../src/managed/design-properties";
export { CellView } from "../../../src/managed/tables/table-cell-editors";
export { ExplorerPanel } from "../../../src/explorer/explorer-panel";
export { explorerStore } from "../../../src/explorer/explorer-store";
export { createManagedClient } from "../../../src/managed/client";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { SidebarProvider, TooltipProvider } from "@elabs-ai/components-ui";
export { createElement, act } from "react";
export { createRoot } from "react-dom/client";
