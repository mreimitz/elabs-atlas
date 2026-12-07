/**
 * Test seam for the render-isolation guard (DG-534): when set, every object, layer, overlay,
 * tool row, zoom control and text field render reports what rendered. Null in the product (one
 * null check per render). Its own module so the canvas and the tool row share it without
 * importing each other.
 */
export const editorRenderProbe: { on: ((what: string) => void) | null } = {
  on: null,
};
