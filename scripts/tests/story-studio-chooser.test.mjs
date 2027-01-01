/**
 * DG-293 chooser and scene panel, without a browser.
 *
 * - The chooser's operations are the shared story operations (what an MCP client sends): a new
 *   slide, a full-stage asset by reference (`ws/<id>`, never a copy), an asset inside a slide
 *   (DG-224's directive, only for a diagram or a document), a web demo with its fallback, a new
 *   section. Replayed, each changes the source only in inserted lines.
 * - The scene panel writes only the fields that changed, as scene operations; nothing when
 *   nothing changed.
 * - Mounted in jsdom over a fake studio context: the panel shows titles and plain words, never
 *   ids; a restricted scene shows "Content unavailable" with Keep (no write) and Remove; a
 *   refused field keeps the typed text; read-only disables every field; a slide offers Edit slide
 *   through `context.open`.
 * - DG-365 (RS-32 D6): no Save and no Discard. A field is written as one step when it is left or
 *   on Enter (Cmd/Ctrl+Enter in a text area), the lens when chosen; Escape puts the field's text
 *   back; going away writes what is still typed; read only writes nothing.
 * - No unrequested entry: no video in the chooser's kinds; the source holds no hex colours or
 *   company names.
 */
import { join } from "node:path";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Every organization pack's names (docs/organization-pack.md: the neutral pack names none) as one
 * pattern, so this file names no organization; with no organization pack there is none to name.
 */
const organizationNames = readdirSync(join(root, "pack"))
  .filter((id) => id !== NEUTRAL_PACK)
  .flatMap((id) => {
    try {
      const { organization } = loadOrganizationPack({
        root,
        env: { ATLAS_PACK: id },
      }).manifest;
      return [organization.name, organization.shortName];
    } catch {
      return [];
    }
  })
  .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const ORGANIZATION = (bounded) =>
  organizationNames.length
    ? new RegExp(
        bounded
          ? `\\b(?:${organizationNames.join("|")})\\b`
          : organizationNames.join("|"),
        "i",
      )
    : /(?!)/;
const noCss = {
  name: "chooser-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0chooser-css" : null),
  load: (id) => (id === "\0chooser-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const chooser = await server.ssrLoadModule(
  "/src/story-studio/studio-chooser.tsx",
);
const panel = await server.ssrLoadModule("/src/story-studio/scene-panel.tsx");
const model = await server.ssrLoadModule("/src/story-studio/studio-model.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const MIXED = read("tests/fixtures/stories/minimal-mixed.md");

const at = (after, route = "rt-default") => ({
  after,
  route,
  origin: "outline",
});
const ASSET = {
  id: "00000000-0000-4000-8000-000000000002",
  title: "Order flow",
  type: "diagram",
  access: "available",
};
const DOC = {
  id: "00000000-0000-4000-8000-000000000003",
  title: "Pricing guide",
  type: "document-excerpt",
  access: "available",
};

test("scene panel operations: only changed fields, nothing when unchanged", () => {
  const story = model.readStudio(MIXED).story;
  const arch = story.scenes.find((s) => s.id === "sc-arch");
  const draft = {
    explanation: arch.explanation,
    notes: "",
    fallback: arch.fallback,
    lens: "technical",
    alt: "",
    heading: "",
    address: arch.entry.ref,
  };
  assert.deepEqual(panel.sceneEditOperations(arch, draft), []);
  assert.deepEqual(
    panel.sceneEditOperations(arch, {
      ...draft,
      lens: "visual",
      notes: "Pause here.",
    }),
    [
      { op: "setSceneEntry", id: "sc-arch", lens: "visual" },
      { op: "setSceneNotes", id: "sc-arch", notes: "Pause here." },
    ],
  );
  const slide = story.scenes.find((s) => s.id === "s-open");
  const slideOps = panel.sceneEditOperations(slide, {
    ...draft,
    explanation: "",
    notes: "ignored",
    fallback: "ignored",
  });
  assert.deepEqual(slideOps, [
    { op: "setSceneExplanation", id: "s-open", explanation: null },
  ]);
});

test("scene panel operations: a field that would be written as it already is is no change", () => {
  // The panel writes alt, heading, address and fallback trimmed, and blank explanation or notes
  // as "none"; a draft that differs from the saved scene only in what the write drops must
  // produce no operation, so Save does not stay enabled after a save that wrote nothing.
  const story = model.readStudio(MIXED).story;
  const arch = story.scenes.find((s) => s.id === "sc-arch");
  const base = {
    explanation: arch.explanation ?? "",
    notes: "",
    fallback: arch.fallback ?? "",
    lens: "technical",
    alt: "",
    heading: "",
    address: arch.entry.ref,
  };
  assert.equal(arch.notes ?? "", "");
  assert.deepEqual(
    panel.sceneEditOperations(arch, { ...base, notes: "   " }),
    [],
  );
  const image = story.scenes.find((s) => s.type === "image");
  const imageDraft = {
    ...base,
    explanation: image.explanation ?? "",
    fallback: image.fallback ?? "",
    alt: ` ${image.entry.alt} `,
    address: image.entry.ref,
  };
  assert.deepEqual(panel.sceneEditOperations(image, imageDraft), []);
  assert.equal(image.explanation ?? "", "");
  assert.deepEqual(
    panel.sceneEditOperations(image, { ...imageDraft, explanation: "  " }),
    [],
  );
});

function contextOf(text, overrides = {}) {
  const calls = { apply: [], open: [], select: [], announce: [] };
  const context = {
    path: "/stories/test",
    text,
    model: model.readStudio(text),
    editable: true,
    selection: null,
    apply(operations, label, refused) {
      calls.apply.push({ operations, label });
      if (!overrides.refuse) return true;
      refused?.("That value cannot be used here.");
      return false;
    },
    propose: () => false,
    select: (id) => calls.select.push(id),
    open: (id) => calls.open.push(id),
    announce: (m) => calls.announce.push(m),
    ...overrides,
  };
  return { context, calls };
}

async function render(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const slot = (host, name) => host.querySelector(`[data-slot="${name}"]`);
async function type(element, value) {
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(element),
    "value",
  ).set;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
const click = (element) =>
  act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
/** Leaves a field: React's onBlur listens to focusout. */
const leave = (element) =>
  act(async () => {
    element.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  });
const pressKey = (element, init) =>
  act(async () => {
    element.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });

test("scene panel: titles not ids; a refused field keeps the typed text", async () => {
  const { context, calls } = contextOf(MIXED, {
    selection: "sc-arch",
    refuse: true,
  });
  const view = await render(h(panel.ScenePanel, { context }));
  const text = view.host.textContent;
  assert.match(text, /The architecture/);
  assert.doesNotMatch(text, /sc-arch|rt-default|ws\//);
  // The fixture's default route has its own title; an untitled one reads Main.
  assert.match(text, /Stop 2 of 4 on Technical/);
  const explanation = slot(view.host, "scene-panel-explanation");
  await type(explanation, "Changed words.");
  await leave(explanation);
  assert.equal(calls.apply.length, 1);
  assert.deepEqual(calls.apply[0].operations, [
    { op: "setSceneExplanation", id: "sc-arch", explanation: "Changed words." },
  ]);
  assert.equal(
    slot(view.host, "scene-panel-refused")?.textContent,
    "Not saved: That value cannot be used here. Your changes are still here.",
    "says it was not saved, and why, in its own line (critic round 4)",
  );
  assert.equal(explanation.value, "Changed words.", "nothing lost");
  await view.unmount();
});

test("scene panel: restricted scene offers Keep (no write) and Remove", async () => {
  const { context, calls } = contextOf(MIXED, { selection: "sc-arch" });
  const view = await render(
    h(panel.ScenePanel, { context, access: () => "restricted" }),
  );
  assert.match(view.host.textContent, /Content unavailable/);
  assert.doesNotMatch(view.host.textContent, /The architecture/);
  assert.equal(slot(view.host, "scene-panel-explanation"), null);
  await click(slot(view.host, "scene-panel-keep"));
  assert.equal(calls.apply.length, 0, "keeping writes nothing");
  assert.ok(slot(view.host, "scene-panel-kept"));
  await view.unmount();

  const second = contextOf(MIXED, { selection: "sc-arch" });
  const view2 = await render(
    h(panel.ScenePanel, {
      context: second.context,
      access: () => "restricted",
    }),
  );
  await click(slot(view2.host, "scene-panel-remove"));
  assert.deepEqual(second.calls.apply[0].operations, [
    { op: "removeScene", id: "sc-arch" },
  ]);
  assert.deepEqual(second.calls.select, [null]);
  await view2.unmount();
});

test("scene panel: slide Edit slide opens through the context; read-only disables", async () => {
  const { context, calls } = contextOf(MIXED, { selection: "s-open" });
  const view = await render(h(panel.ScenePanel, { context }));
  assert.equal(
    slot(view.host, "scene-panel-notes"),
    null,
    "a slide has no notes",
  );
  await click(slot(view.host, "scene-panel-edit-slide"));
  assert.deepEqual(calls.open, ["s-open"]);
  await view.unmount();

  const ro = contextOf(MIXED, { selection: "sc-arch", editable: false });
  const view2 = await render(h(panel.ScenePanel, { context: ro.context }));
  // The fields stay readable and focusable: read only and locked (aria-disabled), not native
  // disabled, with the one read-only sentence as their title.
  const fields = view2.host.querySelectorAll("input, textarea");
  assert.ok(fields.length > 0);
  for (const field of fields) {
    assert.equal(field.readOnly, true);
    assert.equal(field.getAttribute("aria-disabled"), "true");
    assert.equal(field.disabled, false);
  }
  assert.equal(
    slot(view2.host, "scene-panel-read-only").textContent,
    "You can view this story but not change it.",
  );
  assert.equal(slot(view2.host, "scene-panel-save"), null);
  assert.ok(slot(view2.host, "scene-panel-read-only"));
  // Read only, leaving a field or pressing Enter writes nothing.
  const roField = slot(view2.host, "scene-panel-explanation");
  await type(roField, "Not allowed.");
  await leave(roField);
  await pressKey(roField, { key: "Enter", ctrlKey: true });
  assert.equal(ro.calls.apply.length, 0, "read only writes nothing");
  await view2.unmount();
});

const SAVE_OR_DISCARD = /^(Save|Save changes|Discard)$/;

test("DG-365: the scene panel has no Save and no Discard; a field is written once when it is left", async () => {
  const { context, calls } = contextOf(MIXED, { selection: "sc-arch" });
  const view = await render(h(panel.ScenePanel, { context }));
  assert.equal(slot(view.host, "scene-panel-save"), null, "no Save");
  assert.equal(slot(view.host, "scene-panel-discard"), null, "no Discard");
  assert.equal(slot(view.host, "scene-panel-actions"), null, "no action bar");
  const names = [...view.host.querySelectorAll("button")].map((b) =>
    b.textContent.trim(),
  );
  assert.equal(
    names.filter((n) => SAVE_OR_DISCARD.test(n)).length,
    0,
    `no Save or Discard button: ${JSON.stringify(names)}`,
  );
  const explanation = slot(view.host, "scene-panel-explanation");
  await type(explanation, "Changed");
  await type(explanation, "Changed words.");
  assert.equal(calls.apply.length, 0, "typing writes nothing yet");
  await leave(explanation);
  assert.equal(calls.apply.length, 1, "leaving the field is one step");
  assert.deepEqual(calls.apply[0].operations, [
    { op: "setSceneExplanation", id: "sc-arch", explanation: "Changed words." },
  ]);
  assert.ok(calls.announce.includes("Stop saved."), "the write is said");
  await leave(explanation);
  assert.equal(calls.apply.length, 1, "leaving again writes nothing more");
  await view.unmount();
});

test("DG-365: Enter writes a one-line field, Ctrl+Enter a text area; a plain Enter in a text area is a new line", async () => {
  const { context, calls } = contextOf(MIXED, { selection: "sc-demo" });
  const view = await render(h(panel.ScenePanel, { context }));
  const fallback = slot(view.host, "scene-panel-fallback");
  await type(fallback, "A picture of the app");
  await pressKey(fallback, { key: "Enter" });
  assert.equal(calls.apply.length, 1, "Enter in a one-line field writes it");
  assert.deepEqual(calls.apply[0].operations, [
    { op: "setSceneFallback", id: "sc-demo", fallback: "A picture of the app" },
  ]);
  const notes = slot(view.host, "scene-panel-notes");
  await type(notes, "Say hello.");
  await pressKey(notes, { key: "Enter" });
  assert.equal(
    calls.apply.length,
    1,
    "a plain Enter in a text area writes nothing",
  );
  await pressKey(notes, { key: "Enter", ctrlKey: true });
  assert.equal(calls.apply.length, 2, "Ctrl+Enter writes it");
  assert.deepEqual(calls.apply[1].operations, [
    { op: "setSceneNotes", id: "sc-demo", notes: "Say hello." },
  ]);
  await view.unmount();
});

test("DG-365: Escape in a field puts back its text and writes nothing; a demo's fallback cannot be left empty", async () => {
  const { context, calls } = contextOf(MIXED, { selection: "sc-demo" });
  const view = await render(h(panel.ScenePanel, { context }));
  const address = slot(view.host, "scene-panel-address");
  await type(address, "https://example.invalid/other");
  await pressKey(address, { key: "Escape" });
  assert.equal(
    address.value,
    "https://example.invalid/app",
    "the text is back",
  );
  await leave(address);
  assert.equal(calls.apply.length, 0, "Escape then leaving writes nothing");
  const fallback = slot(view.host, "scene-panel-fallback");
  await type(fallback, "  ");
  await leave(fallback);
  assert.equal(calls.apply.length, 0, "a demo keeps its fallback");
  assert.equal(fallback.getAttribute("aria-invalid"), "true");
  assert.match(
    slot(view.host, "scene-panel-refused")?.textContent ?? "",
    /needs a fallback/,
  );
  assert.equal(fallback.value, "  ", "the typing stays");
  await pressKey(fallback, { key: "Escape" });
  assert.equal(fallback.value, "A screenshot of the sales app");
  assert.equal(slot(view.host, "scene-panel-refused"), null);
  await view.unmount();
});

test("DG-365: choosing a lens writes it at once; going away writes what is still typed", async () => {
  const { context, calls } = contextOf(MIXED, { selection: "sc-arch" });
  const view = await render(h(panel.ScenePanel, { context }));
  const visual = view.host.querySelector(
    '[data-slot="scene-panel-lens"] [data-lens="visual"]',
  );
  await click(visual);
  assert.equal(calls.apply.length, 1, "the lens is one step, at once");
  assert.deepEqual(calls.apply[0].operations, [
    { op: "setSceneEntry", id: "sc-arch", lens: "visual" },
  ]);
  await type(slot(view.host, "scene-panel-notes"), "Point at the engine.");
  assert.equal(calls.apply.length, 1);
  await view.unmount();
  assert.equal(calls.apply.length, 2, "going away writes the typing");
  assert.deepEqual(calls.apply[1].operations, [
    { op: "setSceneNotes", id: "sc-arch", notes: "Point at the engine." },
  ]);
});

test("no unrequested entry and no raw colours or company names", () => {
  for (const file of [
    "src/story-studio/studio-chooser.tsx",
    "src/story-studio/scene-panel.tsx",
    "src/spec/story-ops/scene-ops.ts",
  ]) {
    const source = read(file);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b(?!\{)/, `${file}: no hex`);
    assert.doesNotMatch(source, ORGANIZATION(true), `${file}: no company name`);
  }
  const labels = Object.values(chooser.CHOOSER_LABELS)
    .filter((v) => typeof v === "string")
    .join(" ");
  assert.doesNotMatch(labels, /video/i, "the video entry stays hidden");
  assert.doesNotMatch(
    read("src/story-studio/studio-chooser.tsx"),
    /data-kind="video"|\["video"/,
  );
});

const CHOOSER_ASSETS = [
  {
    ...ASSET,
    owner: { subjectId: null, name: "Dana Reyes" },
  },
  DOC,
  {
    id: "00000000-0000-4000-8000-000000000005",
    title: "Board-only roadmap",
    type: "diagram",
    access: "restricted",
    owner: { subjectId: null, name: "Sam Board" },
  },
];
const LAYOUTS = [{ name: "cover", title: "Cover" }];
const settle = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const press = (element, key) =>
  act(async () => {
    element.dispatchEvent(
      new window.KeyboardEvent("keydown", { key, bubbles: true }),
    );
  });
const inDialog = (name) =>
  document.querySelector(`[data-slot="studio-chooser"] [data-slot="${name}"]`);

/** DG-665: the one owner's face in `box` is a button; its card says who and what they own. */
async function ownerOpens(box, name, line) {
  const faces = [...box.querySelectorAll('[data-slot="person-button"]')];
  assert.deepEqual(
    faces.map((face) => [
      face.getAttribute("aria-label"),
      face.getAttribute("data-place"),
      face.parentElement.closest("button, a, [role=option]") ? "inside" : "",
    ]),
    [[`Owner: ${name}`, "owner", ""]],
    "one face, a button inside no other control",
  );
  const card = () =>
    document.querySelector('[data-slot="person-pop"][data-mode="card"]');
  const part = (slot) =>
    card()?.querySelector(`[data-slot="person-pop-${slot}"]`)?.textContent;
  await click(faces[0]);
  assert.deepEqual([part("name"), part("line")], [name, line]);
  assert.equal(card().querySelectorAll("button").length, 0, "nothing to do");
  await press(card(), "Escape");
  assert.equal(document.querySelectorAll('[data-slot="person-pop"]').length, 0);
}

function chooserElement(request, findAssets = async () => CHOOSER_ASSETS) {
  return h(chooser.StudioChooser, {
    request,
    onClose() {},
    layouts: LAYOUTS,
    findAssets,
    assetHref: (asset) => `/d/${asset.id}`,
  });
}

test("chooser: closing returns focus to the control that opened it", async () => {
  const { context } = contextOf(MIXED);
  const opener = document.createElement("button");
  opener.textContent = "Add scene";
  document.body.append(opener);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(chooserElement(null)));
  opener.focus();
  await act(async () =>
    root.render(chooserElement({ at: at("sc-arch"), context })),
  );
  await settle(20);
  const dialog = document.querySelector('[data-slot="studio-chooser"]');
  assert.ok(dialog, "the chooser is open");
  assert.ok(dialog.contains(document.activeElement), "focus moved inside");
  await act(async () => root.render(chooserElement(null)));
  await settle(20);
  assert.equal(document.querySelector('[data-slot="studio-chooser"]'), null);
  assert.equal(document.activeElement, opener, "focus is back on the opener");
  await act(async () => root.unmount());
  host.remove();
  opener.remove();
});

test("chooser: assets are tree rows; a restricted one is reachable, unnamed and not chosen", async () => {
  const { context } = contextOf(MIXED);
  const view = await render(chooserElement({ at: at("sc-arch"), context }));
  await click(document.querySelector('[data-kind="asset"]'));
  await settle(260);
  const tree = inDialog("chooser-assets");
  assert.equal(tree?.getAttribute("role"), "tree");
  const rows = [...tree.querySelectorAll('[role="treeitem"]')];
  assert.equal(rows.length, 3);
  const locked = rows[2];
  assert.equal(locked.getAttribute("aria-disabled"), "true");
  assert.match(locked.textContent, /Content unavailable/);
  assert.match(locked.textContent, /cannot be added/, "says why");
  assert.doesNotMatch(tree.textContent, /Board-only roadmap|Sam Board/);
  assert.ok(
    inDialog("chooser-restricted-why"),
    "the why is shown, not clipped",
  );
  // Every owner shown has the shared avatar.
  const owners = [...tree.querySelectorAll('[data-slot="person-button"]')].map(
    (el) => el.getAttribute("aria-label"),
  );
  assert.deepEqual(owners, ["Owner: Dana Reyes"]);
  await ownerOpens(tree, "Dana Reyes", "Owns this asset");
  // The arrow keys reach the restricted row; choosing it chooses nothing.
  rows[0].focus();
  await press(rows[0], "ArrowDown");
  await press(document.activeElement, "ArrowDown");
  assert.equal(document.activeElement, locked, "restricted row reached");
  await press(locked, "Enter");
  assert.equal(locked.getAttribute("aria-selected"), "false");
  assert.equal(inDialog("chooser-add").disabled, true);
  await press(locked, "ArrowUp");
  await press(document.activeElement, "Enter");
  assert.equal(rows[1].getAttribute("aria-selected"), "true");
  assert.equal(inDialog("chooser-add").disabled, false);
  await view.unmount();
});

test("DG-558 chooser: a saved chart is added as a chart scene, by reference", async () => {
  const { context, calls } = contextOf(MIXED);
  const chart = {
    id: "00000000-0000-4000-8000-000000000006",
    title: "On-time delivery",
    type: "chart",
    access: "available",
  };
  const view = await render(
    chooserElement({ at: at("s-open"), context }, async () => [chart]),
  );
  await click(document.querySelector('[data-kind="asset"]'));
  await settle(260);
  const row = inDialog("chooser-assets").querySelector('[role="treeitem"]');
  assert.match(row.textContent, /On-time delivery/);
  assert.match(row.textContent, /Chart/);
  row.focus();
  await press(row, "Enter");
  await click(inDialog("chooser-add"));
  assert.equal(calls.apply.length, 1);
  const [insert] = calls.apply[0].operations;
  assert.equal(insert.op, "insertScene");
  assert.equal(insert.scene.kind, "asset");
  assert.equal(insert.scene.type, "chart");
  assert.equal(insert.scene.ref, `ws/${chart.id}`);
  assert.equal("beats" in insert.scene, false);
  await view.unmount();
});

test("chooser: loading and no match are state panels in a live region", async () => {
  const { context } = contextOf(MIXED);
  const view = await render(
    chooserElement({ at: at("sc-arch"), context }, async () => []),
  );
  await click(document.querySelector('[data-kind="asset"]'));
  const live = inDialog("chooser-results-state");
  assert.equal(live?.getAttribute("aria-live"), "polite");
  const status = live.querySelector(
    '[data-slot="chooser-loading"] [role="status"]',
  );
  assert.ok(status);
  // P4: one line, the specific one; never a title over a second "Loading…".
  assert.equal(status.textContent, "Looking for assets…");
  assert.equal(status.querySelector("h3"), null);
  await settle(260);
  assert.equal(inDialog("chooser-results-state"), live, "the region stays");
  assert.ok(live.querySelector('[data-slot="chooser-none"]'), "no match");
  assert.match(live.textContent, /No asset matches/);
  // The subtitle quotes titles with typographic quotes.
  assert.match(
    document.querySelector('[data-slot="studio-chooser"]').textContent,
    /Adds after “The architecture” on “Technical”\./,
  );
  await view.unmount();
});

test("chooser: a failed search is a destructive alert with no eyebrow and one Try again (P5)", async () => {
  const { context } = contextOf(MIXED);
  let fail = true;
  const view = await render(
    chooserElement({ at: at("sc-arch"), context }, async () => {
      if (fail) throw new Error("offline");
      return [];
    }),
  );
  await click(document.querySelector('[data-kind="asset"]'));
  await settle(260);
  const failed = inDialog("chooser-load-failed");
  assert.ok(failed, "the failure shows");
  const alert = failed.querySelector('[data-slot="alert"][role="alert"]');
  assert.ok(alert, "a destructive Alert");
  assert.match(alert.className, /destructive/);
  assert.doesNotMatch(failed.textContent, /ERROR/);
  assert.equal(failed.querySelectorAll("button").length, 1);
  assert.equal(
    failed.querySelector('[data-slot="chooser-retry"]').textContent,
    "Try again",
  );
  fail = false;
  await click(failed.querySelector('[data-slot="chooser-retry"]'));
  await settle(260);
  assert.equal(inDialog("chooser-load-failed"), null);
  await view.unmount();
});

// DG-612: the pilot with a second, explicit route, so the story's scenes can be added to it.
const PILOT = read("tests/fixtures/stories/concept-data-to-decisions.md");
const TWO = PILOT.replace(
  "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]\n",
  [
    "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]",
    "    - title: Technical deep dive",
    "      id: rt-tech",
    "      stops: [s-open, s-arch, s-engine, s-demo, s-next]",
    "",
  ].join("\n"),
);

test("DG-612 chooser: Existing stop comes first and lists the scenes the route does not take", async () => {
  assert.notEqual(TWO, PILOT, "the second route is written into the pilot");
  const { context } = contextOf(TWO);
  const view = await render(
    chooserElement({ at: at("s-arch", "rt-tech"), context }),
  );
  await settle(20);
  const kinds = [
    ...document.querySelectorAll(
      '[data-slot="studio-chooser"] [data-slot="chooser-kinds"] [data-kind]',
    ),
  ];
  assert.equal(kinds[0]?.getAttribute("data-kind"), "existing");
  assert.equal(kinds[0].getAttribute("data-state"), "on", "chosen by default");
  const list = inDialog("chooser-existing-list");
  assert.ok(list, "the existing scenes are listed");
  const ids = [...list.querySelectorAll("[data-existing]")].map((el) =>
    el.getAttribute("data-existing"),
  );
  assert.deepEqual(ids, [
    "s-overview",
    "s-value",
    "s-evidence",
    "s-security",
    "s-query",
  ]);
  const value = list.querySelector('[data-existing="s-value"]');
  assert.match(
    value.querySelector('[data-slot="chooser-existing-routes"]').textContent,
    /^On .+/,
    "says which routes it is on",
  );
  const security = list.querySelector('[data-existing="s-security"]');
  assert.match(security.textContent, /On no route yet/);
  assert.equal(inDialog("chooser-add").disabled, true, "nothing chosen yet");
  await view.unmount();
});

test("DG-612 chooser: search narrows the list; Add to route puts the scene right after the point", async () => {
  const { context, calls } = contextOf(TWO);
  const view = await render(
    chooserElement({ at: at("s-arch", "rt-tech"), context }),
  );
  await settle(20);
  const list = () => inDialog("chooser-existing-list");
  await type(inDialog("chooser-existing-search"), "security");
  const shown = [...list().querySelectorAll("[data-existing]")].map((el) =>
    el.getAttribute("data-existing"),
  );
  assert.deepEqual(shown, ["s-security"], "the search narrows the list");
  await type(inDialog("chooser-existing-search"), "zz no such scene");
  assert.equal(list(), null);
  assert.match(inDialog("chooser-existing-state").textContent, /No stop/);
  await type(inDialog("chooser-existing-search"), "");
  await click(list().querySelector('[data-existing="s-value"]'));
  assert.equal(inDialog("chooser-add").disabled, false);
  assert.match(inDialog("chooser-add").textContent, /Add to route/);
  await click(inDialog("chooser-add"));
  assert.equal(calls.apply.length, 1);
  const add = calls.apply[0].operations.find((op) => op.op === "addStop");
  assert.deepEqual(
    { route: add.route, stop: add.stop, at: add.at },
    { route: "rt-tech", stop: "s-value", at: 2 },
  );
  assert.deepEqual(calls.select, ["s-value"]);
  await view.unmount();
});

test("DG-612 chooser: a slides-only story (its route takes every slide) offers no Existing stop", async () => {
  const slides =
    "---\ntitle: Slides\n---\n\n--- {#s-a}\n# A\n\n--- {#s-b}\n# B\n";
  const { context } = contextOf(slides);
  const view = await render(chooserElement({ at: at("s-a"), context }));
  await settle(20);
  // Booleans, not elements: a failed equal on a DOM element would print the whole page.
  assert.equal(
    Boolean(document.querySelector('[data-kind="existing"]')),
    false,
  );
  assert.equal(
    document.querySelector('[data-kind="slide"]')?.getAttribute("data-state"),
    "on",
  );
  await view.unmount();
});

test("DG-612 chooser: a story with routes of its own offers its other scenes for the main route", async () => {
  const { context } = contextOf(MIXED);
  const view = await render(chooserElement({ at: at("sc-arch"), context }));
  await settle(20);
  assert.equal(
    document
      .querySelector('[data-kind="existing"]')
      ?.getAttribute("data-state"),
    "on",
  );
  await view.unmount();
});

// DG-613 "Other story": a scene or a whole route of a story the person may read, listed
// under its story, previewed and inserted live as one instance whose `done` leads on.
const partsLibrary = await server.ssrLoadModule(
  "/src/managed/story-section-library.ts",
);
const OTHER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER = [
  "---",
  "title: Onboarding",
  "story:",
  "  routes:",
  "    - id: rt-main",
  "      default: true",
  "      stops: [s-hello, s-setup]",
  "---",
  "",
  "--- {#s-hello}",
  "# Hello",
  "",
  "--- {#s-setup}",
  "# Setup",
  "",
].join("\n");

function storyLibrary({ parts = true } = {}) {
  const asked = [];
  const entries = partsLibrary.storyPartEntriesOf(
    OTHER_ID,
    OTHER,
    "Onboarding",
    {
      id: "o-1",
      displayName: "Ana Author",
    },
  );
  return {
    asked,
    library: {
      findSections: async () => ({ sections: [], cut: null }),
      sourceOf: () => ({ state: "unavailable" }),
      sourceHref: (link) => `#m/doc/${link.slice(3, 39)}`,
      readSource: async () => ({ text: OTHER }),
      ...(parts
        ? {
            findStoryParts: async (query) => {
              asked.push(query);
              return {
                stories: [
                  {
                    documentId: OTHER_ID,
                    title: "Onboarding",
                    owner: { subjectId: "o-1", name: "Ana Author" },
                    parts: entries,
                  },
                ],
                cut: null,
              };
            },
          }
        : {}),
    },
  };
}

test("chooser: a cut asset list says so at its end, a whole one does not", async () => {
  const { context } = contextOf(MIXED);
  for (const cut of [true, false]) {
    const view = await render(
      chooserElement({ at: at("sc-arch"), context }, async () =>
        Object.assign([...CHOOSER_ASSETS], { cut }),
      ),
    );
    await settle(20);
    await click(document.querySelector('[data-kind="asset"]'));
    await settle(260);
    const line = inDialog("list-cut");
    assert.equal(line.getAttribute("role"), "status");
    assert.equal(
      line.textContent,
      cut ? "Not everything is listed. Type a name to find the rest." : "",
    );
    await view.unmount();
  }
});

test("chooser: a cut list with no asset never also says there is none", async () => {
  const { context } = contextOf(MIXED);
  for (const cut of [true, false]) {
    const view = await render(
      chooserElement({ at: at("sc-arch"), context }, async () =>
        Object.assign([], { cut }),
      ),
    );
    await settle(20);
    await click(document.querySelector('[data-kind="asset"]'));
    await settle(260);
    assert.equal(Boolean(inDialog("chooser-none")), !cut);
    assert.equal(Boolean(inDialog("list-cut").textContent), cut);
    await view.unmount();
  }
});

test("DG-613 chooser: Other story lists a story's routes and scenes and inserts a route live", async () => {
  const { context, calls } = contextOf(MIXED);
  const { library } = storyLibrary();
  const view = await render(
    h(chooser.StudioChooser, {
      request: { at: at("sc-arch"), context },
      onClose() {},
      layouts: LAYOUTS,
      findAssets: async () => [],
      assetHref: () => "",
      sections: library,
    }),
  );
  await settle(20);
  await click(document.querySelector('[data-kind="story"]'));
  await settle(260);
  const tree = inDialog("chooser-story-parts");
  assert.equal(tree?.getAttribute("role"), "tree");
  const rows = [...tree.querySelectorAll('[role="treeitem"]')];
  assert.deepEqual(
    rows.map((row) => row.getAttribute("aria-label")),
    ["Onboarding", "Main", "Hello", "Setup"],
    "the story, its route, then its scenes",
  );
  await ownerOpens(
    tree.querySelector('[data-slot="chooser-story-owner"]'),
    "Ana Author",
    "Owns this story",
  );
  assert.equal(
    tree
      .querySelector(
        '[data-slot="chooser-open-story"] a, a[aria-label="Open Onboarding in a new tab"]',
      )
      ?.getAttribute("href"),
    `#m/doc/${OTHER_ID}`,
  );
  assert.equal(inDialog("chooser-add").disabled, true, "nothing chosen yet");
  // Choosing the story row chooses nothing.
  rows[0].focus();
  await press(rows[0], "Enter");
  assert.equal(inDialog("chooser-add").disabled, true);
  await press(rows[0], "ArrowDown");
  await press(document.activeElement, "Enter");
  assert.equal(rows[1].getAttribute("aria-selected"), "true");
  assert.match(
    inDialog("chooser-part-story").textContent,
    /From “Onboarding”, live/,
  );
  assert.match(inDialog("chooser-section-scenes").textContent, /Hello → Setup/);
  assert.match(inDialog("chooser-completion").textContent, /continues to/);
  assert.match(inDialog("chooser-add").textContent, /Insert route/);
  await click(inDialog("chooser-add"));
  assert.equal(calls.apply.length, 1);
  const [insert] = calls.apply[0].operations.filter(
    (op) => op.op === "insertSectionInstance",
  );
  assert.equal(insert.link, `ws/${OTHER_ID}#rt-main`);
  assert.equal(insert.after, "sc-arch");
  assert.deepEqual(insert.source.exits, ["done"]);
  assert.equal(insert.exits, undefined, "a route has nothing else to map");
  // DG-626: the operation says it is a route of another story, so its preview names it.
  assert.equal(insert.source.kind, "route");
  assert.match(calls.announce[0], /Added Main/);
  await view.unmount();
});

test("DG-665: a shared section's owner opens into a card, in the chooser and in the panel", async () => {
  const entry = {
    link: `ws/${OTHER_ID}#sec-governance`,
    access: "available",
    title: "Governance",
    owner: { subjectId: "o-1", name: "Ana Author" },
    exits: ["done"],
    inputs: [],
    scenes: [],
  };
  const library = {
    findSections: async () => ({ sections: [entry], cut: null }),
    sourceOf: () => ({ state: "available", entry }),
    sourceHref: () => "#",
    readSource: async () => ({ text: "" }),
  };
  const { context } = contextOf(MIXED);
  const view = await render(
    h(chooser.StudioChooser, {
      request: { at: at("sc-arch"), context },
      onClose() {},
      layouts: LAYOUTS,
      findAssets: async () => [],
      assetHref: () => "",
      sections: library,
    }),
  );
  await settle(20);
  await click(document.querySelector('[data-kind="reuse"]'));
  await settle(260);
  await ownerOpens(
    document.querySelector('[data-slot="chooser-section-owner"]'),
    "Ana Author",
    "Owns the source story",
  );
  assert.ok(
    document.querySelector('[data-slot="studio-chooser"]'),
    "the card's Escape leaves the chooser open",
  );
  await view.unmount();

  const studio = await server.ssrLoadModule(
    "/scripts/tests/helpers/story-studio-entry.ts",
  );
  const { sectionStudio } = await server.ssrLoadModule(
    "/src/story-studio/section-studio.tsx",
  );
  const { ThemeProvider } = await import("@elabs-ai/components-tokens");
  const path = "/stories/section-owner";
  const page = await render(
    h(
      ThemeProvider,
      { storageKey: null, motionStorageKey: null },
      h(studio.StoryStudio, {
        path,
        text: read("tests/fixtures/stories/edits/section-recover-host.md"),
        onSourceEdit() {},
        editable: true,
        phone: false,
        extensions: sectionStudio({ library, scene: panel.scenePanel() }),
      }),
    ),
  );
  await act(async () => studio.studioActions.select(path, "in-gov", true));
  await settle(20);
  const toggle = document.querySelector('[data-slot="studio-panel-toggle"]');
  if (toggle && !document.querySelector('[data-slot="section-instance"]'))
    await click(toggle);
  await settle(20);
  await ownerOpens(
    document.querySelector('[data-slot="section-owner"]'),
    "Ana Author",
    "Owns the source story",
  );
  await page.unmount();
  studio.studioActions.reset();
});

test("DG-613 chooser: a scene inserts as Insert stop; a library without stories offers no Other story", async () => {
  const { context, calls } = contextOf(MIXED);
  const { library, asked } = storyLibrary();
  const view = await render(
    h(chooser.StudioChooser, {
      request: { at: at("sc-arch"), context },
      onClose() {},
      layouts: LAYOUTS,
      findAssets: async () => [],
      assetHref: () => "",
      sections: library,
    }),
  );
  await settle(20);
  await click(document.querySelector('[data-kind="story"]'));
  await settle(260);
  await type(inDialog("chooser-story-search"), "setup");
  await settle(260);
  assert.equal(asked.at(-1), "setup", "the query reaches the library");
  const rows = [
    ...inDialog("chooser-story-parts").querySelectorAll('[role="treeitem"]'),
  ];
  const setup = rows.find((row) => row.getAttribute("aria-label") === "Setup");
  // The tree's own keys reach the row, as a person's do.
  rows[0].focus();
  for (let n = 0; n < rows.length && document.activeElement !== setup; n += 1)
    await press(document.activeElement, "ArrowDown");
  await press(setup, "Enter");
  assert.equal(setup.getAttribute("aria-selected"), "true");
  assert.match(inDialog("chooser-add").textContent, /Insert stop/);
  await click(inDialog("chooser-add"));
  const [insert] = calls.apply[0].operations;
  assert.equal(insert.link, `ws/${OTHER_ID}#s-setup`);
  // DG-626: the operation says it is a scene of another story.
  assert.equal(insert.source.kind, "scene");
  await view.unmount();

  const plain = storyLibrary({ parts: false });
  const again = await render(
    h(chooser.StudioChooser, {
      request: { at: at("sc-arch"), context },
      onClose() {},
      layouts: LAYOUTS,
      findAssets: async () => [],
      assetHref: () => "",
      sections: plain.library,
    }),
  );
  await settle(20);
  assert.equal(Boolean(document.querySelector('[data-kind="story"]')), false);
  assert.equal(Boolean(document.querySelector('[data-kind="reuse"]')), true);
  await again.unmount();
});
