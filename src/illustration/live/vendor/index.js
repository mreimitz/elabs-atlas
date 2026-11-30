// The one entry into the vendored engine for Atlas (DG-474). Only `../mount.mjs` imports this file,
// and only through a dynamic import (`../load.mjs`), so the engine and three stay in a lazy chunk.
// The files beside it are vendored unchanged; see LICENSE and the repository NOTICE.
export { createStage } from "./stage.js";
export { mountFigure } from "./linejig.js";
