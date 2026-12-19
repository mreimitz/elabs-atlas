/**
 * DG-540 D10: typing and figure navigation in a document of six placed boards, with a request log.
 * It starts its own throwaway hosted Atlas (`pnpm dev:managed --ephemeral --port 0 --json`: no
 * `--db-port`, never port 6181), serves this checkout's production build in front of it (as
 * `whiteboard-timing.mjs --surface editor` does), signs Bea in and measures:
 *
 * - `typing`: the author types `--chars` characters, one at a time at a person's pace, into a
 *   paragraph between the second and third figure in the visual editor. A keystroke's time is
 *   the keydown's `timeStamp` to the second animation frame after the first change of the
 *   editor's DOM it causes (the convention of `whiteboard-timing.mjs`'s `type` feedback). The same
 *   is measured on the same document without its boards, the plain baseline.
 * - `requests`: every request of the page, by phase. The six figures each show their own board
 *   (each with its own placed diagram), so a request is told to belong to a figure by its board's
 *   or diagram's ID. A figure further than the near margin (600 px, `FIGURE_NEAR_MARGIN`) below
 *   its scroll area when the document opens must start no request until it is scrolled to; no
 *   figure may start a request while the author types (hidden previews stay out of the editing
 *   path). Scrolling to the far figures then must start their requests, so the log is seen to
 *   catch them.
 * - `lightbox`: in the reading view, each figure in turn is scrolled to and opened by a click
 *   on its picture, then closed with Escape. A figure of the body opens alone (only a gallery's
 *   figures step as one sequence), so stepping through the figures is opening each one. An
 *   open's time is the click's `timeStamp` to the frame in which the lightbox shows the board.
 *
 * Budget (DG-540 product call): typing with six boards p95 at most 50 ms and no keystroke over
 * 100 ms (RAIL's 100 ms response; the 50 ms leaves the frame budget for the rest of the page),
 * and p95 within one frame (16.7 ms) of the plain document's: a keystroke's time is counted in
 * frames, so a closer bound is below what it can tell apart. The first lightbox open shows its
 * board within 1000 ms (it loads the drawing code), every later one within 300 ms.
 *
 *   node scripts/tests/whiteboard-embed-timing.mjs [--chars 200] [--pace 100] [--out <dir>]
 *
 * Exit 0 when every check holds, 1 when one does not, 2 when the run could not be made. Run it
 * alone, at a load under 3: it times a browser.
 */
import { loadavg, cpus, platform, release, totalmem } from "node:os";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { apiOf, makeAssets } from "./helpers/whiteboard-timing-content.mjs";
import {
  buildFrontend,
  serveFrontend,
} from "./helpers/whiteboard-timing-surfaces.mjs";
import {
  launchBrowser,
  percentile,
  round,
  runFacts,
  signIn,
  startStudyServer,
} from "./helpers/whiteboard-study-host.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values } = parseArgs({
  options: {
    chars: { type: "string", default: "200" },
    pace: { type: "string", default: "100" },
    out: {
      type: "string",
      default: join(root, ".local/evidence/whiteboard-embed-timing"),
    },
  },
});
const CHARS = Number(values.chars);
const PACE = Number(values.pace);
const NEAR = 600;
const FRAME = 1000 / 60;
const BUDGET = {
  typingP95: 50,
  typingMax: 100,
  overPlainFrames: 1,
  firstOpen: 1000,
  open: 300,
};
// The six scopes of `doc-embeds`, in reading order (as the closing walk's).
const SCOPES = [
  "",
  "frame:f-ingest",
  "steps:st-3",
  "steps:st-1,st-3",
  "area:Hot path",
  "rect:-160,-40,440,200",
];
const EDIT =
  'header[data-asset-bar]:not([inert]) [data-slot="managed-document-edit"]';
const FIGURE = 'figure[data-slot="document-embed"][data-figure="whiteboard"]';
const DRAWN = '[data-slot="board-crop-picture"] svg';
const EDITOR_FIGURE = `[data-slot="markdown-visual"] ${FIGURE}`;
const TYPED_MARK = "Typed here:";
const SMALL = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
// The fixture's placement names no hosted document; each board places a diagram of its own.
const PLACED =
  "    asset: doc-7f3a91\n    part: event-model\n    resolution: approved\n";
const filler = (n) =>
  Array.from(
    { length: 3 },
    (_, k) =>
      `Paragraph ${n}.${k + 1} keeps the next figure apart. It talks about ingest, retries, ` +
      "storage and the latency budget so that it wraps over several lines in a desktop column " +
      "and takes the room a real section of prose takes between two figures of a review.",
  ).join("\n\n");
const sentence = "the ingest path writes through the api and retries twice ";
const typed = sentence
  .repeat(Math.ceil(CHARS / sentence.length))
  .slice(0, CHARS);

function documentText(boards) {
  const parts = ["# Six placed boards", "", filler(0), ""];
  boards.forEach((board, i) => {
    const scope = SCOPES[i] ? ` scope="${SCOPES[i]}"` : "";
    parts.push(
      `::whiteboard{ref="ws/${board.id}"${scope} caption="Figure ${i + 1}"}`,
      "",
    );
    parts.push(i === 1 ? TYPED_MARK : filler(i + 1), "");
  });
  return parts.join("\n");
}
const plainText = () =>
  [
    "# Six placed boards, plain",
    "",
    filler(0),
    "",
    ...SCOPES.flatMap((_, i) => [i === 1 ? TYPED_MARK : filler(i + 1), ""]),
  ].join("\n");

async function main() {
  const loadAtStart = round(loadavg()[0]);
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    console.log(
      `${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`,
    );
  };
  const releases = [];
  const requests = [];
  let phase = "setup";
  let shown = null;
  const result = { loadAtStart, facts: runFacts(), budget: BUDGET };
  try {
    const built = await buildFrontend();
    releases.push(built.remove);
    await mkdir(values.out, { recursive: true });
    const server = await startStudyServer({
      logFile: join(values.out, "server.log"),
    });
    releases.push(() => server.stop());
    const frontend = await serveFrontend(built.dir, server);
    releases.push(frontend.stop);
    const browser = await launchBrowser();
    releases.push(() => browser.close());
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const person = server.users.find((u) => u.key === "bea") ?? server.users[0];
    const home = await signIn(context, server.origin, person.displayName);
    const api = apiOf(home);

    // Six boards of the shared small fixture (its frame, steps and area are what the six scopes
    // name), each placing a live diagram of its own, so that every request a figure starts names
    // its board or its diagram.
    const folderId = (await api("GET", "/api/v1/personal")).body.root.id;
    const makeDoc = async (title, yaml, kind = "doc") =>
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
    const boards = [];
    for (let i = 0; i < SCOPES.length; i++) {
      const [diagram] = await makeAssets(api, [
        { name: "asset-diagram-2", kind: "diagram", number: 2 },
      ]);
      const placed = SMALL.replace(
        PLACED,
        `    asset: ${diagram.id}\n    resolution: live\n`,
      );
      if (placed === SMALL) throw new Error("wb-small: p-schema has changed");
      const id = await makeDoc(
        `Embed timing board ${i + 1}`,
        placed,
        "whiteboard",
      );
      boards.push({ id, ids: [id, diagram.id] });
    }
    const docId = await makeDoc("Six placed boards", documentText(boards));
    const plainId = await makeDoc("Six placed boards, plain", plainText());
    await home.close();

    const page = (shown = await context.newPage());
    const started = Date.now();
    const figureOf = (url) =>
      boards.findIndex((b) => b.ids.some((id) => url.includes(id)));
    page.on("request", (request) => {
      const url = request.url();
      if (!url.includes("/api/")) return;
      requests.push({
        phase,
        at: Date.now() - started,
        method: request.method(),
        url: url.replace(frontend.origin, ""),
        figure: figureOf(url),
      });
    });
    const prose = page.locator('[data-slot="markdown-visual"] .ProseMirror');
    const openVisual = async (id) => {
      await page.goto(`${frontend.origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await page.locator(EDIT).click({ timeout: 120000 });
      const choice = page
        .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
        .first();
      await choice.waitFor({ timeout: 60000 });
      if ((await choice.getAttribute("aria-checked")) !== "true")
        await choice.click();
      await prose.waitFor({ timeout: 60000 });
    };
    /**
     * Every whiteboard figure of the page: its board (index in `boards`), whether it is the visual
     * editor's (the reading page stays mounted behind the editor), how far it stands below its
     * scroll area's bottom edge in px (negative: in view), whether it is shown and drawn.
     */
    const survey = () =>
      page.evaluate(
        ({ FIGURE, DRAWN, ids }) => {
          const scroller = (el) => {
            for (let p = el.parentElement; p; p = p.parentElement) {
              const s = getComputedStyle(p).overflowY;
              if (
                (s === "auto" || s === "scroll") &&
                p.scrollHeight > p.clientHeight
              )
                return p;
            }
            return null;
          };
          return [...document.querySelectorAll(FIGURE)].map((f) => {
            const area = scroller(f);
            const bottom = area
              ? area.getBoundingClientRect().bottom
              : window.innerHeight;
            return {
              board: ids.indexOf(f.getAttribute("data-embed-document")),
              editor: f.closest('[data-slot="markdown-visual"]') !== null,
              below: Math.round(f.getBoundingClientRect().top - bottom),
              shown: f.checkVisibility(),
              drawn: f.querySelector(DRAWN) !== null,
            };
          });
        },
        { FIGURE, DRAWN, ids: boards.map((b) => b.id) },
      );
    const surveys = (result.surveys = {});
    const focus = (result.focus = {});
    const enter = async (name) => {
      phase = name;
      await page.waitForTimeout(1500);
      surveys[name] = await survey();
      focus[name] = await page.evaluate(() => {
        const at = document.activeElement;
        return at?.closest(".ProseMirror")
          ? "editor"
          : `${at?.tagName ?? "none"}${at?.dataset?.slot ? `[${at.dataset.slot}]` : ""}`;
      });
    };
    const boardsRead = (name) => [
      ...new Set(
        requests
          .filter((r) => r.phase === name && r.figure >= 0)
          .map((r) => r.figure),
      ),
    ];
    /** Boards read in phase `name` while every figure of theirs stood beyond the near margin. */
    const readWhileFar = (name) =>
      boardsRead(name).filter((b) =>
        surveys[name]
          .filter((f) => f.board === b && f.shown)
          .every((f) => f.below > NEAR + 50),
      );
    const list = (boards) => boards.map((b) => b + 1).join(", ") || "none";

    // 1. The document opens in the visual editor; the figures near the view draw, the far ones wait.
    phase = "open";
    await openVisual(docId);
    const inEditor = page.locator(EDITOR_FIGURE);
    await inEditor
      .nth(SCOPES.length - 1)
      .waitFor({ state: "attached", timeout: 60000 });
    await inEditor.first().locator(DRAWN).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(3000);
    surveys.open = await survey();
    const editorAtOpen = surveys.open.filter((f) => f.editor);
    const far = editorAtOpen
      .filter((f) => f.below > NEAR + 50)
      .map((f) => f.board);
    const near = editorAtOpen
      .filter((f) => f.below < NEAR - 50)
      .map((f) => f.board);
    check(
      "the document holds figures beyond the near margin",
      far.length > 0 && editorAtOpen.length === SCOPES.length,
      `editor figures px below the view: ${editorAtOpen.map((f) => f.below).join(", ")}`,
    );
    check(
      "figures beyond the near margin start no request while out of view",
      readWhileFar("open").length === 0,
      `far boards ${list(far)}; read while far: ${list(readWhileFar("open"))}`,
    );
    check(
      "the figures near the view read their boards and draw",
      near.every(
        (b) =>
          boardsRead("open").includes(b) &&
          editorAtOpen.find((f) => f.board === b).drawn,
      ),
      `near boards ${list(near)}, read ${list(boardsRead("open"))}`,
    );

    // 2. Typing between the second and third figure, then the plain baseline. `enter` marks the
    // steps before the first key (the scroll to the paragraph, the click into it) as their own
    // phases, so a read they start is told apart from one typing starts.
    const measureTyping = async (mark) => {
      const paragraph = prose.locator("p", { hasText: TYPED_MARK });
      await paragraph.scrollIntoViewIfNeeded();
      await mark("focus-scroll");
      await paragraph.click();
      await mark("focus-click");
      await page.keyboard.press("End");
      await mark("focus-end");
      await page.evaluate(() => {
        const editor = document.querySelector(
          '[data-slot="markdown-visual"] .ProseMirror',
        );
        const state = (window.__typing = {
          samples: [],
          start: null,
          long: [],
        });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) state.long.push(e.duration);
        }).observe({ type: "longtask" });
        document.addEventListener(
          "keydown",
          (e) => {
            if (e.key.length === 1) state.start = e.timeStamp;
          },
          true,
        );
        new MutationObserver(() => {
          const start = state.start;
          if (start === null) return;
          state.start = null;
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              state.samples.push(performance.now() - start),
            ),
          );
        }).observe(editor, {
          subtree: true,
          childList: true,
          characterData: true,
        });
      });
      await mark("typing");
      for (const [k, ch] of [...typed].entries()) {
        await page.keyboard.press(ch === " " ? "Space" : ch);
        await page.waitForFunction(
          (n) => window.__typing.samples.length >= n,
          k + 1,
          { timeout: 5000 },
        );
        await page.waitForTimeout(PACE);
      }
      const { samples, long } = await page.evaluate(() => window.__typing);
      const text = await paragraph.textContent();
      return {
        samples: samples.map(round),
        p50: round(percentile(samples, 0.5)),
        p95: round(percentile(samples, 0.95)),
        max: round(Math.max(...samples)),
        longTasks: long.map(round),
        arrived: (text ?? "").includes(typed.trim()),
      };
    };
    const withBoards = await measureTyping(enter);
    await enter("typing-done");
    phase = "after-typing";
    check(
      "scrolling to and clicking into the paragraph reads no board beyond the near margin",
      readWhileFar("focus-scroll").length === 0 &&
        readWhileFar("focus-click").length === 0 &&
        readWhileFar("focus-end").length === 0,
      `read on scroll: ${list(boardsRead("focus-scroll"))}, on click: ${list(boardsRead("focus-click"))}, on End: ${list(boardsRead("focus-end"))}; ` +
        `beyond the margin: ${list([...readWhileFar("focus-scroll"), ...readWhileFar("focus-click"), ...readWhileFar("focus-end")])}`,
    );
    check(
      `${CHARS} typed characters arrive in the paragraph between figures`,
      withBoards.arrived && withBoards.samples.length === CHARS,
      `${withBoards.samples.length} samples`,
    );
    check(
      "no figure starts a request while the author types",
      boardsRead("typing").length === 0,
      `boards read: ${list(boardsRead("typing"))}; ${requests.filter((r) => r.phase === "typing").length} requests in all`,
    );
    check(
      `typing with six boards: p95 at most ${BUDGET.typingP95} ms`,
      withBoards.p95 <= BUDGET.typingP95,
      `p50 ${withBoards.p50}, p95 ${withBoards.p95}, max ${withBoards.max} ms`,
    );
    check(
      `typing with six boards: no keystroke over ${BUDGET.typingMax} ms`,
      withBoards.max <= BUDGET.typingMax,
      `max ${withBoards.max} ms; long tasks ${withBoards.longTasks.length}`,
    );

    // 3. Scrolling to the far figures starts their reads: the log sees them.
    phase = "scroll";
    for (const b of far) {
      const figure = page.locator(
        `[data-slot="markdown-visual"] ${FIGURE}[data-embed-document="${boards[b].id}"]`,
      );
      await figure.scrollIntoViewIfNeeded();
      await figure.locator(DRAWN).first().waitFor({ timeout: 60000 });
    }
    const readBeforeScroll = [
      "open",
      "focus-scroll",
      "focus-click",
      "focus-end",
      "typing",
    ].flatMap(boardsRead);
    const farRead = far.filter(
      (b) => readBeforeScroll.includes(b) || boardsRead("scroll").includes(b),
    );
    check(
      "every far figure reads its board and draws once scrolled to",
      farRead.length === far.length,
      `read ${list(farRead)} of ${list(far)}`,
    );

    phase = "plain";
    await openVisual(plainId);
    const plainTyping = await measureTyping(async () => {});
    check(
      `typing with six boards: p95 within ${BUDGET.overPlainFrames} frame of the plain document's`,
      withBoards.p95 - plainTyping.p95 <= BUDGET.overPlainFrames * FRAME,
      `boards ${withBoards.p95}, plain ${plainTyping.p95} ms`,
    );
    result.typing = {
      withBoards,
      plain: plainTyping,
      chars: CHARS,
      paceMs: PACE,
    };

    // 4. Figure navigation, in the reading view: each figure in turn, scrolled to and opened in
    // the lightbox by a click on its picture, then closed with Escape. A figure of the body opens
    // alone (only a gallery's figures open as one sequence, `figure-lightbox-dialog.tsx`), so
    // stepping through the figures is opening each one. An open's time is the click's
    // `timeStamp` to the frame in which the lightbox shows the board's drawing.
    phase = "lightbox";
    await page.goto(`${frontend.origin}/#m/doc/${docId}`, {
      waitUntil: "domcontentloaded",
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const lightbox = page.locator(
      '[role="dialog"][data-slot="figure-lightbox"]',
    );
    const opens = [];
    for (const [b, board] of boards.entries()) {
      const picture = page
        .locator(`${FIGURE}[data-embed-document="${board.id}"]`)
        .first()
        .locator('[data-slot="board-crop-picture"]')
        .first();
      await picture.scrollIntoViewIfNeeded({ timeout: 60000 });
      await picture.locator("svg:visible").first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(500);
      await page.evaluate((DRAWN) => {
        window.__open = new Promise((done, fail) => {
          document.addEventListener(
            "click",
            (event) => {
              const start = event.timeStamp;
              const tick = () => {
                const dialog = document.querySelector(
                  '[role="dialog"][data-slot="figure-lightbox"]',
                );
                const drawn =
                  dialog &&
                  [...dialog.querySelectorAll(DRAWN)].some(
                    (svg) =>
                      svg.checkVisibility() &&
                      svg.getBoundingClientRect().width > 0,
                  );
                if (drawn) return done(performance.now() - start);
                if (performance.now() - start > 20000)
                  return fail(new Error("the lightbox drew no board"));
                requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
            },
            { capture: true, once: true },
          );
        });
      }, DRAWN);
      await picture.click();
      const ms = round(await page.evaluate(() => window.__open));
      const title = (await lightbox.textContent()) ?? "";
      opens.push({
        figure: b + 1,
        ms,
        // Its words name its own figure: the caption, or the board's title.
        own:
          title.includes(`Figure ${b + 1}`) ||
          title.includes(`Embed timing board ${b + 1}`),
      });
      await page.keyboard.press("Escape");
      await lightbox.waitFor({ state: "detached", timeout: 10000 });
    }
    result.lightbox = opens;
    const [first, ...later] = opens;
    check(
      "each figure opens its own board in the lightbox",
      opens.length === SCOPES.length && opens.every((o) => o.own),
      opens.map((o) => `${o.figure}: ${o.own ? "own" : "other"}`).join(", "),
    );
    check(
      `lightbox: the first open shows its board within ${BUDGET.firstOpen} ms`,
      first.ms <= BUDGET.firstOpen,
      `${first.ms} ms`,
    );
    check(
      `lightbox: every later open shows its board within ${BUDGET.open} ms`,
      later.every((o) => o.ms <= BUDGET.open),
      later.map((o) => `${o.figure}: ${o.ms}`).join(", "),
    );
    phase = "done";
  } catch (error) {
    console.error(`run stopped in phase ${phase}: ${error.stack ?? error}`);
    await shown
      ?.screenshot({ path: join(values.out, `stopped-${phase}.png`) })
      .catch(() => {});
    result.error = String(error?.message ?? error);
  } finally {
    for (const release of releases.reverse()) await release().catch(() => {});
  }
  result.loadAtEnd = round(loadavg()[0]);
  result.machine = {
    platform: platform(),
    release: release(),
    cpus: cpus().length,
    memoryGb: round(totalmem() / 2 ** 30),
  };
  result.checks = checks;
  await mkdir(values.out, { recursive: true });
  await writeFile(
    join(values.out, "result.json"),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  await writeFile(
    join(values.out, "requests.json"),
    `${JSON.stringify(requests, null, 2)}\n`,
  );
  console.log(
    `load ${loadAtStart} -> ${result.loadAtEnd}; evidence in ${values.out}`,
  );
  process.exit(result.error ? 2 : checks.every((c) => c.ok) ? 0 : 1);
}

await main();
