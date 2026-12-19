/**
 * DG-293 S1: the story studio mounted in jsdom over a page text store.
 *
 * - Gate 9 (keyboard): the outline reorders a route stop with Alt+ArrowUp (at once: DG-365, no
 *   Confirm), renames with F2 and Enter, and every step is announced; Ctrl+Z undoes exactly.
 * - Criterion 8: the extension points exist and are used: `onInsert` is called by the toolbar and
 *   the outline with where the scene goes, panels replace and extend the right panel's tabs, and a
 *   section card draws the ownership badge and inputs slot it is given.
 * - Criterion 14 (phone): the outline is the surface and edits (Alt+Arrow reorder, F2 rename,
 *   Insert); only the map is read-only, with "Open on a larger screen".
 * - Gate 2's return contract, through the page's StorySlides: a slide card's Open leaves for the
 *   slide editor; "Back to the story map" returns to the same card, selected and focused, with
 *   the camera as it was.
 * - The reorder preview speaks titles, stops and route names, never ids; a scene without a title
 *   is named by its kind and position, never by its id.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { loadStudio } from "./helpers/story-studio-dom.mjs";

const { studio, close } = await loadStudio();
after(close);
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const {
  StoryStudio,
  STUDIO_LABELS,
  STUDIO_OUTLINE_LABELS,
  STUDIO_MAP_LABELS,
  studioActions,
  studioState,
  storyEditorActions,
  readStudio,
  READ_ONLY_NOTE,
  RESTRICTED_OPEN,
  toast,
  Toaster,
  studioUndoToast,
} = studio;

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const SECTIONED = read("tests/fixtures/story-ops/section-create.after.md");
const P = "/stories/studio-ui";

let mounted = null;
async function mount(text, props = {}) {
  const page = { text, writes: [] };
  function Host() {
    const [current, setText] = useState(text);
    page.text = current;
    page.set = setText;
    return h(StoryStudio, {
      path: P,
      text: current,
      onSourceEdit: (next) => {
        page.writes.push(next);
        setText(next);
      },
      editable: true,
      phone: false,
      ...props,
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      h(ThemeProvider, { storageKey: null, motionStorageKey: null }, h(Host)),
    );
  });
  mounted = { root, host };
  return { page, host };
}

beforeEach(async () => {
  if (mounted) {
    const { root, host } = mounted;
    await act(async () => root.unmount());
    host.remove();
    mounted = null;
  }
  studioActions.reset();
});
after(async () => {
  if (mounted) await act(async () => mounted.root.unmount());
});

const $ = (host, selector) => host.querySelector(selector);
const row = (host, id) => $(host, `[data-outline-id="${id}"]`);
async function key(target, init) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}
async function click(target) {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}
// A Radix tab opens on the press (mousedown), not on the click.
const status = (host) => $(host, '[data-slot="studio-status"]').textContent;
/** A tree row's accessible name: the brand Tree names a row by its label (`aria-labelledby`). */
/** One animation frame: the outline scrolls and returns focus on the next frame. */
const frame = () =>
  act(async () => new Promise((done) => requestAnimationFrame(done)));
/** Opens a row's overflow menu from the keyboard (Shift+F10) and returns it. */
async function rowMenu(host, id) {
  await key(row(host, id), { key: "F10", shiftKey: true });
  const menu = document.querySelector(
    `[data-slot="studio-outline-actions"][data-outline-for="${id}"]`,
  );
  assert.ok(menu, `Shift+F10 opens the menu of ${id}`);
  return menu;
}
async function typeInto(field, value) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const ID = /\b(?:rt|s|sc|se|cn)-[a-z0-9]/;

test("criterion 8: onInsert, right panel tabs, and the section badge and inputs slots are extension points", async () => {
  const inserts = [];
  const extensions = {
    onInsert: (at, context) => inserts.push({ ...at, path: context.path }),
    panels: [
      {
        id: "scene",
        label: "Scene (S2)",
        render: () => h("p", { "data-stub": "scene" }, "stub scene panel"),
      },
      {
        id: "extra",
        label: "Extra",
        render: () => h("p", { "data-stub": "extra" }, "stub extra"),
      },
    ],
    sectionBadge: (section) =>
      h("span", { "data-stub": "badge" }, `Owned ${section.id}`),
    sectionInputs: (section) =>
      h("span", { "data-stub": "inputs" }, `Inputs ${section.id}`),
  };
  const { page, host } = await mount(SECTIONED, { extensions });
  const card = $(
    host,
    '[data-slot="studio-section-card"][data-section-id="se-core"]',
  );
  assert.ok(card, "the collapsed section draws as a card");
  assert.equal(
    card.querySelector('[data-stub="badge"]').textContent,
    "Owned se-core",
  );
  assert.equal(
    card.querySelector(
      '[data-slot="studio-section-inputs"] [data-stub="inputs"]',
    ).textContent,
    "Inputs se-core",
  );
  assert.equal(
    card.querySelector('[data-slot="studio-section-count"]').textContent,
    STUDIO_MAP_LABELS.count(3),
  );
  assert.equal(
    card.querySelectorAll('[data-slot="studio-miniatures"] li').length,
    3,
  );

  // Owner review 2026-11-07: the toolbar has no Add scene; a card's + After is the map's entry.
  assert.equal($(host, '[data-slot="studio-add"]'), null);
  await click(
    mapNode(host, "s-end").querySelector('[data-slot="studio-card-add-after"]'),
  );
  assert.deepEqual(inserts, [
    { after: "s-end", route: "rt-tech", origin: "card", path: P },
  ]);
  await click(row(host, "sc-arch"));
  await click(
    (await rowMenu(host, "sc-arch")).querySelector(
      '[data-slot="studio-outline-add"]',
    ),
  );
  assert.deepEqual(inserts[1], {
    after: "sc-arch",
    route: "rt-tech",
    origin: "outline",
    path: P,
  });
  assert.equal(
    page.writes.length,
    0,
    "the shell writes nothing when the chooser owns insertion",
  );

  await click($(host, '[data-slot="studio-panel-toggle"]'));
  const tabs = [
    ...host.querySelectorAll('[data-slot="studio-panel"] [role="tab"]'),
  ].map((t) => [t.dataset.tab, t.textContent]);
  // DG-413 milestone 7: no Routes tab; routes are built on the map.
  assert.deepEqual(tabs, [
    ["scene", "Scene (S2)"],
    ["validation", STUDIO_LABELS.validationTab],
    ["extra", "Extra"],
  ]);
  // A panel the studio no longer has (a stored "routes" from before DG-413) shows the first tab,
  // never an empty panel.
  await act(async () => studioActions.setPanel(P, "routes"));
  assert.equal(
    $(host, '[data-slot="studio-panel"] [role="tab"][data-state="active"]')
      ?.dataset.tab,
    "scene",
  );
  assert.ok(
    $(host, '[data-stub="scene"]'),
    "the scene tab renders the extension's panel",
  );
});

test("an empty story shows the empty state with Add first stop", async () => {
  const { page, host } = await mount(read("tests/fixtures/story-ops/empty.md"));
  assert.ok($(host, '[data-slot="studio-empty"]'));
  assert.equal(
    $(host, '[data-slot="studio-empty"]').textContent.includes(
      STUDIO_LABELS.emptyTitle,
    ),
    true,
  );
  await click($(host, '[data-slot="studio-add-first"]'));
  assert.equal(readStudio(page.text).story.scenes.length, 1);
});

const mapNode = (host, id) => $(host, `.react-flow__node[data-id="${id}"]`);

test("leaving the slide editor any other way drops the way back", async () => {
  studioActions.leaveFor(P, "s-layer");
  storyEditorActions.setView("source");
  assert.equal(studioState(P).returnTo, null, "a view switch");
  studioActions.leaveFor(P, "s-layer");
  storyEditorActions.setSurface("map");
  assert.equal(studioState(P).returnTo, null, "the map chosen directly");
});

// The label pill itself is drawn only once React Flow measures the cards, so the browser test
// (story-studio-browser.mjs) checks it; here the panel a selected edge shows.
test("a selected connection shows its meaning and full label in the panel", async () => {
  const MIXED = read("tests/fixtures/stories/minimal-mixed.md");
  const { host } = await mount(MIXED);
  const connection = readStudio(MIXED).story.connections.find(
    (c) => c.meaning === "explore" && c.label,
  );
  assert.ok(connection, "the mixed story has a labelled explore connection");
  await act(async () => studioActions.select(P, connection.id));
  // DG-413 milestone 5: selecting a connection opens its inspector by itself, with no toggle.
  const panel = $(host, '[data-slot="studio-edge-panel"]');
  assert.ok(panel, "selecting the connection opens the panel showing it");
  assert.ok(panel.textContent.includes("Explore connection"));
  assert.equal(
    panel.querySelector('[data-slot="studio-edge-panel-label"]').textContent,
    connection.label,
  );
  assert.doesNotMatch(panel.textContent, ID);
});

test("DG-385: a card's Details opens the panel with focus on its heading, and pulses the panel when it already shows the card", async () => {
  const { host } = await mount(SECTIONED);
  const details = (id) =>
    mapNode(host, id).querySelector('[data-slot="studio-card-details"]');
  const panel = () => $(host, '[data-slot="studio-panel"]');
  const heading = () =>
    panel().querySelector(
      '[data-slot="studio-panel-content"][data-state="active"] [data-panel-heading]',
    );
  assert.equal(STUDIO_MAP_LABELS.details, "Details");
  assert.equal(details("s-end").textContent, "Details");
  assert.equal(panel(), null, "the panel starts closed");

  await click(details("s-end"));
  assert.equal(studioState(P).panel, "scene");
  assert.equal(studioState(P).selection, "s-end");
  assert.ok(heading(), "the scene tab shows a heading");
  assert.equal(
    document.activeElement,
    heading(),
    "focus moves to the panel's heading",
  );
  assert.equal(
    panel().getAttribute("data-pulse"),
    null,
    "a panel that opens on the card does not pulse",
  );

  // Pressed again while the panel shows that card: it still answers, focus and a pulse.
  $(host, '[data-slot="studio-panel-toggle"]').focus();
  await click(details("s-end"));
  assert.equal(document.activeElement, heading());
  assert.ok(
    panel().getAttribute("data-pulse"),
    "the panel already showing the card pulses once",
  );
  await act(async () => {
    panel().dispatchEvent(
      Object.assign(new Event("animationend", { bubbles: true }), {
        animationName: "studio-panel-pulse",
      }),
    );
  });
  assert.equal(panel().getAttribute("data-pulse"), null, "the pulse ends");

  // Another card's Details moves the panel to that card, with no pulse.
  await click(details("s-open"));
  assert.equal(studioState(P).selection, "s-open");
  assert.equal(document.activeElement, heading());
  assert.equal(panel().getAttribute("data-pulse"), null);
});

test("N4: every refusal reason is a plain sentence without an id or a code", async () => {
  const source = read("src/spec/story-ops/story-ops.ts");
  const union = source.slice(
    source.indexOf("export type StoryOpRefusalReason"),
    source.indexOf("export interface StoryOpRefusal "),
  );
  const reasons = [...union.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(reasons.length >= 20, "the reasons were read from the source");
  for (const reason of reasons) {
    const sentence = studio.REFUSAL_SENTENCES[reason];
    assert.ok(sentence, `${reason} has a sentence`);
    assert.doesNotMatch(sentence, ID, reason);
    assert.ok(!sentence.includes(reason), `${reason} is not shown as a code`);
    assert.doesNotMatch(sentence, /\b[a-z]+-[a-z]+(?:-[a-z]+)*\b/, reason);
    assert.match(sentence, /^[A-Z].*\.$/, reason);
  }
});

test("the Validation tab shows each problem as a plain sentence, with no id and no L-NNN code", async () => {
  const MIXED = read("tests/fixtures/stories/minimal-mixed.md");
  const broken = MIXED.replace(
    "to: s-end\n      meaning: continue",
    "to: s-nowhere\n      meaning: continue",
  );
  assert.notEqual(broken, MIXED, "the fixture was broken");
  const model = readStudio(broken);
  assert.ok(model.story, "the story still reads");
  assert.ok(model.diagnostics.length > 0, "there are problems to show");
  const { host } = await mount(broken);
  await act(async () => studioActions.setPanel(P, "validation"));
  const rows = [
    ...host.querySelectorAll('[data-slot="studio-validation-panel"] li'),
  ];
  assert.equal(rows.length, model.diagnostics.length);
  rows.forEach((li, i) => {
    assert.equal(
      li.dataset.code,
      model.diagnostics[i].code,
      "the code stays as a data attribute",
    );
    assert.equal(
      li.textContent,
      studio.plainDiagnostic(model, model.diagnostics[i]),
      "the problem's plain sentence",
    );
    assert.doesNotMatch(li.textContent, /\bL-\d{3}\b/);
    assert.doesNotMatch(li.textContent, ID);
  });
  assert.equal(
    rows.find((li) => li.dataset.code === "L-402")?.textContent,
    "A link from “The live app” leads to a stop this story does not have.",
  );
});

// --- S3b: restricted content, the Validation tab in plain words, Escape, read only alone ------

test("C: on a restricted scene, the Validation tab reads Content unavailable", async () => {
  const SECTIONED_LONELY = SECTIONED.replace(
    "  sections:\n",
    '    - type: image\n      id: sc-lonely\n      title: "Alone at the edge"\n      ref: ws/fixture-lineage-image\n      alt: "A picture"\n  sections:\n',
  );
  assert.notEqual(SECTIONED_LONELY, SECTIONED);
  const model = readStudio(SECTIONED_LONELY);
  assert.ok(model.diagnostics.some((d) => d.code === "L-405"));
  const { host } = await mount(SECTIONED_LONELY, {
    extensions: {
      sceneAccess: (scene) =>
        scene.id === "sc-lonely" ? "restricted" : "available",
    },
  });
  await act(async () => studioActions.setPanel(P, "validation"));
  const li = $(
    host,
    '[data-slot="studio-validation-panel"] li[data-code="L-405"]',
  );
  assert.equal(
    li.textContent,
    "“Content unavailable” is on no route, and no link from a route leads to it.",
  );
});

/** One broken story per diagnostic code the studio's story can produce. */
const BROKEN = [
  [
    "L-001",
    "      lens: technical\n",
    "      lens: technical\n      colour: red\n",
  ],
  [
    "L-401",
    'id: sc-demo\n      title: "The live app"',
    'id: sc-arch\n      title: "The live app"',
  ],
  [
    "L-402",
    "to: s-end\n      meaning: continue",
    "to: s-nowhere\n      meaning: continue",
  ],
  ["L-402", "from: s-open\n      to: s-end", "from: s-ghost\n      to: s-end"],
  [
    "L-402",
    "        - sc-detail\n      exits:",
    "        - sc-detail\n        - sc-ghost\n      exits:",
  ],
  ["L-402", "id: s-open\n      explanation", "id: s-gone\n      explanation"],
  [
    "L-403",
    'meaning: explore\n      label: "Lineage in detail"',
    'meaning: continue\n      label: "Lineage in detail"',
  ],
  [
    "L-404",
    "to: s-end\n      meaning: continue",
    "to: sc-arch\n      meaning: continue",
  ],
  [
    "L-405",
    "  sections:\n",
    '    - type: image\n      id: sc-lonely\n      title: "Alone"\n      ref: ws/fixture-lineage-image\n      alt: "A picture"\n  sections:\n',
  ],
  ["L-406", "stops: [s-open, s-end]", "stops: [s-open, s-nowhere, s-end]"],
  [
    "L-407",
    "  routes:\n",
    "    - id: cn-out\n      from: sc-demo\n      exit: nowhere\n      meaning: goto\n  routes:\n",
  ],
  [
    "L-407",
    "  routes:\n",
    "    - id: cn-out\n      from: s-open\n      exit: nowhere\n      meaning: goto\n  routes:\n",
  ],
  ["L-408", "      default: true\n", ""],
  [
    "L-408",
    "      audience: Executives\n",
    "      audience: Executives\n      default: true\n",
  ],
  ["L-409", '      fallback: "A screenshot of the sales app"\n', ""],
  ["L-410", "type: image", "type: hologram"],
  [
    "L-411",
    "      audience: Executives\n",
    "      audience: Executives\n      optional: [sc-demo]\n",
  ],
  [
    "L-412",
    "      stops: [s-open, s-end]\n---\n",
    "      stops: [s-open, s-end]\n  layout:\n    s-ghost: {x: 1, y: 2}\n---\n",
  ],
];

test("C: for every code the fixtures produce, the Validation tab's sentences hold no scene, route or connection id and no code", async () => {
  const seen = new Set();
  for (const [code, from, to] of BROKEN) {
    const text = SECTIONED.replace(from, to);
    assert.notEqual(text, SECTIONED, `${code}: the fixture was broken`);
    const model = readStudio(text);
    const codes = model.diagnostics.map((d) => d.code);
    assert.ok(codes.includes(code), `${code} is produced (${codes})`);
    // Every id the source names, and every id a diagnostic carries.
    const ids = new Set(text.match(/\b(?:s|sc|se|cn|rt|bt)-[a-z0-9-]+/g));
    ids.add("rt-default");
    for (const d of model.diagnostics)
      for (const key of ["sceneId", "connectionId", "routeId", "sectionId"])
        if (d[key]) ids.add(d[key]);
    const { host } = await mount(text);
    await act(async () => studioActions.setPanel(P, "validation"));
    const rows = [
      ...host.querySelectorAll('[data-slot="studio-validation-panel"] li'),
    ];
    assert.equal(rows.length, model.diagnostics.length, code);
    for (const li of rows) {
      seen.add(li.dataset.code);
      const sentence = li.textContent;
      assert.match(sentence, /^\S.*[.]$/, `${li.dataset.code}: a sentence`);
      assert.doesNotMatch(sentence, /\bL-\d{3}\b/, sentence);
      for (const id of ids)
        assert.ok(
          !new RegExp(`(^|[^a-z0-9-])${id}([^a-z0-9-]|$)`).test(sentence),
          `${li.dataset.code}: "${sentence}" names ${id}`,
        );
    }
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    mounted = null;
    studioActions.reset();
  }
  assert.deepEqual(
    [...seen].sort(),
    [...new Set(BROKEN.map(([code]) => code))].sort(),
    "every code was rendered",
  );
});

// --- Design critique fixes: the outline is the brand Tree ---------------------------------------

test("an outline-only issue flags the row in the warning tone and adds no band to the card (N5)", async () => {
  const LINKED = read("tests/fixtures/stories/linked-section-host.md");
  const sentence = "Incomplete: Customer name";
  const { host } = await mount(LINKED, {
    extensions: {
      linkedSection: () => ({
        state: "available",
        title: "Governance",
        scenes: [],
      }),
      outlineIssues: new Map([["in-first", [{ sentence, tone: "warning" }]]]),
    },
  });
  const flag = row(host, "in-first").querySelector(
    '[data-slot="studio-outline-issue"]',
  );
  assert.ok(flag, "the row carries the triangle");
  assert.equal(flag.getAttribute("data-tone"), "warning");
  assert.equal(flag.getAttribute("title"), sentence);
  assert.equal(
    row(host, "in-recap").querySelector('[data-slot="studio-outline-issue"]'),
    null,
  );
  const card = $(
    host,
    '[data-slot="studio-section-card"][data-section-id="in-first"]',
  );
  assert.equal(card.querySelector('[data-slot="studio-card-issue"]'), null);
});

const LAST_STOP_STORY = `---
kind: customer-pitch
template: corporate
title: "Last stop"
story:
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, s-mid, s-end]
    - title: "Short"
      id: rt-short
      stops: [s-mid]
---

--- {#s-open layout=cover}
# Last stop

--- {#s-mid}
# The middle

What it is about.

--- {#s-end layout=end}
::slot{name=cta}
Thank you
`;

/** Runs `body` beside the app's own message host, and takes every message down after. */
async function withToaster(body) {
  const toasterHost = document.createElement("div");
  document.body.append(toasterHost);
  const toasterRoot = createRoot(toasterHost);
  await act(async () => {
    toasterRoot.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(Toaster),
      ),
    );
  });
  try {
    await body();
  } finally {
    await act(async () => toast.dismiss());
    await act(async () => toasterRoot.unmount());
    toasterHost.remove();
  }
}

/**
 * What holds focus, in words: a failed check on two elements would print the whole page, and a
 * jsdom element takes minutes to inspect.
 */
const focused = () => {
  const at = document.activeElement;
  if (!at || at === document.body) return "the page";
  return (
    at.getAttribute("data-outline-id") ??
    at.getAttribute("data-slot") ??
    at.tagName.toLowerCase()
  );
};

/** The messages on screen that carry `text`. */
const toastsSaying = (text) =>
  [...document.querySelectorAll("[data-sonner-toast]")].filter((el) =>
    el.textContent.includes(text),
  );

test("a refused change says why on screen, not only to the live region: Delete on a route's last stop (critic round 3)", async () => {
  await withToaster(async () => {
    const { page, host } = await mount(LAST_STOP_STORY);
    assert.ok(row(host, "s-mid"), "the stop's row is drawn");
    await key(row(host, "s-mid"), { key: "Delete" });
    await frame();
    const said = "Not changed: A route needs at least one stop.";
    assert.equal(status(host), said, "the live region says why");
    const shown = [...document.querySelectorAll("[data-sonner-toast]")].map(
      (el) => el.textContent,
    );
    assert.ok(
      shown.some((text) => text.includes(said)),
      `a visible message says why: ${JSON.stringify(shown)}`,
    );
    assert.ok(row(host, "s-mid"), "the stop stays");
    assert.equal(page.writes.length, 0, "nothing was written");
    assert.equal(
      $(host, '[data-slot="studio-pending"]'),
      null,
      "no preview waits",
    );
  });
});

test("the same refusal twice stands as one message and is spoken twice, by the live region alone (critic round 4)", async () => {
  await withToaster(async () => {
    const { host } = await mount(LAST_STOP_STORY);
    const said = "Not changed: A route needs at least one stop.";
    const region = $(host, '[data-slot="studio-status"]');
    await key(row(host, "s-mid"), { key: "Delete" });
    await frame();
    const first = region.firstElementChild;
    assert.equal(first?.textContent, said, "the live region says why");
    await key(row(host, "s-mid"), { key: "Delete" });
    await frame();
    // POLISH 2: a repeat replaces the standing message; it does not stack another.
    assert.equal(toastsSaying(said).length, 1, "one message, not two");
    // POLISH 3: the live region speaks the repeat (a fresh node with the same words) ...
    const second = region.firstElementChild;
    assert.equal(second?.textContent, said);
    assert.notEqual(second, first, "the repeat is a new node, so it is spoken");
    // ... and the message's words are hidden from readers, so Sonner's region stays quiet.
    const words = toastsSaying(said)[0].querySelector('[aria-hidden="true"]');
    assert.equal(
      words?.textContent,
      said,
      "the message's words are shown only",
    );
  });
});

test("removing an unavailable stop that cannot go says the removal's reason, not the access sentence (critic round 4, FIX 1)", async () => {
  storyEditorActions.setSurface("map");
  await withToaster(async () => {
    const { page, host } = await mount(LAST_STOP_STORY, {
      extensions: {
        sceneAccess: (scene) =>
          scene.id === "s-mid" ? "restricted" : "available",
      },
    });
    const card = $(
      host,
      '[data-slot="studio-scene-card"][data-scene-id="s-mid"]',
    );
    assert.ok(card, "the unavailable card is drawn");
    const remove = card.querySelector('[data-slot="studio-restricted-remove"]');
    assert.ok(remove, "it offers Remove stop");
    await click(remove);
    await frame();
    const said = "Not changed: A route needs at least one stop.";
    assert.equal(status(host), said, "the live region gives the real reason");
    assert.equal(toastsSaying(said).length, 1, "and so does the screen");
    assert.equal(
      toastsSaying(RESTRICTED_OPEN).length,
      0,
      "Remove is not Open: no access sentence",
    );
    assert.ok(!status(host).includes("The middle"), "the stop is never named");
    assert.equal(page.writes.length, 0, "nothing was written");
    assert.equal(
      $(host, '[data-slot="studio-pending"]'),
      null,
      "no preview waits",
    );
  });
});

// Critic round 5, POLISH 1: a held key repeats its keydown many times a second; a refusal is
// said once per hold, not at every repeat. DG-365: a Delete is made at once (no Confirm), so a
// held Delete removes one stop, never one per repeat.
const spoken = () => studioState(P).status.request;

test("a held Delete on a route's last stop says why once, not at every repeat; a new press says it again (critic round 5)", async () => {
  await withToaster(async () => {
    const { host } = await mount(LAST_STOP_STORY);
    const said = "Not changed: A route needs at least one stop.";
    const start = spoken();
    await key(row(host, "s-mid"), { key: "Delete" });
    for (let i = 0; i < 5; i += 1)
      await key(row(host, "s-mid"), { key: "Delete", repeat: true });
    await frame();
    assert.equal(spoken() - start, 1, "one announcement for the whole hold");
    assert.equal(status(host), said);
    assert.equal(toastsSaying(said).length, 1, "one message on screen");
    await key(row(host, "s-mid"), { key: "Delete" });
    assert.equal(spoken() - start, 2, "a new press is said again");
  });
});

test("read only, a held editing key says why once (critic round 5)", async () => {
  await withToaster(async () => {
    const { host } = await mount(LAST_STOP_STORY, {
      editable: false,
      readOnly: true,
    });
    const start = spoken();
    await key(row(host, "s-mid"), { key: "F2" });
    for (let i = 0; i < 5; i += 1)
      await key(row(host, "s-mid"), { key: "F2", repeat: true });
    assert.equal(spoken() - start, 1);
    assert.equal(status(host), READ_ONLY_NOTE);
  });
});

test("DG-365: a Delete on a stop that can go removes it at once, a held Delete removes one stop, and Ctrl+Z brings it back", async () => {
  await withToaster(async () => {
    const path = "/stories/studio-ui-held-delete";
    const { page, host } = await mount(LAST_STOP_STORY, { path });
    await key(row(host, "s-end"), { key: "Delete" });
    await frame();
    assert.equal(page.writes.length, 1, "the first press removes the stop");
    assert.equal(row(host, "s-end"), null, "its row is gone");
    assert.equal(
      $(host, '[data-slot="studio-pending"]'),
      null,
      "no preview waits for a Confirm",
    );
    assert.equal(
      toastsSaying("Deleted").length,
      1,
      "a message says it, with Undo",
    );
    // The key is still held: its repeats reach the row that took the focus, and remove nothing.
    for (let i = 0; i < 5; i += 1)
      await key(row(host, "s-open"), { key: "Delete", repeat: true });
    for (let i = 0; i < 3; i += 1)
      await key(row(host, "s-open"), { key: "Backspace", repeat: true });
    await frame();
    assert.equal(page.writes.length, 1, "a held Delete removes one stop");
    assert.ok(row(host, "s-open"), "the next stop stays");
    await key(row(host, "s-open"), { key: "z", ctrlKey: true });
    await frame();
    assert.equal(page.text, LAST_STOP_STORY, "Undo restores the exact source");
    assert.ok(row(host, "s-end"), "the stop is back");
    studioActions.forget(path);
  });
});

// Critic round 5, FIX 1: Sonner closes a message after its action's click; an Undo that undoes
// nothing keeps its message up to say so, without the action, spoken once by the studio's
// region. Focus leaves the removed action. Sonner hands it back to what held it before the
// messages (the browser harnesses prove that); jsdom gives Sonner no focus origin, so this is the
// fallback: nothing held it, and the outline's current row takes it, never the toolbar's Undo,
// where a second Enter would undo the later change.
test("an Undo after a later change stays to say it undid nothing, spoken once, with focus falling back to the outline's row (critic round 5)", async () => {
  await withToaster(async () => {
    const { page, host } = await mount(LAST_STOP_STORY);
    const rename = async (title) => {
      await key(row(host, "s-mid"), { key: "F2" });
      await typeInto($(host, '[data-slot="studio-outline-rename"]'), title);
      await key($(host, '[data-slot="studio-outline-rename"]'), {
        key: "Enter",
      });
    };
    await rename("The heart");
    let undone = 0;
    await act(async () =>
      studioUndoToast({
        path: P,
        message: "Renamed the stop.",
        undo: () => (undone += 1),
      }),
    );
    await frame();
    const [message] = toastsSaying("Renamed the stop.");
    assert.ok(message, "the change's message stands");
    await rename("The core");
    // The rename hands focus back to its row a frame later; let it, before the click.
    await frame();
    const later = page.text;
    const action = message.querySelector("button");
    assert.equal(action?.textContent, "Undo");
    const current = $(host, '[role="treeitem"][data-tree-id][tabindex="0"]');
    assert.ok(current, "the outline has a current row");
    action.focus();
    const start = spoken();
    await click(action);
    await frame();
    await frame();
    assert.ok(
      document.activeElement === current,
      `with nothing to hand focus back to, the outline's current row takes it: ${focused()}`,
    );
    // Sonner takes a closed message out 200 ms after its close.
    await act(async () => new Promise((done) => setTimeout(done, 400)));
    const gone = "The story changed since that step, so it was not undone.";
    const left = toastsSaying(gone);
    assert.equal(left.length, 1, "the message stays to say so");
    assert.equal(left[0].querySelector("button"), null, "without an Undo");
    assert.equal(
      left[0].querySelector('[aria-hidden="true"]')?.textContent,
      gone,
      "its words are shown only",
    );
    assert.equal(spoken() - start, 1, "spoken once, by the studio's region");
    assert.equal(status(host), gone);
    assert.ok(document.activeElement === current, `and keeps it: ${focused()}`);
    assert.equal(undone, 0, "nothing was undone");
    assert.equal(page.text, later);
  });
});

// A click that never moved focus onto the message (Safari does not focus a clicked button): the
// stale Undo leaves focus where the author was. Parked on the toolbar's Undo, a second or held
// Enter would undo the later change.
test("an Undo after a later change, clicked while focus stays outside the message, leaves focus where it was", async () => {
  await withToaster(async () => {
    const { page, host } = await mount(LAST_STOP_STORY);
    const rename = async (title) => {
      await key(row(host, "s-mid"), { key: "F2" });
      await typeInto($(host, '[data-slot="studio-outline-rename"]'), title);
      await key($(host, '[data-slot="studio-outline-rename"]'), {
        key: "Enter",
      });
    };
    await rename("The heart");
    let undone = 0;
    await act(async () =>
      studioUndoToast({
        path: P,
        message: "Renamed the stop.",
        undo: () => (undone += 1),
      }),
    );
    await frame();
    const [message] = toastsSaying("Renamed the stop.");
    assert.ok(message, "the change's message stands");
    await rename("The core");
    await frame();
    const later = page.text;
    const author = row(host, "s-mid");
    author.focus();
    assert.ok(document.activeElement === author, focused());
    const action = message.querySelector("button");
    assert.equal(action?.textContent, "Undo");
    await click(action);
    await frame();
    await frame();
    assert.ok(
      toastsSaying("The story changed since that step, so it was not undone.")
        .length,
      "the message says nothing was undone",
    );
    assert.notEqual(
      document.activeElement?.getAttribute("data-slot"),
      "studio-undo",
      "not moved to the toolbar's Undo",
    );
    assert.ok(
      document.activeElement === author,
      `focus stays on the row: ${focused()}`,
    );
    assert.equal(undone, 0, "nothing was undone");
    assert.equal(page.text, later);
  });
});

// DG-365 (D6): the history is shared by Story, Slides and Source, so a step made in another view
// leaves the studio's own stack as it was. The message's Undo must still not take that step back:
// it says nothing was undone, and focus stays in the studio, never the page.
test("an Undo pressed after another view changed the text says nothing was undone, changes nothing and leaves focus in the studio", async () => {
  await withToaster(async () => {
    const { page, host } = await mount(LAST_STOP_STORY);
    await key(row(host, "s-mid"), { key: "F2" });
    await typeInto($(host, '[data-slot="studio-outline-rename"]'), "The heart");
    await key($(host, '[data-slot="studio-outline-rename"]'), { key: "Enter" });
    let undone = 0;
    await act(async () =>
      studioUndoToast({
        path: P,
        message: "Renamed the stop.",
        undo: () => (undone += 1),
      }),
    );
    await frame();
    const [message] = toastsSaying("Renamed the stop.");
    assert.ok(message, "the change's message stands");
    // A step made outside the studio (Slides or Source): the text changes, the studio's own
    // stack does not.
    const outside = `${page.text}\n`;
    await act(async () => page.set(outside));
    await frame();
    const action = message.querySelector("button");
    assert.equal(action?.textContent, "Undo");
    action.focus();
    await click(action);
    await frame();
    await frame();
    assert.ok(
      toastsSaying("The story changed since that step, so it was not undone.")
        .length,
      "the message says nothing was undone",
    );
    assert.notEqual(document.activeElement, document.body, "not the page");
    assert.ok(
      document.activeElement?.closest('[data-slot="story-studio"]'),
      `in the studio: ${focused()}`,
    );
    assert.equal(undone, 0, "nothing was undone");
    assert.equal(page.text, outside, "the text is the other view's, unchanged");
  });
});

// DG-365: one history for Story, Slides and Source, so the studio's own steps can no longer go
// stale behind the toolbar's back (that scenario is gone). The intent stays: an Undo the studio
// cannot apply never takes focus out of the studio. Here nothing is left to undo, so the
// toolbar's Undo is disabled, and Ctrl+Z pressed in the studio leaves focus where it was.
test("an Undo pressed with nothing left to undo, the toolbar's Undo disabled, leaves focus in the studio", async () => {
  await withToaster(async () => {
    const path = "/stories/studio-ui-nothing-to-undo";
    const { page, host } = await mount(LAST_STOP_STORY, { path });
    await key(row(host, "s-mid"), { key: "F2" });
    await typeInto($(host, '[data-slot="studio-outline-rename"]'), "The heart");
    await key($(host, '[data-slot="studio-outline-rename"]'), { key: "Enter" });
    await frame();
    assert.equal(page.writes.length, 1, "the rename is one step");
    row(host, "s-mid").focus();
    await key(row(host, "s-mid"), { key: "z", ctrlKey: true });
    await frame();
    assert.equal(page.text, LAST_STOP_STORY, "the one step is undone");
    assert.ok(
      $(host, '[data-slot="studio-undo"]').disabled,
      "the toolbar's Undo is disabled",
    );
    const at = document.activeElement;
    await key(at, { key: "z", ctrlKey: true });
    await frame();
    await frame();
    assert.equal(page.text, LAST_STOP_STORY, "nothing more was undone");
    assert.equal(page.writes.length, 2, "and nothing was written");
    assert.notEqual(document.activeElement, document.body, "not the page");
    assert.ok(
      document.activeElement?.closest('[data-slot="story-studio"]'),
      `in the studio: ${focused()}`,
    );
    assert.equal(document.activeElement, at, "focus stays where it was");
    studioActions.forget(path);
  });
});

test("an empty outline offers Add first scene, the shell's insertion, in the map's words", async () => {
  const { page, host } = await mount(
    read("tests/fixtures/story-ops/empty.md"),
    {
      phone: true,
    },
  );
  const add = $(host, '[data-slot="studio-outline-empty"] button');
  assert.ok(add, "the outline's empty state has an action");
  assert.equal(add.textContent, STUDIO_OUTLINE_LABELS.addFirst);
  assert.equal(add.textContent, STUDIO_MAP_LABELS.addFirst);
  assert.ok(
    host
      .querySelector('[data-slot="studio-outline-empty"]')
      .textContent.includes(STUDIO_MAP_LABELS.emptyTitle),
    "the outline's empty sentence is the map's",
  );
  await click(add);
  assert.equal(readStudio(page.text).story.scenes.length, 1);
});

test("an empty story's Add first scene placeholder sits on the map and asks onInsert for the first scene", async () => {
  const calls = [];
  const extensions = {
    onInsert: (at, context) => calls.push({ ...at, path: context.path }),
  };
  const { page, host } = await mount(
    read("tests/fixtures/story-ops/empty.md"),
    {
      extensions,
    },
  );
  const map = $(host, '[data-slot="studio-map"]');
  assert.ok(map, "the map is drawn for an empty story");
  const first = map.querySelector('[data-slot="studio-add-first"]');
  assert.ok(first, "the placeholder is a node of the map");
  assert.equal(first.textContent.includes(STUDIO_MAP_LABELS.addFirst), true);
  assert.equal(
    $(host, '[data-slot="studio-add"]'),
    null,
    "no toolbar Add scene",
  );
  await click(first);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].origin, "empty");
  assert.equal(calls[0].after, null);
  assert.equal(calls[0].path, P);
  assert.equal(page.writes.length, 0, "onInsert decides; nothing is written");
});

test("read only, an empty story's placeholder is locked and asks for nothing", async () => {
  const calls = [];
  const { page, host } = await mount(
    read("tests/fixtures/story-ops/empty.md"),
    {
      readOnly: true,
      extensions: { onInsert: (at) => calls.push(at) },
    },
  );
  const first = $(host, '[data-slot="studio-add-first"]');
  assert.ok(first);
  assert.equal(first.getAttribute("aria-disabled"), "true");
  assert.equal(first.getAttribute("title"), READ_ONLY_NOTE);
  await click(first);
  assert.deepEqual(calls, []);
  assert.equal(page.writes.length, 0);
});

test("a shared section still being read draws a skeleton title on its card and outline row, never “(no title)” or “0 stops” (N3)", async () => {
  const LINKED = read("tests/fixtures/stories/linked-section-host.md").replace(
    '      title: "Governance (first pass)"\n',
    "",
  );
  const { host } = await mount(LINKED, {
    extensions: {
      linkedSection: (section) =>
        section.id === "in-first"
          ? { state: "reading" }
          : { state: "available", title: "Governance", scenes: [] },
    },
  });
  const card = $(
    host,
    '[data-slot="studio-section-card"][data-section-id="in-first"]',
  );
  assert.ok(card, "the linked section draws as a card");
  assert.ok(card.querySelector('[data-slot="studio-title-reading"]'));
  assert.equal(
    card.querySelector('[data-slot="studio-section-reading"]').textContent,
    "Reading…",
  );
  assert.doesNotMatch(card.textContent, /no title|0 stops/);
  const outlineRow = row(host, "in-first");
  assert.ok(outlineRow.querySelector('[data-slot="studio-title-reading"]'));
  assert.doesNotMatch(outlineRow.textContent, /no title/);
  // Critic round 3, POLISH 2: a selected row is muted itself, so the outline's bar is drawn
  // from the text colour, never the row's own muted fill.
  const bar = outlineRow.querySelector(
    '[data-slot="studio-title-reading"] [data-slot="skeleton"]',
  );
  assert.match(bar.className, /\bbg-foreground\/10\b/);
  assert.doesNotMatch(bar.className, /\bbg-muted\b/);
});

test("DG-613: a scene or a route of another story names that story after its count on the card; a shared section names none", async () => {
  const scene = {
    id: "s-hello",
    type: "slide",
    title: "Hello",
    beats: [],
    entry: {},
  };
  const { host } = await mount(
    read("tests/fixtures/stories/linked-section-host.md"),
    {
      extensions: {
        linkedSection: (section) =>
          section.id === "in-first"
            ? {
                state: "available",
                title: "Main",
                scenes: [scene, { ...scene, id: "s-setup" }],
                slides: [],
                source: "Onboarding",
              }
            : {
                state: "available",
                title: "Governance",
                scenes: [scene],
                slides: [],
              },
      },
    },
  );
  const card = (id) =>
    $(host, `[data-slot="studio-section-card"][data-section-id="${id}"]`);
  assert.ok(card("in-first"), "the route instance draws as a card");
  assert.equal(
    card("in-first").querySelector('[data-slot="studio-section-count"]')
      .textContent,
    "2 stops",
  );
  assert.equal(
    card("in-first").querySelector('[data-slot="studio-section-source"]')
      ?.textContent,
    "· from Onboarding",
  );
  const others = [
    ...host.querySelectorAll('[data-slot="studio-section-card"]'),
  ].filter((c) => c.getAttribute("data-section-id") !== "in-first");
  for (const other of others)
    assert.equal(
      other.querySelector('[data-slot="studio-section-source"]'),
      null,
    );
});
