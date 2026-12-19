import { RenderJobError } from "../render-jobs.mjs";
import { writeError } from "../routes/domain.mjs";
import { storyExportError } from "../routes/story-exports.mjs";
import { TransportError } from "../routes/transport.mjs";
import { StoreError } from "../store-errors.mjs";
import {
  CHART_PICTURE_THEMES,
  CHART_PICTURE_WIDTHS,
} from "../story-exports.mjs";
import { ToolArgumentError } from "./errors.mjs";
import {
  notingRenderRefusal,
  renderReasonHints,
  renderRefusalExtra,
} from "./story-tools.mjs";

/**
 * DG-343 (2a): diagram_render with `picture: true`. The stored diagram the caller may read,
 * drawn by the private render service as the app draws it (diagram-render-images.mjs), and
 * answered as a private link that opens only in the person's signed-in Atlas browser
 * (a link, not an inline image; lead ruling 2026-12-19, the chart picture's pattern). The
 * sketch path of the same tool is untouched.
 */

/** The picture's widths and schemes: the chart picture's, so one page serves both. */
export const DIAGRAM_PICTURE_WIDTHS = CHART_PICTURE_WIDTHS;
export const DIAGRAM_PICTURE_THEMES = CHART_PICTURE_THEMES;

/** The arguments a picture adds; the sketch's direction and detail do not apply to it. */
export const DIAGRAM_PICTURE_PROPERTIES = Object.freeze({
  picture: {
    type: "boolean",
    description:
      "true: answer a private link to the PNG of the saved diagram as Atlas draws it, instead of a sketch. Not with yaml, direction or detail.",
  },
  width: {
    type: "string",
    enum: Object.keys(DIAGRAM_PICTURE_WIDTHS),
    description: `With picture: how wide the diagram is drawn: ${Object.entries(
      DIAGRAM_PICTURE_WIDTHS,
    )
      .map(([name, px]) => `${name} (${px} px)`)
      .join(", ")}. Default full.`,
  },
  theme: {
    type: "string",
    enum: [...DIAGRAM_PICTURE_THEMES],
    description: "With picture: the colour scheme. Default light.",
  },
});

/** The errors a picture adds to the sketch's. */
export const DIAGRAM_PICTURE_ERRORS = Object.freeze([
  "render-unavailable",
  "render-timeout",
  "render-failed",
  "render-no-pages",
  "render-too-large",
]);

/** The render route's messages that name a story, said of a diagram. */
const RENDER_MESSAGES = Object.freeze({
  "render-failed": "The diagram could not be rendered.",
  "render-no-pages": "The diagram drew no picture.",
});

/** A refused picture as the render routes answer it; anything else as the sketch's. */
export function diagramPictureError(error) {
  if (!(error instanceof RenderJobError)) return writeError(error);
  const mapped = storyExportError(error);
  return Object.hasOwn(RENDER_MESSAGES, mapped.code)
    ? new TransportError(
        mapped.status,
        mapped.code,
        RENDER_MESSAGES[mapped.code],
        { cause: error },
      )
    : mapped;
}

/** The render refusal's advice, said of diagram_render's picture. */
const DIAGRAM_RENDER_HINTS = Object.freeze(
  Object.fromEntries(
    Object.entries(
      renderReasonHints(
        "diagram",
        "Retrying does not help. Use diagram_render without picture for a layout sketch instead, and tell the person the diagram's picture was not seen",
      ),
    ).map(([reason, hint]) => [
      reason,
      hint.replaceAll(
        "call diagram with verb render again",
        "call diagram_render with picture true again",
      ),
    ]),
  ),
);

/** The answer's advice beside a refused picture (reason, hint, retryable). */
export const diagramPictureExtra = (state) =>
  renderRefusalExtra(state, DIAGRAM_RENDER_HINTS);

/** The arguments a picture call may not take. */
export function pictureArgumentIssues(args) {
  if (args.picture !== true)
    return ["width", "theme"]
      .filter((name) => Object.hasOwn(args, name))
      .map((name) => `arguments: "${name}" needs "picture": true`);
  return [
    ...(Object.hasOwn(args, "documentId")
      ? []
      : ['arguments: "picture" needs "documentId" (a saved diagram)']),
    ...["yaml", "schemaVersion", "dependencySelections", "direction", "detail"]
      .filter((name) => Object.hasOwn(args, name))
      .map((name) => `arguments: "${name}" cannot be combined with "picture"`),
  ];
}

/**
 * The picture of one stored diagram: read as the caller (getDocument, getRevision of
 * revisionId or the head; another kind is not-found), then drawn. `diagrams.render` is the
 * composed diagram-render-images service; without it the render setup's refusal stands.
 */
export async function drawDiagramPicture({
  reads,
  diagrams,
  actor,
  args,
  state,
}) {
  return notingRenderRefusal(state, async () => {
    const found = await reads.getDocument({
      actor,
      documentId: args.documentId,
    });
    if (found?.value?.kind !== "diagram") throw new StoreError("not-found");
    const revisionId = args.revisionId ?? found.value.headRevisionId;
    await reads.getRevision({
      actor,
      documentId: args.documentId,
      revisionId,
    });
    if (typeof diagrams?.render !== "function")
      throw new StoreError("unavailable");
    const drawn = await diagrams.render({
      actor,
      documentId: args.documentId,
      revisionId,
      width: args.width ?? "full",
      theme: args.theme ?? "light",
    });
    return {
      document: {
        id: found.value.id,
        kind: found.value.kind,
        title: found.value.title,
      },
      revisionId,
      imageUrl: drawn.imageUrl,
      width: drawn.width,
      height: drawn.height,
    };
  });
}

/** Thrown before any read when a picture call's arguments do not fit. */
export function checkPictureArguments(args) {
  const issues = pictureArgumentIssues(args);
  if (issues.length) throw new ToolArgumentError(issues);
}
