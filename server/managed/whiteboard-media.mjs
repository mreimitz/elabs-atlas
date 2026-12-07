import { parseWhiteboard } from "../../src/spec/whiteboard-source.mjs";

/**
 * DG-536: the pictures a whiteboard's source names. Pure.
 *
 * `whiteboardImageReferences(text)` returns the `media` of every image object
 * (`{ id, type: image, media, box, alt }`), in the source's order, as
 * `{ id, label }`: `id` the name as written and `label` how a message names
 * the object (its own ID, else its place). Two objects may name one picture.
 * A name is any text the format allows; only a lower-case UUID can be a
 * stored picture (`isMediaId`), any other names none. A source that cannot
 * be read as YAML names nothing, as it draws nothing.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** An object's own ID is quoted in a message up to this length. */
const LABEL_CHARACTERS = 64;

export const isMediaId = (value) =>
  typeof value === "string" && UUID.test(value);

export function whiteboardImageReferences(text) {
  const objects = parseWhiteboard(text).value?.objects;
  if (!Array.isArray(objects)) return [];
  const found = [];
  objects.forEach((object, index) => {
    if (object?.type !== "image" || typeof object.media !== "string") return;
    const named =
      typeof object.id === "string" &&
      object.id.length > 0 &&
      object.id.length <= LABEL_CHARACTERS;
    found.push({
      id: object.media,
      label: named
        ? `The image ${JSON.stringify(object.id)}`
        : `The image at objects[${index}]`,
    });
  });
  return found;
}
