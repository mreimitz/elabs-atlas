/**
 * The presenter's two resizable edges (DG-439): the hairline between the scene column and the
 * right column, and the top edge of the story map under the scene. React-free: the sizes that
 * make the stage fill its area, and the per-viewer memory of the sizes a presenter chose.
 *
 * Sizes are percentages of their group, as `react-resizable-panels` takes them: `columns` is
 * [scene column, right column] of the presenter's main area, `rows` is [scene, map] of the scene
 * column. Nothing about the story, the route or the audience is stored here.
 */

/** The stage's shape: the audience's slide. */
const STAGE_ASPECT = 16 / 9;

/**
 * The room the scene column keeps around the stage, in pixels: its side padding (24 px each
 * side) and, above and below the stage, the top padding (20 px) and the position and pad row
 * (52 px). The view's classes (`sm:px-6`, `sm:pt-5`, `sm:h-13`) are these numbers.
 */
export const SCENE_FRAME = { sides: 48, top: 20, row: 52 } as const;

/** Each panel's smallest and largest share of its group, in percent. */
export const PRESENTER_LIMITS = {
  scene: { min: 40, max: 80 },
  map: { min: 12, max: 50 },
} as const;

/** The split a first presentation starts from before the view has been measured. */
export const FALLBACK_LAYOUT: PresenterLayout = {
  columns: [66.7, 33.3],
  rows: [70, 30],
};

export interface PresenterLayout {
  readonly columns: readonly [number, number];
  readonly rows: readonly [number, number];
}

/** The measured room: the main area's width and the scene column's height, in pixels. */
export interface PresenterRoom {
  readonly width: number;
  readonly height: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
const round = (value: number) => Math.round(value * 10) / 10;
const pair = (first: number): readonly [number, number] => [
  round(first),
  round(100 - first),
];

/**
 * The split where the stage fills its area: as wide as the scene column and as tall as the
 * scene row, with the map at `mapHeight` pixels under it. The scene column narrows or widens to
 * the stage's height-limited width; where that would pass the column's limits, the column stops
 * at its limit and the map row takes up the rest of the height instead, so no strip of empty
 * page is left beside or under the stage. Null when the room is not measured yet.
 */
export function fitPresenterLayout(
  room: PresenterRoom,
  mapHeight: number,
): PresenterLayout | null {
  const { width, height } = room;
  if (!(width > 0) || !(height > 0)) return null;
  const { scene, map } = PRESENTER_LIMITS;
  const mapShare = clamp((mapHeight / height) * 100, map.min, map.max);
  const stageHeight =
    height * (1 - mapShare / 100) - SCENE_FRAME.top - SCENE_FRAME.row;
  const columnWidth = stageHeight * STAGE_ASPECT + SCENE_FRAME.sides;
  const wanted = (columnWidth / width) * 100;
  const columnShare = clamp(wanted, scene.min, scene.max);
  if (columnShare === wanted)
    return { columns: pair(columnShare), rows: pair(100 - mapShare) };
  // The column is at a limit: give the stage the column's width and the map what is left.
  const stageWidth = (width * columnShare) / 100 - SCENE_FRAME.sides;
  const sceneHeight =
    stageWidth / STAGE_ASPECT + SCENE_FRAME.top + SCENE_FRAME.row;
  const sceneShare = clamp(
    (sceneHeight / height) * 100,
    100 - map.max,
    100 - map.min,
  );
  return { columns: pair(columnShare), rows: pair(sceneShare) };
}

/** Where this browser keeps the presenter's sizes: one viewer's choice, never the story's. */
export const PRESENTER_LAYOUT_KEY = "atlas.presenter.layout.v1";

/** The storage the view reads and writes; `localStorage` unless a test gives another. */
export interface LayoutStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const browserStorage = (): LayoutStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

const validPair = (value: unknown, limits: { min: number; max: number }) =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((n) => typeof n === "number" && Number.isFinite(n)) &&
  Math.abs(value[0] + value[1] - 100) < 0.5 &&
  value[0] >= limits.min - 0.5 &&
  value[0] <= limits.max + 0.5;

/**
 * The sizes this viewer chose earlier, or null: nothing saved, storage blocked (a private
 * window, cleared or refused site data), or a value that is not a pair of shares inside the
 * limits.
 */
export function readPresenterLayout(
  storage: LayoutStorage | null = browserStorage(),
): PresenterLayout | null {
  try {
    const text = storage?.getItem(PRESENTER_LAYOUT_KEY);
    if (!text) return null;
    const value = JSON.parse(text) as Partial<PresenterLayout>;
    const { scene, map } = PRESENTER_LIMITS;
    if (!validPair(value.columns, scene)) return null;
    if (!validPair(value.rows, { min: 100 - map.max, max: 100 - map.min }))
      return null;
    return {
      columns: pair(value.columns![0]),
      rows: pair(value.rows![0]),
    };
  } catch {
    return null;
  }
}

/** Remember the sizes; a refused write leaves the presenter working, only unremembered. */
export function savePresenterLayout(
  layout: PresenterLayout,
  storage: LayoutStorage | null = browserStorage(),
): void {
  try {
    storage?.setItem(
      PRESENTER_LAYOUT_KEY,
      JSON.stringify({ columns: layout.columns, rows: layout.rows }),
    );
  } catch {
    // Blocked storage: the sizes hold for this presentation only.
  }
}

/** Forget the sizes (a double-click on either edge): the next presentation fits again. */
export function forgetPresenterLayout(
  storage: LayoutStorage | null = browserStorage(),
): void {
  try {
    storage?.removeItem(PRESENTER_LAYOUT_KEY);
  } catch {
    // Blocked storage: nothing was remembered.
  }
}
