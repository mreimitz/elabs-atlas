/**
 * DG-536: image files on a whiteboard in a real browser: dropped, pasted and chosen, and what
 * happens when an upload fails, its answer is lost or the right to edit goes away meanwhile.
 *
 * - M2 (Light): a 200 KB PNG dropped at a point. Its tile shows at once; a sticky is typed into and
 *   saved while the upload is held; the image then has the tile's box. One undo, one redo, no
 *   second upload.
 * - M3 (Light), two runs on two boards: the upload answers 500, then a double click on "Try again";
 *   the upload is stored and its answer lost, then "Try again". Each leaves one image on the board
 *   and one stored picture. A failed tile, wide or narrow, keeps its words and buttons inside its box.
 * - Done during an upload (Light): the editor stays until the held upload has ended, then closes; the
 *   stored board has the one image and one picture is stored. A second Done meanwhile asks, and
 *   "Keep editing" stays.
 * - M4 (Dark): Mod+V places a copied image at the pointer, and copied spreadsheet cells as one text
 *   object there, which one undo takes away. A paste in an open text field, words or image, stays
 *   with that field.
 * - M9: Alex adds an image by keyboard ("From file…"). Chris, a reader of that folder, sees
 *   it and has no way to add one, on a desktop and on a phone; the server refuses his upload and his link. Then
 *   Alex takes him off the folder: to the Outsider the board, its pictures and the image do not exist,
 *   and neither does a place to upload to.
 * - M10: Chris's upload is held while Alex makes him a reader. Released, it is refused: the tile
 *   says so and offers only "Remove", and neither a picture nor an object is stored.
 *
 * M2 and M9 read the tile drawing's own attributes (`data-tile-state`, `data-tile-preview`). Every
 * part has its own board and runs to its end even when an earlier one failed; every failure fails
 * the step.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardMediaWalk`.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { expect } from "@playwright/test";
import { parse } from "yaml";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

const WORDS = {
  hint: "Drop to place the image here",
  failed: "This image was not added.",
  retry: "Try again",
  remove: "Remove",
  fromFile: "From file…",
};

const EDITOR = '[data-slot="whiteboard-editor"]';
const CANVAS = '[data-slot="whiteboard-canvas"]';
const CAMERA = `${EDITOR} [data-slot="whiteboard-camera"]`;
const OBJECTS = `${EDITOR} g[data-object]`;
const FIELD = '[data-slot="whiteboard-text-field"]';
const MENU = '[data-slot="whiteboard-context-menu"]';
const FROM_FILE = '[data-menu-entry="board-add-image"]';
const FILES = '[data-slot="whiteboard-image-files"]';
const PANE = '[data-slot="whiteboard-drop-pane"]';
const UPLOAD = '[data-slot="whiteboard-upload"]';
const DONE = '[data-slot="managed-document-edit"]';
const ACTION = '[data-slot="whiteboard-upload-action"]';
const NEWS = '[data-slot="whiteboard-upload-news"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';

/** A PNG of random pixels, which do not compress: about `width * height * 3` bytes. */
export function noisePng(width, height) {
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
  const rows = Array.from({ length: height }, () =>
    Buffer.concat([Buffer.alloc(1), randomBytes(width * 3)]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export async function whiteboardMediaWalk(
  origin,
  {
    author,
    authorName,
    admin,
    adminName,
    api,
    check,
    verify,
    shot,
    wearTheme,
    keepTheme,
    restoreTheme,
    folderPrincipal,
    ownPrincipal,
    headOf,
    personalRootId,
    routedFailureHeader,
    light,
    dark,
    phone,
  },
) {
  const who = authorName.split(" ")[0];
  const owner = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const small = parse(SMALL).objects;

  /** The ID of what `answer` created; anything else than 201 ends the walk. */
  const madeId = (what, answer) => {
    check(
      `Setup: ${what}`,
      answer.status === 201 && typeof answer.body?.id === "string",
      `${answer.status} ${answer.body?.code ?? ""}`,
    );
    return answer.body.id;
  };
  const store = async (page, folderId, label) =>
    madeId(
      `a whiteboard for ${label}`,
      await api(page, "POST", "/api/v1/documents", {
        folderId,
        title: `wb image ${label} ${stamp}`,
        kind: "whiteboard",
        yaml: SMALL,
        schemaVersion: "1",
        dependencySelections: [],
      }),
    );

  const uploadPath = (id) => `/api/v1/documents/${id}/media/items`;
  const isPost = (path) => (request) =>
    request.method() === "POST" && new URL(request.url()).pathname === path;

  /** Every save and every image upload of board `id` that `page` sends. */
  const watch = (page, id) => {
    const sent = [];
    const answered = [];
    const uploads = [];
    const isSave = isPost(`/api/v1/documents/${id}/revisions`);
    const isUpload = isPost(uploadPath(id));
    const onRequest = (request) => {
      if (isSave(request)) sent.push(request.postDataJSON()?.yaml);
      if (isUpload(request)) uploads.push(request);
    };
    const onResponse = (response) => {
      if (isSave(response.request())) answered.push(response.status());
    };
    page.on("request", onRequest);
    page.on("response", onResponse);
    return {
      sent,
      answered,
      uploads,
      stop: () => {
        page.off("request", onRequest);
        page.off("response", onResponse);
      },
    };
  };

  const storedObjects = async (page, id) =>
    parse((await headOf(page, id)).yaml).objects;

  /** Waits until every save of `id` is answered and stored; the stored board's objects. */
  const settled = async (page, id, seen) => {
    // Longer than the autosave delay (800 ms), so the last change has been sent.
    await page.waitForTimeout(1200);
    await expect(page.locator(SAVE_STATUS)).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30000 },
    );
    await expect
      .poll(() => seen.answered.length, { timeout: 30000 })
      .toBe(seen.sent.length);
    expect(seen.answered.every((status) => status === 201)).toBe(true);
    const { yaml } = await headOf(page, id);
    if (seen.sent.length > 0) expect(yaml).toBe(seen.sent.at(-1));
    return parse(yaml).objects;
  };
  /** The objects of the stored board that `wb-small` does not have. */
  const added = (objects) => {
    const known = new Set(small.map((object) => object.id));
    return objects.filter((object) => !known.has(object.id));
  };
  /** The pictures stored for board `id`. */
  const pictures = async (page, id) => {
    const { status, body } = await api(
      page,
      "GET",
      `/api/v1/documents/${id}/media`,
    );
    expect(status).toBe(200);
    return body.items;
  };

  /** The status the server gives `page`'s person for an image sent to board `id`, past the UI. */
  const sendPicture = (page, id) =>
    page.evaluate(
      async ({ path, bytes }) => {
        const { token } = await (
          await fetch("/api/auth/csrf", { cache: "no-store" })
        ).json();
        const form = new FormData();
        form.append("contentType", "image/png");
        form.append("name", "Not mine");
        form.append(
          "file",
          new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], {
            type: "image/png",
          }),
        );
        const answer = await fetch(path, {
          method: "POST",
          headers: { "X-CSRF-Token": token },
          body: form,
        });
        return answer.status;
      },
      { path: uploadPath(id), bytes: noisePng(20, 20).toString("base64") },
    );

  /** The same for an image from a link: a reader must be stopped before anything is downloaded. */
  const sendLink = async (page, id) =>
    (
      await api(page, "POST", `${uploadPath(id)}/from-link`, {
        url: "https://127.0.0.1/not-mine.png",
        name: "Not mine",
      })
    ).status;

  /** The failed `upload` tile offers `names` and no more, all of it inside the tile's own box. */
  const failedTile = async (page, tag, upload, names) => {
    await verify(
      `${tag}: the tile says so and offers ${names.join(" and ")}`,
      async () => {
        await expect(upload).toHaveAttribute("data-state", "failed", {
          timeout: 30000,
        });
        await expect(page.locator(NEWS)).toContainText(WORDS.failed);
        // By name: a tile too small for words shows icons.
        await expect(upload.locator(ACTION)).toHaveCount(names.length);
        for (const name of names)
          await expect(
            upload.getByRole("button", { name, exact: true }),
          ).toBeVisible();
      },
    );
    const { tile, outside } = await upload.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const parts = [...element.querySelectorAll("p, button, svg")];
      return {
        tile: `${box.width}x${box.height}`,
        outside: parts.filter((part) => {
          const at = part.getBoundingClientRect();
          return (
            at.left < box.left - 0.5 ||
            at.top < box.top - 0.5 ||
            at.right > box.right + 0.5 ||
            at.bottom > box.bottom + 0.5
          );
        }).length,
      };
    });
    check(
      `${tag}: everything on the failed tile is inside its box`,
      outside === 0,
      `${outside} outside ${tile}`,
    );
  };

  const openBoard = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator(CANVAS).first()).toBeVisible({ timeout: 60000 });
  };
  const openEditor = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    const edit = page.locator('[data-slot="managed-document-edit"]');
    await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
    // While the document loads its bar is inert: a key or click there does nothing.
    await expect(
      page.locator("header[data-asset-bar]").filter({ has: edit }),
    ).not.toHaveAttribute("inert", /.*/, { timeout: 60000 });
    await edit.click();
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(OBJECTS).first()).toBeVisible();
  };
  const wears = (page, tag, theme) =>
    verify(`${tag}: the open editor wears ${theme}`, () =>
      expect(page.locator("html")).toHaveAttribute("data-theme", theme),
    );

  /** The editor's camera at rest (opening and Fit glide): two reads 100 ms apart agree. */
  const camera = async (page) => {
    let value = null;
    await expect
      .poll(
        async () => {
          const before = value;
          await page.waitForTimeout(100);
          value = await page.locator(CAMERA).getAttribute("data-transform");
          return value !== null && value === before;
        },
        { timeout: 15000 },
      )
      .toBe(true);
    const m = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(value);
    return { x: +m[1], y: +m[2], k: +m[3] };
  };
  /** A place of the canvas, given as shares of its width and height: on screen and on the board. */
  const spot = async (page, fx, fy) => {
    const t = await camera(page);
    const box = await page.locator(EDITOR).boundingBox();
    const screen = { x: box.x + box.width * fx, y: box.y + box.height * fy };
    return {
      screen,
      board: {
        x: (screen.x - box.x - t.x) / t.k,
        y: (screen.y - box.y - t.y) / t.k,
      },
      // One screen pixel in board units: a pointer is no finer.
      pixel: 1 / t.k,
    };
  };
  const centredOn = (box, { board, pixel }) =>
    Math.abs(box.x + box.w / 2 - board.x) <= pixel &&
    Math.abs(box.y + box.h / 2 - board.y) <= pixel;
  /** Where the stored `box` is on the screen. */
  const onScreen = async (page, box) => {
    const t = await camera(page);
    const canvas = await page.locator(EDITOR).boundingBox();
    return {
      x: canvas.x + t.x + box.x * t.k,
      y: canvas.y + t.y + box.y * t.k,
      width: box.w * t.k,
      height: box.h * t.k,
    };
  };
  /** Two screen boxes agree to a pixel (an upload's tile stands on whole ones). */
  const sameBox = (a, b) =>
    ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) <= 1);

  /** The drag events `types` with `files` at the screen point `at`: Playwright drags no real file. */
  const dragFiles = (page, target, files, at, types) =>
    page
      .locator(target)
      .first()
      .evaluate(
        (element, { files, at, types }) => {
          const data = new DataTransfer();
          for (const { name, bytes } of files)
            data.items.add(
              new File(
                [Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))],
                name,
                { type: "image/png" },
              ),
            );
          for (const type of types)
            element.dispatchEvent(
              new DragEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: at.x,
                clientY: at.y,
                dataTransfer: data,
              }),
            );
        },
        {
          files: files.map(({ name, bytes }) => ({
            name,
            bytes: bytes.toString("base64"),
          })),
          at,
          types,
        },
      );
  const DRAG = ["dragenter", "dragover"];
  const DROP = [...DRAG, "drop"];
  const picture = (name, width = 260, height = 256) => ({
    name,
    bytes: noisePng(width, height),
  });

  /** Holds every upload of board `id` before it leaves the browser; `release` lets them go. */
  const hold = async (page, id) => {
    let release;
    const gate = new Promise((go) => {
      release = go;
    });
    let held = 0;
    const pattern = `**${uploadPath(id)}`;
    await page.route(pattern, async (route) => {
      held += 1;
      await gate;
      // Aborted meanwhile ("Remove", leaving): there is nothing left to send.
      await route.continue().catch(() => {});
    });
    return {
      held: () => expect.poll(() => held, { timeout: 15000 }).toBe(1),
      release,
      stop: async () => {
        release();
        await page.unroute(pattern);
      },
    };
  };

  const tile = (page, id) =>
    page.locator(`[data-whiteboard-item="tile"][data-id="${id}"]`);
  const drawn = (page, id) =>
    expect(tile(page, id)).toHaveAttribute("data-tile-state", "ready", {
      timeout: 60000,
    });
  const openText = async (page, id) => {
    const box = await page
      .locator(`${EDITOR} g[data-object="${id}"]`)
      .boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press("F2");
    await expect(page.locator(FIELD)).toBeVisible();
  };
  const textOf = (objects, id) =>
    String(objects.find((object) => object.id === id)?.text);

  const errors = [];
  const onError = (error) => errors.push(error.message);
  const failures = [];
  const part = async (name, page, run) => {
    try {
      await run();
    } catch (error) {
      // The first line, and the element an expectation waited for.
      const lines = String(error?.message ?? error).split("\n");
      const waited = lines.find((line) => /Locator:|waiting for/.test(line));
      failures.push(
        `${name}: ${lines[0]}${waited ? ` [${waited.trim()}]` : ""}`,
      );
      await shot(
        page,
        `whiteboard-media-failed-${name.replace(/\W+/g, "-").toLowerCase()}`,
      ).catch(() => {});
    }
  };
  /** A part that edits board `id` on `page`, with its saves and uploads watched. */
  const watched = async (page, id, run) => {
    const seen = watch(page, id);
    try {
      await run(seen);
    } finally {
      seen.stop();
    }
  };
  /** After a retry: one image and nothing else new on the board, and one stored picture. */
  const onlyOne = async (page, tag, id, seen) => {
    const [image, ...others] = added(await settled(page, id, seen));
    const stored = await pictures(page, id);
    check(
      `${tag}: one image on the board, nothing else new, and one stored picture`,
      others.length === 0 &&
        image?.type === "image" &&
        stored.length === 1 &&
        stored[0].assetId === image.media,
      `${JSON.stringify([image, ...others])}; stored ${JSON.stringify(stored.map((item) => item.assetId))}`,
    );
    await verify(`${tag}: no upload tile is left`, () =>
      expect(page.locator(UPLOAD)).toHaveCount(0),
    );
  };

  const keptAuthor = await keepTheme(author);
  const keptAdmin = await keepTheme(admin);
  author.on("pageerror", onError);
  admin.on("pageerror", onError);
  try {
    const folderId = madeId(
      `${who}'s folder`,
      await api(author, "POST", "/api/v1/folders", {
        parentId: await personalRootId(author),
        name: `WB images ${stamp}`,
        accessMode: "inherited",
        grants: [],
      }),
    );
    await wearTheme(author, origin, light);

    await part("M2 drop", author, async () => {
      const tag = `${who} (M2, ${light})`;
      const id = await store(author, folderId, "M2");
      await watched(author, id, async (seen) => {
        await openEditor(author, id);
        await wears(author, tag, light);
        const to = await spot(author, 0.6, 0.7);
        const file = picture("site-plan.png");
        check(
          `${tag}: the file has about 200 KB`,
          Math.abs(file.bytes.length - 200_000) < 5_000,
          file.bytes.length,
        );
        const held = await hold(author, id);
        try {
          await dragFiles(author, EDITOR, [file], to.screen, DRAG);
          await verify(
            `${tag}: a dragged file outlines the board and says what a drop does`,
            () => expect(author.locator(PANE)).toContainText(WORDS.hint),
          );
          await shot(author, "whiteboard-image-drag-light");
          await dragFiles(author, EDITOR, [file], to.screen, DROP);
          const upload = author.locator(UPLOAD);
          await verify(
            `${tag}: the drop leaves a tile with a progress ring, and no outline`,
            async () => {
              await expect(upload).toHaveCount(1);
              await expect(upload).toHaveAttribute("data-state", "uploading");
              await expect(upload.getByRole("progressbar")).toBeVisible();
              await expect(author.locator(PANE)).toHaveCount(0);
            },
          );
          await held.held();

          await openText(author, "n1");
          await author.keyboard.press("End");
          await author.keyboard.type(" typed meanwhile");
          await author.keyboard.press("Escape");
          const meanwhile = await settled(author, id, seen);
          check(
            `${tag}: what is typed during the upload is saved, without the image`,
            textOf(meanwhile, "n1").includes("typed meanwhile") &&
              added(meanwhile).length === 0,
            textOf(meanwhile, "n1"),
          );
          await expect(upload).toHaveAttribute("data-state", "uploading");
          await shot(author, "whiteboard-image-uploading-light");
          await camera(author);
          const before = await upload.boundingBox();
          held.release();
          await expect(upload).toHaveCount(0, { timeout: 30000 });

          const [image, ...others] = added(await settled(author, id, seen));
          check(
            `${tag}: one image is stored, centred on the drop point`,
            others.length === 0 &&
              image?.type === "image" &&
              centredOn(image.box, to),
            `${JSON.stringify(image)} at ${JSON.stringify(to.board)}`,
          );
          const place = await onScreen(author, image.box);
          check(
            `${tag}: its box is the tile's`,
            sameBox(before, place),
            `${JSON.stringify(before)} then ${JSON.stringify(place)}`,
          );
          await author.locator(EDITOR).focus();
          await author.keyboard.press("ControlOrMeta+z");
          const undone = await settled(author, id, seen);
          check(
            `${tag}: one undo takes the image back and keeps the typed text`,
            added(undone).length === 0 &&
              textOf(undone, "n1").includes("typed meanwhile"),
          );
          await author.keyboard.press("ControlOrMeta+Shift+z");
          const redone = added(await settled(author, id, seen));
          check(
            `${tag}: redo brings the same image back without a second upload`,
            JSON.stringify(redone) === JSON.stringify([image]) &&
              seen.uploads.length === 1,
            `${JSON.stringify(redone)}, ${seen.uploads.length} uploads`,
          );
          await drawn(author, image.id);
          // The picture itself: a board's own image has no surface behind it.
          const surface = await tile(author, image.id)
            .locator("[data-tile-preview]")
            .first()
            .evaluate((shape) => {
              const { x, y, width, height } = shape.getBBox();
              const m = shape.getScreenCTM();
              return {
                x: m.e + x * m.a,
                y: m.f + y * m.d,
                width: width * m.a,
                height: height * m.d,
              };
            });
          check(
            `${tag}: the drawn image fills the same box`,
            sameBox(before, surface),
            `${JSON.stringify(before)} then ${JSON.stringify(surface)}`,
          );
          await shot(author, "whiteboard-image-placed-light");
        } finally {
          await held.stop();
        }
      });
    });

    await part("M3 failed once", author, async () => {
      const tag = `${who} (M3, answered 500)`;
      const id = await store(author, folderId, "M3 500");
      await watched(author, id, async (seen) => {
        await openEditor(author, id);
        const to = await spot(author, 0.6, 0.7);
        const pattern = `**${uploadPath(id)}`;
        await author.route(
          pattern,
          (route) =>
            route.fulfill({
              status: 500,
              headers: { [routedFailureHeader]: "1" },
              contentType: "application/json",
              body: JSON.stringify({
                code: "internal",
                message: "The walk's own failure",
                correlationId: randomUUID(),
              }),
            }),
          { times: 1 },
        );
        try {
          await dragFiles(
            author,
            EDITOR,
            [picture("rack.png", 240, 120)],
            to.screen,
            DROP,
          );
          const upload = author.locator(UPLOAD);
          await failedTile(author, tag, upload, [WORDS.retry, WORDS.remove]);
          await shot(author, "whiteboard-image-failed-light");
          check(
            `${tag}: nothing was saved for it`,
            seen.sent.length === 0,
            seen.sent.length,
          );
          // By the mouse, not the locator: the button goes with the first of the two clicks.
          const button = await upload
            .getByRole("button", { name: WORDS.retry })
            .boundingBox();
          await author.mouse.dblclick(
            button.x + button.width / 2,
            button.y + button.height / 2,
          );
          await expect(upload).toHaveCount(0, { timeout: 30000 });
          await onlyOne(author, tag, id, seen);
          check(
            `${tag}: a double click on "${WORDS.retry}" sent one upload`,
            seen.uploads.length === 2,
            seen.uploads.length,
          );
        } finally {
          await author.unroute(pattern);
        }
      });
    });

    // From here in the other theme: the tile's states are seen in both.
    await wearTheme(author, origin, dark);

    await part("M3 answer lost", author, async () => {
      const tag = `${who} (M3, answer lost)`;
      const id = await store(author, folderId, "M3 lost");
      await watched(author, id, async (seen) => {
        await openEditor(author, id);
        const to = await spot(author, 0.6, 0.7);
        // At the response stage the server has handled the upload; the browser never hears of it.
        const cdp = await author.context().newCDPSession(author);
        let lost = 0;
        cdp.on("Fetch.requestPaused", ({ requestId }) => {
          lost += 1;
          void cdp
            .send("Fetch.failRequest", {
              requestId,
              errorReason: "ConnectionReset",
            })
            .catch(() => {});
        });
        const upload = author.locator(UPLOAD);
        try {
          await cdp.send("Fetch.enable", {
            patterns: [
              { urlPattern: `*${uploadPath(id)}`, requestStage: "Response" },
            ],
          });
          await dragFiles(
            author,
            EDITOR,
            [picture("cabinet.png", 120, 240)],
            to.screen,
            DROP,
          );
          await failedTile(author, tag, upload, [WORDS.retry, WORDS.remove]);
          await shot(author, "whiteboard-image-failed-dark");
        } finally {
          await cdp.detach();
        }
        const stored = await pictures(author, id);
        check(
          `${tag}: the server stored the picture, the board has no image`,
          lost === 1 &&
            stored.length === 1 &&
            added(await storedObjects(author, id)).length === 0,
          `${lost} lost, ${stored.length} stored`,
        );
        await upload.getByRole("button", { name: WORDS.retry }).click();
        await expect(upload).toHaveCount(0, { timeout: 30000 });
        await onlyOne(author, tag, id, seen);
      });
    });

    await part("Done during an upload", author, async () => {
      const tag = `${who} (Done during an upload)`;
      const id = await store(author, folderId, "Done");
      await watched(author, id, async (seen) => {
        await openEditor(author, id);
        const to = await spot(author, 0.6, 0.7);
        const held = await hold(author, id);
        try {
          await dragFiles(
            author,
            EDITOR,
            [picture("leaving.png", 240, 120)],
            to.screen,
            DROP,
          );
          await held.held();
          const done = author.locator(DONE);
          await expect(done).toHaveAccessibleName("Done");
          await done.click();
          // Done looks again every 100 ms: long enough to have left, had it not waited.
          await author.waitForTimeout(1000);
          await verify(
            `${tag}: the editor stays open, the upload goes on and nothing is asked`,
            async () => {
              await expect(author.locator(EDITOR)).toBeVisible();
              await expect(author.locator(UPLOAD)).toHaveAttribute(
                "data-state",
                "uploading",
              );
              await expect(author.getByRole("alertdialog")).toHaveCount(0);
            },
          );
          await shot(author, "whiteboard-image-done-waits-dark");
          await done.click();
          const ask = author.getByRole("alertdialog");
          await verify(`${tag}: a second Done asks`, () =>
            expect(ask).toHaveAccessibleName("Leave without the image?"),
          );
          await ask.getByRole("button", { name: "Keep editing" }).click();
          await expect(ask).toHaveCount(0);
          await done.click();
          held.release();
          await verify(`${tag}: then the editor closes by itself`, async () => {
            await expect(author.locator(EDITOR)).toHaveCount(0, {
              timeout: 30000,
            });
            await expect(done).toHaveAccessibleName("Edit");
          });
          const [image, ...others] = added(await storedObjects(author, id));
          const stored = await pictures(author, id);
          check(
            `${tag}: the stored board has the one image, from one upload`,
            others.length === 0 &&
              image?.type === "image" &&
              stored.length === 1 &&
              stored[0].assetId === image.media &&
              seen.uploads.length === 1,
            `${JSON.stringify([image, ...others])}; ${stored.length} stored, ${seen.uploads.length} uploads`,
          );
        } finally {
          await held.stop();
        }
      });
    });

    await part("M4 paste", author, async () => {
      const tag = `${who} (M4, ${dark})`;
      const id = await store(author, folderId, "M4");
      await author
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
      const copyImage = () =>
        author.evaluate(async (bytes) => {
          const png = new Blob(
            [Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))],
            { type: "image/png" },
          );
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": png }),
          ]);
        }, noisePng(200, 100).toString("base64"));
      const copyText = (text) =>
        author.evaluate((words) => navigator.clipboard.writeText(words), text);
      await watched(author, id, async (seen) => {
        await openEditor(author, id);
        await wears(author, tag, dark);
        const canvas = author.locator(EDITOR);
        const to = await spot(author, 0.35, 0.75);
        await copyImage();
        await canvas.focus();
        await author.mouse.move(to.screen.x, to.screen.y, { steps: 4 });
        await author.keyboard.press("ControlOrMeta+v");
        await expect
          .poll(() => seen.uploads.length, { timeout: 15000 })
          .toBe(1);
        await expect(author.locator(UPLOAD)).toHaveCount(0, { timeout: 30000 });
        const pasted = await settled(author, id, seen);
        const [image, ...others] = added(pasted);
        check(
          `${tag}: a pasted image is stored at the last pointer position`,
          others.length === 0 &&
            image?.type === "image" &&
            centredOn(image.box, to),
          `${JSON.stringify(image)} at ${JSON.stringify(to.board)}`,
        );
        await shot(author, "whiteboard-image-pasted-dark");

        const beside = await spot(author, 0.7, 0.75);
        await copyText("Name\tCount\r\nApples\t3");
        await canvas.focus();
        await author.mouse.move(beside.screen.x, beside.screen.y, { steps: 4 });
        await author.keyboard.press("ControlOrMeta+v");
        const withText = await settled(author, id, seen);
        const [, words, ...more] = added(withText);
        check(
          `${tag}: text pasted on the canvas is stored as one text at the last pointer position`,
          more.length === 0 &&
            words?.type === "text" &&
            words.text === "Name\tCount\nApples\t3" &&
            centredOn(words.box, beside),
          `${JSON.stringify(words)} at ${JSON.stringify(beside.board)}`,
        );
        await shot(author, "whiteboard-text-pasted-dark");
        await author.keyboard.press("ControlOrMeta+z");
        check(
          `${tag}: one undo takes the pasted text away`,
          JSON.stringify(await settled(author, id, seen)) ===
            JSON.stringify(pasted),
        );

        await copyText("plain words");
        await openText(author, "n1");
        await author.keyboard.press("End");
        await author.keyboard.press("ControlOrMeta+v");
        await copyImage();
        await author.keyboard.press("ControlOrMeta+v");
        await author.keyboard.press("Escape");
        const typed = await settled(author, id, seen);
        check(
          `${tag}: in an open field, pasted text goes there and a pasted image adds none`,
          textOf(typed, "n1").includes("plain words") &&
            added(typed).length === 1 &&
            seen.uploads.length === 1,
          `"${textOf(typed, "n1")}", ${added(typed).length} new, ${seen.uploads.length} uploads`,
        );
      });
    });

    // Alex's folders: Chris reads one and may edit in the other, until M10.
    await wearTheme(author, origin, light);
    await wearTheme(admin, origin, light);
    const rootId = await personalRootId(admin);
    const self = await ownPrincipal(admin, rootId);
    const colleague = await folderPrincipal(admin, rootId, authorName);
    check(
      `Setup: ${owner} finds both people as grant principals`,
      Boolean(self?.objectId && colleague?.objectId),
    );
    /** Alex's folder with Chris as `role`, or (null) without him. */
    const access = (role) => ({
      accessMode: "restricted",
      owners: [self],
      grants: [
        { principal: self, role: "folder-owner" },
        ...(role ? [{ principal: colleague, role }] : []),
      ],
    });
    const regrant = async (what, folderId, role) => {
      const path = `/api/v1/folders/${folderId}/grants`;
      const grants = await api(admin, "GET", path);
      const changed = await api(
        admin,
        "PUT",
        path,
        { ...access(role), acknowledgeLockout: true },
        { "If-Match": grants.etag },
      );
      check(
        what,
        changed.status === 200,
        `${changed.status} ${changed.body?.code ?? ""}`,
      );
    };
    const folder = async (name, role) =>
      madeId(
        `${owner}'s folder "${name}", ${who} as ${role}`,
        await api(admin, "POST", "/api/v1/folders", {
          ...access(role),
          parentId: rootId,
          name: `${name} ${stamp}`,
        }),
      );

    /** On the open reading view of `id`, nothing adds an image: no command, no field, no drop. */
    const addsNothing = async (page, tag, id) => {
      const seen = watch(page, id);
      try {
        const box = await page.locator(CANVAS).first().boundingBox();
        const at = { x: box.x + box.width / 2, y: box.y + box.height * 0.8 };
        await page.mouse.click(at.x, at.y, { button: "right" });
        await dragFiles(page, CANVAS, [picture("no.png", 60, 40)], at, DROP);
        // Long enough for an upload to start, had the drop been taken.
        await page.waitForTimeout(1000);
        await verify(
          `${tag}: no editor, no "${WORDS.fromFile}", no file field, no upload tile`,
          async () => {
            for (const absent of [EDITOR, FROM_FILE, FILES, PANE, UPLOAD])
              await expect(page.locator(absent)).toHaveCount(0);
          },
        );
        check(
          `${tag}: a dropped file sends nothing`,
          seen.uploads.length === 0,
          seen.uploads.length,
        );
      } finally {
        seen.stop();
      }
    };

    await part("M9 reader", author, async () => {
      const read = await folder("WB images read", "reader");
      const id = await store(admin, read, "M9");
      const by = `${owner} (M9, keyboard)`;
      let image;
      await watched(admin, id, async (seen) => {
        await openEditor(admin, id);
        await camera(admin);
        await admin.locator(EDITOR).focus();
        await admin.keyboard.press("Shift+F10");
        await admin
          .locator(`${MENU} [data-menu-entry="board-image"]`)
          .press("ArrowRight");
        const entry = admin.locator(`[role="menu"] ${FROM_FILE}`);
        await expect(entry).toContainText(WORDS.fromFile);
        const chooser = admin.waitForEvent("filechooser", { timeout: 15000 });
        const [files] = await Promise.all([chooser, entry.press("Enter")]);
        await files.setFiles({
          name: "floor.png",
          mimeType: "image/png",
          buffer: noisePng(200, 120),
        });
        await expect
          .poll(() => seen.uploads.length, { timeout: 15000 })
          .toBe(1);
        await expect(admin.locator(UPLOAD)).toHaveCount(0, { timeout: 30000 });
        const [placed, ...others] = added(await settled(admin, id, seen));
        check(
          `${by}: "${WORDS.fromFile}" places one image`,
          others.length === 0 && placed?.type === "image",
          JSON.stringify(placed),
        );
        image = placed.id;
      });

      const reader = `${who} (M9, reader)`;
      await openBoard(author, id);
      await addsNothing(author, reader, id);
      const refused = await sendPicture(author, id);
      const refusedLink = await sendLink(author, id);
      const stored = await pictures(admin, id);
      check(
        `${reader}: the server refuses his upload and his link, and stores nothing`,
        [refused, refusedLink].every((code) => code === 403 || code === 404) &&
          stored.length === 1,
        `${refused} ${refusedLink}, ${stored.length} stored`,
      );

      const touch = `${who} (M9, phone ${phone.width}x${phone.height})`;
      // His own board: he may edit it, on a larger screen.
      const own = await store(author, folderId, "the phone");
      const context = await author
        .context()
        .browser()
        .newContext({
          viewport: phone,
          hasTouch: true,
          storageState: await author.context().storageState(),
        });
      try {
        const page = await context.newPage();
        page.on("pageerror", onError);
        await openBoard(page, own);
        await addsNothing(page, `${touch}, his own board`, own);
        await openBoard(page, id);
        await addsNothing(page, touch, id);
        await verify(`${touch}: the image is drawn`, () => drawn(page, image));
        await shot(page, "whiteboard-image-phone");
      } finally {
        await context.close();
      }
      await verify(`${reader}: the image is drawn`, () => drawn(author, image));
      await shot(author, "whiteboard-image-reader-light");

      const outsider = `${who} (M9, outsider)`;
      const { document } = await headOf(admin, id);
      const paths = {
        board: `/api/v1/documents/${id}`,
        pictures: `/api/v1/documents/${id}/media`,
        image: `/api/v1/assets/${stored[0].assetId}/content?revisionId=${document.headRevisionId}`,
      };
      const statuses = async (page) => {
        const found = [];
        for (const path of Object.values(paths))
          found.push((await api(page, "GET", path)).status);
        return found.join(" ");
      };
      const asReader = await statuses(author);
      // The list of a board's pictures is for its editors: without a publication it answers
      // anyone else 404 (docs/managed-platform-contract.md).
      check(
        `${reader}: the server gives him the board and the image, not the list of its pictures`,
        asReader === "200 404 200",
        asReader,
      );
      await regrant(
        `${outsider}: ${owner} takes ${who} off the folder (200)`,
        read,
        null,
      );
      const asOutsider = await statuses(author);
      check(
        `${outsider}: to him the board, its pictures and the image do not exist`,
        asOutsider === "404 404 404",
        asOutsider,
      );
      const turnedAway = await sendPicture(author, id);
      const turnedLink = await sendLink(author, id);
      const kept = await pictures(admin, id);
      check(
        `${outsider}: there is no place for his upload or his link and nothing is stored`,
        turnedAway === 404 && turnedLink === 404 && kept.length === 1,
        `${turnedAway} ${turnedLink}, ${kept.length} stored`,
      );
      await author.reload({ waitUntil: "domcontentloaded" });
      await verify(
        `${outsider}: the page says the board is not available and shows none of it`,
        async () => {
          await expect(
            author.locator('[data-slot="open-failure"]'),
          ).toHaveAttribute("data-open-failure", "missing", { timeout: 30000 });
          for (const absent of [CANVAS, EDITOR, FILES, UPLOAD])
            await expect(author.locator(absent)).toHaveCount(0);
        },
      );
    });

    await part("M10 access withdrawn", author, async () => {
      const tag = `${who} (M10)`;
      const shared = await folder("WB images edit", "contributor");
      const id = await store(admin, shared, "M10");
      const start = JSON.stringify(await storedObjects(admin, id));
      await watched(author, id, async (seen) => {
        await openEditor(author, id);
        const to = await spot(author, 0.6, 0.7);
        const held = await hold(author, id);
        try {
          await dragFiles(
            author,
            EDITOR,
            [picture("late.png", 240, 160)],
            to.screen,
            DROP,
          );
          await held.held();
          await regrant(
            `${tag}: ${owner} makes ${who} a reader while the upload is held (200)`,
            shared,
            "reader",
          );
          held.release();
          const upload = author.locator(UPLOAD);
          await failedTile(author, tag, upload, [WORDS.remove]);
          await shot(author, "whiteboard-image-refused-light");
          await upload.getByRole("button", { name: WORDS.remove }).click();
          await expect(upload).toHaveCount(0);
          // Longer than the autosave delay: a late insert would have been sent by now.
          await author.waitForTimeout(1200);
          const stored = await pictures(admin, id);
          check(
            `${tag}: no picture is stored, the board is as before, and nothing was saved`,
            stored.length === 0 &&
              JSON.stringify(await storedObjects(admin, id)) === start &&
              seen.sent.length === 0,
            `${stored.length} stored, ${seen.sent.length} saves`,
          );
        } finally {
          await held.stop();
        }
      });
    });

    for (const failure of failures) console.log(`FAILED PART ${failure}`);
    check(
      `${who}: every part of the image walk passed`,
      failures.length === 0,
      failures.join(" | "),
    );
    check(`${who}: no page error`, errors.length === 0, errors.join(" | "));
  } finally {
    author.off("pageerror", onError);
    admin.off("pageerror", onError);
    await restoreTheme(author, keptAuthor);
    await restoreTheme(admin, keptAdmin);
  }
}
