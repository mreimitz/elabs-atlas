/**
 * DG-440: runs `svgProblem` on one slow-shape input inside a worker thread, so that the test in
 * `managed-hostile-svg-upload.test.mjs` can terminate a check that never ends and fail the case
 * by name instead of hanging the test run.
 *
 * Protocol: after the module loads, the worker posts "ready"; the test posts the SVG text; the
 * worker answers `{ problem, ms }` (the refusal message or null, and the check's own time).
 */
import { parentPort } from "node:worker_threads";
import { svgProblem } from "../../server/catalog-core.mjs";

parentPort.once("message", (text) => {
  const start = performance.now();
  const problem = svgProblem(text);
  parentPort.postMessage({ problem, ms: performance.now() - start });
});
parentPort.postMessage("ready");
