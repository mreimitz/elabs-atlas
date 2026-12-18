/**
 * DG-367: the story manifest carries every input of the transition order (RS-32 motion contract,
 * section 2) and honours the retired hidden flag (section 7).
 *
 * - A route's stops are `effectiveStops`: a slide a retired `hidden=true` keeps off every route
 *   is on none (fixture `motion/hidden-retired.*`), and stays a scene (a backup scene).
 * - The pure resolver (server/managed/story-resolution.mjs) sends a connection's and a scene's
 *   `transition` (a native scene's `transition:`, a slide header's `transition=`), a slide's
 *   `autoAnimate`, the story's `defaults.transition` and the design's `stage` and `motion` block
 *   (fixture `motion/motion.design.yaml`, the operation fixtures' `.after.md` sources); the result
 *   is a valid StoryManifest.
 * - A slide header's transition is sent only when the design lists it (`motion.transitions`), the
 *   rule the slide adapter applies (src/story-player/slide/slide-adapter.ts `motion()`).
 * - The as-approved view's `template` and `design` come from exactly the recorded template
 *   publication, both or neither (`recordedTemplate`): one publication row, no scan.
 * - The player's stage (src/story-player/stage/player-stage.ts) reads that manifest alone and
 *   plays each case of `motion/transition-resolution.cases.json`.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-manifest-motion.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { parse } from "yaml";
// A namespace import, so the file links on a base without this item's exports and each test
// that needs one fails on its own (the fail-without-fix proof).
import * as resolution from "../../server/managed/story-resolution.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  sampleDesign,
  sampleDesignFile,
} from "./helpers/presentation-brand.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REWORK = `${root}tests/fixtures/stories-rework/`;
const read = (path) => readFileSync(`${REWORK}${path}`, "utf8");
const { createPlayerStage } = (
  await runnerImport(`${root}src/story-player/stage/player-stage.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// The fixtures' study references (`ws/fixture-til-layers`) become `ws/<uuid>`, the only form the
// resolver follows, so their asset scenes are readable and carry their own fields.
const ASSETS = new Map();
const ws = (text) =>
  text.replace(/ws\/(fixture-[\w-]+)/g, (_, key) => {
    if (!ASSETS.has(key)) ASSETS.set(key, uuid(500 + ASSETS.size));
    return `ws/${ASSETS.get(key)}`;
  });
/** Every asset readable as the kind asked for, every story refused. */
const lookup = async ({ documentId, kind }) =>
  kind === "story"
    ? null
    : {
        status: "published",
        target: {
          documentId,
          revisionId: uuid(700),
          publicationId: uuid(701),
        },
      };
const resolve = (text, design = null) =>
  resolution.resolveStory({
    root: {
      documentId: uuid(1),
      revisionId: uuid(2),
      publicationId: uuid(3),
      text: ws(text),
    },
    lookup,
    design,
  });
/** The resolver's result as the service sends it, checked against the closed schema. */
const schemaChecked = (out) => {
  const { usage: _usage, ...rest } = out;
  return validateManagedModel("StoryManifest", {
    story: uuid(1),
    revisionId: uuid(2),
    resolvedAt: "2026-11-21T00:00:00.000Z",
    ...rest,
  });
};
const byId = (list) => new Map(list.map((entry) => [entry.id, entry]));
const MOTION_DESIGN = parse(read("motion/motion.design.yaml"));

test("a slide the retired hidden flag keeps off every route is on none, and stays a scene", async () => {
  const expected = JSON.parse(read("motion/hidden-retired.expected.json"));
  const out = await resolve(read("motion/hidden-retired.md"));
  assert.deepEqual(
    Object.fromEntries(out.routes.map((route) => [route.id, route.stops])),
    expected.routed.effectiveStops,
  );
  assert.ok(
    out.scenes.some((scene) => scene.id === "s-security"),
    "the slide is still a scene: a backup scene off every route",
  );
  assert.doesNotThrow(() => schemaChecked(out));
});

test("the manifest carries the connection's, the scene's, the slide's and the story's transitions", async () => {
  const scene = await resolve(read("operations/transition-scene.after.md"));
  assert.equal(byId(scene.scenes).get("sc-arch").transition, "fade");
  assert.equal(byId(scene.scenes).get("sc-query").transition, undefined);

  const connection = await resolve(
    read("operations/transition-connection.after.md"),
  );
  assert.equal(byId(connection.connections).get("cn-query").transition, "zoom");

  const story = await resolve(read("operations/transition-story.after.md"));
  assert.deepEqual(story.defaults, { transition: "slide" });
  assert.equal(scene.defaults, undefined, "no story default: none is sent");

  const slide = await resolve(
    read("operations/transition-slide.after.md"),
    MOTION_DESIGN,
  );
  const slides = byId(slide.scenes);
  assert.equal(slides.get("s-value").transition, "zoom");
  assert.equal(
    slides.get("s-overview").transition,
    undefined,
    "a slide naming none sends none (never the story default or the design's)",
  );

  const copied = await resolve(read("operations/duplicate-slide.after.md"));
  const autoAnimated = copied.scenes.filter((s) => s.autoAnimate === true);
  assert.ok(autoAnimated.length > 0, "the copy with auto-animate=true says so");
  for (const entry of copied.scenes)
    assert.ok(entry.autoAnimate === true || !("autoAnimate" in entry));

  for (const out of [scene, connection, story, slide, copied])
    assert.doesNotThrow(() => schemaChecked(out));
});

// One rule with the slide adapter (src/story-player/slide/slide-adapter.ts `motion()`), which
// reads a header transition its design does not list as none of the slide's own.
test("a slide header's transition is sent only when the design lists it", async () => {
  const text = read("operations/transition-slide.after.md");
  const sent = async (design) =>
    byId((await resolve(text, design)).scenes).get("s-value").transition;
  assert.equal(await sent(MOTION_DESIGN), "zoom", "listed: sent");
  assert.equal(
    await sent({
      ...MOTION_DESIGN,
      motion: { ...MOTION_DESIGN.motion, transitions: ["none", "fade"] },
    }),
    undefined,
    "a design that does not list it: none is sent",
  );
  assert.equal(
    await sent(null),
    undefined,
    "no readable design: the slide draws none, so none is sent",
  );
  // A native scene's transition is no slide header's: the list does not filter it.
  const scene = await resolve(read("operations/transition-scene.after.md"), {
    ...MOTION_DESIGN,
    motion: { ...MOTION_DESIGN.motion, transitions: ["none"] },
  });
  assert.equal(byId(scene.scenes).get("sc-arch").transition, "fade");
});

// The as-approved view (story-resolution.mjs `storyTemplate`): `template` and `design` from
// exactly the recorded publication, both or neither, through one publication row.
const DESIGN_TEXT = readFileSync(sampleDesignFile(), "utf8");
const RECORDED = {
  publicationId: uuid(900),
  name: "corporate",
  version: "1.2.0",
  pinned: false,
};
/** A transaction holding `rows` (publication id to row) and `texts` (revision id to text). */
const templateTx = (rows, texts) => ({
  presentationTemplates: {
    templatePublication: async (id) => rows[id] ?? null,
    revisionText: async (id) => (id in texts ? { text: texts[id] } : null),
    publications: async () => {
      throw new Error("the approved view scans every template publication");
    },
  },
});
const pointerOf = (recorded) => ({
  name: recorded.name,
  version: recorded.version,
  publicationId: recorded.publicationId,
  pinned: recorded.pinned,
});

test("the approved view's template and design are both the recorded publication's", async () => {
  const revisionId = uuid(901);
  const out = await resolution.recordedTemplate(
    templateTx(
      { [RECORDED.publicationId]: { publicationId: uuid(900), revisionId } },
      { [revisionId]: DESIGN_TEXT },
    ),
    RECORDED,
    async ({ publicationId }) => publicationId === RECORDED.publicationId,
  );
  assert.deepEqual(out, {
    template: pointerOf(RECORDED),
    design: await sampleDesign(),
  });
});

test("the approved view sends neither template nor design when the reader may not read it", async () => {
  const revisionId = uuid(902);
  const out = await resolution.recordedTemplate(
    templateTx(
      { [RECORDED.publicationId]: { publicationId: uuid(900), revisionId } },
      { [revisionId]: DESIGN_TEXT },
    ),
    RECORDED,
    async () => false,
  );
  assert.deepEqual(out, { template: null, design: null });
});

test("the approved view sends neither template nor design when the recorded design is trashed or invalid", async () => {
  const readable = async () => true;
  assert.deepEqual(
    await resolution.recordedTemplate(templateTx({}, {}), RECORDED, readable),
    { template: null, design: null },
    "trashed: no live publication row",
  );
  const revisionId = uuid(903);
  assert.deepEqual(
    await resolution.recordedTemplate(
      templateTx(
        { [RECORDED.publicationId]: { publicationId: uuid(900), revisionId } },
        { [revisionId]: "template: [not, a, design]\n" },
      ),
      RECORDED,
      readable,
    ),
    { template: null, design: null },
    "a text that is no valid design",
  );
});

test("the manifest carries the design's motion block and stage transition", async () => {
  const out = await resolve(
    read("operations/transition-story.after.md"),
    MOTION_DESIGN,
  );
  assert.deepEqual(out.design, {
    stage: { transition: "fade" },
    motion: {
      transitions: ["none", "fade", "slide", "zoom"],
      animations: ["appear", "slide-up", "grow"],
      exits: ["disappear", "slide-down", "shrink"],
      speeds: { fast: 200, base: 400, slow: 700 },
      easings: ["standard", "enter", "exit"],
      meaning: { continue: "slide", explore: "zoom", goto: "fade" },
    },
  });
  assert.doesNotThrow(() => schemaChecked(out));

  // A design with today's two keys only: the section 1 defaults, an empty meaning map.
  assert.deepEqual(
    (
      await resolve(read("operations/transition-story.after.md"), {
        stage: { transition: "zoom" },
        motion: { transitions: ["fade", "zoom"], animations: ["appear"] },
      })
    ).design,
    {
      stage: { transition: "zoom" },
      motion: {
        transitions: ["fade", "zoom"],
        animations: ["appear"],
        exits: ["disappear"],
        speeds: { fast: 200, base: 400, slow: 700 },
        easings: ["standard", "enter", "exit"],
        meaning: {},
      },
    },
  );
  const plain = await resolve(read("operations/transition-story.after.md"));
  assert.equal(plain.design, undefined, "no readable design: none is sent");
});

// ---------------------------------------------------------------------------------------------
// The stage reads the manifest: every resolution case, from a story source written for it.

const CASES = JSON.parse(read("motion/transition-resolution.cases.json"));

/** A story whose step from `s-a` to `sc-b` (or slide `s-b`) carries the case's inputs. */
function caseSource(c) {
  // A scene that auto-animates is a slide; any other scene entered is a native image scene.
  const slide = c.autoAnimate === true || c.entered?.transition === "auto";
  const to = slide ? "s-b" : "sc-b";
  const lines = [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    'title: "Motion case"',
    'customer: ""',
  ];
  if (c.story) lines.push("defaults:", `  transition: ${c.story}`);
  lines.push("story:");
  if (!slide)
    lines.push(
      "  scenes:",
      "    - type: image",
      "      id: sc-b",
      '      title: "B"',
      "      ref: ws/fixture-case-image",
      '      alt: "B"',
      ...(c.scene ? [`      transition: ${c.scene}`] : []),
    );
  if (c.connection)
    lines.push(
      "  connections:",
      "    - id: cn-ab",
      "      from: s-a",
      `      to: ${to}`,
      `      meaning: ${c.nav}`,
      `      transition: ${c.connection}`,
    );
  lines.push(
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    `      stops: [s-a, ${to}]`,
    "---",
    "",
    "--- {#s-a layout=title-content}",
    "# A",
  );
  if (slide)
    lines.push(
      "",
      `--- {#s-b layout=title-content auto-animate=true${c.scene ? ` transition=${c.scene}` : ""}}`,
      "# B",
    );
  return { text: `${lines.join("\n")}\n`, to };
}

/** A jsdom page whose animations run until `finish()` ends them (scene-stage.ts animates). */
function page() {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", {
    url: "https://atlas.test/",
  });
  const { window } = dom;
  Object.assign(globalThis, {
    window,
    document: window.document,
    getComputedStyle: window.getComputedStyle.bind(window),
  });
  window.HTMLElement.prototype.animate = function () {
    let settle;
    const finished = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    finished.catch(() => undefined);
    return {
      finished,
      cancel: () =>
        settle.reject(new window.DOMException("cancelled", "AbortError")),
      addEventListener() {},
    };
  };
  return { dom, host: window.document.querySelector("main") };
}

/** A container as the runtime keeps one; `ids` the paired boxes drawn in it. */
function container(host, key, ids) {
  const el = document.createElement("section");
  el.dataset.key = key;
  el.dataset.storyStage = "";
  el.hidden = true;
  const frame = document.createElement("div");
  for (const id of ids) {
    const box = document.createElement("div");
    box.dataset.id = id;
    box.textContent = id;
    frame.append(box);
  }
  el.append(frame);
  host.append(el);
  return el;
}

const FORWARD_OF = { back: "continue", return: "explore" };

for (const c of CASES.cases)
  test("the stage reads the manifest: " + c.name, async () => {
    const { text, to } = caseSource(c);
    const design = c.design ? CASES.designs[c.design] : null;
    const manifest = await resolve(text, design);
    assert.doesNotThrow(() => schemaChecked(manifest));
    const { dom, host } = page();
    const ids = (c.pairs ?? 0) > 0 ? ["p-one", "p-two"].slice(0, c.pairs) : [];
    const a = container(host, "s-a", ids);
    const b = container(host, to, ids);
    // No caller design or story default: the stage reads the manifest's only.
    const player = createPlayerStage(host, {
      manifest: () => manifest,
      reducedMotion: () => c.reducedMotion === true,
    });
    player.show(a);
    const step = (from, toKey, nav, fromEl, toEl) => {
      player.prepare(fromEl, toEl);
      const played = player.play({ from, to: toKey, nav }, fromEl, toEl);
      player.finish();
      return { transition: played.transition, direction: played.direction };
    };
    const backwards = FORWARD_OF[c.nav];
    if (backwards) {
      const led = step("s-a", to, backwards, a, b);
      assert.equal(
        led.transition,
        c.entered.transition,
        "the step that led in",
      );
      assert.deepEqual(step(to, "s-a", c.nav, b, a), c.expect);
    } else assert.deepEqual(step("s-a", to, c.nav, a, b), c.expect);
    dom.window.close();
  });

// The fixture's story-default case lands on fade, which the order's end gives too: a default
// other than fade proves the stage reads the manifest's `defaults`.
test("the stage reads the manifest's story default", async () => {
  const { text, to } = caseSource({ story: "zoom", nav: "continue" });
  const manifest = await resolve(text, CASES.designs.plain);
  const { dom, host } = page();
  const a = container(host, "s-a", []);
  const b = container(host, to, []);
  const player = createPlayerStage(host, {
    manifest: () => manifest,
    reducedMotion: () => false,
  });
  player.show(a);
  player.prepare(a, b);
  const played = player.play({ from: "s-a", to, nav: "continue" }, a, b);
  player.finish();
  assert.equal(played.transition, "zoom");
  dom.window.close();
});

test("contract 1.10.0: StoryManifest carries the optional motion fields", () => {
  const contract = JSON.parse(
    readFileSync(`${root}schema/managed-api.v1.json`, "utf8"),
  );
  // 1.11.0 (DG-379) added the changed-since-visit read after the motion fields, 1.12.0
  // (DG-370) the derived link go-tos, 1.13.0 (DG-165) the references answer's diagram view blocks,
  // 1.14.0 (DG-386) the story PDF record's stamp.
  // 1.15.0 (DG-388) the file import routes.
  // 1.16.0 (DG-388) the imported document's source file download.
  // 1.17.0 (DG-333) the MCP skill list and skill download.
  // 1.18.0 (DG-333) every skill at once as one zip (the bundle).
  // 1.19.0 (DG-224) a story's ::slide in its references.
  // 1.20.0 (DG-343) the named rule on a refusal's error body; 1.21.0 (DG-371) a scene's and the story default's autoplay duration.
  // 1.22.0 (DG-389) the release (version, build, commit) of GET /api/version.
  // 1.23.0 (DG-469) the stale pins of the references answer and of a review.
  // 1.24.0 (DG-403) email off: the invitation email's not-sent answer, the fix notice's email off, the announcement 409.
  // 1.25.0 (DG-397) the Better Auth adapter's sign-in, engine sign-out and bridge routes.
  // 1.26.0 (DG-397 B1) sign-in with Google (start, callback) and the adapter's error answer.
  // 1.27.0 (DG-397 B1b) passkey: sign-in (options, verify) and the owner's registration (options, verify).
  // 1.28.0 (DG-477) a folder's listDocuments and listLibrary pages A to Z by title.
  // 1.29.0 (DG-397 B2) the Better Auth sign-in methods route, the error finish as a 303,
  // the fixed {} sign-in answers and 403 for a refused passkey registration.
  // 1.30.0 (DG-397 B3) invitations by email address (listEmailInvitations, inviteEmail,
  // cancelEmailInvitation) and the bridge's 400 for a duplicated cookie.
  // 1.31.0 (DG-113) the old local paths' inventory is x-operation-inventory, no longer
  // x-local-operation-inventory.
  // 1.32.0 (DG-403) the external scheduler trigger runDueJobs, mounted and
  // excluded from MCP (owner 2026-11-30).
  // 1.33.0 (DG-399, landed after 1.40.0) the single sign-on start and OIDC callback routes,
  // inside the auth MCP exclusion.
  // 1.40.0 (DG-401) the setup wizard routes (exchangeSetupToken, getSetupState,
  // putSetupOrganization), mounted and excluded from MCP (owner 2026-11-30).
  // 1.34.0 (DG-487, landed after 1.40.0) listMyRecent, the person's recent work, and
  // its MCP verb activity recent.
  // 1.41.0 (DG-401 slice B) the setup wizard's sign-in and mail tests and saves
  // (startSetupSignInTest, putSetupSignIn, testSetupMail, putSetupMail).
  // 1.36.0 (DG-398, landed after 1.41.0) the invitation accept route, the
  // password reset pair and the methods answer's passwordReset, inside the
  // auth MCP exclusion, and the invitation create answer's delivery and link.
  // 1.42.0 is DG-399 B1's. 1.43.0 (DG-401 slice C1) finishing setup
  // (completeSetup) and the tested administrator in the setup state.
  // 1.44.0 (DG-488) the Home reads listNeeds, listSince and markHomeSeen;
  // markHomeSeen excluded from MCP (family home-mark, owner 2026-11-30).
  // 1.45.0 (DG-480, landed after DG-488's 1.44.0; 1.33.0 became DG-399 A's)
  // the ranked search answer: stage, counts, timeline, tagCounts, evidence.
  // 1.46.0 (DG-401 slice C2) the setup test's callback returns to /setup;
  // 1.47.0 (DG-504 milestone 1) the optional Idempotency-Key of the three
  // email writes; 1.48.0 (DG-399 B2) the methods answer names sso, and
  // inviteEmail answers 409 email-invitations-off under single sign-on
  // without Google.
  // 1.49.0 (DG-401) email and password name the first administrator.
  // 1.50.0 (DG-504 milestone 2) the optional Idempotency-Key of the five creates.
  // 1.51.0 (DG-508) the sharing summary on listed folders and documents.
  // 1.52.0 (DG-507) the people list carries the stored sign-in address.
  // 1.53.0 (DG-506) inherited grants and General access.
  // 1.54.0 (DG-399) the sign-in settings routes; the methods answer names the protocol.
  // 1.55.0 (DG-509) the methods answer says whether email and password are
  // offered to everyone.
  // 1.56.0 (DG-499) the audit record export.
  // 1.57.0 (DG-400 S0) reserves the SCIM provisioning token scheme and models.
  // 1.58.0 (DG-502) the Home row details.
  // 1.59.0 (DG-493) getMyPins and setMyPins.
  // 1.60.0 (DG-515) the reference search's target.
  // 1.61.0 (DG-495) the Home read listMyPublished; excluded from MCP (family home-published).
  // 1.62.0 (DG-522) the version answer names the edition; no new operation.
  // 1.63.0 (DG-514) find's timeline counted before the range, per kind.
  // 1.64.0 (DG-494) the Home featured publications and announcement.
  // 1.65.0 (DG-486) comment hits carry the ladder's stage, marked ranges, part, thread link and folder.
  // 1.72.0 (DG-534) the save's optional Idempotency-Key.
  // 1.73.0 (DG-534) a whiteboard revision's highestRetiredIds,
  // 1.74.0 (DG-537) the placement states of a whiteboard,
  // 1.75.0 (DG-536) the pictures a whiteboard owns.
  // 1.76.0 (DG-558) the story scene type chart.
  // 1.77.0 (DG-560) the picture link of a chart (getChartRenderImage).
  // 1.78.0 (DG-560) that link opens with a personal API key too.
  // 1.79.0 (DG-574) charts that belong to a document, story or whiteboard.
  // 1.80.0 (DG-579) the browser's first workspace visit.
  // 1.81.0 (DG-537) the asset search finds whiteboards.
  // 1.82.0 (DG-547) theme packages.
  // 1.83.0 (DG-548) designs and packages started empty or as a separate copy.
  // 1.84.0 (DG-536) a Media picture imported from a link.
  // 1.85.0 (DG-551) a theme package's files over a link, a new design in an open package draft.
  // 1.86.0 (DG-541) a whiteboard's comment anchors, Used in for one part, links to a place.
  // 1.87.0 (DG-552) what a design proposal looks like, for who decides on it (getDesignPreview).
  // 1.88.0 (DG-539) a story's whiteboard scene pins its board.
  // 1.89.0 (DG-552) a design draft's preview and its chosen samples (getDesignDraftPreview).
  // 1.90.0 (DG-552 V4) a personal API key opens a draft's preview pictures (owner 2026-12-18).
  // 1.91.0 (DG-540) a document shows a whiteboard by ::whiteboard.
  // 1.92.0 (DG-549) a theme's own font files (uploadThemeFont, getThemeFont).
  // 1.93.0 (DG-570) an approved design draft leaves the lists; an open proposal keeps its draft out of the Trash.
  // 1.94.0 (DG-542) copying a whiteboard (copyWhiteboard).
  // 1.95.0 (DG-581) a document design zone takes on: closing, the closing band.
  // 1.96.0 (DG-557) a history entry that Atlas wrote itself says so.
  // 1.97.0 (DG-542) exporting a whiteboard as a PNG or PDF (createWhiteboardExport, getWhiteboardExport).
  assert.equal(contract.info.version, "1.97.0");
  const manifest = contract.components.schemas.StoryManifest;
  for (const key of ["defaults", "design"]) {
    assert.ok(manifest.properties[key], key);
    assert.ok(!manifest.required.includes(key), key + " is optional");
  }
  const doc = readFileSync(`${root}docs/managed-platform-contract.md`, "utf8");
  assert.match(doc, /1\.10\.0 \(DG-367/);
});
