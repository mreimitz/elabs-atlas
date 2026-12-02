// One module graph for the DG-494-C2 tests of the featured entries in the item menu: the entries,
// the featured list's store and the client's write.
export {
  ITEM_ACTIONS,
  documentSurfaceEntries,
} from "../../../src/managed/menu-entries";
export {
  HOME_FEATURED_LABELS,
  featurable,
  featureOnHome,
  homeFeaturedOffers,
  knownHomeFeaturedIds,
  loadHomeFeaturedIds,
  resetHomeFeatured,
  stopFeaturing,
} from "../../../src/managed/home-featured-menu";
export { createManagedClient } from "../../../src/managed/client";
export { parseHomeAnnouncement } from "../../../src/managed/guards";
