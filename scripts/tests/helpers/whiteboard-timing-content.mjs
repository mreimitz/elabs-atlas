/**
 * DG-537: what `whiteboard-timing.mjs --surface editor` puts on its boards, and how it knows that a
 * board shows it. A placement loads its source, so a fixture whose asset names belong to no document
 * draws empty boxes, which are fast. The harness therefore makes one real asset per asset the fixture
 * names (`planAssets`, `makeAssets`), points the placements at them (`placeAssets`), files the
 * pictures of a board's image objects with that board (`storeBoard`), and measures only after every
 * preview that should be on the page is drawn (`expectedPreviews`, `judgePreviews`).
 *
 * The rules of what loads (`NEAR`, `SMALL_PX`) are written down here again on purpose: read from the
 * product, a fault there would lower the number this expects.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";
import { whiteboardYaml } from "../fixtures/whiteboard-boards.mjs";

// ---- Which assets ------------------------------------------------------------------------------

/** The scene a single-scene placement names (`storyText`). */
export const SCENE = "s-events";

/**
 * One real asset per distinct asset `board` names, in board order: `{ name, kind, number }`. The
 * name says the kind (`asset-diagram-3`); the fixtures have no charts, so every fourth diagram
 * (1, 5, ...) is one.
 */
export function planAssets(board) {
  const plan = new Map();
  for (const object of board.objects) {
    if (object.type !== "placement" || plan.has(object.asset)) continue;
    const [, named, digits] =
      /^asset-(diagram|document|image|story)-(\d+)$/.exec(object.asset) ?? [];
    if (!named)
      throw new Error(
        `${object.id}: no kind of asset is known for "${object.asset}"`,
      );
    const number = Number(digits);
    const kind =
      named === "document"
        ? "doc"
        : named === "diagram" && number % 4 === 1
          ? "chart"
          : named;
    plan.set(object.asset, { name: object.asset, kind, number });
  }
  return [...plan.values()];
}

/**
 * A copy of `board` whose placements show `assets` (a plan with each asset's `id`), always live:
 * nothing here is published. Odd stories are placed as one scene, everything else whole. Objects,
 * boxes and order stay as they are.
 */
export function placeAssets(board, assets) {
  const made = new Map(assets.map((asset) => [asset.name, asset]));
  return {
    ...board,
    objects: board.objects.map((object) => {
      if (object.type !== "placement") return object;
      const { id, kind, number } = made.get(object.asset) ?? {};
      if (!id) throw new Error(`${object.id}: ${object.asset} was not made`);
      const { part: _, ...rest } = object;
      const scene = kind === "story" && number % 2 === 1;
      return {
        ...rest,
        asset: id,
        ...(scene ? { part: SCENE } : {}),
        resolution: "live",
      };
    }),
  };
}

/** The placement nearest the middle of the board: in view at 100%. `--plant lost-asset` loses it. */
export function middlePlacement(board) {
  const boxes = board.objects.flatMap((o) => (o.box ? [o.box] : []));
  const middle = (at, size) =>
    (Math.min(...boxes.map((b) => b[at])) +
      Math.max(...boxes.map((b) => b[at] + b[size]))) /
    2;
  const x = middle("x", "w");
  const y = middle("y", "h");
  const away = ({ box }) =>
    Math.hypot(box.x + box.w / 2 - x, box.y + box.h / 2 - y);
  const [nearest] = board.objects
    .filter((o) => o.type === "placement")
    .sort((a, b) => away(a) - away(b));
  if (!nearest) throw new Error("the board has no placement to lose");
  return nearest;
}

// ---- What must be drawn ------------------------------------------------------------------------

/** A tile loads within this many screens of what is shown, on every side. */
const NEAR = 1;
/** A tile narrower than this on screen shows its name and no preview. */
const SMALL_PX = 120;

/**
 * The IDs of the placements and images whose preview must be drawn at `view` (`camera` with `x`, `y`
 * and the zoom `k`, and the canvas's `width` and `height` in px).
 */
export function expectedPreviews(board, { camera, width, height }) {
  return board.objects
    .filter(({ type, box }) => {
      if (type !== "placement" && type !== "image") return false;
      const left = camera.x + box.x * camera.k;
      const top = camera.y + box.y * camera.k;
      const wide = box.w * camera.k;
      return (
        wide >= SMALL_PX &&
        left <= width * (1 + NEAR) &&
        left + wide >= -width * NEAR &&
        top <= height * (1 + NEAR) &&
        top + box.h * camera.k >= -height * NEAR
      );
    })
    .map((object) => object.id);
}

/**
 * Null when `tile` (as `readTiles` reads it) shows its preview, else what it shows instead. A
 * document shows its text, a story its scene's picture or, without a render service, the scene's own
 * words; everything else a picture. `kind` is the asset's kind, or undefined for a board's picture.
 */
export function notDrawn(tile, kind) {
  if (!tile) return "not on the page";
  if (tile.state !== "ready") return tile.state ?? "no state";
  if (tile.small) return "small";
  if (kind && tile.kind !== kind) return `a ${tile.kind ?? "nameless"} tile`;
  if (tile.instead) return `ready, but shows ${tile.instead}`;
  const words = (kind === "doc" || kind === "story") && tile.text > 0;
  return tile.picture || words ? null : "ready, but nothing is drawn";
}

/** `{ expected, drawn, missing }`: two counts, and what each tile not drawn shows instead. */
export function judgePreviews(expected, tiles, kinds) {
  const byId = new Map(tiles.map((tile) => [tile.id, tile]));
  const missing = expected.flatMap((id) => {
    const shows = notDrawn(byId.get(id), kinds.get(id));
    return shows ? [{ id, kind: kinds.get(id) ?? "picture", shows }] : [];
  });
  return {
    expected: expected.length,
    drawn: expected.length - missing.length,
    missing,
  };
}

/**
 * Why a run must stop, or null. `content` is how many placements and images the board has: with
 * some, a view that has none of them near measures empty canvas and stops too.
 */
export function previewStop({ expected, drawn, missing }, content, where) {
  if (content > 0 && expected === 0)
    return `${where}: none of the board's ${content} placements and images is near the screen, so no preview would be measured`;
  if (drawn >= expected) return null;
  return `${where}: ${expected} previews expected, ${drawn} drawn. Not drawn: ${missing
    .map(({ id, kind, shows }) => `${id} (${kind}: ${shows})`)
    .join(", ")}`;
}

// ---- Gestures ----------------------------------------------------------------------------------

const GESTURES = {
  study: ["pan", "zoom", "drag", "marquee", "resize"],
  editor: ["pan", "zoom", "drag", "marquee", "resize", "hover", "ink"],
};

/** The discrete actions whose feedback is timed. */
const ACTIONS = {
  study: ["select", "key-move", "drag-begin", "create", "type"],
  editor: ["select", "key-move", "drag-begin", "create", "type", "ink"],
};

/** The gestures of `--gestures` (undefined: all the surface has). */
export const gesturesFor = (surface, text) =>
  chosen("gestures", GESTURES, surface, text);

/** The feedback actions of `--actions` (undefined: all the surface has). */
export const actionsFor = (surface, text) =>
  chosen("actions", ACTIONS, surface, text);

function chosen(option, all, surface, text) {
  const known = all[surface];
  if (text === undefined) return [...known];
  const asked = text.split(",").filter(Boolean);
  for (const name of asked)
    if (!known.includes(name))
      throw new Error(
        `--${option} ${name}: --surface ${surface} has ${known.join(", ")}`,
      );
  return asked;
}

/** How fast the mouse moves in `hover`, in px per second. */
const HOVER_SPEED = 1200;

/**
 * Where the mouse is `ms` into a hover: round and round `stops`, with `empty` (when the view has an
 * empty place) between each two, at a steady speed.
 */
export function hoverPath(stops, empty) {
  const round = empty ? stops.flatMap((stop) => [stop, empty]) : stops;
  const legs = round.map((from, i) => {
    const to = round[(i + 1) % round.length];
    return { from, to, length: Math.hypot(to.x - from.x, to.y - from.y) };
  });
  const whole = legs.reduce((sum, leg) => sum + leg.length, 0);
  return (ms) => {
    let left = whole ? ((ms / 1000) * HOVER_SPEED) % whole : 0;
    for (const { from, to, length } of legs) {
      if (left < length) {
        const t = left / length;
        return {
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
        };
      }
      left -= length;
    }
    return { x: round[0].x, y: round[0].y };
  };
}

/**
 * Null when a hover did what it is named for, else why its run does not count. `seen` counts the
 * frames that showed "Open asset" (`open`), the outline of an object pointed at (`outline`) and
 * neither (`clear`).
 */
export function hoverMissed(seen, { placements, empty }) {
  if (placements && seen.open === 0)
    return '"Open asset" never appeared over a tile';
  if (!placements && seen.outline === 0)
    return "no object was outlined under the pointer";
  if (empty && seen.clear === 0)
    return "the pointer never left the objects for empty space";
  return null;
}

// ---- Making it on the server -------------------------------------------------------------------

/**
 * A caller of the hosted API as the person signed in on `page`: `(method, path, { json, file,
 * fields, headers })` resolves to `{ body, etag }`; any answer but a success throws, with its
 * `status`.
 */
export const apiOf =
  (page) =>
  async (method, path, sent = {}) => {
    const { file, ...rest } = sent;
    const answer = await page.evaluate(
      async ({ method, path, json, file, fields, headers }) => {
        const csrf =
          method === "GET"
            ? {}
            : {
                "X-CSRF-Token": (
                  await (
                    await fetch("/api/auth/csrf", { cache: "no-store" })
                  ).json()
                ).token,
              };
        let body;
        if (file) {
          body = new FormData();
          for (const [name, value] of Object.entries(fields ?? {}))
            body.append(name, value);
          const bytes = Uint8Array.from(atob(file), (c) => c.charCodeAt(0));
          body.append("file", new Blob([bytes], { type: fields.contentType }));
        } else if (json) body = JSON.stringify(json);
        const response = await fetch(path, {
          method,
          cache: "no-store",
          headers: {
            ...(json ? { "Content-Type": "application/json" } : {}),
            ...csrf,
            ...headers,
          },
          body,
        });
        const text = await response.text();
        return {
          ok: response.ok,
          status: response.status,
          etag: response.headers.get("etag"),
          text,
        };
      },
      { method, path, file: file?.toString("base64"), ...rest },
    );
    if (!answer.ok)
      throw Object.assign(
        new Error(
          `${method} ${path}: ${answer.status} ${answer.text.slice(0, 400)}`,
        ),
        { status: answer.status },
      );
    return {
      etag: answer.etag,
      body: answer.text ? JSON.parse(answer.text) : null,
    };
  };

/**
 * Adds the starter content through the administrator's API. A new server has no published story
 * design, and no story can be made without one. Each request publishes one batch; a batch another
 * request holds (409) and items that cannot be published yet (`incomplete`) are tried again.
 */
export async function addStarterContent(
  admin,
  { limit = 5 * 60_000, pause = 3000 } = {},
) {
  const path = "/api/v1/admin/starter-content";
  const until = Date.now() + limit;
  let { state } = (await admin("GET", path)).body;
  while (state !== "complete") {
    if (Date.now() > until)
      throw new Error(
        `the starter content was not complete after ${limit / 1000} s (${state})`,
      );
    try {
      ({ state } = (await admin("POST", path)).body);
    } catch (error) {
      if (error.status !== 409) throw error;
      state = "held by another request";
    }
    if (state !== "complete" && state !== "running") await sleep(pause);
  }
}

const personalRoot = async (api) =>
  (await api("GET", "/api/v1/personal")).body.root.id;

const createDocument = async (api, folderId, kind, title, yaml) =>
  (
    await api("POST", "/api/v1/documents", {
      json: {
        folderId,
        title,
        kind,
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
    })
  ).body.id;

/** Files picture `number` in the Media of a document; resolves to the stored picture's ID. */
const filePicture = async (api, documentId, number) =>
  (
    await api("POST", `/api/v1/documents/${documentId}/media/items`, {
      file: picturePng(number),
      fields: { contentType: "image/png", name: `Picture ${number}.png` },
    })
  ).body.assetId;

/**
 * Makes every asset of `plan` in the person's Personal space, by the routes the app uses, and
 * resolves to the plan with each asset's `id`. A saved image is made as a person makes one: a
 * picture filed with a document, then saved as an image.
 */
export async function makeAssets(api, plan) {
  const folderId = await personalRoot(api);
  const made = [];
  let carrier = null;
  for (const asset of plan) {
    const { kind, number } = asset;
    const title = `Timing ${kind} ${number}`;
    let id;
    if (kind === "story")
      id = (
        await api("POST", "/api/v1/stories", {
          json: { folderId, title, yaml: storyText(title) },
        })
      ).body.id;
    else if (kind === "image") {
      carrier ??= await createDocument(
        api,
        folderId,
        "doc",
        "Timing pictures",
        "# Timing pictures\n",
      );
      const assetId = await filePicture(api, carrier, number);
      id = (
        await api("POST", `/api/v1/documents/${carrier}/image-assets`, {
          json: { assetId, folderId, title },
          headers: { "Idempotency-Key": randomUUID() },
        })
      ).body.id;
    } else
      id = await createDocument(api, folderId, kind, title, TEXT[kind](title));
    made.push({ ...asset, id });
  }
  return made;
}

/**
 * Stores `board` as a hosted whiteboard in the person's Personal space; resolves to `{ id, board }`
 * as stored. A board may name only pictures of its own: with image objects it is made empty, its
 * pictures are filed with it, and then it is saved with their IDs.
 */
export async function storeBoard(api, title, board) {
  const folderId = await personalRoot(api);
  const names = [
    ...new Set(
      board.objects.filter((o) => o.type === "image").map((o) => o.media),
    ),
  ];
  const first = names.length ? { ...board, objects: [], steps: [] } : board;
  const id = await createDocument(
    api,
    folderId,
    "whiteboard",
    title,
    whiteboardYaml(first),
  );
  if (!names.length) return { id, board };
  const media = new Map();
  for (const [i, name] of names.entries())
    media.set(name, await filePicture(api, id, i + 1));
  const full = {
    ...board,
    objects: board.objects.map((o) =>
      o.type === "image" ? { ...o, media: media.get(o.media) } : o,
    ),
  };
  const head = await api("GET", `/api/v1/documents/${id}`);
  await api("POST", `/api/v1/documents/${id}/revisions`, {
    json: {
      expectedRevisionId: head.body.headRevisionId,
      yaml: whiteboardYaml(full),
      schemaVersion: "1",
      summary: "The board with its pictures.",
    },
    headers: { "If-Match": head.etag },
  });
  return { id, board: full };
}

/** Moves a document to the trash. */
export async function trashDocument(api, id) {
  const { etag } = await api("GET", `/api/v1/documents/${id}`);
  await api("DELETE", `/api/v1/documents/${id}`, {
    headers: { "If-Match": etag },
  });
}

// ---- Their content -----------------------------------------------------------------------------

const TEXT = {
  diagram: (title) => `diagram: "1"
title: ${title}
direction: LR
zones:
  - id: edge
    owner: customer
    kind: on-prem
    title: Customer network
    children:
      - { id: gateway, title: Data gateway, icon: lucide/server }
      - { id: files, title: File drop, icon: lucide/file-text }
  - id: platform
    owner: saas
    kind: cloud-account
    title: Platform cluster
    children:
      - { id: api, title: Order API, icon: lucide/box }
      - { id: worker, title: Order worker, icon: lucide/layers }
      - { id: search, title: Search, icon: lucide/search }
      - { id: db, type: datastore, title: Orders database, icon: lucide/database }
flows:
  - gateway -> api: HTTPS
  - files -> worker: batch
  - api -> worker: queue
  - worker -> db: SQL
  - db -> search: changes
`,
  chart: (title) =>
    CHART_STARTERS["chart-only"].replace(/^title: .*$/m, `title: ${title}`),
  doc: (title) => `# ${title}

## How an order arrives

Every order reaches the gateway first. It is checked there, given a number and stored once, so a
second delivery of the same order changes nothing.

## What happens next

- The worker takes the order from the queue.
- The stock is reserved before the customer hears back.
- A failed step is tried again for a day, then a person looks at it.

## Who is told

The customer gets one message per order, and the team sees every order that waited too long.
`,
};

const storyText = (title) => `---
kind: customer-pitch
template: corporate
title: "${title}"
customer: ""
story:
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-open, ${SCENE}]
---

--- {#s-open layout=cover}
# ${title}

--- {#${SCENE} layout=title-content}
# Where the events go
Every event is stored once.
`;

/** Picture `number`, an 800 by 600 PNG of coloured squares; each number gives other bytes. */
export function picturePng(number) {
  const [width, height, square] = [800, 600, 50];
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8); // 8 bits a channel, RGB
  const rows = [];
  for (let down = 0; down < height / square; down += 1) {
    const row = Buffer.alloc(1 + width * 3); // filter 0, then the pixels
    for (let x = 0; x < width; x += 1) {
      const across = Math.floor(x / square);
      row.set(
        [(number * 37) % 256, across * 15, (down * 20 + number) % 256],
        1 + x * 3,
      );
    }
    for (let y = 0; y < square; y += 1) rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
