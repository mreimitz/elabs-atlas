// One module graph for DG-258's picture read, so a client installed through `configureManaged`
// is the one `documentPicture` reads with.
export { configureManaged } from "../../../src/managed/store";
export {
  documentPicture,
  ProfileGlyph,
} from "../../../src/managed/profile/profile-picture";
export { catalogService } from "../../../src/catalog/catalog-service";
export { setCatalogLive } from "../../../src/catalog/catalog-source";
