export const WHITEBOARD_DEFAULT_LINE_STYLE = Object.freeze({
  line: "clean",
  pattern: "solid",
});

function supportsStyle(object) {
  return object.type === "shape" || object.type === "connector";
}

export function overridesWhiteboardLineStyle(object) {
  return (
    supportsStyle(object) && (object.line != null || object.pattern != null)
  );
}

/** Resolve the two independent fields from an authored object before normalization. */
export function resolveWhiteboardLineStyle(object, boardStyle) {
  if (!supportsStyle(object)) return null;
  return {
    line: object.line ?? boardStyle?.line ?? WHITEBOARD_DEFAULT_LINE_STYLE.line,
    pattern:
      object.pattern ??
      boardStyle?.pattern ??
      WHITEBOARD_DEFAULT_LINE_STYLE.pattern,
  };
}
