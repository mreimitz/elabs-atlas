/**
 * DG-475 milestone 4: the story tool checks a figure step it writes against the figure model of
 * the scene's illustration, at write time. The envelope reads only a figure's shape (L-001) and
 * the resolver reports a part or state the model lacks only when the story is presented (L-317,
 * the step then leaves the figure where it is), because the illustration may change after the
 * save. An assistant writing the step is told at once instead, with the parts and states the
 * figure has: the story names the figure by reference and never invents a part id.
 *
 * Which steps: every step of a top-level scene (the only place a scene is written, sections list
 * scene ids) whose `figure:` the write adds or changes against the replaced revision's text, or
 * whose scene now names another illustration. A step left as it was is never checked again, so
 * an older step a changed illustration no longer fits does not block an unrelated save (the
 * resolver keeps reporting it). The text path and the operations path check the same thing, so
 * both save the same text or refuse the same way.
 *
 * - A figure on a step of a scene that is not an illustration is refused (the envelope's L-001
 *   rule, said where the change is made). A figure whose shape does not read is left to the
 *   compiler's L-001, as any other envelope error.
 * - The illustration is read as the person and as the save would pin it: its current
 *   publication first, then its head. An unknown, unreadable or wrong-kind reference is one
 *   refusal (no oracle), as is a reference that is no `ws/<id>`: a figure step cannot be checked
 *   against an illustration that cannot be read.
 * - `figureTargets` and `beatFigureProblem` (story-figure.mjs, through the resolver's
 *   `illustrationFigureTargets`) decide, so this check, the resolver and the envelope read one
 *   rule.
 *
 * `figureStepProblem` finds the first step that does not fit, as `{ sceneId, beatId, beat,
 * message }` (one sentence naming the scene, the step, and the parts or states the figure has),
 * or null. Verbs create and write refuse with it (`figureStepCheck`: ToolArgumentError,
 * invalid-request, and `state.diagnosis.figure`; nothing is saved); verb validate's save and
 * create checks answer it as one L-317 error (`figureStepDiagnostic`), so all three say the
 * same words. Each distinct illustration is read once per call; at most FIGURE_CHECK_READS are
 * read.
 */
import { storyFrontMatter } from "../story-envelope.mjs";
import { readBeatFigure, beatFigureProblem } from "../story-figure.mjs";
import {
  illustrationFigureTargets,
  wsReference,
} from "../story-resolution.mjs";
import { ToolArgumentError } from "./errors.mjs";

/** The most illustrations one write reads to check its figure steps. */
export const FIGURE_CHECK_READS = 16;
/** The longest refusal sentence (a figure with many parts lists them all). */
const MESSAGE_MAX = 600;
/** An illustration is stored as a diagram document whose body is a figure model. */
const ILLUSTRATION_DOCUMENT_KIND = "diagram";

const isPlain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const clip = (text) =>
  text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1)}…` : text;
// The read services throw ManagedReadError, a StoreError under its own name: an illustration
// the person may not read answers not-found from either, and so does one that does not exist.
const storeCode = (error) =>
  error?.name === "StoreError" || error?.name === "ManagedReadError"
    ? error.code
    : undefined;

/**
 * The figure steps of a story text: `[{ sceneId, type, ref, beatId, beat, value, key }]`, one
 * per step that writes `figure:`, `beat` 1-based, `key` what identifies it across two texts.
 * Empty for a text without a readable envelope (the compiler reports that).
 */
export function figureStepsOf(text) {
  if (typeof text !== "string") return [];
  let root;
  try {
    const front = storyFrontMatter(text);
    if (!front || front.document.errors.length) return [];
    root = front.document.toJS();
  } catch {
    return [];
  }
  const scenes = isPlain(root?.story) ? root.story.scenes : null;
  if (!Array.isArray(scenes)) return [];
  const steps = [];
  for (const scene of scenes) {
    if (!isPlain(scene) || !Array.isArray(scene.beats)) continue;
    const sceneId = typeof scene.id === "string" ? scene.id : null;
    scene.beats.forEach((beat, index) => {
      if (!isPlain(beat) || !Object.hasOwn(beat, "figure")) return;
      const beatId = typeof beat.id === "string" ? beat.id : null;
      steps.push({
        sceneId,
        type: typeof scene.type === "string" ? scene.type : null,
        ref: typeof scene.ref === "string" ? scene.ref : null,
        beatId,
        beat: index + 1,
        value: beat.figure,
        key: JSON.stringify([sceneId, beatId ?? index]),
      });
    });
  }
  return steps;
}

/** The figure steps of `text` that `head` does not hold as they are (head null: all of them). */
export function changedFigureSteps(head, text) {
  const before = new Map(
    figureStepsOf(head ?? "").map((step) => [
      step.key,
      JSON.stringify([step.type, step.ref, step.value]),
    ]),
  );
  return figureStepsOf(text).filter(
    (step) =>
      before.get(step.key) !==
      JSON.stringify([step.type, step.ref, step.value]),
  );
}

/**
 * The finder over the person's reads: `problem({ actor, head, text })` resolves to null when
 * every changed figure step fits its illustration's figure model, else to the first misfit
 * `{ sceneId, beatId, beat, message }`. `reads` is the document read adapter (`getDocument`,
 * `getRevision`); `proposals.getPublishedDocument`, when composed, reads a publication. A store
 * failure other than not-found is thrown, as any read's.
 */
export function figureStepProblem({ reads, proposals }) {
  const published = async (actor, documentId) => {
    if (typeof proposals?.getPublishedDocument !== "function") return null;
    try {
      const found = await proposals.getPublishedDocument({ actor, documentId });
      return found?.document?.kind === ILLUSTRATION_DOCUMENT_KIND &&
        typeof found.snapshot?.root?.yaml === "string"
        ? found.snapshot.root.yaml
        : null;
    } catch (error) {
      if (storeCode(error) === "not-found") return null;
      throw error;
    }
  };

  /** The illustration's text as the save would pin it, or null when this person cannot read it. */
  async function illustrationText(actor, documentId) {
    let document = null;
    try {
      document = (await reads.getDocument({ actor, documentId }))?.value;
    } catch (error) {
      if (storeCode(error) !== "not-found") throw error;
    }
    if (document && document.kind !== ILLUSTRATION_DOCUMENT_KIND) return null;
    if (!document || document.publicationId) {
      const text = await published(actor, documentId);
      if (text !== null || !document) return text;
    }
    try {
      const revision = await reads.getRevision({
        actor,
        documentId,
        revisionId: document.headRevisionId,
      });
      return typeof revision?.yaml === "string" ? revision.yaml : null;
    } catch (error) {
      if (storeCode(error) === "not-found") return null;
      throw error;
    }
  }

  /** The problem of one step, or null; `targets` caches each illustration's figure targets. */
  async function stepProblem(actor, step, targets) {
    if (step.type !== "illustration")
      return `figure names where an illustration's live figure stands, and this is ${step.type ? `a ${step.type} scene` : "a scene without a type"}; only a step of an illustration scene takes it`;
    const { figure } = readBeatFigure(step.value);
    // A shape the envelope cannot read is the compiler's L-001, answered with the save.
    if (!figure) return null;
    const ref = wsReference(step.ref);
    if (!ref)
      return "the scene names no saved illustration (ref: ws/<id>), so its figure cannot be checked";
    if (!targets.has(ref.documentId)) {
      if (targets.size >= FIGURE_CHECK_READS)
        return `one write may change figure steps on at most ${FIGURE_CHECK_READS} illustrations; save the rest in another write`;
      const source = await illustrationText(actor, ref.documentId);
      targets.set(
        ref.documentId,
        source === null ? undefined : illustrationFigureTargets(source),
      );
    }
    const found = targets.get(ref.documentId);
    if (found === undefined)
      return "the scene's illustration does not exist or you cannot read it, so its figure cannot be checked";
    return beatFigureProblem(figure, found);
  }

  return async function problem({ actor, head, text }) {
    const targets = new Map();
    for (const step of changedFigureSteps(head, text)) {
      const found = await stepProblem(actor, step, targets);
      if (found === null) continue;
      return {
        sceneId: step.sceneId,
        beatId: step.beatId,
        beat: step.beat,
        message: clip(
          `Scene ${step.sceneId ?? "(no id)"}, step ${step.beatId ?? step.beat}: ${found}.`,
        ),
      };
    }
    return null;
  };
}

/**
 * The checker create and write use: `check({ actor, head, text, state })` resolves when every
 * changed figure step fits, and otherwise throws ToolArgumentError with the problem's sentence
 * and sets `state.diagnosis`.
 */
export function figureStepCheck({ reads, proposals }) {
  const problem = figureStepProblem({ reads, proposals });
  return async function check({ actor, head, text, state }) {
    const found = await problem({ actor, head, text });
    if (found === null) return;
    state.diagnosis = {
      figure: found,
      hint: "Nothing was saved. A figure step names a part and a state the scene's illustration declares (read it with diagram_read), or only a progress; correct or drop it and send the change again.",
    };
    throw new ToolArgumentError([found.message]);
  };
}

/**
 * Verb validate's answer to a problem: one error in the compiler's shape, the resolver's code
 * (L-317, a figure step that does not fit its illustration), with the sentence write refuses with.
 */
export function figureStepDiagnostic(found) {
  return {
    code: "L-317",
    severity: "error",
    stage: "references",
    slide: null,
    region: null,
    element: null,
    range: null,
    message: found.message,
  };
}
