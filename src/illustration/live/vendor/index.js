// The one entry into the vendored engine for Atlas (DG-474). Only `../mount.mjs` imports this file,
// and only through a dynamic import (`../load.mjs`), so the engine and three stay in a lazy chunk.
// The files beside it are vendored unchanged; see LICENSE and the repository NOTICE.
export { createStage } from "./stage.js";
export { mountFigure } from "./linejig.js";

// DG-476: the shader styles' files, by Atlas style name, each its own lazy chunk, imported only
// when a figure is shown in that style. Each registers itself with the engine as it loads, so
// the engine never imports one by URL (its own loader does not survive the build).
export const STYLE_MODULES = {
  dots: () => import("./linejig-pro.js"),
  pencil: () => import("./styles/pencil.js"),
  walls: () => import("./styles/readout.js"),
};
