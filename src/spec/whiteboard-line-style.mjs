/** Resolve the two independent fields from an authored object before normalization. */
export function resolveWhiteboardLineStyle(object, boardStyle) {
  if (object.type !== "shape" && object.type !== "connector") return null;
  return {
    line: object.line ?? boardStyle?.line ?? "clean",
    pattern: object.pattern ?? boardStyle?.pattern ?? "solid",
  };
}
