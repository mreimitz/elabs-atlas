// Node façade `pack-plugin`: the build's organization pack plugin for Vite (`atlasPack`), which a
// check drives by hand to see what it serves in dev and writes in a build, and the pack manifest
// as the browser sees it (`browserPackData`). Re-exports only; both take the pack as an argument.
export {
  atlasPack,
  browserPackData,
} from "../../server/organization-pack-plugin.mjs";
