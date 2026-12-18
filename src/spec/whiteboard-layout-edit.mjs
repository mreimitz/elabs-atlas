/**
 * DG-538: the edit commands of whiteboard layouts, in the browser and over MCP. They answer, and
 * refuse, as the commands of whiteboard-edit.mjs do; cell boxes come from whiteboard-layout.mjs
 * and the fit of content from whiteboard-geometry.mjs, so a command writes what the editor showed.
 *
 * - A cell holds one object (an object, group or Atlas asset; no connector, frame or layout). It
 *   is fitted to the cell when it is placed, and again when the cell changes.
 * - Content never goes with a cell that a new set of tracks or cells leaves out: it stays on the
 *   board where it was. Connectors on such a cell are removed, as with a removed object.
 * - Tracks and the gap change only on a layout that has tracks. One that gives cell boxes keeps
 *   them: they are not tracks, and guessing some would move what the author placed.
 */
import {
  common,
  asArray,
  keepStepPlaces,
  newObject,
  refuse,
  removeFrom,
  run,
  shift,
} from "./whiteboard-edit.mjs";
import {
  fitIntoCell,
  objectOf,
  reflowPatches,
} from "./whiteboard-geometry.mjs";
import {
  LAYOUT_GAP,
  LAYOUT_PRESETS,
  LAYOUT_SIZE,
  MIN_TRACK,
  cellBounds,
  cellContentBox,
  hasTracks,
  layoutTracks,
  presetLayout,
  smallestLayout,
} from "./whiteboard-layout.mjs";
import {
  WHITEBOARD_LIMITS,
  normalizeWhiteboard,
  validateWhiteboard,
} from "./whiteboard-source.mjs";

/** What the editor and MCP say when a second object is placed in a cell. */
export const CELL_FULL = "This cell already has content.";
/** The object types a cell does not hold. */
export const NOT_CELL_CONTENT = new Set(["connector", "frame", "layout"]);

const quote = (id) => JSON.stringify(id);
const r2 = (v) => Math.round(v * 100) / 100 + 0;
const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const plain = (value) => JSON.parse(JSON.stringify(value));
const PLACE = ["column", "row", "columnSpan", "rowSpan"];

/** Rounds a given box; its shape is checked with the board when it is no box. */
const boxOf = (box) => {
  if (
    !isRecord(box) ||
    !["x", "y", "w", "h"].every((key) => Number.isFinite(box[key]))
  )
    refuse("bad-argument", "box must be { x, y, w, h } in board units.");
  return { x: r2(box.x), y: r2(box.y), w: r2(box.w), h: r2(box.h) };
};

/** Refuses more than a layout holds, as the board's own check names it. */
function atMost(have, noun) {
  if (have <= WHITEBOARD_LIMITS.cells) return;
  const message = `The layout would have ${have} ${noun}; the limit is ${WHITEBOARD_LIMITS.cells} cells per layout.`;
  refuse("bad-argument", message, [
    {
      code: "capacity-exceeded",
      severity: "error",
      path: "objects",
      message,
      limit: "cells",
    },
  ]);
}

function sizesOf(sizes, name) {
  if (
    !Array.isArray(sizes) ||
    sizes.length === 0 ||
    !sizes.every((size) => Number.isFinite(size) && size >= 0.01)
  )
    refuse("bad-argument", `${name} must be a list of track sizes above zero.`);
  atMost(sizes.length, name);
  return sizes.map(r2);
}

const gapOf = (gap) => {
  if (!Number.isFinite(gap) || gap < 0)
    refuse("bad-argument", "gap must be a number of board units from 0.");
  return r2(gap);
};

/** One cell at every column and row that none of `cells` covers. */
function uncovered(cells, columns, rows, wanted = () => true) {
  const taken = new Set();
  for (const cell of cells)
    for (let row = 0; row < (cell.rowSpan ?? 1); row += 1)
      for (let column = 0; column < (cell.columnSpan ?? 1); column += 1)
        taken.add(`${cell.column + column} ${cell.row + row}`);
  const free = [];
  for (let row = 1; row <= rows; row += 1)
    for (let column = 1; column <= columns; column += 1)
      if (!taken.has(`${column} ${row}`) && wanted(column, row))
        free.push({ column, row });
  return free;
}

/** `cells` after the track counts changed: spans are cut, cells outside go, new tracks fill. */
function recount(cells, from, columns, rows) {
  const kept = cells
    .filter((cell) => cell.column <= columns && cell.row <= rows)
    .map((cell) => {
      const next = { ...cell };
      for (const [key, at, end] of [
        ["columnSpan", cell.column, columns],
        ["rowSpan", cell.row, rows],
      ])
        if (cell[key] !== undefined) {
          next[key] = Math.min(cell[key], end - at + 1);
          if (next[key] === 1) delete next[key];
        }
      return next;
    });
  return [
    ...kept,
    ...uncovered(
      kept,
      columns,
      rows,
      (column, row) => column > from.columns || row > from.rows,
    ),
  ];
}

/** Given cells with new IDs where they have none; a cell the layout has keeps its members. */
function cellsOf(model, layoutId, cells, had = []) {
  if (!Array.isArray(cells))
    refuse("bad-argument", "cells must be a list of { id?, column, row }.");
  atMost(cells.length, "cells");
  const before = new Map(had.map((cell) => [cell.id, cell]));
  const used = new Set();
  return cells.map((cell, index) => {
    if (!isRecord(cell))
      refuse("bad-argument", "Each cell must be { id?, column, row }.");
    if (Object.hasOwn(cell, "box"))
      refuse(
        "bad-argument",
        "A layout with tracks calculates its cell boxes; give the cell column and row, not box.",
      );
    const old = before.get(cell.id);
    if (old && used.has(cell.id))
      refuse("duplicate-id", `Two cells have the ID ${quote(cell.id)}.`);
    used.add(cell.id);
    const out = {
      id: old
        ? cell.id
        : cell.id === undefined
          ? model.newCellId(layoutId, index)
          : model.claim(cell.id),
    };
    for (const key of PLACE)
      if (cell[key] !== undefined && cell[key] !== null) out[key] = cell[key];
    out.members = [...asArray(old?.members)];
    return out;
  });
}

/** Refuses a layout whose tracks would be drawn under the smallest size an edit leaves. */
function roomy(layout) {
  if (!layoutTracks(layout)) return;
  const tracks = layoutTracks(layout);
  const tight = [...tracks.columns, ...tracks.rows].some(
    ({ start, end }) => end - start < MIN_TRACK - 0.011,
  );
  if (!tight) return;
  const { w, h } = smallestLayout(layout);
  refuse(
    "bad-argument",
    `A track would be under ${MIN_TRACK} units. This layout needs at least ${w} by ${h}.`,
  );
}

/** The board as normalized, or null while the change left it invalid (the command then reports). */
const boardOf = (model) =>
  validateWhiteboard(model.value).length === 0
    ? normalizeWhiteboard(model.value)
    : null;

/** Writes geometry patches; a locked object refuses. */
function write(model, patches) {
  const moved = [...patches].filter(([, patch]) => Object.keys(patch).length);
  model.unlocked(
    moved.map(([id]) => id),
    "move",
  );
  for (const [id, patch] of moved) {
    const object = model.byId.get(id);
    for (const [key, value] of Object.entries(patch)) {
      if (key === "box" && isRecord(object.box))
        Object.assign(object.box, value);
      else object[key] = plain(value);
    }
  }
}

const layoutOf = (model, id) =>
  model.get(id, { types: ["layout"], verb: "a layout change" });

function cellOf(model, layoutId, cellId) {
  const layout = layoutOf(model, layoutId);
  const cell = asArray(layout.cells).find((item) => item.id === cellId);
  if (!cell)
    refuse(
      "not-found",
      `The layout ${quote(layoutId)} has no cell ${quote(cellId)}.`,
    );
  return { layout, cell };
}

/**
 * Adds a layout on top: a `preset` (720 by 480 unless `box` gives a size), or `columns` and `rows`
 * with a kind in `preset` (grid when left out). `gap` is 16 when left out; without `cells` every
 * column and row gets one. `box` is required; `{ x, y }` places the default size. `ids` is the
 * layout's ID and `cells` its cell IDs, in order.
 */
export function addLayout(text, args = {}, options = {}) {
  return run(text, common(options), (model) => {
    if (!isRecord(args)) refuse("bad-argument", "Give the layout's box.");
    const preset = args.preset ?? "grid";
    if (!LAYOUT_PRESETS.includes(preset))
      refuse(
        "bad-argument",
        `preset must be one of: ${LAYOUT_PRESETS.join(", ")}.`,
      );
    const box = boxOf(
      isRecord(args.box) ? { ...LAYOUT_SIZE, ...args.box } : null,
    );
    const gap = args.gap === undefined ? LAYOUT_GAP : gapOf(args.gap);
    const own = args.columns !== undefined || args.rows !== undefined;
    if (own && (args.columns === undefined || args.rows === undefined))
      refuse("bad-argument", "Give both columns and rows, or a preset only.");
    const made = own
      ? {
          columns: sizesOf(args.columns, "columns"),
          rows: sizesOf(args.rows, "rows"),
        }
      : presetLayout(preset, box, gap);
    const cells =
      args.cells ??
      made.cells ??
      uncovered([], made.columns.length, made.rows.length);
    const id =
      args.id === undefined ? model.newId("layout") : model.claim(args.id);
    const layout = {
      id,
      type: "layout",
      layout: preset,
      box,
      ...(args.title === undefined ? {} : { title: args.title }),
      columns: made.columns,
      rows: made.rows,
      gap,
    };
    roomy(layout);
    layout.cells = cellsOf(model, id, cells);
    model.objects.push(layout);
    model.reindex();
    joinFrame(model, options.frame, [id]);
    return { ids: [id], cells: layout.cells.map((cell) => cell.id) };
  });
}

function joinFrame(model, frameId, ids) {
  if (frameId === undefined) return;
  const frame = model.get(frameId, {
    types: ["frame"],
    verb: "insert into a frame",
  });
  model.unlocked([frame.id], "change");
  frame.members = [...asArray(frame.members), ...ids];
}

/**
 * Changes a layout's `box`, `columns`, `rows`, `gap`, `cells`, `title` or kind (`preset`, its name
 * only: the tracks stay) and fits the content of every cell again. With another number of tracks
 * and no `cells`, cells outside them go, spans are cut and each new track is filled with cells.
 * `cells` answers the cell IDs after the change.
 */
export function changeLayout(text, id, set = {}, options = {}) {
  return run(text, common(options), (model) => {
    const layout = layoutOf(model, id);
    model.unlocked([id], "change");
    if (!isRecord(set) || Object.keys(set).length === 0)
      refuse("bad-argument", `The change of ${quote(id)} sets nothing.`);
    const tracked = hasTracks(layout);
    for (const key of ["columns", "rows", "gap", "cells"])
      if (set[key] !== undefined && !tracked)
        refuse(
          "bad-argument",
          `The layout ${quote(id)} gives its cell boxes and has no tracks, so its ${key} cannot change. Add a new layout and move the content into it.`,
        );
    const before = boardOf(model);
    const old = objectOf(before, id);
    if (set.preset !== undefined) {
      if (!LAYOUT_PRESETS.includes(set.preset))
        refuse(
          "bad-argument",
          `preset must be one of: ${LAYOUT_PRESETS.join(", ")}.`,
        );
      layout.layout = set.preset;
    }
    if (set.title !== undefined) layout.title = set.title;
    const next =
      set.box === undefined ? old.box : boxOf({ ...old.box, ...set.box });
    if (!tracked) {
      // Cell boxes scale with the layout, as a resize in the editor does.
      const [kx, ky] = [next.w / old.box.w, next.h / old.box.h];
      if (kx !== 1 || ky !== 1)
        for (const [index, cell] of layout.cells.entries()) {
          const from = old.cells[index].box;
          const x = r2(from.x * kx);
          const y = r2(from.y * ky);
          Object.assign(cell.box, {
            x,
            y,
            w: r2(Math.min(from.w * kx, next.w - x)),
            h: r2(Math.min(from.h * ky, next.h - y)),
          });
        }
    }
    Object.assign(layout.box, next);
    const dropped = new Set();
    if (tracked) {
      const count = {
        columns: layout.columns.length,
        rows: layout.rows.length,
      };
      for (const key of ["columns", "rows"])
        if (set[key] !== undefined) layout[key] = sizesOf(set[key], key);
      if (set.gap !== undefined) layout.gap = gapOf(set.gap);
      const [columns, rows] = [layout.columns.length, layout.rows.length];
      const had = layout.cells;
      if (set.cells !== undefined)
        layout.cells = cellsOf(model, id, set.cells, had);
      else if (columns !== count.columns || rows !== count.rows)
        layout.cells = cellsOf(
          model,
          id,
          recount(had, count, columns, rows),
          had,
        );
      const kept = new Set(layout.cells.map((cell) => cell.id));
      for (const cell of had) if (!kept.has(cell.id)) dropped.add(cell.id);
      roomy(layout);
    }
    const unbound = model.boundTo(dropped);
    if (unbound.length > 0) removeFrom(model, unbound);
    keepStepPlaces(model, model.original, dropped);
    const after = boardOf(model);
    if (after) write(model, reflowPatches(before, objectOf(after, id)));
    return { ids: [id], cells: layout.cells.map((cell) => cell.id) };
  });
}

/**
 * Puts `content` into a cell, fitted to it: the ID of an object on the board, which leaves the cell
 * or frame it was in, or a new object (its `type` and keys; it may leave out its box). A cell that
 * already holds something else refuses. `ids` is the content's ID.
 */
export function fillCell(text, layoutId, cellId, content, options = {}) {
  return run(text, common(options), (model) => {
    const { layout, cell } = cellOf(model, layoutId, cellId);
    model.unlocked([layoutId], "change");
    const existing = typeof content === "string" ? model.get(content) : null;
    if (asArray(cell.members).some((member) => member !== existing?.id))
      refuse("bad-argument", CELL_FULL);
    const type = existing?.type ?? content?.type;
    if (NOT_CELL_CONTENT.has(type))
      refuse("wrong-type", `A ${type} cannot be the content of a cell.`);
    let object = existing;
    if (existing) {
      const id = existing.id;
      model.unlocked([id], "move");
      const owner = model.containerOf(id, "group");
      if (owner)
        refuse(
          "bad-argument",
          `${quote(id)} is in the group ${quote(owner.id)}; place that group instead.`,
        );
      if (type === "group" && model.expand([id]).has(layoutId))
        refuse(
          "bad-argument",
          "A layout cannot be the content of its own cell.",
        );
      for (const kind of ["frame", "cell"]) {
        const from = model.containerOf(id, kind);
        if (!from) continue;
        model.unlocked(
          [kind === "frame" ? from.id : model.layoutOf(from.id).id],
          "change",
        );
        from.members = from.members.filter((member) => member !== id);
      }
    } else {
      object = newObject(model, content);
      if (object.box === undefined && type !== "ink" && type !== "group")
        object.box = cellContentBox(cellBounds(layout, cellId));
      model.objects.push(object);
    }
    cell.members = [object.id];
    // Content is drawn above the layout it lies in.
    const carried = model.expand([object.id]);
    const at = model.objects.indexOf(layout);
    const below = model.objects.filter(
      (item, index) => index < at && carried.has(item.id),
    );
    if (below.length > 0) {
      const rest = model.objects.filter((item) => !below.includes(item));
      rest.splice(rest.indexOf(layout) + 1, 0, ...below);
      model.setObjects(rest);
    } else model.reindex();
    const board = boardOf(model);
    if (board)
      write(
        model,
        fitIntoCell(
          board,
          object.id,
          cellBounds(objectOf(board, layoutId), cellId),
        ),
      );
    return { ids: [object.id] };
  });
}

/**
 * Takes objects out of their cells, where they are, or moved by `dx` and `dy`. `frame` is the frame
 * they join. An object in no cell is refused.
 */
export function emptyCells(text, ids, { dx = 0, dy = 0, ...options } = {}) {
  return run(text, common(options), (model) => {
    const list = model.ids(ids);
    for (const id of list) {
      const cell = model.containerOf(id, "cell");
      if (!cell) refuse("bad-argument", `${quote(id)} is in no cell.`);
      model.unlocked([model.layoutOf(cell.id).id], "change");
      cell.members = cell.members.filter((member) => member !== id);
    }
    if (dx !== 0 || dy !== 0) {
      const moved = model.expand(list);
      model.unlocked(moved, "move");
      for (const id of moved) shift(model.byId.get(id), dx, dy);
    }
    joinFrame(model, options.frame, list);
    return { ids: list };
  });
}

/**
 * Removes a layout and keeps the content of its cells where it is: in the layout's frame or group,
 * and in the steps that showed the layout. `ids` are the IDs removed (the layout and connectors on
 * it or its cells); `kept` is the content.
 */
export function removeLayout(text, id, options = {}) {
  return run(text, common(options), (model) => {
    const layout = layoutOf(model, id);
    model.unlocked([id], "remove");
    model.groupsKeep(new Set([id]));
    const kept = model.members(layout);
    for (const kind of ["frame", "group"]) {
      const owner = model.containerOf(id, kind);
      if (owner)
        owner.members = [
          ...owner.members,
          ...kept.filter((member) => !model.containerOf(member, kind)),
        ];
    }
    for (const step of asArray(model.value.steps))
      if (Array.isArray(step?.view?.objects) && step.view.objects.includes(id))
        step.view.objects = [
          ...new Set(
            step.view.objects.flatMap((item) => (item === id ? kept : [item])),
          ),
        ];
    return { ids: removeFrom(model, [id]), kept };
  });
}
