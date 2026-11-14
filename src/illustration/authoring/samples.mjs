/** Fresh declarative samples: physical metaphors, not claims about actual Engine internals. */
import {
  BUILD_SCHEMA_VERSION,
  TOOLKIT_VERSION,
  THEME_PROFILE,
} from "./contract.mjs";
export const SAMPLE_NAMES = Object.freeze([
  "analytical-engine",
  "dashboard",
  "storage",
]);
export function sampleInput(name) {
  const recipe = (id, recipe, at, extra = {}) => ({
    id,
    recipe,
    version: 1,
    at,
    ...extra,
  });
  const common = {
    schemaVersion: BUILD_SCHEMA_VERSION,
    toolkitVersion: TOOLKIT_VERSION,
    themeProfile: THEME_PROFILE,
    source: `atlas-authoring/sample/${name}@1`,
  };
  switch (name) {
    case "analytical-engine":
      return {
        ...common,
        title: "Analytical engine — a physical metaphor",
        parts: [
          recipe("carrier", "carrier", [0, 0, 0]),
          recipe("processor", "processor", [0.5, 0.5, 0.5], { emphasis: true }),
          recipe("columns", "cartridge", [6, 0.5, 0.5]),
          recipe("connections", "socket-bank", [0.5, 4.5, 0.5]),
        ],
      };
    case "dashboard":
      return {
        ...common,
        title: "Dashboard surface and computation",
        parts: [
          recipe("dashboard", "dashboard", [0, 0, 0], {
            values: [0.3, 0.7, 0.45, 0.9, 0.6],
            emphasis: true,
          }),
          recipe("processor", "processor", [0, 2, 0]),
          recipe("connections", "socket-bank", [0, 5, 0]),
        ],
      };
    case "storage":
      return {
        ...common,
        title: "Storage assembly — mounted column cartridges",
        parts: [
          recipe("carrier", "carrier", [0, 0, 0]),
          recipe("storage", "storage", [2, 2, 0.5], {
            emphasis: true,
            version: 2,
          }),
          recipe("column-a", "cartridge", [4, 0.5, 0.5]),
          recipe("column-b", "cartridge", [6, 0.5, 0.5]),
          recipe("connections", "socket-bank", [0, 4.5, 0.5]),
        ],
      };
    default:
      throw new Error(`Unknown sample; use ${SAMPLE_NAMES.join(", ")}.`);
  }
}
