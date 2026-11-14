/** The illustration kit: cameras, primitives, renderer, audits and captures. */
export * from "./tokens.mjs";
export * from "./camera.mjs";
export * from "./primitives.mjs";
export {
  FACE_TONES,
  boxSolid,
  circleProfile,
  cylinderSolid,
  decal,
  decalNodes,
  drawSolids,
  extrudeSolid,
  faceFrame,
  facesViewer,
  frustumSolid,
  orderSolids,
  orientation,
  roundRectProfile,
} from "../../../../src/illustration/kit/solid.mjs";
export {
  CONTRACT,
  behind,
  depthSort,
  metaJson,
  nodeRect,
  num,
  render,
  serialize,
} from "./scene.mjs";
export { ICON_DIR, colourToken, iconElement, loadIcon } from "./icon.mjs";
export { audit, auditFile, formatFindings } from "./audit.mjs";
export { writeIllustration } from "./emit.mjs";
export { illustrationFile } from "../../../../src/illustration/kit/file.mjs";
export { capture, capturePage, VIEWPORTS } from "./capture.mjs";

export {
  computeModule,
  columnCartridge,
  portBank,
} from "./technical-parts.mjs";
