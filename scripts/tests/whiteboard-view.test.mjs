/**
 * DG-533 (K14, K15 and invariant 2 of the whiteboard item): the pieces of the whiteboard's create
 * step and read-only board view that need no browser. The starters carry the author's name as
 * their title and stay valid boards; the scene draws every object of the shared small fixture by
 * role tokens, never a literal colour; the camera fits, pans, zooms and pinches; the view renders
 * its loading, failed, empty and drawn states with no edit control; and a refused approval that
 * brings back a deleted ID gets the item's sentence, built from the server's own refusal words.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { reusedWhiteboardIdProblems } from "../../server/managed/whiteboard-ids.mjs";
import {
  storyRefusalMessage,
  storyRefusalProblems,
} from "../../server/managed/story-save-problems.mjs";
import {
  COLOR_ROLES,
  loadWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import { WHITEBOARD_STARTERS } from "../../src/spec/whiteboard-starters.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

const starters = await load("src/whiteboard/starters.ts");
const scene = await load("src/whiteboard/scene.ts");
const camera = await load("src/whiteboard/view-transform.ts");
const refusal = await load("src/whiteboard/approval-refusal.ts");
const labels = await load("src/whiteboard/labels.ts");
const view = await load("src/whiteboard/whiteboard-view.tsx");
const words = await load("src/whiteboard/board-text.ts");
const client = await load("src/managed/client.ts");
const guards = await load("src/managed/guards.ts");

test("the starters show blank first, each named by the author and still a valid board", () => {
  const cards = starters.builtInWhiteboardStarters();
  assert.deepEqual(
    cards.map((c) => c.id),
    ["blank", "architecture-review", "decision-board"],
  );
  assert.deepEqual(
    cards.map((c) => c.label),
    ["Blank", "Architecture review", "Decision board"],
  );
  for (const card of cards) {
    assert.equal(card.text, WHITEBOARD_STARTERS[card.id]);
    const named = starters.namedWhiteboardText(card.text, 'Q3 "ingest" board');
    const { board, diagnostics } = loadWhiteboard(named);
    assert.deepEqual(diagnostics, [], card.id);
    assert.equal(board.title, 'Q3 "ingest" board');
    // Only the title line changed: every other byte stays.
    assert.equal(
      named.split("\n").slice(1).join("\n"),
      card.text.split("\n").slice(1).join("\n"),
    );
  }
});

test("the name replaces only the top-level title, never a frame's", () => {
  const text = WHITEBOARD_STARTERS["architecture-review"];
  const named = starters.namedWhiteboardText(text, "Payments");
  assert.match(named, /^title: "Payments"\n/);
  assert.match(named, /\n {4}title: Context\n/);
  assert.equal(starters.namedWhiteboardText(text, "   "), text);
  const untitled = "whiteboard: 1\nobjects: []\n";
  assert.equal(
    starters.namedWhiteboardText(untitled, "New"),
    `title: "New"\n${untitled}`,
  );
});

test("the scene draws every object of the small fixture, coloured by role tokens only", () => {
  const result = scene.sceneOfText(small);
  assert.equal(result.ok, true);
  const { items, bounds, home, title } = result.scene;
  assert.equal(title, "Ingest review");
  assert.deepEqual(
    items.map((i) => [i.id, i.kind]),
    [
      ["f-ingest", "frame"],
      ["f-store", "frame"],
      ["n1", "sticky"],
      ["n2", "sticky"],
      ["s-api", "shape"],
      ["c-calls", "connector"],
      ["t-note", "text"],
      ["s-db", "shape"],
      ["p-schema", "placeholder"],
      ["n3", "sticky"],
      ["c-free", "connector"],
      ["i-mark", "ink"],
    ],
  );
  const calls = items.find((i) => i.id === "c-calls");
  // s-api right anchor and s-db left anchor.
  assert.deepEqual(calls.from, { x: 280, y: 100 });
  assert.deepEqual(calls.to, { x: 700, y: 100 });
  assert.equal(calls.dash, "8 6");
  assert.equal(calls.arrowEnd, true);
  assert.equal(calls.arrowStart, false);
  const free = items.find((i) => i.id === "c-free");
  assert.deepEqual(free.to, { x: 1000.5, y: 460.25 });
  const ink = items.find((i) => i.id === "i-mark");
  assert.deepEqual(
    { x: ink.at.x + ink.points[1][0], y: ink.at.y + ink.points[1][1] },
    { x: -139.5, y: 386.25 },
  );
  // The free connector's end (y 460.25) is the lowest point drawn.
  assert.deepEqual(bounds, { x: -200, y: -100, w: 1360, h: 560.25 });
  assert.deepEqual(home, bounds);
  // No literal colour anywhere in the drawing: every colour is a theme token.
  const colours = JSON.stringify(items);
  assert.doesNotMatch(colours, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(|oklch\(/i);
  assert.equal(items.find((i) => i.id === "n1").stroke, "var(--chart-8)");
  assert.equal(items.find((i) => i.id === "s-db").stroke, "var(--chart-2)");
});

test("every colour role maps to a theme token, the same for Light and Dark", () => {
  const strokes = new Set();
  for (const role of COLOR_ROLES) {
    const stroke = scene.roleStroke(role);
    assert.match(stroke, /^var\(--[a-z0-9-]+\)$/, role);
    assert.match(scene.roleFill(role), /var\(--/, role);
    strokes.add(stroke);
  }
  assert.equal(strokes.size, COLOR_ROLES.length);
});

test("an invalid board is no scene; an empty one has no bounds", () => {
  const bad = scene.sceneOfText("title: x\nwhiteboard: 1\nobjects: 3\n");
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.length > 0);
  const empty = scene.sceneOfText(WHITEBOARD_STARTERS.blank);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.scene.items, []);
  assert.equal(empty.scene.bounds, null);
});

test("the camera fits, pans, zooms at a point and pinches about the fingers' midpoint", () => {
  const fit = camera.fitTransform({ x: 0, y: 0, w: 1000, h: 500 }, 564, 314);
  assert.equal(fit.k, 0.5);
  assert.deepEqual(fit, { x: 32, y: 32, k: 0.5 });
  // Never zoomed in past 1 to fit a small board.
  assert.equal(
    camera.fitTransform({ x: 0, y: 0, w: 10, h: 10 }, 800, 600).k,
    1,
  );
  assert.deepEqual(camera.panBy(fit, 10, -5), { x: 42, y: 27, k: 0.5 });
  const zoomed = camera.zoomAt({ x: 0, y: 0, k: 1 }, { x: 100, y: 50 }, 2);
  assert.deepEqual(zoomed, { x: -100, y: -50, k: 2 });
  assert.equal(camera.zoomAt(fit, { x: 0, y: 0 }, 1000).k, camera.MAX_ZOOM);
  assert.equal(camera.zoomAt(fit, { x: 0, y: 0 }, 0.0001).k, camera.MIN_ZOOM);
  assert.ok(camera.wheelFactor(-100) > 1 && camera.wheelFactor(100) < 1);
  const start = { x: 0, y: 0, k: 1 };
  const spread = camera.pinchTransform(
    start,
    { x: 100, y: 100 },
    { x: 200, y: 100 },
    { x: 50, y: 100 },
    { x: 250, y: 100 },
  );
  assert.deepEqual(spread, { x: -150, y: -100, k: 2 });
  const moved = camera.pinchTransform(
    start,
    { x: 100, y: 100 },
    { x: 200, y: 100 },
    { x: 130, y: 120 },
    { x: 230, y: 120 },
  );
  assert.deepEqual(moved, { x: 30, y: 20, k: 1 });
  assert.equal(
    camera.transformAttribute({ x: 1 / 3, y: 2, k: 0.5 }),
    "translate(0.333 2) scale(0.5)",
  );
});

const render = (props) =>
  renderToStaticMarkup(createElement(view.WhiteboardView, props));
const EDIT_CONTROL =
  /contenteditable|<input|<textarea|data-slot="whiteboard-tool/;

test("the view shows three grey frames while loading, and no spinner", () => {
  const html = render({ state: { status: "loading" } });
  assert.match(html, /data-slot="whiteboard-skeleton"/);
  // A share of the ink, not the muted surface: that one is the canvas's own tone.
  assert.equal(html.match(/rounded-lg bg-foreground\/10/g)?.length, 3);
  assert.match(html, /aria-busy="true"/);
  assert.doesNotMatch(html, /spinner|animate-spin/);
});

test("a board that cannot be read says so and offers Try again", () => {
  const html = render({ state: { status: "failed" }, onRetry: () => {} });
  assert.match(html, /data-slot="whiteboard-error"/);
  assert.ok(html.includes(labels.WHITEBOARD_LABELS.loadFailed));
  assert.match(html, />Try again</);
  const invalid = render({
    state: { status: "ready", text: "title: x\nwhiteboard: 1\nobjects: 3\n" },
    onRetry: () => {},
  });
  assert.ok(invalid.includes("This whiteboard could not be loaded."));
});

test("an empty board shows the read-only sentence on the dotted canvas, no edit control", () => {
  const html = render({
    state: { status: "ready", text: WHITEBOARD_STARTERS.blank },
  });
  assert.match(html, /data-state="empty"/);
  assert.ok(html.includes("This whiteboard is empty."));
  assert.ok(!html.includes(labels.WHITEBOARD_EMPTY_HINT));
  // DG-534: the shared dot paper, not the old zoom-scaled CSS dots.
  assert.match(html, /class="react-flow__background dot-ground"/);
  assert.match(html, /data-gap="16" data-size="1.25"/);
  assert.doesNotMatch(html, /radial-gradient/);
  assert.match(html, /touch-action:none/);
  assert.doesNotMatch(html, EDIT_CONTROL);
  assert.equal(
    labels.WHITEBOARD_EMPTY_HINT,
    "Double-click to add a note, or pick a tool.",
  );
});

test("a board draws each object as SVG, keyboard reachable, with no edit control", () => {
  const html = render({ state: { status: "ready", text: small } });
  assert.match(html, /data-state="ready"/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /aria-label="Ingest review"/);
  assert.match(
    html,
    /data-slot="whiteboard-camera" data-transform="translate\(0 0\) scale\(1\)"/,
  );
  for (const id of ["f-ingest", "n1", "s-api", "c-calls", "s-db", "i-mark"])
    assert.match(html, new RegExp(`data-id="${id}"`), id);
  // The sticky's text wraps to its width (160 units): two lines.
  assert.match(html, />Latency budget<\/tspan><tspan[^>]*>is 200 ms<\/tspan>/);
  assert.ok(html.includes("Ingest path"));
  // The board asks for Sketch lines; the same board with Clean lines keeps the exact ellipse.
  assert.match(html, /data-id="s-db"><path data-slot="whiteboard-sketch-path"/);
  assert.ok(small.includes("line: sketch"));
  const clean = render({
    state: {
      status: "ready",
      text: small.replace("line: sketch", "line: clean"),
    },
  });
  assert.match(clean, /data-id="s-db"><ellipse/);
  assert.doesNotMatch(clean, /whiteboard-sketch-path/);
  assert.doesNotMatch(html, EDIT_CONTROL);
  assert.doesNotMatch(html, /fill:#|stroke:#/i);
});

test("a frame is a soft area without an outline, in every colour (DG-537)", () => {
  const html = render({ state: { status: "ready", text: small } });
  const frames = [
    ...html.matchAll(/data-whiteboard-item="frame"[^>]*><rect ([^>]*)>/g),
  ].map(([, rect]) => rect);
  assert.equal(frames.length, 2);
  for (const rect of frames) {
    assert.doesNotMatch(rect, /stroke/);
    assert.match(rect, /fill:color-mix\(in oklab, /);
  }
  // A pale colour alone is not seen on the paper: each colour lies on a gray frame's tint.
  const tint = (color) => `color-mix(in oklab, ${color} 5%, transparent)`;
  const gray = tint("var(--muted-foreground)");
  for (const role of COLOR_ROLES) {
    const stroke = scene.roleStroke(role);
    assert.equal(
      scene.frameFill(role),
      /^(neutral|ink)/.test(role)
        ? tint(stroke)
        : `color-mix(in oklab, ${stroke} 10%, ${gray})`,
      role,
    );
  }
});

test("text wraps by width and cuts an overlong note with an ellipsis", () => {
  assert.deepEqual(words.wrapLines("one two three four", 90, 16), [
    "one two",
    "three four",
  ]);
  const long = words.wrapLines(Array(80).fill("word").join(" "), 100, 16, 3);
  assert.equal(long.length, 3);
  assert.match(long[2], /…$/);
});

test("a refused approval that brings back a deleted ID gets the item's sentence", () => {
  const head = "title: b\nwhiteboard: 1\nobjects: []\n";
  const proposal = `${head.replace("objects: []", "objects:\n  - { id: n-old, type: sticky, box: { x: 0, y: 0, w: 10, h: 10 } }")}`;
  // The server's own refusal of this approval (repositories/content.mjs), as HTTP answers it.
  const problems = reusedWhiteboardIdProblems(proposal, ["n-old"]);
  assert.equal(problems.length, 1);
  const error = new client.ManagedApiError(
    422,
    "validation-failed",
    storyRefusalMessage(problems),
    "req-1",
    storyRefusalProblems(problems),
  );
  assert.equal(
    refusal.whiteboardReusedIdRefusal(error),
    "This change brings back n-old, which was deleted from the whiteboard. Copy the whiteboard again and suggest the change from the new copy.",
  );
  // The message alone (no problems list) is enough.
  const bare = new client.ManagedApiError(
    422,
    "validation-failed",
    storyRefusalMessage(problems),
  );
  assert.match(refusal.whiteboardReusedIdRefusal(bare), /brings back n-old,/);
});

test("the reused-id refusal travels as a code the client matches, not as a sentence", () => {
  const head = "title: b\nwhiteboard: 1\nobjects: []\n";
  const proposal = head.replace(
    "objects: []",
    "objects:\n  - { id: n-old, type: sticky, box: { x: 0, y: 0, w: 10, h: 10 } }",
  );
  const problems = reusedWhiteboardIdProblems(proposal, ["n-old"]);
  // The server keeps the dialect's code on the problem and on the 422 body.
  assert.equal(problems[0].code, "reused-id");
  const sent = storyRefusalProblems(problems);
  assert.deepEqual(Object.keys(sent[0]).sort(), [
    "code",
    "line",
    "message",
    "sceneId",
  ]);
  assert.equal(sent[0].code, "reused-id");
  assert.equal(sent[0].sceneId, null);
  assert.equal(sent[0].line, null);
  // The client's contract guard reads the body and keeps the code.
  const body = guards.parseErrorBody({
    error: "Content failed validation.",
    code: "validation-failed",
    requestId: "req-1",
    problems: sent,
  });
  assert.ok(body, "the refusal body matches the client's contract guard");
  assert.equal(body.problems[0].code, "reused-id");
  // The code decides: a reworded message still gets the item's sentence, with the ID.
  const coded = new client.ManagedApiError(
    422,
    "validation-failed",
    "Content failed validation.",
    "req-1",
    [{ ...body.problems[0] }],
  );
  assert.match(refusal.whiteboardReusedIdRefusal(coded), /brings back n-old,/);
  const reworded = new client.ManagedApiError(
    422,
    "validation-failed",
    "Content failed validation.",
    "req-1",
    [
      {
        message: "objects[0].id: gone before",
        code: "reused-id",
        sceneId: null,
        line: null,
      },
    ],
  );
  assert.match(
    refusal.whiteboardReusedIdRefusal(reworded),
    /brings back something that was deleted from the whiteboard/,
  );
  // A problem with the sentence but another code is not the reused-ID refusal.
  const other = new client.ManagedApiError(
    422,
    "validation-failed",
    "Content failed validation.",
    "req-1",
    [
      {
        message: problems[0].message,
        code: "unknown-key",
        sceneId: null,
        line: null,
      },
    ],
  );
  assert.equal(refusal.whiteboardReusedIdRefusal(other), null);
});

test("every other refusal keeps its own message", () => {
  const other = new client.ManagedApiError(
    422,
    "validation-failed",
    "Content failed validation: objects[0].box: Expected a mapping { x, y, w, h }, got 3.",
  );
  assert.equal(refusal.whiteboardReusedIdRefusal(other), null);
  const conflict = new client.ManagedApiError(
    409,
    "conflict",
    'The ID "a" belonged to something deleted earlier',
  );
  assert.equal(refusal.whiteboardReusedIdRefusal(conflict), null);
  assert.equal(refusal.whiteboardReusedIdRefusal(new Error("x")), null);
  assert.equal(refusal.whiteboardReusedIdRefusal(null), null);
  assert.equal(
    refusal.reusedIdOf('The ID "a\\"b" belonged to something deleted earlier'),
    'a"b',
  );
});

test("both approval paths ask the whiteboard refusal first, before the generic messages", () => {
  for (const file of [
    "src/reviews/decision-block.tsx",
    "src/managed/proposals.tsx",
  ]) {
    const source = readFileSync(`${root}${file}`, "utf8");
    const asked = source.indexOf("whiteboardReusedIdRefusal(");
    assert.ok(asked > 0, `${file} maps the reused-ID refusal`);
    const generic = source.indexOf("explainedConflict(", asked);
    assert.ok(generic > asked, `${file} asks it before explainedConflict`);
    assert.ok(
      source.indexOf("managedErrorMessage(", asked) > asked,
      `${file} falls back to the generic message`,
    );
  }
});

test("the document page draws a whiteboard with the board view, and the editor only for a writer in edit mode", () => {
  const source = readFileSync(`${root}src/managed/document-view.tsx`, "utf8");
  const branch = source.indexOf('=== "whiteboard" ? (');
  assert.ok(branch > 0, "a whiteboard branch picks the view by kind");
  assert.ok(
    branch <
      source.indexOf(
        'document && head && workspaceFor(document.kind) === "markdown"',
      ),
    "the whiteboard branch comes before the plain-text workspace",
  );
  // DG-534: the view lock is gone on larger screens; the editor mounts only in edit mode on a
  // writable draft, never on a phone, and a phone holds the board in view mode with its reason.
  assert.doesNotMatch(source, /WHITEBOARD_LABELS\.viewOnly/);
  assert.match(
    source,
    /<ManagedWhiteboard[\s\S]*?editing=\{\s*mode === "edit" &&\s*Boolean\(permissions\?\.edit\) &&\s*readOnlyReason === null &&\s*!published &&\s*!phone\s*\}/,
  );
  assert.match(
    source,
    /else if \(document\?\.kind === "whiteboard" && phone\)\s*modeActions\.lockMode\(path, \{\s*mode: "view",\s*reason: WHITEBOARD_LABELS\.phoneViewOnly,\s*\}\)/,
  );
  const lock = source.indexOf('document?.kind === "whiteboard" && phone');
  const phone = source.indexOf("const phone = useIsMobile()");
  assert.ok(
    phone > 0 && phone < lock,
    "the phone is known before the lock effect",
  );
  assert.match(
    source.slice(lock, source.indexOf("useEffect(", lock)),
    /\bphone,\s*\]\);/,
    "the lock follows a change of screen",
  );
});

test("DG-534: rounded, triangle and cylinder shapes draw as SVG by role tokens only", () => {
  const text = [
    "whiteboard: 1",
    "title: Shapes",
    "objects:",
    "  - { id: s-r, type: shape, shape: rounded, box: { x: 0, y: 0, w: 200, h: 80 }, color: accent-2 }",
    "  - { id: s-t, type: shape, shape: triangle, box: { x: 300, y: 0, w: 100, h: 80 } }",
    "  - { id: s-c, type: shape, shape: cylinder, box: { x: 500, y: 0, w: 120, h: 180 }, locked: true }",
    "",
  ].join("\n");
  const result = scene.sceneOfText(text);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.scene.items.map((i) => [i.id, i.kind, i.shape]),
    [
      ["s-r", "shape", "rounded"],
      ["s-t", "shape", "triangle"],
      ["s-c", "shape", "cylinder"],
    ],
  );
  // A quarter of the shorter side; the cylinder's ellipse is a sixth of its height.
  assert.equal(scene.roundedRadius({ x: 0, y: 0, w: 200, h: 80 }), 20);
  assert.deepEqual(scene.cylinderPaths({ x: 500, y: 0, w: 120, h: 180 }), {
    body: "M 500 30 L 500 150 A 60 30 0 0 0 620 150 L 620 30 A 60 30 0 0 0 500 30 Z",
    rim: "M 500 30 A 60 30 0 0 0 620 30",
  });
  // A narrow cylinder keeps its ellipse at most a quarter of its width.
  assert.equal(
    scene.cylinderPaths({ x: 0, y: 0, w: 40, h: 600 }).rim,
    "M 0 10 A 20 10 0 0 0 40 10",
  );
  const html = render({ state: { status: "ready", text } });
  assert.match(html, /<rect[^>]*rx="20"/);
  assert.match(html, /<polygon points="350,0 400,80 300,80"/);
  assert.ok(html.includes('d="M 500 30 A 60 30 0 0 0 620 30"'));
  assert.match(html, /d="M 500 30 A 60 30 0 0 0 620 30" style="[^"]*fill:none/);
  assert.doesNotMatch(
    JSON.stringify(result.scene.items),
    /#[0-9a-f]{3,8}\b|rgb\(|hsl\(|oklch\(/i,
  );
  assert.doesNotMatch(html, /fill:#|stroke:#/i);
  assert.doesNotMatch(html, EDIT_CONTROL);
});
