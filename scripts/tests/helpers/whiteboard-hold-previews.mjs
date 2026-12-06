/**
 * DG-532 S3: holding placement previews unresolved for the timing harness
 * (`whiteboard-timing.mjs --hold-previews <n>`). The first `n` placements of the board (in board
 * order) have their preview read, `GET /api/v1/documents/<asset>` (`previews.tsx`), held by a
 * route that never answers while the page lives, so their tiles stay loading and every other
 * read waits behind them in the preview limiter. Select, typing into a sticky and drag-begin are
 * then measured against that load. Pure parts here so the parsing is tested without a browser.
 *
 * The fixtures' asset IDs (`asset-diagram-1`) are not UUIDs, and the managed client never sends a
 * request for a path ID that is not one: their tiles fail at once and nothing reaches a route.
 * So the harness stores the fixture as a hosted whiteboard with each asset ID replaced by a fresh
 * UUID (`withUuidAssets`) and opens the study on it (`&wb-board=<id>`); the held reads are then
 * real requests. The study saves that board as it is edited, like the hosted editor would.
 */
import { randomUUID } from "node:crypto";
import { boardObject } from "../fixtures/whiteboard-boards.mjs";

/** `--hold-previews`: a whole number, 0 (the default) holds nothing. */
export function parseHoldPreviews(text) {
  const n = Number(text);
  if (text === "" || !Number.isInteger(n) || n < 0)
    throw new Error(
      `--hold-previews must be a whole number of previews, 0 or more, got "${text}"`,
    );
  return n;
}

/** The board a study fixture name opens (`?wb-study=<name>`), as `loadStudyBoard` does. */
export function fixtureBoard(name) {
  if (name === "representative-v2" || name === "stress-v2")
    return boardObject(name.replace(/-v2$/, ""));
  return boardObject("wb-small");
}

/** The first `count` distinct placement assets of `board`; throws when it has fewer. */
export function heldAssets(board, count) {
  const assets = [
    ...new Set(
      board.objects.filter((o) => o.type === "placement").map((o) => o.asset),
    ),
  ];
  if (assets.length < count)
    throw new Error(
      `--hold-previews ${count}: the board has only ${assets.length} placements`,
    );
  return new Set(assets.slice(0, count));
}

/** Whether a request is the preview read of one of `assets` (and so is held). */
export function isHeldPreviewRead(method, pathname, assets) {
  if (method !== "GET") return false;
  const match = /^\/api\/v1\/documents\/([^/]+)$/.exec(pathname);
  return Boolean(match && assets.has(decodeURIComponent(match[1])));
}

/** A copy of `board` whose placement assets are fresh UUIDs (one per distinct asset). */
export function withUuidAssets(board, uuid = randomUUID) {
  const ids = new Map();
  return {
    ...board,
    objects: board.objects.map((o) => {
      if (o.type !== "placement") return o;
      if (!ids.has(o.asset)) ids.set(o.asset, uuid());
      return { ...o, asset: ids.get(o.asset) };
    }),
  };
}
