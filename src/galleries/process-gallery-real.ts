import { bundledCatalog } from "../catalog/catalog-bundle";
import { ICON_NAMES } from "../icons/icon-names";
import { measureProbe } from "../layout/measure-probe";
import {
  attachProcessLayout,
  layoutProcess,
  probeProcMeasure,
} from "../layout/families/swimlane-layered";
import { checkText } from "../spec/check-text";
import {
  PROCESS_DEFINITIONS,
  compileProcess,
} from "../spec/compile/compile-process";
import { toReactFlow } from "../spec/flow-spec";
import { decorateProcessGraph } from "../nodes/process/process-data";
import processText from "../spec/dialect/__fixtures__/valid-process-full.yaml?raw";
import type { ProcessGalleryFixture } from "./process-gallery-fixture";

/**
 * DG-94 P3 — the gallery's third option (`#dev/process/real`): P1's `valid-process-full.yaml`
 * compiled by `compileProcess`, laid out by P2's `layoutProcess` with the browser's own text
 * metrics (the shared probe, after the web fonts settle), attached to the scene's React Flow
 * objects and decorated by the same `decorateProcessGraph` the fixtures use. Nothing here is
 * hand-built: what it draws is what the family produced.
 */
export async function buildRealProcessFixture(): Promise<ProcessGalleryFixture> {
  await document.fonts?.ready;
  const { ast } = checkText(processText, ICON_NAMES, {
    catalog: bundledCatalog(),
  });
  if (!ast) throw new Error("valid-process-full.yaml did not parse");
  const { spec, view } = compileProcess(ast);
  const layout = await layoutProcess(
    spec,
    view,
    probeProcMeasure(measureProbe),
  );
  const scene = attachProcessLayout(
    toReactFlow(spec, PROCESS_DEFINITIONS),
    layout,
  );
  return {
    ...decorateProcessGraph(scene.nodes, scene.edges),
    size: layout.size,
    direction: layout.direction,
  };
}
