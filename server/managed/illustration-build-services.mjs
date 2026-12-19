import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import {
  buildIllustration,
  validateBuildInput,
  BUILD_LIMITS,
} from "../../src/illustration/authoring/index.mjs";
import {
  FRAME_NAMES,
  buildFigure,
  drawingSize,
  figureBuildInput,
} from "../../src/illustration/figure/build.mjs";
import { checkSvgText } from "./svg-contract.mjs";
import { StoreError, withLimitReason } from "./store-errors.mjs";
import { TransportError } from "./routes/transport.mjs";

/**
 * DG-306. No retained previews, storage adapter, user code or user-selected
 * module. The fixed worker imports only the reviewed pure toolkit. Worker
 * limits bound trusted recipe execution; this is not a sandbox for plugins.
 */
export const ILLUSTRATION_BUILD_LIMITS = Object.freeze({
  ...BUILD_LIMITS,
  workers: 2,
  workersPerPerson: 1,
  timeoutMs: 5000,
  oldGenerationMb: 64,
  youngGenerationMb: 16,
  stackMb: 4,
  resultBytes: 768 * 1024,
});

const failures = Object.freeze({
  "invalid-input": [
    400,
    "invalid-request",
    "The illustration input exceeds the supported data contract.",
  ],
  busy: [
    429,
    "capacity-exceeded",
    "Illustration workers are busy. Retry shortly.",
  ],
  timeout: [
    503,
    "illustration-timed-out",
    "The illustration build timed out. Nothing was saved. Reduce the recipe and retry.",
  ],
  cancelled: [
    409,
    "illustration-cancelled",
    "The illustration build was cancelled. Nothing was saved.",
  ],
  unavailable: [
    503,
    "service-unavailable",
    "The illustration builder is unavailable. Nothing was saved.",
  ],
  output: [
    400,
    "invalid-request",
    "The illustration output exceeds the supported data contract.",
  ],
});
export class IllustrationBuildError extends TransportError {
  constructor(reason) {
    const [status, code, message] = failures[reason] ?? failures.unavailable;
    super(status, code, message);
    this.reason = reason;
    // DG-332: busy workers clear by waiting (MCP limit-reached).
    if (reason === "busy") withLimitReason(this, "builder-busy");
  }
}

/**
 * Before stringify, schema validation, structured clone or worker allocation:
 * bound traversal, depth, strings and keys; reject non-JSON/accessor values.
 * MCP has an earlier wire-body bound. This guard also protects direct callers.
 */
export function preflightIllustrationInput(input) {
  // The pure toolkit copies descriptor values, rejects hidden/accessor/symbol
  // properties, bounds JSON traversal before serialization, then validates the
  // closed schema. Reuse that guard instead of two subtly different validators.
  const validation = validateBuildInput(input);
  if (
    !validation.ok &&
    validation.diagnostics.some((d) => d.code === "invalid-input")
  )
    throw new IllustrationBuildError("invalid-input");
  return validation;
}

function checkedBuild(input, palette) {
  const result = buildIllustration(input, { palette });
  if (result.ok) {
    if (
      Buffer.byteLength(result.svg, "utf8") > BUILD_LIMITS.svgBytes ||
      Buffer.byteLength(JSON.stringify(result.sidecar), "utf8") >
        BUILD_LIMITS.sidecarBytes
    )
      throw new IllustrationBuildError("output");
    const safe = checkSvgText(result.svg, { figure: true });
    if (!safe.ok)
      return {
        ok: false,
        svg: null,
        sidecar: null,
        normalizedInput: null,
        diagnostics: [
          { code: safe.reason, path: "svg", message: safe.message },
        ],
      };
  }
  if (
    Buffer.byteLength(JSON.stringify(result), "utf8") >
    ILLUSTRATION_BUILD_LIMITS.resultBytes
  )
    throw new IllustrationBuildError("output");
  return result;
}

/** DG-472: the drawn SVG's bytes. */
const bytes = (value) => Buffer.byteLength(value, "utf8");

/**
 * DG-472: why a figure's still cannot be returned, or null. The still is bounded as the dialect
 * compile bounds it, with its messages: the figure contract (`checkSvgText` in figure mode, whose
 * 256 KiB is counted in characters), then no size (`drawingSize`). The recipe build's
 * `svgBytes` (UTF-8 bytes) is not applied to the still, so a still the dialect accepts is never
 * refused here; it still bounds every recipe drawing and every frame. Each refusal is a
 * `bad-figure` diagnostic at `figure`, never thrown.
 */
function stillProblem(svg, sidecar) {
  const safe = checkSvgText(svg, { figure: true });
  if (!safe.ok) return safe.message;
  if (!drawingSize(svg)) return "it has no size";
  // A defensive guard only: no figure the dialect accepts comes near it (its parts list is a few
  // kilobytes at the model's part limits against 64 KiB), and it is reported as bad-figure too.
  if (bytes(JSON.stringify(sidecar)) > BUILD_LIMITS.sidecarBytes)
    return `its parts description is larger than ${BUILD_LIMITS.sidecarBytes} bytes`;
  return null;
}

/** DG-472: the reason a frame is left out because the result would be too large. */
export const FIGURE_FRAME_SIZE_REASON = `size: the result with this frame would be larger than ${ILLUSTRATION_BUILD_LIMITS.resultBytes} bytes; whole frames are left out from the last`;

/**
 * DG-472: a figure model's still and named frames (`buildFigure`), checked as the dialect compile
 * checks the still. A still it refuses is a `bad-figure` diagnostic at `figure`. Every still the
 * dialect accepts is returned: a frame over the SVG bound or refused by the figure contract is
 * listed in `omitted`, and when the result would exceed `resultBytes`, whole frames are left out
 * from the last (`FRAME_NAMES` order) with `FIGURE_FRAME_SIZE_REASON`. `validate: true` returns
 * `{ ok, diagnostics }` only, so no drawing crosses from the worker.
 */
function checkedFigure({ figure, title, style, hero, validate = false }) {
  // DG-476: the display asked for (`style`, `hero`), checked by the build.
  const built = buildFigure({
    figure,
    title,
    ...(style !== undefined ? { style } : {}),
    ...(hero !== undefined ? { hero } : {}),
  });
  const why = built.ok ? stillProblem(built.svg, built.sidecar) : null;
  const result = why
    ? {
        ok: false,
        svg: null,
        sidecar: null,
        frames: null,
        omitted: [],
        diagnostics: [
          {
            code: "bad-figure",
            path: "figure",
            message: `figure: the still could not be drawn: ${why}`,
          },
        ],
      }
    : built;
  if (validate) return { ok: result.ok, diagnostics: result.diagnostics };
  if (!result.ok) return result;
  const frames = {};
  const omitted = [...result.omitted];
  for (const [name, frame] of Object.entries(result.frames)) {
    if (bytes(frame.svg) > BUILD_LIMITS.svgBytes) {
      omitted.push({
        name,
        reason: `size: the frame is larger than ${BUILD_LIMITS.svgBytes} bytes`,
      });
      continue;
    }
    const safe = checkSvgText(frame.svg, { figure: true });
    if (!safe.ok) {
      omitted.push({ name, reason: `contract: ${safe.message}` });
      continue;
    }
    frames[name] = frame;
  }
  const kept = Object.keys(frames);
  const out = () => ({ ...result, frames, omitted: ordered(omitted) });
  while (
    kept.length &&
    bytes(JSON.stringify(out())) > ILLUSTRATION_BUILD_LIMITS.resultBytes
  ) {
    const name = kept.pop();
    delete frames[name];
    omitted.push({ name, reason: FIGURE_FRAME_SIZE_REASON });
  }
  return out();
}

/** Omitted frames in `FRAME_NAMES` order, as `deriveFrames` lists them. */
const ordered = (omitted) =>
  [...omitted].sort(
    (a, b) => FRAME_NAMES.indexOf(a.name) - FRAME_NAMES.indexOf(b.name),
  );

/** DG-472: the worker kind of a figure build (`checkedFigure`). */
const FIGURE_WORKER = "atlas-figure-build-v1";

if (!isMainThread && workerData?.kind === FIGURE_WORKER) {
  try {
    parentPort.postMessage({ result: checkedFigure(workerData.input) });
  } catch (error) {
    parentPort.postMessage({
      error:
        error instanceof IllustrationBuildError ? error.reason : "unavailable",
    });
  } finally {
    parentPort.close();
  }
}

if (!isMainThread && workerData?.kind === "atlas-illustration-build-v1") {
  try {
    parentPort.postMessage({
      result: checkedBuild(workerData.input, workerData.palette),
    });
  } catch (error) {
    parentPort.postMessage({
      error:
        error instanceof IllustrationBuildError ? error.reason : "unavailable",
    });
  } finally {
    parentPort.close();
  }
}

/**
 * DG-358: the pack's backup colours for a profile, loaded on the main thread only. DG-471: under
 * the line profile they include the three line tones (`drawingFilePalette`), so a line build's
 * fallbacks follow the theme in use as the seven roles do.
 */
async function packPalette(themeProfile) {
  const { drawingFilePalette } =
    await import("../../src/themes/drawing-palette.mjs");
  return drawingFilePalette({ profile: themeProfile });
}

// Shared across service instances and API keys, keyed by tenant + subject.
let inFlight = 0;
const people = new Map();
const defaultWorker = (input, palette, kind = "atlas-illustration-build-v1") =>
  new Worker(new URL(import.meta.url), {
    workerData: { kind, input, palette },
    env: {},
    execArgv: [],
    resourceLimits: {
      maxOldGenerationSizeMb: ILLUSTRATION_BUILD_LIMITS.oldGenerationMb,
      maxYoungGenerationSizeMb: ILLUSTRATION_BUILD_LIMITS.youngGenerationMb,
      stackSizeMb: ILLUSTRATION_BUILD_LIMITS.stackMb,
    },
    stdout: true,
    stderr: true,
  });

/**
 * authorize is the existing policy-checked sessions.read adapter, called
 * before computation and before disclosure (revocation during work wins).
 * workerFactory/timeoutMs are server-owned test seams, never request fields.
 * DG-358: `palette(themeProfile)` gives the backup colours a built file carries (the seven roles,
 * and the three line tones under `atlas-line/1`, DG-471), from the
 * theme in use (the pack's content theme); it runs here, on the main thread, so the worker still
 * imports only the pure toolkit and receives the colours as data. Never a request field.
 * DG-472: a call with `figure` (an `atlas-figure/1` model, optional `title`) builds the model's
 * still and named frames instead (`checkedFigure`), with the same authorization, admission,
 * time and size bounds, no palette, and the worker kind `atlas-figure-build-v1`
 * (`workerFactory(call, null, kind)`; `validate: true` in the call when validating, so only
 * `{ ok, diagnostics }` comes back). A call with both `input` and `figure` is refused.
 * DG-476: a figure call may name `style` and `hero` (the file's display); the build draws in it
 * and answers `display`, `styleDrawn` and, for a shader style, `note`.
 */
export function createIllustrationBuildServices({
  authorize,
  workerFactory = defaultWorker,
  timeoutMs = ILLUSTRATION_BUILD_LIMITS.timeoutMs,
  palette = packPalette,
} = {}) {
  if (
    typeof authorize !== "function" ||
    typeof workerFactory !== "function" ||
    typeof palette !== "function" ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > ILLUSTRATION_BUILD_LIMITS.timeoutMs
  )
    throw new Error("Invalid illustration builder configuration.");
  const active = new Set();
  let disposed = false;

  async function run(call = {}, { validate = false } = {}) {
    const { actor, input, signal } = call;
    if (!actor?.id || !actor?.tenantId)
      throw new StoreError("authentication-required");
    await authorize({ actor });
    if (disposed) throw new IllustrationBuildError("unavailable");
    if (signal?.aborted) throw new IllustrationBuildError("cancelled");
    const figure = Object.hasOwn(call, "figure");
    let validation;
    let figureCall;
    if (figure) {
      figureCall = figureBuildInput(call);
      if (!figureCall.ok || Object.hasOwn(call, "input"))
        throw new IllustrationBuildError("invalid-input");
    } else {
      validation = preflightIllustrationInput(input);
      if (!validation.ok) return { ...validation, svg: null, sidecar: null };
    }
    const person = JSON.stringify([actor.tenantId, actor.id]);
    if (
      inFlight >= ILLUSTRATION_BUILD_LIMITS.workers ||
      (people.get(person) ?? 0) >= ILLUSTRATION_BUILD_LIMITS.workersPerPerson
    )
      throw new IllustrationBuildError("busy");
    // Admission is taken before the first await, so the check and the count stay one step.
    inFlight++;
    people.set(person, (people.get(person) ?? 0) + 1);
    let worker;
    try {
      let colours = null;
      if (!figure) {
        try {
          colours = await palette(validation.normalizedInput.themeProfile);
        } catch {
          throw new IllustrationBuildError("unavailable");
        }
        // Disposal or an abort while the colours load cancels this call, as it would a running one.
        if (disposed || signal?.aborted)
          throw new IllustrationBuildError("cancelled");
      }
      const result = await new Promise((resolve, reject) => {
        let finishing = false;
        let timer;
        const finish = async (error, value) => {
          if (finishing) return;
          finishing = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          active.delete(cancel);
          // Admission remains occupied until the worker has actually exited.
          try {
            await worker?.terminate();
          } catch {
            error = new IllustrationBuildError("unavailable");
          }
          if (error) reject(error);
          else resolve(value);
        };
        const abort = () => {
          void finish(new IllustrationBuildError("cancelled"));
        };
        const cancel = () => {
          void finish(new IllustrationBuildError("cancelled"));
        };
        active.add(cancel);
        timer = setTimeout(() => {
          void finish(new IllustrationBuildError("timeout"));
        }, timeoutMs);
        signal?.addEventListener("abort", abort, { once: true });
        try {
          worker = figure
            ? workerFactory(
                {
                  figure: figureCall.figure,
                  title: figureCall.title,
                  ...(Object.hasOwn(figureCall, "style")
                    ? { style: figureCall.style }
                    : {}),
                  ...(Object.hasOwn(figureCall, "hero")
                    ? { hero: figureCall.hero }
                    : {}),
                  ...(validate ? { validate: true } : {}),
                },
                null,
                FIGURE_WORKER,
              )
            : workerFactory(validation.normalizedInput, colours);
          // Do not buffer accidental worker output or reveal input through logs.
          worker.stdout?.resume();
          worker.stderr?.resume();
          worker.once("error", () => {
            void finish(new IllustrationBuildError("unavailable"));
          });
          worker.once("exit", () => {
            void finish(new IllustrationBuildError("unavailable"));
          });
          worker.once("message", (message) => {
            if (message?.error) {
              void finish(new IllustrationBuildError(message.error));
              return;
            }
            const value = message?.result;
            if (
              !value ||
              typeof value.ok !== "boolean" ||
              Buffer.byteLength(JSON.stringify(value), "utf8") >
                ILLUSTRATION_BUILD_LIMITS.resultBytes
            ) {
              void finish(new IllustrationBuildError("output"));
              return;
            }
            void finish(null, value);
          });
          if (signal?.aborted) abort();
        } catch {
          void finish(new IllustrationBuildError("unavailable"));
        }
      });
      if (signal?.aborted) throw new IllustrationBuildError("cancelled");
      await authorize({ actor });
      if (signal?.aborted) throw new IllustrationBuildError("cancelled");
      return result;
    } finally {
      inFlight--;
      const remaining = (people.get(person) ?? 1) - 1;
      if (remaining) people.set(person, remaining);
      else people.delete(person);
    }
  }
  return Object.freeze({
    build: run,
    preview: async (input) => ({
      ...(await run(input)),
      preview: { delivery: "inline", retained: false },
    }),
    validate: async (input) => {
      // DG-472: a figure's validation brings back no drawing (`checkedFigure`).
      const result = await run(input, { validate: true });
      return { valid: result.ok, diagnostics: result.diagnostics };
    },
    dispose() {
      disposed = true;
      for (const cancel of active) cancel();
    },
  });
}
