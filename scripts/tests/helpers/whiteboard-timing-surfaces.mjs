// DG-534 E15: what `whiteboard-timing.mjs` measures. `study` is the DG-532 study on the flow canvas;
// `editor` is the hosted whiteboard editor (`src/whiteboard/editor/`).
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadAssets, serveAsset } from "../../../server/managed/assets.mjs";
import { frames } from "./whiteboard-study-host.mjs";

const BUILD = fileURLToPath(
  new URL("../../build-managed.mjs", import.meta.url),
);

const EDITOR = '[data-slot="whiteboard-editor"]';
const SELECTION = '[data-slot="whiteboard-selection"]';
const CAMERA = `${EDITOR} [data-slot="whiteboard-camera"]`;
const object = (id) => `${EDITOR} g[data-object="${id}"]`;

const boxOf = (page, selector) =>
  page.evaluate((selector) => {
    const r = document.querySelector(selector)?.getBoundingClientRect();
    return r && { x: r.x, y: r.y, w: r.width, h: r.height };
  }, selector);
const camera = (page) => page.locator(CAMERA).getAttribute("data-transform");

/**
 * Where the editor can be pressed. Its drawing takes no pointer events (the editor finds the object
 * under a press from the board's geometry), so this reads the drawn boxes and connector lines:
 * `clickable` has the objects whose centre is in view with nothing else on it (a frame's inside is
 * not the frame), `empty` is a point with nothing within 24 px, scanning from the bottom right.
 */
const probe = (page) =>
  page.evaluate((EDITOR) => {
    const root = document.querySelector(EDITOR);
    const r = root.getBoundingClientRect();
    const boxes = [];
    const lines = [];
    for (const g of root.querySelectorAll("g[data-object]")) {
      const id = g.getAttribute("data-object");
      const b = g.getBoundingClientRect();
      if (!/^cn/.test(id)) boxes.push({ id, b, frame: /^fr/.test(id) });
      else
        for (const path of g.querySelectorAll("path, line, polyline")) {
          const m = path.getScreenCTM();
          const length = path.getTotalLength();
          for (let at = 0; at <= length; at += 8)
            lines.push(path.getPointAtLength(at).matrixTransform(m));
        }
    }
    const onCanvas = (x, y) =>
      x > r.left + 20 &&
      x < r.right - 20 &&
      y > r.top + 20 &&
      y < r.bottom - 20 &&
      document.elementFromPoint(x, y) === root;
    const over = (x, y, pad, b) =>
      x > b.left - pad &&
      x < b.right + pad &&
      y > b.top - pad &&
      y < b.bottom + pad;
    const onLine = (x, y) =>
      lines.some((p) => Math.hypot(p.x - x, p.y - y) < 24);
    const clickable = [];
    for (const { id, b, frame } of boxes) {
      const x = b.x + b.width / 2;
      const y = b.y + b.height / 2;
      const covered = boxes.some(
        (o) => o.id !== id && !o.frame && over(x, y, 0, o.b),
      );
      if (!frame && !covered && onCanvas(x, y) && !onLine(x, y))
        clickable.push({ id, x, y });
    }
    for (let y = r.bottom - 120; y > r.top + 40; y -= 30)
      for (let x = r.right - 160; x > r.left + 40; x -= 30)
        if (
          onCanvas(x, y) &&
          !onLine(x, y) &&
          !boxes.some((o) => over(x, y, 24, o.b))
        )
          return { clickable, empty: { x, y } };
    return { clickable, empty: null };
  }, EDITOR);

export const SURFACES = {
  study: {
    root: '[data-slot="whiteboard-study"]',
    handle: ".react-flow__resize-control.handle.bottom.right",
    field: 'textarea[aria-label="Text"]',
    where: {
      canvas: ".react-flow",
      node: ".react-flow__node",
      id: "data-id",
      pane: ".react-flow__pane",
    },
  },
  editor: {
    root: '[data-slot="whiteboard-editor-pane"]',
    canvas: EDITOR,
    handle: `${SELECTION} [data-handle="se"]`,
    field: '[data-slot="whiteboard-text-field"]',
    selected: `${SELECTION}:not([data-count="0"])`,
    where: { node: `${EDITOR} g[data-object]` },
    clickable: async (page) => (await probe(page)).clickable,
    empty: async (page) => (await probe(page)).empty,
    /**
     * A layout in view where the board has one (DG-538), so its cells and content move with it;
     * else a free sticky or shape: not locked and in no group, so a gesture moves it alone.
     */
    subject(inView, board) {
      const layout = board.objects.find(
        (o) => o.type === "layout" && inView.includes(o.id),
      );
      if (layout) return layout.id;
      const grouped = new Set(
        board.objects.flatMap((o) => (o.type === "group" ? o.members : [])),
      );
      const found = ["sticky", "shape"]
        .flatMap((type) => board.objects.filter((o) => o.type === type))
        .find((o) => inView.includes(o.id) && !o.locked && !grouped.has(o.id));
      if (!found) throw new Error("no free sticky or shape in view at 100%");
      return found.id;
    },
    async centre(page, id) {
      const b = await boxOf(page, object(id));
      return b && { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h };
    },
    /** What a gesture can change: the camera, the subject's box and a drawn marquee. */
    async state(page, id) {
      const b = await boxOf(page, object(id));
      const marquee = await boxOf(page, '[data-slot="whiteboard-marquee"]');
      return {
        viewport: await camera(page),
        box: b && [b.x, b.y, b.w, b.h].map(Math.round).join(","),
        size: b && [b.w, b.h].map(Math.round).join(","),
        marquee: !!marquee && marquee.w > 20 && marquee.h > 20,
        /** The stroke being drawn, as its path at the pen. */
        ink: await page.evaluate(
          () =>
            document
              .querySelector(
                '[data-slot="whiteboard-live-ink"] path:last-child',
              )
              ?.getAttribute("d") ?? null,
        ),
      };
    },
  },
};

const EDIT =
  'header[data-asset-bar]:not([inert]) [data-slot="managed-document-edit"]';

/** The production frontend of this checkout (`pnpm build:managed`), in a folder of its own. */
export async function buildFrontend() {
  const dir = await mkdtemp(join(tmpdir(), "atlas-whiteboard-timing-"));
  const remove = () => rm(dir, { recursive: true, force: true });
  try {
    // A child process: Vite's build sets NODE_ENV in the process that calls it. Its heap is the
    // one `pnpm build:managed` gives (the default heap runs out).
    await promisify(execFile)(
      process.execPath,
      [
        "--max-old-space-size=8192",
        "--input-type=module",
        "-e",
        "const [, module, outDir] = process.argv; await (await import(module)).buildManaged({ outDir });",
        BUILD,
        dir,
      ],
      { maxBuffer: 2 ** 26, env: { ...process.env, NODE_ENV: "production" } },
    );
  } catch (error) {
    await remove();
    throw error;
  }
  return { dir, remove };
}

/**
 * Serves the build in `dir` with the hosted server's own file code and hands every other path to
 * the throwaway server's API, as requests of its `origin`. Sign in at `origin` first: cookies are
 * per host, not per port, so the session holds here too.
 */
export async function serveFrontend(dir, { origin, apiOrigin }) {
  const assets = await loadAssets(dir);
  const { host } = new URL(origin);
  const server = createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, origin);
      const asset = assets.get(pathname === "/" ? "/index.html" : pathname);
      if (asset && (await serveAsset(req, res, asset))) return;
      const headers = { ...req.headers, host };
      if (headers.origin) headers.origin = origin;
      const onward = request(
        `${apiOrigin}${req.url}`,
        { method: req.method, headers },
        (answer) => {
          res.writeHead(answer.statusCode, answer.headers);
          answer.pipe(res);
        },
      );
      onward.on("error", () => res.destroy());
      res.on("close", () => onward.destroy());
      req.pipe(onward);
    } catch {
      res.destroy();
    }
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, "localhost", done);
  });
  return {
    origin: `http://localhost:${server.address().port}`,
    stop: async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

/**
 * One cold open of board `id` on a fresh page: milliseconds from navigation start until the board
 * is drawn for reading (`view`), and until a click has selected an object in the editor (`editor`),
 * Edit being pressed in the first frame that shows both the board and the button, and the object as
 * soon as the editor draws it (`drawn`). Each ends on the frame after the change. Finding and
 * clicking the object takes this script a few calls, which are part of `editor`.
 */
export async function coldOpen(page, origin, id) {
  await page.addInitScript(
    ({ EDIT, EDITOR, SELECTED }) => {
      const times = (window.__wbOpen = {
        view: null,
        drawn: null,
        editor: null,
      });
      const view =
        '[data-slot="whiteboard-view"] [data-slot="whiteboard-camera"] > *';
      const seen = new Set();
      const mark = (name, selector) => {
        if (seen.has(name) || !document.querySelector(selector)) return;
        seen.add(name);
        requestAnimationFrame(() => (times[name] = performance.now()));
      };
      let pressed = false;
      const tick = () => {
        mark("view", view);
        mark("drawn", `${EDITOR} g[data-object]`);
        mark("editor", SELECTED);
        const edit = document.querySelector(EDIT);
        if (times.view && !pressed && edit && !edit.disabled) {
          pressed = true;
          edit.click();
        }
        if (!seen.has("editor")) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { EDIT, EDITOR, SELECTED: SURFACES.editor.selected },
  );
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "commit" });
  await page.waitForFunction(() => window.__wbOpen?.drawn, null, {
    timeout: 120000,
  });
  const [object] = (await probe(page)).clickable;
  if (!object) throw new Error("no object in view to select");
  await page.mouse.click(object.x, object.y);
  await page.waitForFunction(() => window.__wbOpen.editor, null, {
    timeout: 30000,
  });
  return page.evaluate(() => window.__wbOpen);
}

/** Opens board `id` and switches to its editor. */
export async function openEditor(page, origin, id) {
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await page.locator(EDIT).click({ timeout: 120000 });
  await page.locator(`${EDITOR} g[data-object]`).first().waitFor();
}

/** The whole board fitted, then 100% about its centre: the same view each time. */
export async function actualSize(page, canvas) {
  await canvas.focus();
  for (const key of ["Control+0", "Control+1"]) {
    await page.keyboard.press(key);
    // Fit glides: the camera has arrived when it holds still for ten frames.
    for (let before = null, still = 0; still < 2;) {
      const now = await camera(page);
      still = now === before ? still + 1 : 0;
      before = now;
      await frames(page, 5);
    }
  }
  if (!/scale\(1\)/.test(await camera(page)))
    throw new Error(`not at 100%: ${await camera(page)}`);
}

/**
 * The view and every placement and picture as the editor draws it, for `judgePreviews`: `state`,
 * `kind` and `small` as the tile says them, and what is really in it: a picture with an address and
 * a size, the number of characters of a document's or a scene's text, and whatever stands in for a
 * preview (`instead`: a name card, a message, the loading bar).
 */
export const readTiles = (page) =>
  page.evaluate(
    ({ EDITOR, CAMERA }) => {
      const camera = document.querySelector(CAMERA);
      const canvas = camera.closest("svg").getBoundingClientRect();
      const [x, y, k] = camera
        .getAttribute("transform")
        .match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g)
        .map(Number);
      const tiles = [
        ...document.querySelectorAll(`${EDITOR} [data-whiteboard-item="tile"]`),
      ].map((tile) => {
        const pictures = [...tile.querySelectorAll("image[data-tile-preview]")];
        const instead = ["card", "message", "hatch", "progress"].find((name) =>
          tile.querySelector(`[data-tile-${name}]`),
        );
        return {
          id: tile.getAttribute("data-id"),
          state: tile.getAttribute("data-tile-state"),
          kind: tile.getAttribute("data-tile-kind"),
          small: tile.getAttribute("data-tile-size") === "small",
          picture: pictures.some((picture) => {
            const { width, height } = picture.getBoundingClientRect();
            return !!picture.getAttribute("href") && width > 0 && height > 0;
          }),
          text: [...tile.querySelectorAll("[data-tile-text]")]
            .map((text) => text.textContent.trim())
            .join("").length,
          instead: instead ? `its ${instead}` : null,
        };
      });
      return {
        view: {
          camera: { x, y, k },
          width: canvas.width,
          height: canvas.height,
        },
        tiles,
      };
    },
    { EDITOR, CAMERA },
  );

/** Undoes until the board draws `count` objects again. */
export async function undoTo(page, node, count) {
  for (let n = 0; n < 4; n += 1) {
    if ((await page.locator(node).count()) === count) return;
    await page.keyboard.press("Control+z");
    await frames(page, 2);
  }
  throw new Error("the board did not return to its start");
}

/**
 * The `frame-delay` plant (DG-544 G3): 30 ms of work in every animation frame from now on, so no
 * frame interval can be shorter than 30 ms.
 */
export const plantFrameDelay = (page) =>
  page.evaluate(() => {
    const busy = () => {
      const end = performance.now() + 30;
      while (performance.now() < end);
      requestAnimationFrame(busy);
    };
    requestAnimationFrame(busy);
  });

/** The planted regression: 100 ms of work in every pointer and key event. */
export const plantBusy = (page) =>
  page.evaluate(() => {
    for (const type of ["pointerdown", "pointermove", "wheel", "keydown"])
      addEventListener(
        type,
        () => {
          const end = performance.now() + 100;
          while (performance.now() < end);
        },
        true,
      );
  });
