/**
 * scripts/tests/story-route-modes.test.mjs loads the story route and the hosted modes through
 * one SSR server, so both share one module graph (one managed store, one story player).
 */
export { StoryRoute } from "../../../src/story-player/page/story-route";
export { HOSTED_STORY_MODES } from "../../../src/story-player/page/story-modes";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { useStudioHref } from "../../../src/story-player/page/story-studio-link";
// Owner ruling 2026-11-22: a story's Rehearse is the document bar's More item (top-bar.tsx).
export {
  StoryAutoplayItem,
  StoryRehearseItem,
} from "../../../src/interaction/interaction-controls";
export { FileMenu } from "../../../src/io/document-controls";
// The top bar mounts its More menu under its own TooltipProvider (top-bar.tsx); the test does too.
export { TooltipProvider } from "@elabs-ai/components-ui";
