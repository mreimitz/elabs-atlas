// Node façade `story-render`: the slide renderer, its stylesheets and inline
// icons, as a pack's checks call them. Re-exports only.
export {
  presentationStylesheet,
  renderSlide,
  rendererCss,
} from "../../server/managed/story-render.mjs";
export { inlineIcon } from "../../server/managed/story-icons.mjs";
export { colourLiteralIn } from "../../server/managed/story-html.mjs";
