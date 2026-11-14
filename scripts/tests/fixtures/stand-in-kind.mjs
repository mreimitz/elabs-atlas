// DG-96 P1 refine — the stand-in for "a kind that is not drawn yet and has no vocabulary of its
// own" (it still reads architecture nodes, has no layout family and no starters). Derived from the
// dialect tables instead of hard-coded, so a kind that gains its vocabulary simply stops being
// chosen: the first kind in DIAGRAM_KINDS that is not in IMPLEMENTED_KINDS, rejects no root key
// (NOT_FOR_KIND), reads none in its own shape (OWN_KEYS), has no starters folder and no layout
// family of its own. When none is left, the cases that need one skip with NO_STAND_IN instead of
// failing.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(join(root, path), {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const types = await load("src/spec/dialect/types.ts");
const families = await load("src/layout/families/index.ts");

/**
 * The stand-in kind from these tables, or undefined when none is left. Besides the vocabulary
 * tables, a kind with starters (`hasStarters`) or a layout family of its own (`hasOwnFamily`) is
 * not chosen: the tests assume the stand-in has neither ("available: none yet", "resolves to
 * layered"), so they skip rather than fail once a kind gains them.
 */
export function standInKind(
  { DIAGRAM_KINDS, IMPLEMENTED_KINDS, NOT_FOR_KIND, OWN_KEYS },
  {
    hasStarters = (kind) => existsSync(join(root, "workspace/starters", kind)),
    hasOwnFamily = families.hasOwnFamily,
  } = {},
) {
  return DIAGRAM_KINDS.find(
    (kind) =>
      !IMPLEMENTED_KINDS.includes(kind) &&
      NOT_FOR_KIND[kind].length === 0 &&
      OWN_KEYS[kind].length === 0 &&
      !hasStarters(kind) &&
      !hasOwnFamily(kind),
  );
}

/** The stand-in as the committed tables give it (`erd` while DG-95 has not given it a vocabulary). */
export const STAND_IN = standInKind(types);

export const NO_STAND_IN =
  "skipped: no diagram kind is left that is undrawn and has no vocabulary, starters or layout family of its own";
