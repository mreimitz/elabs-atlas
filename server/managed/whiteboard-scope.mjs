import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { readChecks } from "./used-in-services.mjs";
import { requireUuid } from "./facts.mjs";
import { createWhiteboardPlacements } from "./whiteboard-placements.mjs";
import {
  ID_PATTERN,
  loadWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import { hasTracks } from "../../src/spec/whiteboard-layout.mjs";
import { stepBox } from "../../src/spec/whiteboard-steps.mjs";

/**
 * DG-533: resolve one scope of a whiteboard to its stored geometry. The scopes
 * are the link grammar's (`src/routes/use-hash.ts` `readWhiteboardScope`):
 * `frame`, `object`, `layout`, `step` (by ID), `area` (by name), `rect` (as
 * given), plus `board` for the whole board.
 *
 * No HTTP route calls this yet; the MCP whiteboard tool's read verb does
 * (`server/managed/mcp/whiteboard-tools.mjs`, scope).
 *
 * - Read first: the caller reads the board as GET /documents/{id} does (the
 *   head under the authoring rule) or through its current publication
 *   (`readChecks(c).readAccess`, the rule `authorizeTarget` applies). Anything else, a deleted board and a
 *   document of another kind are `StoreError("not-found")`, the same answer as
 *   an unreadable document: no title, no geometry, no ID beyond the request.
 * - Malformed input (not a UUID, an unknown scope type, an ID outside the
 *   board ID rule, a blank area name, a rect that is not four finite numbers
 *   with `w` and `h` above zero) is `StoreError("invalid-input")` before any
 *   read.
 * - A well-formed scope naming nothing on the readable revision is the typed
 *   answer `{ ok: false, code: "target-missing", scope, ref }`.
 * - `source` says which revision answered: "head" for an author, else
 *   "publication".
 */

/** One number as a link writes it: plain digits, no exponent. */
const LINK_NUMBER = /^-?\d{1,15}(?:\.\d{1,15})?$/;

/** The scope types `resolve` takes. */
export const WHITEBOARD_SCOPE_TYPES = Object.freeze([
  "board",
  "frame",
  "object",
  "layout",
  "step",
  "area",
  "rect",
]);
/** The longest area name a scope names (the link grammar's bound). */
export const WHITEBOARD_AREA_NAME_MAX = 256;

const BY_ID = new Set(["frame", "object", "layout", "step"]);
const RECT_KEYS = ["x", "y", "w", "h"];

const isPlainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

const hasOnly = (value, keys) =>
  Object.keys(value).every((key) => keys.includes(key));

/**
 * A copy of one well-formed scope, or `StoreError("invalid-input")`. Closed
 * input: no key beyond the type's own.
 */
export function readScopeInput(scope) {
  const bad = () => new StoreError("invalid-input");
  if (!isPlainObject(scope) || !WHITEBOARD_SCOPE_TYPES.includes(scope.type))
    throw bad();
  const { type } = scope;
  if (type === "board") {
    if (!hasOnly(scope, ["type"])) throw bad();
    return { type };
  }
  if (BY_ID.has(type)) {
    if (
      !hasOnly(scope, ["type", "id"]) ||
      typeof scope.id !== "string" ||
      !ID_PATTERN.test(scope.id)
    )
      throw bad();
    return { type, id: scope.id };
  }
  if (type === "area") {
    if (
      !hasOnly(scope, ["type", "name"]) ||
      typeof scope.name !== "string" ||
      scope.name.trim() === "" ||
      scope.name.length > WHITEBOARD_AREA_NAME_MAX
    )
      throw bad();
    return { type, name: scope.name };
  }
  const { rect } = scope;
  if (
    !hasOnly(scope, ["type", "rect"]) ||
    !isPlainObject(rect) ||
    !hasOnly(rect, RECT_KEYS) ||
    !RECT_KEYS.every(
      (key) => typeof rect[key] === "number" && Number.isFinite(rect[key]),
    ) ||
    !(rect.w > 0) ||
    !(rect.h > 0)
  )
    throw bad();
  return { type, rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h } };
}

/**
 * DG-541: the address part (without the `&`) that names `scope`, as the browser writes it
 * (`src/routes/use-hash.ts` `writeWhiteboardScope`; a test keeps the two equal): empty for the
 * whole board, null for a rectangle whose numbers no link can carry. `scope` is
 * `readScopeInput`'s.
 */
export function whiteboardScopeParam(scope) {
  if (scope.type === "board") return "";
  if (scope.type === "area") return `area=${encodeURIComponent(scope.name)}`;
  if (scope.type !== "rect") return `${scope.type}=${scope.id}`;
  const numbers = RECT_KEYS.map((key) => String(scope.rect[key] + 0));
  return numbers.every((text) => LINK_NUMBER.test(text))
    ? `rect=${numbers.join(",")}`
    : null;
}

const copyRect = (r) => ({ x: r.x, y: r.y, w: r.w, h: r.h });

/**
 * The smallest rect holding every rect of `rects`, or null for none. A loop, not
 * `Math.min(...list)`: an ink stroke may have more points than a call takes arguments.
 */
function union(rects) {
  if (rects.length === 0) return null;
  let [x, y, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rects) {
    x = Math.min(x, r.x);
    y = Math.min(y, r.y);
    right = Math.max(right, r.x + r.w);
    bottom = Math.max(bottom, r.y + r.h);
  }
  return { x, y, w: right - x, h: bottom - y };
}

/** The smallest rect holding every `[x, y]` of `points` (zero size for one). */
function pointsBox(points) {
  // Board units have at most two decimals: drop the float noise of a sum.
  const cents = (v) => Math.round(v * 100) / 100;
  const box = union(
    points.map((p) => ({ x: cents(p[0]), y: cents(p[1]), w: 0, h: 0 })),
  );
  return { ...box, w: cents(box.w), h: cents(box.h) };
}

/**
 * The stored rect of one object: its `box`; a group's members' boxes; an ink
 * stroke's points around `at` (points are relative to `at`); a connector's
 * free `point` ends only (a bound end has no coordinates of its own); null
 * when the object has no stored extent of its own (a connector between two
 * objects).
 */
export function objectBox(board, object, seen = new Set()) {
  if (object.box) return copyRect(object.box);
  if (seen.has(object.id)) return null;
  seen.add(object.id);
  if (object.type === "group") {
    const byId = new Map(board.objects.map((o) => [o.id, o]));
    return union(
      object.members
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((member) => objectBox(board, member, seen))
        .filter(Boolean),
    );
  }
  if (object.type === "ink" && object.points?.length) {
    return pointsBox(
      object.points.map((p) => [object.at.x + p[0], object.at.y + p[1]]),
    );
  }
  if (object.type === "connector") {
    const free = [object.from, object.to]
      .map((end) => end?.point)
      .filter(Boolean)
      .map((point) => [point.x, point.y]);
    return free.length ? pointsBox(free) : null;
  }
  return null;
}

/**
 * Pure: resolve a well-formed scope on a loaded board. `{ ok: true, scope,
 * box, ... }` with the stored geometry, or the typed `target-missing` answer.
 */
export function resolveWhiteboardScope(board, scope) {
  const missing = (ref) => ({
    ok: false,
    code: "target-missing",
    scope: scope.type,
    ref,
  });
  const objects = new Map(board.objects.map((o) => [o.id, o]));
  switch (scope.type) {
    case "board": {
      const boxes = board.objects
        .map((o) => objectBox(board, o))
        .filter(Boolean);
      return {
        ok: true,
        scope: "board",
        overview: board.overview ? copyRect(board.overview) : null,
        bounds: union(boxes),
        box: board.overview ? copyRect(board.overview) : union(boxes),
      };
    }
    case "frame":
    case "layout": {
      const o = objects.get(scope.id);
      if (!o || o.type !== scope.type) return missing(scope.id);
      return {
        ok: true,
        scope: scope.type,
        id: o.id,
        box: copyRect(o.box),
        ...(o.type === "layout"
          ? {
              layout: o.layout,
              // By tracks (DG-538), or only by the cell boxes the board gives.
              ...(hasTracks(o)
                ? { columns: [...o.columns], rows: [...o.rows], gap: o.gap }
                : {}),
              cells: o.cells.map((cell) => ({
                id: cell.id,
                ...Object.fromEntries(
                  ["column", "row", "columnSpan", "rowSpan"]
                    .filter((key) => cell[key] !== undefined)
                    .map((key) => [key, cell[key]]),
                ),
                box: copyRect(cell.box),
                members: [...cell.members],
              })),
            }
          : {}),
      };
    }
    case "object": {
      const o = objects.get(scope.id);
      if (!o) return missing(scope.id);
      return {
        ok: true,
        scope: "object",
        id: o.id,
        objectType: o.type,
        box: objectBox(board, o),
      };
    }
    case "step": {
      const step = board.steps.find((s) => s.id === scope.id);
      if (!step) return missing(scope.id);
      const box = stepBox(board, step);
      return {
        ok: true,
        scope: "step",
        id: step.id,
        view: structuredClone(step.view),
        box: box && copyRect(box),
      };
    }
    case "area": {
      const area = board.areas.find((a) => a.name === scope.name);
      if (!area) return missing(scope.name);
      return {
        ok: true,
        scope: "area",
        id: area.id,
        name: area.name,
        box: copyRect(area.rect),
      };
    }
    case "rect":
      return { ok: true, scope: "rect", box: copyRect(scope.rect) };
    default:
      throw new StoreError("invalid-input");
  }
}

/**
 * DG-540: whether the board text `text` still has the part `scope` (a
 * `BoardScope` of src/spec/whiteboard-embed-scope.mjs) names: a frame by its
 * ID, a named area by its name, every step of an excerpt by its ID; a
 * rectangle always. A text that does not load as a board has none of them.
 * Pure; the document resolution's `scope.found` (document-resolution.mjs).
 *
 * @param {string} text
 * @param {import("../../src/spec/whiteboard-embed-scope.d.mts").BoardScope} scope
 * @param {{ board?: object | null }} [loaded] a board already loaded from `text`
 */
export function boardScopeFound(text, scope, loaded) {
  if (scope?.type === "rect") return true;
  const board =
    loaded && "board" in loaded ? loaded.board : loadWhiteboard(text).board;
  if (!board) return false;
  if (scope?.type === "frame")
    return resolveWhiteboardScope(board, { type: "frame", id: scope.id }).ok;
  if (scope?.type === "area")
    return resolveWhiteboardScope(board, { type: "area", name: scope.name }).ok;
  if (scope?.type === "steps")
    return scope.ids.every(
      (id) => resolveWhiteboardScope(board, { type: "step", id }).ok,
    );
  return false;
}

export function createWhiteboardScopes(config) {
  const c = config.context ?? createServiceContext(config);
  const checks = readChecks(c);
  const placed = createWhiteboardPlacements({ ...config, context: c });

  /**
   * The readable revision: the head for an author, else the current
   * publication's, by the one document read rule (`readChecks(c).readAccess`,
   * the rule `authorizeTarget` applies); anything else is not-found (the same
   * as an unreadable document).
   */
  async function readableText(tx, actor, state, documentId) {
    const access = await checks.readAccess(tx, actor, state, documentId);
    if (!access.revision) throw new StoreError("not-found");
    return access;
  }

  return Object.freeze({
    // DG-537: which placements the caller may see (whiteboard-placements.mjs).
    placements: placed.placements,
    sources: placed.sources,
    /**
     * DG-542: the version of the board the caller reads, pinned for an export:
     * `{ documentId, revisionId, publicationId, title, board }`, where
     * `publicationId` names the current publication when the caller reads
     * through it (else null) and `board` is the loaded revision. Unreadable, a
     * deleted board or another kind is `not-found`.
     */
    async version({ actor, documentId }) {
      requireUuid(documentId);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { d, source, revision } = await readableText(
          tx,
          actor,
          state,
          documentId,
        );
        if (d.kind !== "whiteboard") throw new StoreError("not-found");
        const { board } = loadWhiteboard(revision.yaml);
        if (!board) throw new StoreError("store-unavailable");
        return {
          documentId: documentId.toLowerCase(),
          revisionId: revision.id,
          publicationId: source === "head" ? null : d.publicationId,
          title: typeof d.title === "string" ? d.title : "",
          board,
        };
      });
    },
    /**
     * `{ actor, documentId, scope }`: the scope's stored geometry on the
     * revision the caller reads, or the typed `target-missing` answer.
     */
    async resolve({ actor, documentId, scope }) {
      requireUuid(documentId);
      const wanted = readScopeInput(scope);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { d, source, revision } = await readableText(
          tx,
          actor,
          state,
          documentId,
        );
        // Another kind answers as an unreadable document would.
        if (d.kind !== "whiteboard") throw new StoreError("not-found");
        const { board } = loadWhiteboard(revision.yaml);
        // A stored revision always loads; a failure is a store fault.
        if (!board) throw new StoreError("store-unavailable");
        return {
          documentId,
          revisionId: revision.id,
          source,
          ...resolveWhiteboardScope(board, wanted),
        };
      });
    },
  });
}
