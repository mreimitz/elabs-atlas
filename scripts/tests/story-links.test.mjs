/**
 * DG-370: a link from a slide to a scene is a go-to with Return in the player, and the session
 * manifest lists it as a derived go-to connection (RS-32 operations contract, linkElement).
 *
 * - `sceneLinksOf` (server/managed/story-links.mjs) reads the scene links the compiler reads:
 *   its targets equal `compilePresentation(...).links` scene targets, slide by slide.
 * - The pure resolver lists each as `{ id: "link:<from>:<to>", meaning: "goto", derived: "link" }`
 *   (fixture `operations/link-scene.after.md`); a web link is none, a pair is listed once, an
 *   authored go-to between the same two scenes is not doubled, and a self-link is none.
 * - The controller (src/story-player/navigation.ts) follows it with one frame pushed: Return
 *   comes back to the slide and beat it left; the strip never offers it as a go-to; the detour
 *   limit applies; `linkTarget` reads the id in the slide's instance.
 * - The renderer marks linked elements and words with `data-link-scene` / `data-link-url`; web
 *   words open a new tab with `rel="noopener noreferrer"`.
 * - A link on a directive nested in another (a card in a box) is read too; a `javascript:` or
 *   `data:` link on an element or words renders no `data-link-url` and no href.
 * - `bindSlideLinks` (src/story-player/chrome/slide-links.ts) follows a click or Enter through a
 *   shadow root, never lets the page navigate, and keeps Enter on a link from the player's keys.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-links.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import * as resolution from "../../server/managed/story-resolution.mjs";
import * as links from "../../server/managed/story-links.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import { contractFromManifest } from "../../server/managed/story-template.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REWORK = `${root}tests/fixtures/stories-rework/`;
const read = (path) => readFileSync(`${REWORK}${path}`, "utf8");
const load = (path) =>
  runnerImport(`${root}${path}`, {
    root,
    configFile: false,
    logLevel: "error",
  }).then((r) => r.module);
const nav = await load("src/story-player/navigation.ts");
const slideLinks = await load("src/story-player/chrome/slide-links.ts");

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ASSETS = new Map();
const ws = (text) =>
  text.replace(/ws\/(fixture-[\w-]+)/g, (_, key) => {
    if (!ASSETS.has(key)) ASSETS.set(key, uuid(500 + ASSETS.size));
    return `ws/${ASSETS.get(key)}`;
  });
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
const resolve = (text) =>
  resolution.resolveStory({
    root: {
      documentId: uuid(1),
      revisionId: uuid(2),
      publicationId: uuid(3),
      text: ws(text),
    },
    lookup,
  });
const manifestOf = async (text) => {
  const r = await resolve(text);
  return {
    story: uuid(1),
    title: r.title,
    resolvedAt: "2026-11-22T00:00:00Z",
    scenes: r.scenes,
    sections: r.sections,
    routes: r.routes,
    connections: r.connections,
    diagnostics: r.diagnostics,
  };
};

const base = read("base.md");
const linked = read("operations/link-scene.after.md");
/** `base.md` with `edit` applied to the s-overview slide's text. */
const withOverview = (text, edit) => {
  const at = text.indexOf("--- {#s-overview");
  const end = text.indexOf("\n--- {", at + 1);
  return text.slice(0, at) + edit(text.slice(at, end)) + text.slice(end);
};
const words = withOverview(
  base,
  (slide) =>
    `${slide}\nSee [the architecture](#sc-arch), \`[code](#s-next)\` and ![pic](#s-value).\n\nAlso [the close](#s-next) and [again](#s-next).\n`,
);

test("sceneLinksOf reads the scene links the compiler reads", () => {
  const cases = [
    linked,
    read("operations/link-website.after.md"),
    words,
    withOverview(
      base,
      (slide) =>
        `${slide}\n\`\`\`\n[fenced](#s-next)\n\`\`\`\n\n<p>[html](#s-next)</p>\n\n:::box{x=1 y=1 w=2 h=2 link="#s-next"}\nNo id\n:::\n`,
    ),
  ];
  for (const text of cases) {
    const compiled = compilePresentation(text, null, null)
      .links.filter((l) => l.target.scene !== undefined)
      .map((l) => [l.slide, l.element, l.target.scene]);
    const read = links
      .sceneLinksOf(parsePresentation(text).slides)
      .map((l) => [l.slide, l.element, l.scene]);
    assert.deepEqual(read, compiled);
  }
  assert.deepEqual(
    links
      .sceneLinksOf(parsePresentation(words).slides)
      .map((l) => [l.element, l.scene]),
    [
      [null, "sc-arch"],
      [null, "s-next"],
      [null, "s-next"],
    ],
    "code spans and images are not links",
  );
});

test("sceneLinksOf reads a link on a directive nested inside another", () => {
  const text = withOverview(
    base,
    (slide) =>
      `${slide}\n:::box{#b-outer x=70 y=60 w=20 h=20}\n:::card{#c-inner title="Inner" tone=neutral link="#s-next"}\nInside\n:::\n:::\n`,
  );
  const compiled = compilePresentation(text, null, null)
    .links.filter((l) => l.target.scene !== undefined)
    .map((l) => [l.slide, l.element, l.target.scene]);
  assert.ok(
    compiled.some(([, element]) => element === "c-inner"),
    "the compiler reads the nested link",
  );
  assert.deepEqual(
    links
      .sceneLinksOf(parsePresentation(text).slides)
      .map((l) => [l.slide, l.element, l.scene]),
    compiled,
  );
});

test("the manifest lists an element's scene link as a derived go-to", async () => {
  const r = await resolve(linked);
  const derived = r.connections.filter((c) => c.derived === "link");
  assert.deepEqual(derived, [
    {
      id: "link:s-overview:sc-arch",
      from: "s-overview",
      to: "sc-arch",
      meaning: "goto",
      label: "",
      via: null,
      derived: "link",
    },
  ]);
  assert.ok(
    r.connections.some((c) => c.id === "cn-query" && !("derived" in c)),
    "authored connections carry no derived key",
  );
});

test("contract 1.12.0: a manifest with a derived link passes the closed StoryManifest schema", async () => {
  const contract = JSON.parse(
    readFileSync(`${root}schema/managed-api.v1.json`, "utf8"),
  );
  // 1.13.0 (DG-165) added the references answer's diagram view blocks after this, 1.14.0
  // (DG-386) the story PDF record's stamp.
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
  const item =
    contract.components.schemas.StoryManifest.properties.connections.items;
  assert.equal(item.properties.derived.const, "link");
  assert.ok(!item.required.includes("derived"), "derived is optional");
  // The resolver's result as the service sends it (manifest service: usage off, ids on).
  const { usage: _usage, ...rest } = await resolve(linked);
  const manifest = {
    story: uuid(1),
    revisionId: uuid(2),
    resolvedAt: "2026-11-22T00:00:00.000Z",
    ...rest,
  };
  assert.ok(manifest.connections.some((c) => c.derived === "link"));
  assert.doesNotThrow(() => validateManagedModel("StoryManifest", manifest));
});

test("a web link, a repeated pair, an authored go-to and a self-link add none", async () => {
  const web = await resolve(read("operations/link-website.after.md"));
  assert.equal(web.connections.filter((c) => c.derived).length, 0);
  const r = await resolve(words);
  assert.deepEqual(
    r.connections.filter((c) => c.derived).map((c) => [c.from, c.to]),
    [
      ["s-overview", "sc-arch"],
      ["s-overview", "s-next"],
    ],
  );
  assert.deepEqual(
    resolution
      .linkConnections(
        [
          ["a", "b"],
          ["a", "a"],
          ["a", "c"],
          ["a", "b"],
        ],
        [{ from: "a", to: "c", meaning: "goto" }],
      )
      .map((c) => c.id),
    ["link:a:b"],
  );
});

test("the player follows a scene link as a go-to with Return", async () => {
  const manifest = await manifestOf(linked);
  const n = nav.createNavigator(manifest);
  const start = n.start("rt-exec");
  const at = n.next(start);
  assert.equal(at.node, "s-overview");
  assert.equal(n.linkTarget("s-overview", "sc-arch"), "sc-arch");
  assert.equal(n.linkTarget("s-overview", "sc-missing"), null);
  assert.ok(
    !n.available(at).some((o) => o.op === "goto"),
    "the strip never offers the derived go-to",
  );
  const there = n.followLink(at, "sc-arch", { capture: "kept" });
  assert.equal(there.node, "sc-arch");
  assert.equal(there.stack.length, 1);
  assert.equal(there.stack[0].via, "link:s-overview:sc-arch");
  const ret = n.available(there).find((o) => o.op === "return");
  assert.ok(ret, "Return is offered at the target");
  assert.equal(ret.to, "s-overview");
  const back = n.return(there);
  assert.equal(back.node, "s-overview");
  assert.equal(back.beat, at.beat);
  assert.equal(back.stack.length, 0);
  assert.equal(back.restore, "kept");
  assert.throws(() => n.followLink(at, "sc-missing"), /unknown scene/);
});

test("a link follow respects the detour limit and reads ids in the slide's instance", async () => {
  const manifest = await manifestOf(linked);
  const n = nav.createNavigator(manifest);
  let s = n.next(n.start("rt-exec"));
  const frame = {
    origin: "s-open",
    beat: 0,
    capture: undefined,
    routeIndex: 0,
    via: "x",
  };
  s = { ...s, stack: Array.from({ length: nav.MAX_FRAMES }, () => frame) };
  const refused = n.followLink(s, "sc-arch");
  assert.equal(refused.node, "s-overview");
  assert.equal(refused.notice?.code, "detour-limit");
  const nested = nav.createNavigator({
    ...manifest,
    scenes: [
      ...manifest.scenes,
      { ...manifest.scenes[0], id: "in-a/s-x" },
      { ...manifest.scenes[0], id: "in-a/s-y" },
    ],
  });
  assert.equal(nested.linkTarget("in-a/s-x", "s-y"), "in-a/s-y");
  assert.equal(nested.linkTarget("in-a/s-x", "s-open"), null);
  assert.equal(nested.linkTarget("in-a/s-x", "in-a/s-y"), null);
});

test("the renderer marks element and word links; web words open a new tab", async () => {
  const design = await sampleDesign();
  const contract = contractFromManifest(design);
  const text = withOverview(
    read("operations/link-scene.after.md").replace(
      ":::box{#b-sources x=4 y=10 w=28 h=40}",
      ':::box{#b-sources x=4 y=10 w=28 h=40 link="https://example.invalid/a"}',
    ),
    (slide) =>
      `${slide}\nGo [to the close](#s-next) or [out](https://example.invalid/b).\n`,
  );
  const compiled = compilePresentation(text, contract, null);
  const slide = compiled.tree.slides.find((s) => s.id === "s-overview");
  const html = renderSlide(slide, design, {});
  const doc = new JSDOM(`<body>${html}</body>`).window.document;
  assert.equal(
    doc.querySelector('[data-id="b-engine"]').getAttribute("data-link-scene"),
    "sc-arch",
  );
  assert.equal(
    doc.querySelector('[data-id="b-sources"]').getAttribute("data-link-url"),
    "https://example.invalid/a",
  );
  const scene = doc.querySelector("a[data-link-scene]");
  assert.equal(scene.getAttribute("href"), "#s-next");
  assert.equal(scene.textContent, "to the close");
  const web = doc.querySelector('a[href="https://example.invalid/b"]');
  assert.equal(web.getAttribute("target"), "_blank");
  assert.equal(web.getAttribute("rel"), "noopener noreferrer");
});

test("bindSlideLinks follows clicks and Enter through a shadow root, never navigating", () => {
  const dom = new JSDOM(
    `<body><div id="stage"><section></section></div></body>`,
    {
      url: "https://atlas.invalid/story#story/x/s-overview",
    },
  );
  const { document } = dom.window;
  globalThis.Element = dom.window.Element;
  const stage = document.getElementById("stage");
  const host = stage.querySelector("section");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<div data-box="true" data-id="b-engine" data-link-scene="sc-arch"><p>Engine</p></div><a href="#s-next" data-link-scene="s-next">close</a><div data-id="b-web" data-link-url="https://example.invalid/a">web</div><a href="https://example.invalid/b" target="_blank">out</a>`;
  slideLinks.markSlideLinks(shadow);
  const box = shadow.querySelector('[data-id="b-engine"]');
  assert.equal(box.getAttribute("role"), "link");
  assert.equal(box.getAttribute("tabindex"), "0");
  assert.equal(
    shadow.querySelector("a[data-link-scene]").getAttribute("role"),
    null,
  );
  const followed = [];
  const opened = [];
  let reachedDocument = 0;
  document.addEventListener("keydown", () => reachedDocument++);
  const unbind = slideLinks.bindSlideLinks(stage, {
    scene: (id) => followed.push(id),
    open: (url) => opened.push(url),
  });
  const click = (el) => {
    const event = new dom.window.MouseEvent("click", {
      bubbles: true,
      composed: true,
      cancelable: true,
      button: 0,
    });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const enter = (el) => {
    const event = new dom.window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(click(box.querySelector("p")), true);
  assert.equal(click(shadow.querySelector("a[data-link-scene]")), true);
  assert.equal(click(shadow.querySelector('[data-id="b-web"]')), true);
  assert.equal(click(shadow.querySelector('a[target="_blank"]')), false);
  assert.deepEqual(followed, ["sc-arch", "s-next"]);
  assert.deepEqual(opened, ["https://example.invalid/a"]);
  assert.equal(dom.window.location.hash, "#story/x/s-overview");
  assert.equal(enter(box), true);
  assert.deepEqual(followed, ["sc-arch", "s-next", "sc-arch"]);
  enter(shadow.querySelector('a[target="_blank"]'));
  assert.equal(
    reachedDocument,
    0,
    "Enter on a link never reaches the player's keys",
  );
  unbind();
  click(box);
  assert.equal(followed.length, 3, "unbound");
  delete globalThis.Element;
});

test("the renderer drops a script or data link on an element and on words", async () => {
  const design = await sampleDesign();
  const contract = contractFromManifest(design);
  for (const bad of ["javascript:alert(1)", "data:text/html,x"]) {
    const text = withOverview(
      base,
      (slide) =>
        `${slide}\n:::box{#b-bad x=70 y=60 w=20 h=20 link="${bad}"}\nBad\n:::\n\nSee [these words](${bad}).\n`,
    );
    const compiled = compilePresentation(text, contract, null);
    const slide = compiled.tree.slides.find((s) => s.id === "s-overview");
    // The compiler refuses the link (L-006); the renderer must refuse it too when a tree
    // carries one anyway (a stored or hand-built tree), so the test puts it on the node.
    assert.ok(
      compiled.diagnostics.some((d) => d.code === "L-006"),
      `the compiler refuses ${bad}`,
    );
    const find = (value) => {
      if (!value || typeof value !== "object") return null;
      if (value.id === "b-bad") return value;
      for (const child of Object.values(value)) {
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    find(slide).link = { url: bad };
    const html = renderSlide(slide, design, {});
    const doc = new JSDOM(`<body>${html}</body>`).window.document;
    const box = doc.querySelector('[data-id="b-bad"]');
    assert.ok(box, bad);
    assert.equal(box.getAttribute("data-link-url"), null, bad);
    assert.equal(box.getAttribute("data-link-scene"), null, bad);
    assert.equal(doc.querySelector("[data-link-url]"), null, bad);
    for (const a of doc.querySelectorAll("a[href]"))
      assert.doesNotMatch(
        a.getAttribute("href"),
        /^(?:javascript|data):/i,
        bad,
      );
    assert.ok(!html.includes(`href="${bad}"`), bad);
  }
});
