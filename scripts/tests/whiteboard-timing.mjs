/**
 * DG-532 timing harness for the whiteboard editor study (acceptance S2, S3, S5, S9). It starts its
 * own throwaway hosted Atlas (`pnpm dev:managed --ephemeral --port 0 --json`: no `--db-port`, never
 * port 6181), signs in, opens the study (`?wb-study=<fixture>` on a hosted document), and measures:
 *
 * - `open`: a cold open (a new browser context with only the sign-in carried over, so an empty
 *   HTTP cache) to the study's `wb-study:select-ready` mark, in two series: `route` (the app is
 *   loaded; the hash route to the document is set; the route-start mark to select-ready) and `cold`
 *   (navigation start to select-ready, which includes the dev server's unbundled app boot).
 * - `gesture`: the frame interval during pan, zoom, drag, marquee and resize. `requestAnimationFrame`
 *   gaps (the method of `craftProofWalk` step A19 in managed-e2e-browser.mjs) over the window from
 *   the first to the last pointer (or wheel) event of the scripted gesture, plus long tasks in it.
 *   One pointer event is sent per animation frame, as a 60 Hz input does.
 * - `feedback`: input to first visible feedback per discrete action (select, key move, drag begin,
 *   create, type: one character into a sticky being edited): the input event's `timeStamp` to the
 *   second animation frame after the first DOM mutation it causes, or after its `input` event for
 *   typing, whose text changes no DOM node (the convention of story-present-timing.mjs). That is
 *   when the frame's callback runs; the picture can reach the screen up to a frame later.
 *
 * `--surface editor` (DG-534 E15) measures the hosted whiteboard editor instead of the study: each
 * fixture is stored as a hosted whiteboard, opened and switched to Edit, at 100% zoom. Every gesture
 * there must also show its effect (the object moved, the marquee is drawn, the box grew), so a
 * gesture that did nothing is never a pass. The frontend is this checkout's production build, made
 * at the start and served with the hosted server's file code; the API is the throwaway server's.
 * `open` is cold alone, in a new browser context each time, with two checks: navigation start until
 * the board is drawn for reading (its web fonts may still be loading), and until a click has
 * selected an object in its editor (the test tool's own calls are in that time, so it is an upper
 * bound). A feedback action there must show its effect too, or its sample is dropped; one with no
 * feedback in 10 s counts as 10 s. `--hold-previews` is the study's alone.
 *
 * The editor's boards hold real content (DG-537). A placement loads its source, so one that names
 * no document is an empty box, and empty boxes are fast. Before a board is stored, the harness makes
 * one asset per asset the fixture names, as the signed-in person and by the app's own routes:
 * diagrams, charts (every fourth diagram), documents, saved images, and stories, the first placed as
 * a single scene. A story needs a published design, so the test administrator first adds the starter
 * content. The placements show them live; objects, boxes and order stay the fixture's. A board
 * may name only pictures of its own, so a board with image objects (`stress-v2`) is made empty, its
 * pictures are filed with it, and then it is saved with them, for the study's stored boards too.
 *
 * The run stops, with the number of previews expected and drawn, when one is not drawn 60 s after
 * the view is at 100%: before anything of a board is measured, before its gestures and before its
 * feedback. Expected are the placements and images within one screen of what 100% shows, worked
 * out from the stored board: those are the ones the editor loads there, and the view every gesture
 * starts from. Drawn is a tile that is `ready`, is not a small one and has its picture (a document
 * its text, a story its scene) on the page; restricted, missing, failed and loading tiles are not.
 * The counts are in the JSON under `results.previews`, also when the run stops. `drawnAfterMs` there
 * is the time from 100% until all were drawn: information, not a check. The cold opens wait for no
 * preview; they show the whole board, where the tiles of a large board are too small to have one.
 *
 * `hover` is the editor's alone: the mouse moves over tiles and empty space with no button pressed.
 * A run counts only when "Open asset" appeared over a tile (on a board without placements, when an
 * object was outlined) and went away again over empty space. The scenes are drawn without a render
 * service, so a story's tile shows the scene's own words.
 *
 * `ink` (DG-535 I12) is the editor's alone too: the mouse draws one stroke with the pen over the
 * board. A run counts only when the line was drawn under way and the board then held one stroke
 * more. As a feedback action it is the first move with the pen down, until the line shows.
 *
 *   node scripts/tests/whiteboard-timing.mjs [options]
 *     --surface study|editor                           what is measured (default study)
 *     --fixture wb-small,representative-v2,stress-v2   boards (default representative-v2)
 *     --theme light,dark                               themes (default light)
 *     --zoom 0.25,1,4                                  gesture zoom levels (default 1)
 *     --gestures pan,zoom,drag,marquee,resize,hover,ink    (default all; the study has no hover
 *                            and no ink)
 *     --actions select,key-move,drag-begin,create,type,ink  feedback actions (default all; the
 *                            study has no ink)
 *     --require-snap-guide  editor drag follows a ruler guide and fails without visible snap frames
 *     --reps 5               gesture runs per fixture, theme, zoom and gesture (default 5)
 *     --gesture-ms 3600      length of one gesture (200 frames at 60 Hz need 3333 ms)
 *     --opens 40             cold opens per fixture and theme (default 40)
 *     --feedback-samples 50  samples per discrete action (default 50)
 *     --rtt 50               emulated round trip in ms, 0 for none (default 50; browser network conditions)
 *     --rtt-scope all|api    all requests (default) or only /api/ requests (a routed delay)
 *     --delay GET:/api/v1/documents:1500   routed delay (repeatable); the planted open regression
 *     --plant busy100|snap-offset          add `&wb-plant=` to the study URL (planted regression);
 *                            on the editor busy100: 100 ms of work per pointer or key event; or
 *                            lost-asset: the asset placed nearest the middle is moved to the trash
 *                            before the board is opened, so the run must stop; or (DG-544 G3)
 *                            frame-delay: 30 ms of work in every animation frame once the editor
 *                            is open, so every frame interval is at least 30 ms; or first-paint:
 *                            the board's own reads (GET /api/v1/documents/<board>…) are held
 *                            2000 ms, so the board cannot be drawn within the 2 s open target
 *     --hold-previews 20     S3: hold the preview reads of the board's first 20 placements
 *                            unresolved (a routed hold) for the page's life (default 0; the
 *                            feedback run stops if fewer tiles than that are loading)
 *     --only open,gesture,feedback         what to measure (default all three)
 *     --open-mode route,cold   `route`: app loaded, hash route to the document to select-ready;
 *                              `cold`: navigation start to select-ready (default both; the
 *                              editor has `cold` alone)
 *     --load-limit 12        discard the run (exit 4) when the one-minute load average goes over
 *                            this from the first measurement to the last (sampled every 5 s; the
 *                            build and server start before that do not count); the start, end and
 *                            peak are in the JSON under meta.device.measuredLoad either way
 *     --label name           output name: <out>/harness-<name>.json (default: clean or the plant)
 *     --out dir              default .local/evidence/DG-532
 *     --trace                record one Chrome trace per fixture, theme and zoom of the gestures
 *     ATLAS_E2E_CPU_SLOWDOWN=4  (environment) CPU slowdown rate
 *
 * Targets (item DG-532, proposed defaults; override only to record a different threshold):
 *   --target-open 2000, --target-frame 20 (stress: 33), --target-feedback 50 (ms, p95).
 * A p95 is nearest-rank over the pooled samples; the worst single run is reported beside it.
 * Minimums (item): 5 runs with at least 200 frames each per gesture, 40 opens, 50 feedback samples.
 * A check is `pass`, `fail` or `not-enough-samples`: below the minimum it is never a pass, and a
 * value over the target is a fail whatever the sample count (a failure cannot hide behind it).
 *
 * Output: `harness-<label>.json` (meta: device, browser, viewport, refresh rate, commit, round trip;
 * every sample; the checks) and a summary on stdout. Exit 0 when every check passes, 1 when any
 * fails, 3 when none fails but one lacks samples, 4 when `--load-limit` discards it (whatever its
 * checks). A run stopped for its previews exits 1; its JSON has the reason under `stopped`.
 */
import { cpus, loadavg, platform, release, totalmem, arch } from "node:os";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  fixtureBoard,
  heldAssets,
  isHeldPreviewRead,
  parseHoldPreviews,
  withUuidAssets,
} from "./helpers/whiteboard-hold-previews.mjs";
import {
  actionsFor,
  addStarterContent,
  apiOf,
  expectedPreviews,
  gesturesFor,
  hoverMissed,
  hoverPath,
  judgePreviews,
  makeAssets,
  middlePlacement,
  placeAssets,
  planAssets,
  previewStop,
  storeBoard,
  trashDocument,
} from "./helpers/whiteboard-timing-content.mjs";
import { loadWatch } from "./helpers/whiteboard-timing-load.mjs";
import {
  actualSize,
  buildFrontend,
  coldOpen,
  openEditor,
  plantBusy,
  plantFrameDelay,
  readTiles,
  serveFrontend,
  SURFACES,
  undoTo,
} from "./helpers/whiteboard-timing-surfaces.mjs";
import {
  CANVAS_NAME,
  frames,
  launchBrowser,
  percentile,
  round,
  verdict,
  firstDocumentId,
  nodeCentre,
  openContext,
  runFacts,
  setZoom,
  signIn,
  startStudyServer,
  studyUrl,
  throttle,
  viewport,
  waitSelectReady,
  wheelZoom,
} from "./helpers/whiteboard-study-host.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

const { values } = parseArgs({
  options: {
    surface: { type: "string", default: "study" },
    fixture: { type: "string", default: "representative-v2" },
    theme: { type: "string", default: "light" },
    zoom: { type: "string", default: "1" },
    gestures: { type: "string" },
    actions: { type: "string" },
    "require-snap-guide": { type: "boolean" },
    reps: { type: "string", default: "5" },
    "gesture-ms": { type: "string", default: "3600" },
    opens: { type: "string", default: "40" },
    "feedback-samples": { type: "string", default: "50" },
    rtt: { type: "string", default: "50" },
    "rtt-scope": { type: "string", default: "all" },
    delay: { type: "string", multiple: true, default: [] },
    plant: { type: "string" },
    "hold-previews": { type: "string", default: "0" },
    only: { type: "string" },
    label: { type: "string" },
    out: { type: "string" },
    trace: { type: "boolean", default: false },
    "open-mode": { type: "string" },
    "target-open": { type: "string", default: "2000" },
    "target-frame": { type: "string" },
    "target-feedback": { type: "string", default: "50" },
    "load-limit": { type: "string" },
  },
});
const list = (text) => text.split(",").filter(Boolean);
const SURFACE = SURFACES[values.surface];
if (!SURFACE) throw new Error(`--surface ${values.surface}: study or editor`);
const editor = values.surface === "editor";
values.only ??= "open,gesture,feedback";
values["open-mode"] ??= editor ? "cold" : "route,cold";
values.out ??= join(root, `.local/evidence/${editor ? "DG-534" : "DG-532"}`);
const config = {
  surface: values.surface,
  fixtures: list(values.fixture),
  themes: list(values.theme),
  zooms: list(values.zoom).map(Number),
  gestures: gesturesFor(values.surface, values.gestures),
  actions: actionsFor(values.surface, values.actions),
  ...(values["require-snap-guide"] && { requireSnapGuide: true }),
  reps: Number(values.reps),
  gestureMs: Number(values["gesture-ms"]),
  opens: Number(values.opens),
  feedbackSamples: Number(values["feedback-samples"]),
  rtt: Number(values.rtt),
  rttScope: values["rtt-scope"],
  delays: values.delay.map((text) => {
    const [method, path, ms] = text.split(/:(?=\/)|:(?=\d+$)/);
    return { method, path, ms: Number(ms) };
  }),
  plant: values.plant ?? null,
  holdPreviews: parseHoldPreviews(values["hold-previews"]),
  only: list(values.only),
  openModes: list(values["open-mode"]),
  cpuSlowdown: Number(process.env.ATLAS_E2E_CPU_SLOWDOWN) || 1,
  trace: values.trace,
  loadLimit:
    values["load-limit"] === undefined ? null : Number(values["load-limit"]),
};
const EDITOR_PLANTS = ["busy100", "lost-asset", "frame-delay", "first-paint"];
if (config.loadLimit !== null && !(config.loadLimit > 0))
  throw new Error(`--load-limit ${values["load-limit"]}: a positive number`);
/** The load over the measured part (`--load-limit`); started at the first measurement. */
const measuredLoad = loadWatch({ limit: config.loadLimit });
if (editor) {
  if (config.holdPreviews)
    throw new Error("--hold-previews is for --surface study");
  if (config.openModes.some((mode) => mode !== "cold"))
    throw new Error("--surface editor opens cold only");
  if (config.zooms.some((zoom) => zoom !== 1))
    throw new Error("--surface editor measures at --zoom 1 only");
  if (config.plant && !EDITOR_PLANTS.includes(config.plant))
    throw new Error(`--surface editor plants ${EDITOR_PLANTS.join(", ")} only`);
}
if (
  config.requireSnapGuide &&
  (!editor ||
    !config.only.includes("gesture") ||
    !config.gestures.includes("drag"))
)
  throw new Error("--require-snap-guide needs an editor drag gesture");
const MIN = { runs: 5, frames: 200, opens: 40, feedback: 50 };
/** How long the `first-paint` plant holds the board's reads: the representative open target. */
const FIRST_PAINT_DELAY_MS = 2000;
const targetFrame = (fixture) =>
  Number(values["target-frame"] ?? (fixture === "stress-v2" ? 33 : 20));
const TARGET = {
  open: Number(values["target-open"]),
  feedback: Number(values["target-feedback"]),
};
const label = values.label ?? config.plant ?? "clean";
await mkdir(values.out, { recursive: true });

const checks = [];
const addCheck = (check) => {
  checks.push(check);
  console.log(
    `${check.status.toUpperCase().padEnd(18)} ${check.name}: p95 ${check.p95}${check.unit} (target ${check.target}${check.unit}), n=${check.n}${check.worstRun === undefined ? "" : `, worst run ${check.worstRun}${check.unit}`}${check.note ? ` [${check.note}]` : ""}`,
  );
};

/** A run is `loaded` when the 1-minute load average is over this at the start or the end. */
export const LOADED_ABOVE = 4;

/** How long the previews near the screen may take to be drawn, in ms. */
const PREVIEW_LIMIT = 60000;

/** The run ends here: its board does not show what it should. */
class PreviewsMissing extends Error {}

async function main() {
  // Before the build: the one-minute average would still carry the build's own load after it.
  const loadAtStart = round(loadavg()[0]);
  const results = { opens: [], gestures: [], feedback: [] };
  if (editor) results.previews = [];
  let meta;
  // What is to be released, pushed as it is acquired: a start that fails halfway leaves nothing.
  const releases = [];
  try {
    const built = editor ? await buildFrontend() : null;
    if (built) releases.push(built.remove);
    const server = await startStudyServer({
      logFile: join(values.out, `harness-${label}-server.log`),
    });
    releases.push(async () => {
      const stopped = await server.stop();
      if (stopped?.code && stopped.code !== 0 && stopped.code !== 130)
        console.error(`server stop: ${JSON.stringify(stopped)}`);
    });
    const frontend = built ? await serveFrontend(built.dir, server) : null;
    if (frontend) releases.push(frontend.stop);
    const appOrigin = frontend?.origin ?? server.origin;
    const browser = await launchBrowser();
    releases.push(() => browser.close());
    const setup = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const person = server.users.find((u) => u.key === "bea") ?? server.users[0];
    const home = await signIn(setup, server.origin, person.displayName);
    const docId = await firstDocumentId(home);
    const storageState = await setup.storageState();
    // The editor's boards show real assets. S3 (`--hold-previews`): each fixture as a hosted
    // whiteboard whose assets are UUIDs, so its preview reads are sent and can be held (see the
    // helper's note).
    const hosted = new Map();
    const api = apiOf(home);
    const plans = new Map(
      editor
        ? config.fixtures.map((f) => [f, planAssets(fixtureBoard(f))])
        : [],
    );
    if ([...plans.values()].flat().some((asset) => asset.kind === "story")) {
      const office = await browser.newContext();
      const alex = server.users.find((u) => u.key === "alex");
      await addStarterContent(
        apiOf(await signIn(office, server.origin, alex.displayName)),
      );
      await office.close();
    }
    for (const fixture of editor || config.holdPreviews
      ? config.fixtures
      : []) {
      const plain = fixtureBoard(fixture);
      const assets = editor ? await makeAssets(api, plans.get(fixture)) : [];
      const { id, board } = await storeBoard(
        api,
        `${fixture} ${editor ? "timing" : "held previews"}`,
        editor ? placeAssets(plain, assets) : withUuidAssets(plain),
      );
      const kindOf = new Map(assets.map((asset) => [asset.id, asset.kind]));
      const kinds = new Map(
        board.objects
          .filter((o) => o.type === "placement")
          .map((o) => [o.id, kindOf.get(o.asset)]),
      );
      hosted.set(fixture, { id, board, kinds });
      if (config.plant === "lost-asset") {
        const lost = middlePlacement(board);
        await trashDocument(api, lost.asset);
        console.log(
          `planted: the ${kinds.get(lost.id)} of ${lost.id} is in the trash`,
        );
      }
    }
    await setup.close();

    const urlFor = (fixture) => {
      const url = new URL(
        studyUrl(server.origin, docId, {
          board: fixture,
          plant: config.plant ?? undefined,
        }),
      );
      if (hosted.has(fixture))
        url.searchParams.set("wb-board", hosted.get(fixture).id);
      return url.href;
    };

    /**
     * Routed delays (`--delay`), the `api` scope of the emulated round trip, and the held preview
     * reads (`--hold-previews`; never answered, so `held` counts the reads still unresolved).
     */
    async function routes(page, fixture) {
      const wanted = [...config.delays];
      // The `first-paint` plant (DG-544 G3): the board's own reads are held, so it is drawn late.
      if (editor && config.plant === "first-paint" && fixture)
        wanted.push({
          method: "GET",
          path: `/api/v1/documents/${hosted.get(fixture).id}`,
          ms: FIRST_PAINT_DELAY_MS,
        });
      if (config.rtt > 0 && config.rttScope === "api")
        wanted.push({ method: "*", path: "/api/", ms: config.rtt });
      const hold = config.holdPreviews
        ? heldAssets(hosted.get(fixture).board, config.holdPreviews)
        : null;
      const held = { count: 0, seen: [] };
      if (wanted.length === 0 && !hold) return held;
      await page.route("**/api/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (hold && held.seen.length < 40)
          held.seen.push(`${request.method()} ${path}`);
        if (hold && isHeldPreviewRead(request.method(), path, hold)) {
          held.count += 1;
          return; // Held: no answer while the page lives.
        }
        let wait = 0;
        for (const d of wanted)
          if (
            (d.method === "*" || d.method === request.method()) &&
            path.startsWith(d.path)
          )
            wait += d.ms;
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        await route.continue();
      });
      return held;
    }

    async function openPage(fixture, theme, { cold = false } = {}) {
      const context = await openContext(browser, storageState, { theme });
      const page = await context.newPage();
      await throttle(page, {
        cpuSlowdown: config.cpuSlowdown,
        roundTripMs: config.rttScope === "all" ? config.rtt : 0,
      });
      const held = await routes(page, fixture);
      if (editor) {
        await openEditor(page, appOrigin, hosted.get(fixture).id);
        if (config.plant === "busy100") await plantBusy(page);
        if (config.plant === "frame-delay") await plantFrameDelay(page);
        await frames(page, 5);
        return { context, page, marks: {}, held };
      }
      await page.goto(urlFor(fixture), { waitUntil: "commit" });
      const marks = await waitSelectReady(page);
      if (!cold) await frames(page, 5);
      return { context, page, marks, held };
    }

    const facts = async (page) => {
      // Idle refresh: the median animation-frame gap over half a second.
      const refresh = await page.evaluate(
        () =>
          new Promise((done) => {
            const times = [];
            const tick = (t) => {
              times.push(t);
              if (times.length < 40) requestAnimationFrame(tick);
              else {
                const gaps = times
                  .slice(1)
                  .map((x, i) => x - times[i])
                  .sort((a, b) => a - b);
                done(gaps[Math.floor(gaps.length / 2)]);
              }
            };
            requestAnimationFrame(tick);
          }),
      );
      return {
        idleFrameMs: round(refresh),
        refreshHz: Math.round(1000 / refresh),
        scheme: await page.evaluate(
          () => document.documentElement.dataset.colorScheme,
        ),
        userAgent: await page.evaluate(() => navigator.userAgent),
      };
    };

    /** Measured round trip of a tiny same-origin request, with the throttle in place. */
    const measureRoundTrip = (page) =>
      page.evaluate(async () => {
        const times = [];
        for (let i = 0; i < 8; i++) {
          const t = performance.now();
          await fetch(`/api/v1/me/published?limit=1&r=${i}`, {
            cache: "no-store",
          });
          times.push(performance.now() - t);
        }
        times.sort((a, b) => a - b);
        return times[Math.floor(times.length / 2)];
      });

    /**
     * Stops the run unless every preview near the screen is drawn in this view (100%) within
     * `PREVIEW_LIMIT`. The counts go into the results either way.
     */
    async function requirePreviews(page, fixture, theme, before) {
      const { board, kinds } = hosted.get(fixture);
      const start = Date.now();
      let found;
      for (;;) {
        const { view, tiles } = await readTiles(page);
        found = judgePreviews(expectedPreviews(board, view), tiles, kinds);
        if (found.missing.length === 0 || Date.now() - start > PREVIEW_LIMIT)
          break;
        await page.waitForTimeout(100);
      }
      const allDrawn = found.missing.length === 0;
      results.previews.push({
        fixture,
        theme,
        before,
        ...found,
        drawnAfterMs: allDrawn ? Date.now() - start : null,
      });
      const where = `previews before ${before} ${fixture} ${theme}`;
      const content = board.objects.filter(
        (o) => o.type === "placement" || o.type === "image",
      ).length;
      const stop = previewStop(found, content, where);
      if (stop) throw new PreviewsMissing(stop);
      console.log(`${where}: ${found.expected} expected, ${found.drawn} drawn`);
    }

    // A board is looked at once before anything of it is measured, its opens too.
    for (const fixture of editor ? config.fixtures : []) {
      const [theme] = config.themes;
      const { context, page } = await openPage(fixture, theme);
      await actualSize(page, page.locator(SURFACE.canvas));
      await requirePreviews(page, fixture, theme, "measuring");
      await context.close();
    }

    const addOpen = ({ fixture, theme, mode }, times) => {
      results.opens.push({ fixture, theme, mode, times });
      const p95 = percentile(times, 0.95);
      addCheck({
        name: `open ${mode} ${fixture} ${theme}`,
        kind: "open",
        unit: "ms",
        target: TARGET.open,
        p95: round(p95),
        n: times.length,
        worstRun: round(Math.max(...times)),
        status: verdict(p95, TARGET.open, times.length >= MIN.opens),
      });
    };

    // ---- Measured part: the load counts from here to the output -------------------------------
    measuredLoad.start();

    // ---- Board open ----------------------------------------------------------------------------
    // `route`: the app is loaded (home); the hash route to the document is set and the study opens,
    // so the document request, the study chunk and the board draw are all inside the window: from
    // the harness's route-start mark to `wb-study:select-ready`. `cold`: navigation start to the
    // same mark (the dev server's unbundled app boot is inside it, which a production bundle is not).
    if (config.only.includes("open") && editor)
      for (const fixture of config.fixtures)
        for (const theme of config.themes) {
          const opens = [];
          for (let i = 0; i < config.opens; i++) {
            const context = await openContext(browser, storageState, { theme });
            const page = await context.newPage();
            await throttle(page, {
              cpuSlowdown: config.cpuSlowdown,
              roundTripMs: config.rttScope === "all" ? config.rtt : 0,
            });
            await routes(page, fixture);
            opens.push(await coldOpen(page, appOrigin, hosted.get(fixture).id));
            await context.close();
          }
          for (const part of ["view", "editor"])
            addOpen(
              { fixture, theme, mode: `cold ${part}` },
              opens.map((times) => times[part]),
            );
        }
    else if (config.only.includes("open"))
      for (const fixture of config.fixtures)
        for (const theme of config.themes)
          for (const mode of config.openModes) {
            const times = [];
            for (let i = 0; i < config.opens; i++) {
              const context = await openContext(browser, storageState, {
                theme,
              });
              const page = await context.newPage();
              await throttle(page, {
                cpuSlowdown: config.cpuSlowdown,
                roundTripMs: config.rttScope === "all" ? config.rtt : 0,
              });
              await routes(page);
              if (mode === "cold") {
                await page.goto(urlFor(fixture), { waitUntil: "commit" });
                const marks = await waitSelectReady(page);
                times.push(marks["wb-study:select-ready"]);
              } else {
                const query = new URL(urlFor(fixture)).search;
                await page.goto(`${server.origin}/${query}#home`, {
                  waitUntil: "domcontentloaded",
                });
                await page
                  .getByText(/^Welcome, /)
                  .waitFor({ state: "visible", timeout: 120000 });
                await frames(page, 5);
                await page.evaluate((id) => {
                  performance.mark("wb-harness:route-start");
                  location.hash = `#m/doc/${id}`;
                }, docId);
                const marks = await waitSelectReady(page);
                const start = await page.evaluate(
                  () =>
                    performance.getEntriesByName("wb-harness:route-start")[0]
                      .startTime,
                );
                times.push(marks["wb-study:select-ready"] - start);
              }
              await context.close();
            }
            addOpen({ fixture, theme, mode }, times);
          }

    // ---- Gestures and feedback on one warm page per fixture and theme ----------------------------
    const needPage =
      config.only.includes("gesture") || config.only.includes("feedback");
    for (const fixture of needPage ? config.fixtures : [])
      for (const theme of config.themes) {
        const { context, page, held } = await openPage(fixture, theme);
        const pageFacts = await facts(page);
        const roundTripMeasured = round(await measureRoundTrip(page));
        meta ??= {
          pageFacts,
          roundTripMeasured,
        };
        meta.pageFacts = pageFacts;
        if (pageFacts.scheme !== theme)
          throw new Error(
            `the page draws in ${pageFacts.scheme}, not ${theme}: the theme key did not take`,
          );
        await installRecorders(page);
        const canvas = editor
          ? page.locator(SURFACE.canvas)
          : page.getByRole("application", { name: CANVAS_NAME });
        if (editor) await actualSize(page, canvas);
        // The editor has no way to bring an object to the middle without choosing it, so its subject
        // is one already in view at 100%.
        const objects = editor
          ? (await clickableObjects(page)).map((o) => o.id)
          : await page.evaluate(() =>
              [...document.querySelectorAll(".react-flow__node")].map((n) =>
                n.getAttribute("data-id"),
              ),
            );
        const subject = editor
          ? SURFACE.subject(objects, hosted.get(fixture).board)
          : (["n3", "st1", "st2", "n1", "sh1"].find((id) =>
              objects.includes(id),
            ) ?? objects[0]);

        if (editor && config.only.includes("gesture"))
          await requirePreviews(page, fixture, theme, "gestures");
        const snapDrag = config.requireSnapGuide
          ? await prepareSnapDrag(page, canvas, subject)
          : null;
        if (config.only.includes("gesture"))
          for (const zoom of config.zooms) {
            const tracePath = join(
              values.out,
              `harness-${label}-${fixture}-${theme}-z${zoom}.trace.json`,
            );
            if (config.trace)
              await browser.startTracing(page, { path: tracePath });
            for (const gesture of config.gestures) {
              const snapTarget = gesture === "drag" ? snapDrag : null;
              const runs = [];
              for (let rep = 0; rep < config.reps; rep++) {
                const run = await runGesture(
                  page,
                  canvas,
                  gesture,
                  zoom,
                  subject,
                  hosted.get(fixture)?.kinds,
                  snapTarget,
                );
                runs.push(run);
                if (run.skipped) break;
              }
              const entry = { fixture, theme, zoom, gesture, runs };
              results.gestures.push(entry);
              const live = runs.filter((r) => !r.skipped);
              const pooled = live.flatMap((r) => r.gaps);
              const p95 = percentile(pooled, 0.95);
              const target = targetFrame(fixture);
              const enough =
                live.length >= MIN.runs &&
                live.every((r) => r.gaps.length + 1 >= MIN.frames);
              const snapCounts = snapTarget
                ? runs.map((run) => run.snapFramesShowing ?? 0)
                : null;
              const sampleNote =
                live.length === 0
                  ? runs[0]?.skipped
                  : enough
                    ? undefined
                    : `runs ${live.length}/${MIN.runs}, frames per run min ${Math.min(...live.map((r) => r.gaps.length + 1))}/${MIN.frames}`;
              addCheck({
                name: `frame interval ${gesture} ${fixture} ${theme} zoom ${zoom}`,
                kind: "frame",
                unit: "ms",
                target,
                p95: round(p95),
                n: pooled.length,
                worstRun: round(
                  Math.max(
                    0,
                    ...live.map((r) => percentile(r.gaps, 0.95) ?? 0),
                  ),
                ),
                longTasks: live.reduce((n, r) => n + r.longTasks.length, 0),
                worstLongTaskMs: round(
                  Math.max(
                    0,
                    ...live.flatMap((r) => r.longTasks.map((t) => t.duration)),
                  ),
                ),
                status: snapCounts?.includes(0)
                  ? "fail"
                  : live.length === 0
                    ? "not-enough-samples"
                    : verdict(p95, target, enough),
                note:
                  [
                    sampleNote,
                    snapCounts &&
                      `visible snap-guide frames per run: ${snapCounts.join(", ")}`,
                  ]
                    .filter(Boolean)
                    .join("; ") || undefined,
              });
            }
            if (config.trace) await browser.stopTracing();
          }

        if (config.only.includes("feedback")) {
          // The gestures leave the view wherever they ended: start from the subject in the middle.
          await prepare(page, canvas, 1, subject);
          if (editor) await requirePreviews(page, fixture, theme, "feedback");
          if (config.holdPreviews) {
            // S3: the previews are still held when the actions are measured.
            const loading = await page
              .locator('[data-preview="loading"]')
              .count();
            console.log(
              `held previews: ${loading} tiles loading, ${held.count} reads held unresolved`,
            );
            if (loading < config.holdPreviews || held.count === 0)
              throw new Error(
                `--hold-previews ${config.holdPreviews}: only ${loading} tiles are loading (${held.count} reads held); the hold did not take. Tiles: ${JSON.stringify(
                  await page.evaluate(() =>
                    [...document.querySelectorAll("[data-preview]")].map((t) =>
                      t.getAttribute("data-preview"),
                    ),
                  ),
                )}; API reads seen: ${held.seen.join(", ")}`,
              );
          }
          for (const action of config.actions) {
            const samples = await feedbackSamples(
              page,
              canvas,
              action,
              editor ? subject : null,
            );
            results.feedback.push({ fixture, theme, action, samples });
            const p95 = percentile(samples, 0.95);
            addCheck({
              name: `feedback ${action} ${fixture} ${theme}${config.holdPreviews ? ` held-previews ${config.holdPreviews}` : ""}`,
              kind: "feedback",
              unit: "ms",
              target: TARGET.feedback,
              p95: round(p95),
              n: samples.length,
              worstRun: round(Math.max(0, ...samples)),
              status: verdict(
                p95,
                TARGET.feedback,
                samples.length >= MIN.feedback,
              ),
            });
          }
        }
        await context.close();
      }

    // ---- Output ----------------------------------------------------------------------------------
    const measured = measuredLoad.stop();
    const browserVersion = browser.version();
    const failed = checks.filter((c) => c.status === "fail");
    const lacking = checks.filter((c) => c.status === "not-enough-samples");
    meta = {
      ...(meta ?? {}),
      startedAt: new Date().toISOString(),
      device: {
        platform: `${platform()} ${release()} ${arch()}`,
        cpu: cpus()[0]?.model,
        cores: cpus().length,
        memoryGiB: Math.round(totalmem() / 2 ** 30),
        loadAverage1m: round(loadavg()[0]),
        loadAverage1mAtStart: loadAtStart,
        loadAverage1mAtEnd: round(loadavg()[0]),
        loaded: loadAtStart > LOADED_ABOVE || loadavg()[0] > LOADED_ABOVE,
        measuredLoad: measured,
      },
      browser: `Chromium ${browserVersion} (Playwright, headless)`,
      viewport: { width: 1440, height: 900 },
      ...runFacts(),
      roundTrip: {
        emulatedMs: config.rtt,
        scope: config.rttScope,
        measuredMs: meta?.roundTripMeasured ?? null,
        note: "Chromium network-condition latency is the whole request-to-headers time (25 ms each way at 50).",
      },
      frontend: editor ? "production build" : "development server",
      cpuSlowdown: config.cpuSlowdown,
      minimums: MIN,
      config,
      node: process.version,
    };
    const file = join(values.out, `harness-${label}.json`);
    await writeFile(
      file,
      `${JSON.stringify({ meta, checks, results }, null, 1)}\n`,
    );
    console.log(
      `\n${config.surface}: ${checks.length} checks: ${checks.length - failed.length - lacking.length} pass, ${failed.length} fail, ${lacking.length} not enough samples`,
    );
    console.log(
      `device ${meta.device.cpu}, ${meta.browser}, viewport 1440x900, refresh ${meta.pageFacts?.refreshHz ?? "n/a"} Hz, commit ${meta.commit}${meta.dirty ? " (dirty)" : ""}, round trip emulated ${config.rtt} ms measured ${meta.roundTrip.measuredMs ?? "n/a"} ms, cpu x${config.cpuSlowdown}`,
    );
    if (meta.device.loaded)
      console.log(
        `LOADED RUN: 1-minute load average ${meta.device.loadAverage1mAtStart} at the start, ${meta.device.loadAverage1mAtEnd} at the end (over ${LOADED_ABOVE}); this is not a baseline`,
      );
    if (measured)
      console.log(
        `measured load (1-minute average over the measured part): ${measured.atStart} at the start, ${measured.atEnd} at the end, peak ${measured.peak}${measured.limit === null ? "" : ` (limit ${measured.limit})`}`,
      );
    console.log(`wrote ${file}`);
    process.exitCode = failed.length ? 1 : lacking.length ? 3 : 0;
    if (measured?.discarded) {
      console.log(
        `DISCARDED: the measured part reached load ${measured.peak}, over the limit ${measured.limit}; these numbers are not a baseline`,
      );
      process.exitCode = 4;
    }
  } catch (error) {
    if (!(error instanceof PreviewsMissing)) throw error;
    const file = join(values.out, `harness-${label}.json`);
    const stopped = error.message;
    meta = {
      ...meta,
      ...runFacts(),
      config,
      measuredLoad: measuredLoad.stop(),
    };
    await writeFile(
      file,
      `${JSON.stringify({ stopped, meta, checks, results }, null, 1)}\n`,
    );
    console.error(`STOPPED ${stopped}\nwrote ${file}`);
    process.exitCode = 1;
  } finally {
    for (const release of releases.reverse())
      try {
        await release();
      } catch (error) {
        console.error(`clean-up: ${error.message}`);
        process.exitCode ||= 1;
      }
  }
}

// ---- In-page recorders and drivers ------------------------------------------------------------

/** Frame times, long tasks, the first and last pointer or wheel event, and the feedback probe. */
async function installRecorders(page) {
  await page.evaluate((selector) => {
    const rec = (window.__wb = {
      frames: [],
      tasks: [],
      first: null,
      last: null,
      armed: false,
      fbInput: null,
      fbResult: null,
      fbWatching: false,
      fbMoveOnly: false,
      hover: null,
      snapFrames: null,
    });
    const tick = (t) => {
      rec.frames.push(t);
      if (rec.hover) {
        const open = document.querySelector(
          '[data-slot="whiteboard-tile-open"]',
        );
        const outline = document.querySelector(
          '[data-slot="whiteboard-hover"]:not([style*="hidden"])',
        );
        if (open) rec.hover.open += 1;
        if (outline) rec.hover.outline += 1;
        if (!open && !outline) rec.hover.clear += 1;
      }
      if (
        rec.snapFrames &&
        document.querySelector(
          '[data-slot="whiteboard-snap-guides"] [data-kind]',
        )
      )
        rec.snapFrames.push(t);
      if (rec.frames.length > 20000) rec.frames.splice(0, 10000);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        rec.tasks.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: "longtask" });
    const motion = (event) => {
      if (!rec.armed) return;
      rec.first ??= event.timeStamp;
      rec.last = event.timeStamp;
    };
    addEventListener("pointermove", motion, true);
    addEventListener("wheel", motion, true);
    // Feedback: the input's timestamp, then the second frame after the first DOM change.
    const input = (event) => {
      if (!rec.fbWatching || rec.fbInput !== null) return;
      if (rec.fbMoveOnly && event.type !== "pointermove") return;
      rec.fbInput = event.timeStamp;
    };
    for (const type of ["pointerdown", "pointermove", "keydown"])
      addEventListener(type, input, true);
    // Typing changes a textarea's value, which no DOM mutation reports: its `input` event is the
    // change, painted on the frames after it.
    addEventListener(
      "input",
      () => {
        if (!rec.fbWatching || rec.fbInput === null || rec.fbResult !== null)
          return;
        rec.fbResult = -1;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            rec.fbResult = performance.now();
          }),
        );
      },
      true,
    );
    const root = document.querySelector(selector);
    new MutationObserver(() => {
      if (!rec.fbWatching || rec.fbInput === null || rec.fbResult !== null)
        return;
      rec.fbResult = -1;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          rec.fbResult = performance.now();
        }),
      );
    }).observe(root, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, SURFACE.root);
}

/** A point of the pane (no node or control over it), scanning from the bottom right. */
const panePoint = (page) =>
  editor
    ? SURFACE.empty(page)
    : page.evaluate(({ canvas, pane }) => {
        const r = document.querySelector(canvas).getBoundingClientRect();
        for (let y = r.bottom - 120; y > r.top + 40; y -= 30)
          for (let x = r.right - 160; x > r.left + 40; x -= 30) {
            const el = document.elementFromPoint(x, y);
            // The pane itself: the objects are drawn inside it.
            if (el?.matches(pane)) return { x, y };
          }
        return null;
      }, SURFACE.where);

/** Waits until the viewport stops moving (fit view animates for 200 ms). */
async function settle(page) {
  let last = null;
  for (let i = 0; i < 40; i++) {
    await frames(page, 3);
    const now = await viewport(page);
    if (last && now && now.x === last.x && now.y === last.y && now.k === last.k)
      return now;
    last = now;
  }
  return last;
}

/** The canvas rectangle on screen. */
const canvasRect = (page) =>
  page.evaluate((selector) => {
    const r = document.querySelector(selector).getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }, SURFACE.canvas ?? ".react-flow");

/**
 * Pans with the scroll wheel (the study pans on scroll; the editor's wheel moves its camera by the
 * same screen distance, at once) until `measure()` reads `target`, within 3 px. The wheel-to-pixel
 * ratio is learnt from the first step. Resolves to the last reading.
 */
async function panUntil(page, measure, target) {
  const rect = await canvasRect(page);
  const over = {
    x: (rect.left + rect.right) / 2,
    y: (rect.top + rect.bottom) / 2,
  };
  let gain = 1;
  let now = await measure();
  for (let i = 0; i < 12 && now; i++) {
    const dx = now.x - target.x;
    const dy = now.y - target.y;
    if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return now;
    await page.mouse.move(over.x, over.y);
    await page.mouse.wheel(dx * gain, dy * gain);
    if (editor) await frames(page, 3);
    else await settle(page);
    const next = await measure();
    if (!next) return null;
    const moved = Math.hypot(now.x - next.x, now.y - next.y);
    const asked = Math.hypot(dx, dy) * gain;
    if (i === 0 && moved > 0.5) gain = asked / moved;
    now = next;
  }
  return now;
}

/**
 * Brings `id` to the middle of the canvas at `zoom` and returns its screen centre, or null when it
 * is not drawn. Fit view first (any earlier pan or zoom is undone), then a Ctrl+wheel to 100%
 * anchored on the object, a wheel pan to the middle, and the zoom level anchored on it.
 */
async function prepare(page, canvas, zoom, id) {
  if (editor) {
    await page.keyboard.press("Escape");
    await actualSize(page, canvas);
    const at = await SURFACE.centre(page, id);
    // A wheel zoom acts where the pointer is.
    if (at) await page.mouse.move(at.x, at.y);
    return at;
  }
  await canvas.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+0");
  const fitted = await settle(page);
  const here = await nodeCentre(page, id);
  if (!here || !fitted) return null;
  if (Math.abs(fitted.k - 1) > 0.005) {
    // flow's Ctrl+wheel maths: deltaY d scales by 2^(-d/50) (see wheelZoom).
    await wheelZoom(page, here, 50 * Math.log2(fitted.k));
    await settle(page);
  }
  const rect = await canvasRect(page);
  const middle = {
    x: (rect.left + rect.right) / 2,
    y: (rect.top + rect.bottom) / 2,
  };
  if (!(await panUntil(page, () => nodeCentre(page, id), middle))) return null;
  await setZoom(page, zoom, (await nodeCentre(page, id)) ?? undefined);
  return nodeCentre(page, id);
}

/** Add a fixed horizontal target in screen space before sampling the drag. */
async function prepareSnapDrag(page, canvas, subject) {
  const at = await prepare(page, canvas, 1, subject);
  const bounds = await canvas.boundingBox();
  if (!at || !bounds)
    throw new Error("no visible board object for the snap drag");
  // Snapping is on by default; its switch is drawn for touch only, the note whenever it is off.
  if (await page.locator('[data-slot="whiteboard-snapping-off"]').count())
    throw new Error("snapping is off for the snap drag");

  const ruler = await canvas.locator('[data-ruler="x"]').boundingBox();
  if (!ruler) throw new Error("no top ruler for the snap drag");
  const dy = at.y < bounds.y + bounds.height / 2 ? 32 : -32;
  const dx = at.x < bounds.x + bounds.width / 2 ? 56 : -56;
  const guideCount = await canvas.locator("[data-ruler-line]").count();
  await page.mouse.move(at.x, ruler.y + ruler.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + dy);
  await page.mouse.up();
  await page.waitForFunction(
    (count) => document.querySelectorAll("[data-ruler-line]").length > count,
    guideCount,
  );
  return { dx, dy };
}

/**
 * A pane point to start a pan or marquee from. A dense board can cover the whole canvas at 100%
 * (the stress board does, in the study and in the editor): then the board's bottom-right corner is
 * panned to 260 x 200 px inside the canvas corner, so the gesture starts just past the board and
 * sweeps over its last objects.
 */
async function paneStart(page) {
  const found = await panePoint(page);
  if (found) return found;
  const rect = await canvasRect(page);
  const corner = () =>
    page.evaluate((selector) => {
      const nodes = [...document.querySelectorAll(selector)];
      if (nodes.length === 0) return null;
      let x = -Infinity;
      let y = -Infinity;
      for (const n of nodes) {
        const b = n.getBoundingClientRect();
        x = Math.max(x, b.right);
        y = Math.max(y, b.bottom);
      }
      return { x, y };
    }, SURFACE.where.node);
  await panUntil(page, corner, { x: rect.right - 260, y: rect.bottom - 200 });
  return panePoint(page);
}

const INK = '[data-slot="whiteboard-editor"] [data-whiteboard-item="ink"]';

/** What a gesture changed: the viewport, the subject's box and whether a marquee is drawn. */
const probe = (page, id) =>
  editor
    ? SURFACE.state(page, id)
    : page.evaluate((id) => {
        const style = document.querySelector(".react-flow__viewport")?.style
          .transform;
        const el = document.querySelector(
          `.react-flow__node[data-id="${CSS.escape(id)}"]`,
        );
        const b = el?.getBoundingClientRect();
        return {
          viewport: style ?? null,
          box: b
            ? [b.x, b.y, b.width, b.height].map(Math.round).join(",")
            : null,
          size: b ? [b.width, b.height].map(Math.round).join(",") : null,
          marquee: !!document.querySelector(".react-flow__selection"),
        };
      }, id);

/** Null when the gesture did what it is named for, else why the run does not count. */
function noEffect(gesture, before, during, after) {
  if (gesture === "drag" && after.box === before.box)
    return "the drag did not move the object";
  if (gesture === "resize" && after.size === before.size)
    return "the resize did not change the object's size";
  if (
    (gesture === "pan" || gesture === "zoom") &&
    during.viewport === before.viewport &&
    after.viewport === before.viewport
  )
    return `the ${gesture} did not move the view`;
  if (gesture === "marquee" && !during.marquee)
    return "no selection rectangle was drawn";
  if (gesture === "ink" && (!during.ink || after.ink === during.ink))
    return "no stroke was drawn under the pointer";
  return null;
}

/** One scripted gesture; one pointer or wheel event per animation frame for `gestureMs`. */
async function runGesture(
  page,
  canvas,
  gesture,
  zoom,
  subject,
  kinds,
  snapTarget,
) {
  const at = await prepare(page, canvas, zoom, subject);
  if (!at) return { skipped: `object ${subject} is not drawn` };
  let start = at;
  let press = true;
  let after = async () => {};
  if (gesture === "marquee" || gesture === "pan") {
    // The Hand tool pans from anywhere, so a board that covers the whole screen is no obstacle;
    // a marquee needs empty pane, found past the board's corner when the board fills the view.
    start = await (editor && gesture === "pan"
      ? panePoint(page)
      : paneStart(page));
    if (!start && editor && gesture === "pan") start = at;
    if (!start) return { skipped: "no empty pane point to start from" };
    if (gesture === "pan") {
      await page.keyboard.press("h");
      after = async () => page.keyboard.press("v");
    }
  }
  if (gesture === "resize") {
    // Select the object by clicking it, so its resize handles are drawn.
    await page.mouse.click(at.x, at.y);
    await frames(page, 3);
    const handle = page.locator(SURFACE.handle).first();
    const box = await handle
      .waitFor({ timeout: 5000 })
      .then(() => handle.boundingBox())
      .catch(() => null);
    if (!box) return { skipped: "no resize handle (object not selected)" };
    start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  const strokes = () => page.locator(INK).count();
  let drawn = null;
  if (gesture === "ink") {
    const had = await strokes();
    await canvas.focus();
    await page.keyboard.press("d");
    after = async () => {
      await frames(page, 3);
      drawn = (await strokes()) - had;
      await page.keyboard.press("v");
    };
  }
  let hover = null;
  if (gesture === "hover") {
    // Up to four placements in view, or other objects where there are none.
    const inView = await clickableObjects(page);
    const tiles = inView.filter((o) => kinds.has(o.id));
    if (kinds.size && !tiles.length)
      return { skipped: "no placement in view to point at" };
    const stops = (tiles.length ? tiles : inView).slice(0, 4);
    if (!stops.length) return { skipped: "no object in view to point at" };
    const empty = await panePoint(page);
    hover = {
      at: hoverPath(stops, empty),
      wants: { placements: tiles.length > 0, empty: empty !== null },
    };
    start = hover.at(0);
    press = false;
  }
  const radius = 90;
  const ms = config.gestureMs;
  const before = await probe(page, subject);
  let during = null;
  let end = null;
  // One reading in the middle of the gesture: a marquee is only drawn while the button is down.
  const look = async (t) => {
    if (!during && t > ms / 2) during = await probe(page, subject);
  };
  await page.evaluate((watchSnap) => {
    const rec = window.__wb;
    rec.first = null;
    rec.last = null;
    rec.armed = true;
    rec.snapFrames = watchSnap ? [] : null;
  }, Boolean(snapTarget));
  if (hover)
    await page.evaluate(() => {
      window.__wb.hover = { open: 0, outline: 0, clear: 0 };
    });
  const t0 = Date.now();
  const place = (t) => {
    if (hover) return hover.at(t);
    const a = (t / 1200) * 2 * Math.PI;
    if (snapTarget)
      return {
        x: start.x + (snapTarget.dx * (1 - Math.cos(a))) / 2,
        y: start.y + snapTarget.dy,
      };
    if (gesture === "marquee")
      return {
        x: start.x - 140 + 60 * Math.sin(a) - 60,
        y: start.y - 100 + 40 * Math.cos(a) - 40,
      };
    if (gesture === "resize")
      return {
        x: start.x + 40 + 30 * Math.sin(a),
        y: start.y + 30 + 20 * Math.cos(a),
      };
    return {
      x: start.x + radius * Math.sin(a),
      y: start.y + (radius * (1 - Math.cos(a))) / 2,
    };
  };
  if (gesture === "zoom") {
    await page.keyboard.down("Control");
    let sign = 1;
    let lastFlip = 0;
    while (Date.now() - t0 < ms) {
      const t = Date.now() - t0;
      if (t - lastFlip > 600) {
        sign = -sign;
        lastFlip = t;
      }
      await page.mouse.wheel(0, sign * 12);
      await frames(page, 1);
      await look(t);
    }
    end = await probe(page, subject);
    await page.keyboard.up("Control");
  } else {
    // Press on the start point itself (the handle, the object or the pane), then follow the path.
    await page.mouse.move(start.x, start.y);
    if (press) await page.mouse.down({ button: "left" });
    while (Date.now() - t0 < ms) {
      const p = place(Date.now() - t0);
      await page.mouse.move(p.x, p.y);
      await frames(page, 1);
      await look(Date.now() - t0);
    }
    end = await probe(page, subject);
    if (press) await page.mouse.up({ button: "left" });
    await after();
  }
  const data = await page.evaluate(() => {
    const rec = window.__wb;
    rec.armed = false;
    const inWindow = (t) => t >= rec.first && t <= rec.last;
    const snapFramesShowing = rec.snapFrames?.filter(inWindow).length;
    rec.snapFrames = null;
    const hover = rec.hover;
    rec.hover = null;
    return {
      hover,
      snapFramesShowing,
      first: rec.first,
      last: rec.last,
      frames: rec.frames.filter(inWindow),
      tasks: rec.tasks.filter(
        (t) => t.start + t.duration >= rec.first && t.start <= rec.last,
      ),
      gestureMark: performance
        .getEntriesByName("wb-study:gesture")
        .slice(-1)
        .map((m) => m.duration)[0],
    };
  });
  if (!editor || ["drag", "resize", "ink"].includes(gesture))
    await page.keyboard.press("Control+z").catch(() => {});
  await frames(page, 2);
  const snapFrames =
    data.snapFramesShowing !== undefined
      ? { snapFramesShowing: data.snapFramesShowing }
      : {};
  if (data.first === null)
    return {
      skipped: "the gesture sent no pointer or wheel event",
      ...snapFrames,
    };
  const missed = hover
    ? hoverMissed(data.hover, hover.wants)
    : drawn !== null && drawn !== 1
      ? `the pen left ${drawn} strokes, not one`
      : noEffect(gesture, before, during ?? end, end);
  if (missed) return { skipped: missed, ...snapFrames };
  const gaps = data.frames.slice(1).map((t, i) => t - data.frames[i]);
  return {
    windowMs: round(data.last - data.first),
    ...snapFrames,
    ...(hover ? { framesShowing: data.hover } : {}),
    gaps: gaps.map(round),
    longTasks: data.tasks.map((t) => ({
      start: round(t.start),
      duration: round(t.duration),
    })),
    studyMarkGestureMs:
      data.gestureMark === undefined ? null : round(data.gestureMark),
  };
}

/** The objects in view whose centres are really theirs (not covered by a frame). */
const clickableObjects = (page) =>
  editor
    ? SURFACE.clickable(page)
    : page.evaluate(({ canvas, node, id }) => {
        const out = [];
        const r = document.querySelector(canvas).getBoundingClientRect();
        for (const n of document.querySelectorAll(node)) {
          const b = n.getBoundingClientRect();
          const x = b.x + b.width / 2;
          const y = b.y + b.height / 2;
          if (
            x < r.left + 20 ||
            x > r.right - 20 ||
            y < r.top + 20 ||
            y > r.bottom - 20
          )
            continue;
          if (document.elementFromPoint(x, y)?.closest(node) === n)
            out.push({ id: n.getAttribute(id), x, y });
        }
        return out;
      }, SURFACE.where);

/** How long a feedback sample waits, in ms. */
const FEEDBACK_LIMIT = 10000;

/** Input-to-first-visible-feedback samples for one discrete action (on `subject`, when given). */
async function feedbackSamples(page, canvas, action, subject) {
  const samples = [];
  const clickable = await clickableObjects(page);
  const drawn = editor ? await page.locator(SURFACE.where.node).count() : 0;
  const targets = clickable
    .filter((c) => (subject ? c.id === subject : !/^f|^fr/.test(c.id)))
    .slice(0, 2);
  if (targets.length < 2)
    targets.push(...clickable.slice(0, 2 - targets.length));
  if (targets.length === 0)
    throw new Error(
      `feedback ${action}: no object is drawn clear of the canvas edge to click`,
    );
  const arm = (moveOnly = false) =>
    page.evaluate((moveOnly) => {
      const rec = window.__wb;
      rec.fbInput = null;
      rec.fbResult = null;
      rec.fbMoveOnly = moveOnly;
      rec.fbWatching = true;
    }, moveOnly);
  const collect = async () => {
    await page.waitForFunction(
      () => window.__wb.fbResult !== null && window.__wb.fbResult > 0,
      undefined,
      { timeout: FEEDBACK_LIMIT },
    );
    const { input, result } = await page.evaluate(() => {
      const rec = window.__wb;
      rec.fbWatching = false;
      return { input: rec.fbInput, result: rec.fbResult };
    });
    return result - input;
  };
  /** The sample `act` gives; in the editor only when `read` then differs from before. */
  const effective = async (read, act, missed) => {
    const before = editor && (await read());
    await act();
    const took = await collect();
    if (editor && (await read()) === before) throw new Error(missed);
    samples.push(took);
  };
  const boxOf = (id) => async () => (await probe(page, id)).box;
  await canvas.focus();
  for (let i = 0; i < config.feedbackSamples; i++) {
    const a = targets[0];
    const b = targets[0];
    try {
      if (action === "select") {
        // Start from an empty selection: click empty canvas, then press the object.
        // Escape empties the selection (a pane click finds no pane on a dense board).
        await canvas.focus();
        await page.keyboard.press("Escape");
        await frames(page, 3);
        await page.mouse.move(a.x, a.y);
        await frames(page, 2);
        await arm();
        // A node is selected on the click (press and release), so the press is the input.
        await page.mouse.click(a.x, a.y);
        const took = await collect();
        if (editor && !(await page.locator(SURFACE.selected).count()))
          throw new Error("the press selected nothing");
        samples.push(took);
      } else if (action === "key-move") {
        await page.mouse.click(a.x, a.y);
        await frames(page, 3);
        await effective(
          boxOf(a.id),
          async () => {
            await arm();
            await page.keyboard.press("ArrowRight");
          },
          "the key moved nothing",
        );
        await page.keyboard.press("Control+z");
      } else if (action === "drag-begin") {
        // Escape empties the selection (a pane click finds no pane on a dense board).
        await canvas.focus();
        await page.keyboard.press("Escape");
        await frames(page, 3);
        await page.mouse.move(b.x, b.y);
        await page.mouse.down();
        await frames(page, 3);
        await effective(
          boxOf(b.id),
          async () => {
            await arm(true);
            await page.mouse.move(b.x + 14, b.y + 6, { steps: 1 });
          },
          "the drag moved nothing",
        );
        await page.mouse.up();
        await page.keyboard.press("Control+z");
      } else if (action === "ink") {
        await page.keyboard.press("Escape");
        await page.keyboard.press("d");
        await page.mouse.move(b.x, b.y);
        await page.mouse.down();
        await frames(page, 3);
        await effective(
          async () => (await probe(page, b.id)).ink,
          async () => {
            await arm(true);
            await page.mouse.move(b.x + 14, b.y + 6, { steps: 1 });
          },
          "the pen drew nothing",
        );
        await page.mouse.up();
        await page.keyboard.press("v");
        await page.keyboard.press("Control+z");
      } else if (action === "create") {
        await page.keyboard.press("Escape");
        await page.keyboard.press("n");
        await frames(page, 2);
        await effective(
          () => page.locator(SURFACE.where.node).count(),
          async () => {
            await arm();
            await page.keyboard.press("Enter");
          },
          "no object was made",
        );
        await page.keyboard.press("Escape");
        await page.keyboard.press("Control+z");
      } else if (action === "type") {
        // A new sticky opens its text for editing; one character typed into it is the input.
        await page.keyboard.press("Escape");
        await page.keyboard.press("n");
        await page.keyboard.press("Enter");
        await page.locator(SURFACE.field).waitFor();
        await frames(page, 2);
        await effective(
          () => page.locator(SURFACE.field).inputValue(),
          async () => {
            await arm();
            await page.keyboard.press("a");
          },
          "the character was not typed",
        );
        await page.keyboard.press("Escape");
        await page.keyboard.press("Control+z");
        await page.keyboard.press("Control+z");
      }
    } catch (error) {
      // Too slow to wait for is slow, never a missing sample.
      if (editor && error.name === "TimeoutError") samples.push(FEEDBACK_LIMIT);
      await page.mouse.up().catch(() => {});
      await page.evaluate(() => (window.__wb.fbWatching = false));
      console.error(
        `feedback ${action} sample ${i}: ${error.message.split("\n")[0]}`,
      );
    }
    await frames(page, 3);
    await canvas.focus();
    // Each sample starts from the same board: whatever it made is undone.
    if (editor) await undoTo(page, SURFACE.where.node, drawn);
  }
  return samples;
}

await main();
