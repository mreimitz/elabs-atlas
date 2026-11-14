/**
 * DG-314: the check of a product's attributes as a write sends them
 * (`setProductAttributes`: `PUT /api/v1/products/{documentId}/attributes`
 * and the `product_attributes_set` tool), before any text is edited. The
 * rules are the product file's own (profile-descriptor.mjs, RS-22 contract
 * §1): at most 64 keys `^[a-z][a-z0-9-]{0,63}$`; a value is text of at most
 * 2,000 characters, a finite number, true or false, or a list of at most 64
 * of them. A merge may also send null, which removes the key; a replace may
 * not. Every problem is named by its JSON Pointer (`/attributes/<key>`,
 * `/attributes/<key>/<index>`), so a client can fix exactly that value.
 *
 * Pure: no I/O.
 */

/** DG-314: what `listProducts` may add to each product node (`include`). */
export const PRODUCT_LIST_INCLUDES = Object.freeze([
  "attributes",
  "gallery",
  "defaults",
]);
/**
 * DG-314: with `include`, a product list answers at most this many products
 * (each file is at most 16,000 bytes, so the answer stays a few megabytes);
 * more is `capacity-exceeded`: narrow it with the root or the depth.
 */
export const PRODUCT_LIST_INCLUDE_MAX = 200;

export const ATTRIBUTE_KEY = /^[a-z][a-z0-9-]{0,63}$/;
export const ATTRIBUTE_LIMITS = Object.freeze({
  keys: 64,
  text: 2000,
  items: 64,
});

/** Code points of `text`: UTF-16 units less one per surrogate pair. */
const characters = (text) =>
  text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** A JSON Pointer segment (RFC 6901): `~` as `~0`, `/` as `~1`. */
const segment = (key) =>
  String(key).replaceAll("~", "~0").replaceAll("/", "~1");

const plainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

const problem = (code, path, message) => ({ code, path, message });

/** The problem of one scalar at `path`, or null. */
function scalarProblem(value, path) {
  if (typeof value === "boolean") return null;
  if (typeof value === "number")
    return Number.isFinite(value)
      ? null
      : problem("wrong-field-type", path, "A number must be finite.");
  if (typeof value === "string") {
    if (LONE_SURROGATE.test(value))
      return problem(
        "wrong-field-type",
        path,
        "Text must be well-formed Unicode.",
      );
    return characters(value) <= ATTRIBUTE_LIMITS.text
      ? null
      : problem(
          "out-of-range",
          path,
          `Text holds at most ${ATTRIBUTE_LIMITS.text} characters.`,
        );
  }
  return problem(
    "wrong-field-type",
    path,
    "A value is text, a number, true or false, or a list of them.",
  );
}

/**
 * The problems of `attributes` as a write sends them, in key order (empty
 * when it may be written): each `{ code, path, message }` with `path` a
 * JSON Pointer. `current` (the attributes the file holds now, a mapping or
 * nothing) counts toward the 64 keys of a merge.
 */
export function attributeProblems(attributes, { merge = false, current } = {}) {
  if (!plainObject(attributes))
    return [
      problem("wrong-field-type", "/attributes", "attributes is a mapping."),
    ];
  const problems = [];
  for (const [key, value] of Object.entries(attributes)) {
    const path = `/attributes/${segment(key)}`;
    if (!ATTRIBUTE_KEY.test(key)) {
      problems.push(
        problem(
          "not-in-enum",
          path,
          "A key is 1-64 lower-case letters, digits and hyphens, starting with a letter.",
        ),
      );
      continue;
    }
    if (value === null) {
      if (!merge)
        problems.push(
          problem(
            "wrong-field-type",
            path,
            "null removes a key only with merge: true; leave the key out to remove it.",
          ),
        );
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length > ATTRIBUTE_LIMITS.items) {
        problems.push(
          problem(
            "out-of-range",
            path,
            `A list holds at most ${ATTRIBUTE_LIMITS.items} values.`,
          ),
        );
        continue;
      }
      value.forEach((item, index) => {
        const found = scalarProblem(item, `${path}/${index}`);
        if (found) problems.push(found);
      });
      continue;
    }
    const found = scalarProblem(value, path);
    if (found) problems.push(found);
  }
  if (problems.length) return problems;
  const keys = new Set(
    merge && plainObject(current) ? Object.keys(current) : [],
  );
  for (const [key, value] of Object.entries(attributes))
    if (value === null) keys.delete(key);
    else keys.add(key);
  if (keys.size > ATTRIBUTE_LIMITS.keys)
    problems.push(
      problem(
        "out-of-range",
        "/attributes",
        `A product holds at most ${ATTRIBUTE_LIMITS.keys} attributes.`,
      ),
    );
  return problems;
}
