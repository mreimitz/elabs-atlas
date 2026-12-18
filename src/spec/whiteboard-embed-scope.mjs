/**
 * DG-540: the `scope` attribute of a document's `::whiteboard{ref=ws/<id> scope=…}`, the part of
 * a board a figure shows. Pure; read and written by the document grammar
 * (server/managed/document-references.mjs), the reference picker, the figure and MCP.
 *
 *   (absent)            the whole board, at its saved overview
 *   frame:<id>          one frame
 *   area:<name>         one named area of the board
 *   rect:<x>,<y>,<w>,<h>  a rectangle in board units, width and height above 0
 *   steps:<id>[,<id>…]  walkthrough steps: one is a step, several an excerpt in the order written
 *
 * The values follow the board address grammar of DG-533 (src/routes/use-hash.ts): a board ID
 * is `ID_PATTERN` of the whiteboard format, an area name is 1-256 characters and not blank, a
 * rectangle's numbers are plain decimals. Whether the board has the frame, area or steps is not
 * a question of the grammar: a scope the board lacks is the figure's removed state.
 */

/** A board ID (src/spec/whiteboard-source.mjs `ID_PATTERN`; a test keeps the two equal). */
export const BOARD_SCOPE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** The longest area name (`reference_edges.target_scope_ref` holds 256, migration 130). */
export const BOARD_AREA_NAME_MAX = 256;
/** The most steps one excerpt names (a board holds at most 100, DG-533). */
export const BOARD_SCOPE_STEPS_MAX = 100;
/** The scope kinds, in the order the picker offers them. */
export const BOARD_SCOPE_KINDS = Object.freeze([
  "frame",
  "area",
  "rect",
  "steps",
]);

const RECT_NUMBER = /^-?\d{1,15}(?:\.\d{1,15})?$/;

/** The message of each malformed scope, by what is wrong. */
export const BOARD_SCOPE_MESSAGES = Object.freeze({
  kind: "scope is frame:<id>, area:<name>, rect:x,y,w,h or steps:<id>,<id> (absent: the whole board).",
  id: "A frame or step id starts with a letter followed by up to 63 letters, digits, hyphens or underscores.",
  area: "An area name is 1 to 256 characters and not blank.",
  rect: "rect is x,y,w,h in board units; width and height are greater than 0.",
  stepsEmpty: "steps names at least one step.",
  stepsMany: "steps names at most 100 steps.",
  stepsDuplicate: "steps names each step once.",
});

/**
 * The scope `value` names, or `{ problem }` with the message of what is wrong. Never throws.
 *
 * @param {string} value
 * @returns {import("./whiteboard-embed-scope.d.mts").BoardScope | { problem: string }}
 */
export function readBoardScope(value) {
  if (typeof value !== "string") return { problem: BOARD_SCOPE_MESSAGES.kind };
  const colon = value.indexOf(":");
  const kind = colon < 0 ? value : value.slice(0, colon);
  const rest = colon < 0 ? "" : value.slice(colon + 1);
  if (colon < 0 || !BOARD_SCOPE_KINDS.includes(kind))
    return { problem: BOARD_SCOPE_MESSAGES.kind };
  if (kind === "frame")
    return BOARD_SCOPE_ID.test(rest)
      ? { type: "frame", id: rest }
      : { problem: BOARD_SCOPE_MESSAGES.id };
  if (kind === "area")
    return rest.trim() !== "" &&
      rest.length <= BOARD_AREA_NAME_MAX &&
      !rest.includes("\u0000")
      ? { type: "area", name: rest }
      : { problem: BOARD_SCOPE_MESSAGES.area };
  if (kind === "rect") {
    const items = rest.split(",");
    if (items.length !== 4 || !items.every((item) => RECT_NUMBER.test(item)))
      return { problem: BOARD_SCOPE_MESSAGES.rect };
    // `+ 0` turns a written `-0` into 0, so a written rect reads back equal.
    const [x, y, w, h] = items.map((item) => Number(item) + 0);
    if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0))
      return { problem: BOARD_SCOPE_MESSAGES.rect };
    return { type: "rect", rect: { x, y, w, h } };
  }
  const ids = rest === "" ? [] : rest.split(",");
  if (ids.length === 0) return { problem: BOARD_SCOPE_MESSAGES.stepsEmpty };
  if (ids.length > BOARD_SCOPE_STEPS_MAX)
    return { problem: BOARD_SCOPE_MESSAGES.stepsMany };
  if (!ids.every((id) => BOARD_SCOPE_ID.test(id)))
    return { problem: BOARD_SCOPE_MESSAGES.id };
  if (new Set(ids).size !== ids.length)
    return { problem: BOARD_SCOPE_MESSAGES.stepsDuplicate };
  return { type: "steps", ids };
}

/**
 * The scope a directive's `scope` attribute names, as written in the source (quotes removed, no
 * unescaping). The visual editor writes a quote or a line break inside a value as a hexadecimal
 * character reference (`&#x22;`), so an area named `Say "hi"` arrives as `Say &#x22;hi&#x22;`:
 * numeric character references and `&quot;`, `&amp;`, `&lt;`, `&gt;` are decoded first, as the
 * Markdown reader decodes them, and any other `&` stays as written.
 *
 * @param {string} raw
 * @returns {import("./whiteboard-embed-scope.d.mts").BoardScope | { problem: string }}
 */
export function readBoardScopeAttribute(raw) {
  if (typeof raw !== "string") return readBoardScope(raw);
  return readBoardScope(raw.replace(REFERENCE, decodeReference));
}

const REFERENCE = /&(?:#[xX]([0-9A-Fa-f]{1,6})|#(\d{1,7})|(quot|amp|lt|gt));/g;
const NAMED = { quot: '"', amp: "&", lt: "<", gt: ">" };
/** One character reference, or the reference as written when it names no character. */
function decodeReference(whole, hex, decimal, name) {
  if (name) return NAMED[name];
  const code = hex ? parseInt(hex, 16) : Number(decimal);
  // Like Markdown: NUL, surrogates and numbers past Unicode name no character.
  if (code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff)
    return "\uFFFD";
  return String.fromCodePoint(code);
}

/**
 * The `scope` attribute value naming `scope`, or null for the whole board (no attribute) and
 * for a scope that would not read back as itself.
 *
 * @param {import("./whiteboard-embed-scope.d.mts").BoardScope | null | undefined} scope
 * @returns {string | null}
 */
export function writeBoardScope(scope) {
  if (!scope || typeof scope !== "object") return null;
  let value;
  if (scope.type === "frame") value = `frame:${scope.id}`;
  else if (scope.type === "area") value = `area:${scope.name}`;
  else if (scope.type === "rect") {
    const { x, y, w, h } = scope.rect ?? {};
    value = `rect:${[x, y, w, h].map((n) => String(Number(n) + 0)).join(",")}`;
  } else if (scope.type === "steps" && Array.isArray(scope.ids))
    value = `steps:${scope.ids.join(",")}`;
  else return null;
  const read = readBoardScope(value);
  return "problem" in read || !sameBoardScope(read, scope) ? null : value;
}

/** Whether two scopes name the same part (null and undefined are the whole board). */
export function sameBoardScope(a, b) {
  if (!a || !b) return !a && !b;
  if (a.type !== b.type) return false;
  if (a.type === "frame") return a.id === b.id;
  if (a.type === "area") return a.name === b.name;
  if (a.type === "rect")
    return ["x", "y", "w", "h"].every(
      (k) => a.rect[k] === Number(b.rect?.[k]) + 0,
    );
  return (
    Array.isArray(b.ids) &&
    a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i])
  );
}

/**
 * The parts of the reference index one scope names (`reference_edges.target_scope` and
 * `target_scope_ref`, migrations 130 and 135): one row per frame, area or rectangle, one per
 * step of an excerpt; none for the whole board, whose pin is its edge.
 *
 * @param {import("./whiteboard-embed-scope.d.mts").BoardScope | null | undefined} scope
 * @returns {{ scope: "frame" | "area" | "rect" | "step"; ref: string }[]}
 */
export function boardScopeParts(scope) {
  if (!scope) return [];
  if (scope.type === "frame") return [{ scope: "frame", ref: scope.id }];
  if (scope.type === "area") return [{ scope: "area", ref: scope.name }];
  if (scope.type === "rect") {
    const { x, y, w, h } = scope.rect;
    return [
      { scope: "rect", ref: [x, y, w, h].map((n) => String(n + 0)).join(",") },
    ];
  }
  return scope.ids.map((id) => ({ scope: "step", ref: id }));
}
