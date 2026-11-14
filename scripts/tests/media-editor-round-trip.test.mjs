/**
 * DG-195: Apply writes the directive the media editor wrote before its move onto the
 * block-editor shell, for the same settings. Each fixture opens the window on a directive in a
 * real editor, makes the same changes through the window's own controls (switching to the tab
 * or the crop mode a control now lives in, when there is one), applies, and compares the saved
 * line with the line the old window wrote (`GOLDEN`, captured from the window as it stood at
 * 2be35a1f). The saved line also reads back as the same directive.
 */
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";

const window = installEditorDom();
// React and Radix ask for these besides what the editor needs.
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = NoResize;
globalThis.ResizeObserver = NoResize;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let engine;
let media;
let dialog;
let prose;
let React;
let act;
let createRoot;
/** Windows still open: a failed step leaves its window, which would keep the run alive. */
const mounted = new Set();

before(async () => {
  engine = await load("src/document-editor/engine/create-editor.ts");
  media = await load("src/document-editor/engine/media.ts");
  dialog = await load("src/document-editor/media-editor.tsx");
  prose = await import("@milkdown/kit/prose/state");
  React = await import("react");
  ({ act } = React);
  const client = await import("react-dom/client");
  createRoot = (element) => {
    const made = client.createRoot(element);
    const unmount = made.unmount.bind(made);
    made.unmount = () => {
      mounted.delete(made);
      unmount();
    };
    mounted.add(made);
    return made;
  };
});

afterEach(async () => {
  for (const made of [...mounted]) await act(async () => made.unmount());
  document.body.replaceChildren(
    Object.assign(document.createElement("div"), { id: "root" }),
  );
});

after(() => window.close());

const DIAGRAM = `ws/${uuid(195)}`;
const OTHER = `ws/${uuid(196)}`;
const ASSET = `asset:${uuid(197)}`;

/**
 * The fixtures: the directive as written, the changes made in the window (none: Apply at once),
 * and an optional `swap` (a target chosen with Change… / Replace).
 */
const FIXTURES = [
  {
    id: "diagram-as-written",
    line: `::diagram{ref="${DIAGRAM}" lens="visual" title="Flow" caption="The core" width="60%" align="center" crop="0.1,0.1,0.5,0.5" frame="card" background="color" dots="true" details="false"}`,
    steps: [],
  },
  {
    id: "diagram-every-control",
    line: `::diagram{ref="${DIAGRAM}" lens="visual" title="Flow" caption="The core" width="60%" align="center" crop="0.1,0.1,0.5,0.5" frame="card" background="color" dots="true" details="false"}`,
    steps: [
      ["check", "caption"],
      ["check", "description"],
      ["fill", "description", "Every hop"],
      ["fill", "title", 'The "core" flow'],
      ["switch", "dots"],
      ["switch", "legend"],
      ["switch", "titlecard"],
      ["segment", "background", "None"],
      ["switch", "card"],
      ["align", "right"],
      ["width", "ArrowLeft", 2],
      ["switch", "details"],
      ["crop", 0, 20],
    ],
  },
  {
    id: "diagram-bare-caption-full-width",
    line: `::diagram{ref="${DIAGRAM}"}`,
    steps: [
      ["check", "caption"],
      ["fill", "caption", 'He said "hi" & left'],
      ["width", "ArrowLeft", 3],
      ["align", "full"],
    ],
  },
  {
    id: "diagram-narrow-cropped",
    line: `::diagram{ref="${DIAGRAM}" lens="technical"}`,
    steps: [
      ["width", "ArrowLeft", 8],
      ["crop", 1, 10],
      ["crop", 3, 60],
      ["align", "center"],
    ],
  },
  {
    id: "diagram-replaced",
    line: `::diagram{ref="${DIAGRAM}" caption="Kept"}`,
    swap: { ref: OTHER, step: null },
    steps: [],
  },
  {
    id: "image-as-written",
    line: `::image{src="${ASSET}" alt="A meter" aspect="16:9" fit="contain" title="Pic" label="L"}`,
    steps: [],
  },
  {
    id: "image-cropped-and-framed",
    line: `::image{src="${ASSET}" alt="A meter" aspect="16:9" fit="contain" title="Pic" label="L"}`,
    steps: [
      ["crop", 2, 50],
      ["check", "caption"],
      ["fill", "caption", "Below"],
      ["alt", "The meter, at rest"],
      ["switch", "card"],
      // GitHub #20: a cropped picture at its own width fills the text, so its alignment waits
      // for a narrower width.
      ["width", "ArrowLeft", 4],
      ["align", "center"],
    ],
  },
  {
    id: "inline-image-unchanged",
    line: `![Alt words](${ASSET})`,
    steps: [],
  },
  {
    id: "inline-image-new-alt",
    line: `![Alt words](${ASSET})`,
    steps: [["alt", "Other words"]],
  },
  {
    id: "inline-image-captioned",
    line: `![Alt words](${ASSET})`,
    steps: [
      ["check", "caption"],
      ["fill", "caption", "Under it"],
    ],
  },
  {
    id: "story-look",
    line: `::story{ref="${DIAGRAM}" step="st-abc" dots="true"}`,
    steps: [
      ["segment", "background", "Coloured"],
      ["switch", "dots"],
      ["switch", "details"],
      ["switch", "card"],
    ],
  },
  {
    id: "catalog-wider-titled",
    line: `::catalog{ref="catalog/aws/lambda" width="96px"}`,
    steps: [
      ["width", "ArrowRight", 2],
      ["check", "title"],
      ["fill", "title", "Lambda"],
      ["switch", "details"],
    ],
  },
  {
    id: "include-no-title-same-page",
    line: `::include{ref="${DIAGRAM}"}`,
    steps: [
      ["check", "title"],
      ["switch", "new-page"],
    ],
  },
  {
    id: "include-own-title",
    line: `::include{ref="${DIAGRAM}" title="Own"}`,
    steps: [["fill", "title", "Other title"]],
  },
  {
    id: "element-captioned",
    line: `::element{ref="${DIAGRAM}" node="api"}`,
    steps: [
      ["check", "caption"],
      ["fill", "caption", "The API"],
    ],
  },
];

/** The lines the old window (2be35a1f) wrote for each fixture. */
const GOLDEN = {
  "diagram-as-written": `::diagram{ref="${DIAGRAM}" lens="visual" title="Flow" caption="The core" width="60%" align="center" crop="0.1,0.1,0.5,0.5" frame="card" background="color" dots="true" details="false"}`,
  "diagram-every-control": `::diagram{ref="${DIAGRAM}" lens="visual" title="The &#x22;core&#x22; flow" description="Every hop" width="50%" align="right" crop="0.2,0.1,0.5,0.5" titlecard="true" legend="true"}`,
  "diagram-bare-caption-full-width": `::diagram{ref="${DIAGRAM}" caption="He said &#x22;hi&#x22; & left" align="full"}`,
  "diagram-narrow-cropped": `::diagram{ref="${DIAGRAM}" lens="technical" width="60%" align="center" crop="0,0,1,0.6"}`,
  "diagram-replaced": `::diagram{ref="${OTHER}" caption="Kept"}`,
  "image-as-written": `::image{src="${ASSET}" alt="A meter" aspect="16:9" fit="contain" title="Pic" label="L"}`,
  "image-cropped-and-framed": `::image{src="${ASSET}" alt="The meter, at rest" caption="Below" width="80%" align="center" crop="0,0,0.5,1" frame="card" title="Pic" label="L"}`,
  "inline-image-unchanged": `![Alt words](${ASSET})`,
  "inline-image-new-alt": `![Other words](${ASSET})`,
  "inline-image-captioned": `::image{src="${ASSET}" alt="Alt words" caption="Under it"}`,
  "story-look": `::story{ref="${DIAGRAM}" step="st-abc" frame="card" background="color" details="false"}`,
  "catalog-wider-titled": `::catalog{ref="catalog/aws/lambda" title="Lambda" width="112px" details="false"}`,
  "include-no-title-same-page": `::include{ref="${DIAGRAM}" heading="false" newpage="false"}`,
  "include-own-title": `::include{ref="${DIAGRAM}" title="Other title"}`,
  "element-captioned": `::element{ref="${DIAGRAM}" node="api" caption="The API"}`,
};

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function setValue(element, value) {
  const proto =
    element.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(element, value);
  element.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function click(element) {
  await act(async () => {
    element.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
    element.dispatchEvent(
      new window.MouseEvent("mouseup", { bubbles: true, button: 0 }),
    );
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

/** The window's control with `data-slot="media-editor-<name>"`, on whichever tab holds it. */
async function control(win, name, tab) {
  const find = () => win.querySelector(`[data-slot="media-editor-${name}"]`);
  if (!find() && tab) {
    const trigger = win.querySelector(`[data-slot="media-editor-tab-${tab}"]`);
    if (trigger) await click(trigger);
  }
  const found = find();
  assert.ok(found, `media-editor-${name}`);
  return found;
}

/** The tab each control lives on in the shell (ignored by a window without tabs). */
const TAB_OF = {
  "show-title": "content",
  "show-description": "content",
  "show-caption": "content",
  title: "content",
  description: "content",
  caption: "content",
  details: "content",
  alt: "content",
  dots: "appearance",
  legend: "appearance",
  titlecard: "appearance",
  background: "appearance",
  card: "appearance",
  width: "layout",
  "new-page": "layout",
};

async function run(win, [action, ...args]) {
  if (action === "check") {
    await click(await control(win, `show-${args[0]}`, "content"));
  } else if (action === "fill") {
    const field = await control(win, args[0], "content");
    await act(async () => setValue(field, args[1]));
  } else if (action === "alt") {
    let field =
      win.querySelector('[data-slot="media-editor-alt"]') ??
      win.querySelector("#media-editor-alt");
    if (!field) {
      const trigger = win.querySelector(
        `[data-slot="media-editor-tab-content"]`,
      );
      if (trigger) await click(trigger);
      field =
        win.querySelector('[data-slot="media-editor-alt"]') ??
        win.querySelector("#media-editor-alt");
    }
    assert.ok(field, "alt field");
    await act(async () => setValue(field, args[0]));
  } else if (action === "switch") {
    let found = win.querySelector(`[data-slot="media-editor-${args[0]}"]`);
    if (!found)
      for (const tab of ["content", "appearance", "layout"]) {
        const trigger = win.querySelector(
          `[data-slot="media-editor-tab-${tab}"]`,
        );
        if (!trigger) continue;
        await click(trigger);
        found = win.querySelector(`[data-slot="media-editor-${args[0]}"]`);
        if (found) break;
      }
    assert.ok(found, `switch ${args[0]}`);
    await click(found);
  } else if (action === "segment") {
    const group = await control(win, args[0], TAB_OF[args[0]]);
    const item = [...group.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === args[1],
    );
    assert.ok(item, `${args[0]}: ${args[1]}`);
    await click(item);
  } else if (action === "align") {
    let item = win.querySelector(`[data-align="${args[0]}"]`);
    if (!item) {
      const trigger = win.querySelector(
        `[data-slot="media-editor-tab-layout"]`,
      );
      if (trigger) await click(trigger);
      item = win.querySelector(`[data-align="${args[0]}"]`);
    }
    assert.ok(item, `align ${args[0]}`);
    await click(item);
  } else if (action === "width") {
    const slider = await control(win, "width", "layout");
    const thumb = slider.querySelector('[role="slider"]');
    assert.ok(thumb, "width thumb");
    for (let i = 0; i < args[1]; i++)
      await act(async () => {
        thumb.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: args[0], bubbles: true }),
        );
      });
  } else if (action === "unit") {
    const group = await control(win, "width-unit", "layout");
    const item = group.querySelector(`[data-unit="${args[0]}"]`);
    assert.ok(item, `unit ${args[0]}`);
    await click(item);
  } else if (action === "width-value") {
    const found = await control(win, "width-value", "layout");
    const field = found.matches("input") ? found : found.querySelector("input");
    assert.ok(field, "the width number");
    await act(async () => setValue(field, String(args[0])));
    // The number commits when it loses focus (React's onBlur listens for focusout).
    await act(async () =>
      field.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })),
    );
  } else if (action === "shown-width") {
    const found = await control(win, "width-value", "layout");
    const field = found.matches("input") ? found : found.querySelector("input");
    assert.equal(field.value, args[0], "the width number as shown");
  } else if (action === "lock") {
    if (!win.querySelector('[data-slot="media-editor-stage"]'))
      await click(win.querySelector('[data-slot="media-editor-crop-start"]'));
    const lock = win.querySelector('[data-slot="media-editor-crop-lock"]');
    assert.ok(lock, "Lock shape");
    await click(lock);
  } else if (action === "crop") {
    // The crop is a mode on the preview in the shell: enter it first when there is one.
    if (!win.querySelector('[data-slot="media-editor-stage"]')) {
      const start = win.querySelector('[data-slot="media-editor-crop-start"]');
      assert.ok(start, "Crop");
      await click(start);
    }
    const stage = win.querySelector('[data-slot="media-editor-stage"]');
    assert.ok(stage, "crop stage");
    const fields = stage.parentElement.querySelectorAll('input[type="number"]');
    assert.equal(fields.length, 4, "the four crop fields");
    await act(async () => setValue(fields[args[0]], String(args[1])));
  } else if (action === "aligned") {
    // GitHub #20: left, centre and right are on (true) or off with the hint (false).
    // Buttons: the preview's picture carries `data-align` too.
    if (!win.querySelector("button[data-align]")) {
      const trigger = win.querySelector(
        `[data-slot="media-editor-tab-layout"]`,
      );
      if (trigger) await click(trigger);
    }
    for (const align of ["left", "center", "right"]) {
      const item = win.querySelector(`button[data-align="${align}"]`);
      assert.ok(item, `align ${align}`);
      assert.equal(
        item.hasAttribute("disabled"),
        !args[0],
        `${align} is on: ${args[0]}`,
      );
    }
    assert.equal(
      win.querySelector('[data-slot="media-editor-align-hint"]') !== null,
      !args[0],
      "the hint shows while they are off",
    );
  } else {
    throw new Error(`unknown step ${action}`);
  }
}

/** Opens the window on the fixture's directive, runs its steps, applies; the saved line. */
async function applyThrough(fixture) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: el,
    defaultValue: `Intro\n\n${fixture.line}\n\nAfter\n`,
  });
  const view = handle.view();
  let pos = -1;
  view.state.doc.descendants((node, at) => {
    if (pos >= 0) return false;
    if (node.type.name === "image" || node.type.name === "atlas_leaf") pos = at;
    return true;
  });
  if (pos < 0)
    view.state.doc.descendants((node, at) => {
      if (pos < 0 && node.isAtom && node.type.name !== "text") pos = at;
    });
  assert.ok(pos >= 0, `${fixture.id}: the directive's node`);
  view.dispatch(
    view.state.tr.setSelection(prose.NodeSelection.create(view.state.doc, pos)),
  );
  const target = media.mediaTargetAt(view.state);
  assert.ok(target, `${fixture.id}: a media target`);
  const kind = target.kind === "inline-image" ? "image" : target.kind;
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  let applied = null;
  await act(async () => {
    reactRoot.render(
      React.createElement(dialog.MediaEditorDialog, {
        open: true,
        src: kind === "image" ? "data:image/png;base64,AAAA" : null,
        kind,
        initial: media.mediaValueOf(target),
        ratio: 2,
        swap: fixture.swap ?? null,
        ...(fixture.textWidth ? { textWidth: fixture.textWidth } : {}),
        ...(fixture.ownWidth ? { ownWidth: fixture.ownWidth } : {}),
        onApply: (value) => {
          applied = value;
        },
        onClose: () => {},
      }),
    );
  });
  await settle();
  const win = document.querySelector('[data-slot="media-editor"]');
  assert.ok(win, `${fixture.id}: the window`);
  for (const step of fixture.steps) await run(win, step);
  await click(document.querySelector('[data-slot="media-editor-apply"]'));
  assert.ok(applied, `${fixture.id}: applied`);
  const tr = media.applyMedia(view.state, target, applied);
  if (tr) view.dispatch(tr);
  const markdown = handle.markdown();
  await act(async () => reactRoot.unmount());
  host.remove();
  handle.destroy?.();
  return markdown
    .split("\n")
    .find((line) => line.startsWith("::") || line.startsWith("!["));
}

test("Apply writes the directive the old window wrote, for every fixture", async () => {
  const captured = {};
  for (const fixture of FIXTURES) {
    captured[fixture.id] = await applyThrough(fixture);
  }
  if (process.env.MEDIA_EDITOR_CAPTURE) {
    console.log(JSON.stringify(captured, null, 2));
    return;
  }
  for (const fixture of FIXTURES)
    assert.equal(captured[fixture.id], GOLDEN[fixture.id], fixture.id);
});

test("every saved line reads back as one directive with the window's values", async () => {
  for (const fixture of FIXTURES) {
    const line = GOLDEN[fixture.id];
    if (!line?.startsWith("::")) continue;
    const parsed = parseDocumentBody(`${line}\n`);
    assert.deepEqual(
      parsed.diagnostics.filter((d) => d.severity === "error"),
      [],
      fixture.id,
    );
    assert.equal(parsed.directives.length, 1, fixture.id);
  }
});

/** DG-194: the window opened by the node toolbar's Caption on, for a diagram without a caption. */
async function openOnCaption(line, { onApply, onClose }) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: el,
    defaultValue: `${line}\n`,
  });
  const view = handle.view();
  let pos = -1;
  view.state.doc.descendants((node, at) => {
    if (pos < 0 && node.type.name === "atlas_leaf") pos = at;
  });
  view.dispatch(
    view.state.tr.setSelection(prose.NodeSelection.create(view.state.doc, pos)),
  );
  const target = media.mediaTargetAt(view.state);
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => {
    reactRoot.render(
      React.createElement(dialog.MediaEditorDialog, {
        open: true,
        src: null,
        kind: target.kind,
        initial: media.mediaValueOf(target),
        startOnCaption: true,
        onApply,
        onClose,
      }),
    );
  });
  await settle();
  return {
    handle,
    target,
    field: document.querySelector('[data-slot="media-editor-caption"]'),
    async close() {
      await act(async () => reactRoot.unmount());
      host.remove();
      handle.destroy?.();
    },
  };
}

test("DG-194: Caption on opens the window with the caption field ticked, empty and focused; Apply empty writes no caption", async () => {
  const line = `::diagram{ref="${DIAGRAM}" lens="visual" width="60%"}`;
  let applied = null;
  const opened = await openOnCaption(line, {
    onApply: (value) => {
      applied = value;
    },
    onClose: () => {},
  });
  assert.ok(opened.field, "the caption field is drawn");
  assert.equal(opened.field.value, "", "no placeholder text");
  assert.equal(document.activeElement, opened.field, "the field has focus");
  assert.equal(
    document
      .querySelector('[data-slot="media-editor-show-caption"]')
      .getAttribute("data-state"),
    "checked",
  );
  await click(document.querySelector('[data-slot="media-editor-apply"]'));
  assert.equal(applied?.caption, "");
  const view = opened.handle.view();
  const tr = media.applyMedia(view.state, opened.target, applied);
  if (tr) view.dispatch(tr);
  assert.ok(
    !opened.handle.markdown().includes("caption="),
    opened.handle.markdown(),
  );
  await opened.close();
});

test("DG-194: Caption on, typed and applied, writes the caption; Cancel applies nothing", async () => {
  const line = `::diagram{ref="${DIAGRAM}" lens="visual" width="60%"}`;
  let applied = null;
  let closed = 0;
  const handlers = {
    onApply: (value) => {
      applied = value;
    },
    onClose: () => {
      closed++;
    },
  };
  const typed = await openOnCaption(line, handlers);
  await act(async () => setValue(typed.field, "Figure 2"));
  await click(document.querySelector('[data-slot="media-editor-apply"]'));
  assert.equal(applied?.caption, "Figure 2");
  await typed.close();
  applied = null;
  const cancelled = await openOnCaption(line, handlers);
  await act(async () => setValue(cancelled.field, "Never"));
  await click(document.querySelector('[data-slot="media-editor-cancel"]'));
  assert.equal(applied, null, "Cancel applies nothing");
  assert.equal(closed, 1);
  assert.equal(cancelled.handle.markdown(), `${line}\n`);
  await cancelled.close();
});

/**
 * DG-161 (owner decisions 2026-10-27): a picture's, figure's or story's width in percent or
 * pixels, the "% | px" switch converting at the text width; Lock shape in crop mode.
 */
const UNIT_FIXTURES = [
  {
    id: "image-percent-to-pixels",
    line: `::image{src="${ASSET}" alt="A meter" width="60%"}`,
    textWidth: 600,
    steps: [["unit", "pixels"]],
    want: `::image{src="${ASSET}" alt="A meter" width="360px"}`,
  },
  {
    id: "image-own-width-to-pixels",
    line: `::image{src="${ASSET}" alt="A meter"}`,
    textWidth: 640,
    steps: [["unit", "pixels"]],
    want: `::image{src="${ASSET}" alt="A meter" width="640px"}`,
  },
  {
    id: "diagram-pixels-to-percent",
    line: `::diagram{ref="${DIAGRAM}" width="300px" align="center"}`,
    textWidth: 600,
    steps: [["unit", "percent"]],
    want: `::diagram{ref="${DIAGRAM}" width="50%" align="center"}`,
  },
  {
    id: "diagram-pixels-slider",
    line: `::diagram{ref="${DIAGRAM}" width="400px"}`,
    steps: [["width", "ArrowRight", 2]],
    want: `::diagram{ref="${DIAGRAM}" width="416px"}`,
  },
  {
    id: "diagram-pixels-typed-past-the-end",
    line: `::diagram{ref="${DIAGRAM}" width="400px"}`,
    steps: [
      ["width-value", 2400],
      ["shown-width", "1600"],
    ],
    want: `::diagram{ref="${DIAGRAM}" width="1600px"}`,
  },
  {
    id: "story-pixels",
    line: `::story{ref="${DIAGRAM}" step="st-abc" width="50%"}`,
    textWidth: 700,
    steps: [["unit", "pixels"]],
    want: `::story{ref="${DIAGRAM}" step="st-abc" width="350px"}`,
  },
  {
    id: "image-locked-width-field",
    line: `::image{src="${ASSET}" alt="A meter" crop="0,0,0.5,0.25"}`,
    steps: [["lock"], ["crop", 2, 30]],
    want: `::image{src="${ASSET}" alt="A meter" crop="0,0,0.3,0.15"}`,
  },
  {
    id: "image-locked-height-field",
    line: `::image{src="${ASSET}" alt="A meter" crop="0.1,0.1,0.4,0.2"}`,
    steps: [["lock"], ["crop", 3, 40]],
    want: `::image{src="${ASSET}" alt="A meter" crop="0.1,0.1,0.8,0.4"}`,
  },
  {
    id: "image-unlocked-width-field",
    line: `::image{src="${ASSET}" alt="A meter" crop="0,0,0.5,0.25"}`,
    steps: [["crop", 2, 30]],
    want: `::image{src="${ASSET}" alt="A meter" crop="0,0,0.3,0.25"}`,
  },
];

test("DG-161: the unit switch converts at the text width, and pixels run from 16 to 1600", async () => {
  for (const fixture of UNIT_FIXTURES.filter((f) => !f.id.includes("lock")))
    assert.equal(await applyThrough(fixture), fixture.want, fixture.id);
});

test("DG-161: Lock shape keeps the crop's width:height when its width or height is typed", async () => {
  for (const fixture of UNIT_FIXTURES.filter((f) => f.id.includes("lock")))
    assert.equal(await applyThrough(fixture), fixture.want, fixture.id);
});

test("DG-161: the unit switch and Lock shape are off where they do not apply", async () => {
  const open = async (line, extra = {}) => {
    const el = document.getElementById("root");
    el.innerHTML = "";
    const handle = await engine.createAtlasEditor({
      root: el,
      defaultValue: `${line}\n`,
    });
    const view = handle.view();
    let pos = -1;
    view.state.doc.descendants((node, at) => {
      if (pos < 0 && node.type.name === "atlas_leaf") pos = at;
    });
    view.dispatch(
      view.state.tr.setSelection(
        prose.NodeSelection.create(view.state.doc, pos),
      ),
    );
    const target = media.mediaTargetAt(view.state);
    const host = document.createElement("div");
    document.body.append(host);
    const reactRoot = createRoot(host);
    await act(async () => {
      reactRoot.render(
        React.createElement(dialog.MediaEditorDialog, {
          open: true,
          src: "data:image/png;base64,AAAA",
          kind: target.kind,
          initial: media.mediaValueOf(target),
          ratio: 2,
          onApply: () => {},
          onClose: () => {},
          ...extra,
        }),
      );
    });
    await settle();
    const win = document.querySelector('[data-slot="media-editor"]');
    const layout = win.querySelector('[data-slot="media-editor-tab-layout"]');
    if (layout) await click(layout);
    return {
      win,
      async close() {
        await act(async () => reactRoot.unmount());
        host.remove();
        handle.destroy?.();
      },
    };
  };
  // In pixels there is no Full width; with Full width chosen the unit waits.
  const pixels = await open(`::image{src="${ASSET}" alt="A" width="300px"}`);
  assert.equal(pixels.win.querySelector('[data-align="full"]'), null);
  assert.equal(
    pixels.win
      .querySelector(
        '[data-slot="media-editor-width-unit"] [data-unit="pixels"]',
      )
      .getAttribute("data-state"),
    "on",
  );
  await pixels.close();
  const full = await open(`::image{src="${ASSET}" alt="A" align="full"}`);
  const unit = full.win.querySelector('[data-slot="media-editor-width-unit"]');
  assert.ok(unit, "the unit switch");
  for (const item of unit.querySelectorAll("button"))
    assert.ok(
      item.disabled,
      `${item.dataset.unit} waits while Full width is on`,
    );
  await full.close();
  // A catalog picture's width stays in pixels only (an icon's), without the switch.
  const catalog = await open(
    `::catalog{ref="catalog/aws/lambda" width="96px"}`,
  );
  assert.equal(
    catalog.win.querySelector('[data-slot="media-editor-width-unit"]'),
    null,
  );
  await catalog.close();
  // Lock shape is in crop mode, off when the window opens.
  const cropped = await open(
    `::image{src="${ASSET}" alt="A" crop="0,0,0.5,0.5"}`,
  );
  await click(
    cropped.win.querySelector('[data-slot="media-editor-crop-start"]'),
  );
  const lock = cropped.win.querySelector(
    '[data-slot="media-editor-crop-lock"]',
  );
  assert.ok(lock, "Lock shape beside Show everything");
  assert.equal(lock.getAttribute("data-state"), "unchecked");
  await cropped.close();
});

test("GitHub #20: left, centre and right are off with a hint where they cannot show; Width leaves Full width", async () => {
  // A figure wider than the text at Full width: they are off and say why; the Width slider
  // leaves Full width for the left (the node toolbar's Half does the same) and turns them on.
  const wide = await applyThrough({
    id: "wide-full",
    line: `::diagram{ref="${DIAGRAM}" align="full"}`,
    ownWidth: 1400,
    textWidth: 700,
    steps: [
      ["aligned", false],
      ["shown-width", "100"],
      ["width", "ArrowLeft", 2],
      ["aligned", true],
      ["align", "center"],
    ],
  });
  assert.equal(wide, `::diagram{ref="${DIAGRAM}" width="90%" align="center"}`);
  // Narrower than the text, a figure at Full width centres at its own width.
  const narrow = await applyThrough({
    id: "narrow-full",
    line: `::diagram{ref="${DIAGRAM}" align="full"}`,
    ownWidth: 340,
    textWidth: 700,
    steps: [
      ["aligned", true],
      ["align", "center"],
    ],
  });
  assert.equal(narrow, `::diagram{ref="${DIAGRAM}" align="center"}`);
  // Full width drops the width it had, as Width Full does: what reads 100 is written.
  const cleared = await applyThrough({
    id: "full-clears-width",
    line: `::diagram{ref="${DIAGRAM}" width="50%" align="right"}`,
    ownWidth: 1400,
    textWidth: 700,
    steps: [
      ["aligned", true],
      ["align", "full"],
      ["aligned", false],
      ["shown-width", "100"],
    ],
  });
  assert.equal(cleared, `::diagram{ref="${DIAGRAM}" align="full"}`);
  // A width in pixels as wide as the text cannot show an alignment either.
  const pixels = await applyThrough({
    id: "pixels-as-wide",
    line: `::image{src="${ASSET}" alt="A" width="800px"}`,
    ownWidth: 1400,
    textWidth: 700,
    steps: [["aligned", false]],
  });
  assert.equal(pixels, `::image{src="${ASSET}" alt="A" width="800px"}`);
});

test("DG-161: a locked drag keeps the window's shape and stays on the picture", () => {
  const { dragCrop } = dialog;
  const start = { x: 0.2, y: 0.2, w: 0.4, h: 0.2 };
  const shape = (c) => Math.round((c.w / c.h) * 1e9) / 1e9;
  const inside = (c) =>
    c.x >= -1e-9 &&
    c.y >= -1e-9 &&
    c.x + c.w <= 1 + 1e-9 &&
    c.y + c.h <= 1 + 1e-9;
  for (const handle of ["n", "s", "e", "w", "ne", "nw", "se", "sw"])
    for (const [dx, dy] of [
      [0.1, 0.05],
      [-0.1, -0.05],
      [0.9, 0.9],
      [-0.9, -0.9],
      [0.3, -0.02],
    ]) {
      const locked = dragCrop(start, handle, dx, dy, 2);
      assert.equal(
        shape(locked),
        2,
        `${handle} ${dx},${dy}: ${JSON.stringify(locked)}`,
      );
      assert.ok(
        inside(locked),
        `${handle} ${dx},${dy}: ${JSON.stringify(locked)}`,
      );
    }
  // The opposite corner stays where it is; an edge keeps the other side centred.
  const se = dragCrop(start, "se", 0.1, 0, 2);
  assert.deepEqual([se.x, se.y], [0.2, 0.2]);
  assert.ok(Math.abs(se.w - 0.5) < 1e-9 && Math.abs(se.h - 0.25) < 1e-9);
  const nw = dragCrop(start, "nw", -0.1, 0, 2);
  assert.ok(
    Math.abs(nw.x + nw.w - 0.6) < 1e-9 && Math.abs(nw.y + nw.h - 0.4) < 1e-9,
  );
  const e = dragCrop(start, "e", 0.2, 0, 2);
  assert.ok(Math.abs(e.y + e.h / 2 - 0.3) < 1e-9, JSON.stringify(e));
  // A corner follows the side the pointer moved further: mostly inward shrinks the window,
  // though the other side moved out a little (the walk's drag).
  const inward = dragCrop(start, "se", -0.1, 0.01, 2);
  assert.ok(
    Math.abs(inward.w - 0.3) < 1e-9 && Math.abs(inward.h - 0.15) < 1e-9,
    JSON.stringify(inward),
  );
  const down = dragCrop(start, "se", 0.01, 0.1, 2);
  assert.ok(Math.abs(down.h - 0.3) < 1e-9, JSON.stringify(down));
  // Unlocked, the same drag changes the shape (the lock is what keeps it).
  assert.notEqual(shape(dragCrop(start, "e", 0.2, 0)), 2);
  // Moving is the same with or without the lock.
  assert.deepEqual(
    dragCrop(start, "move", 0.1, 0.1, 2),
    dragCrop(start, "move", 0.1, 0.1),
  );
});

test("DG-161: the unit switch's conversion keeps the size at the text width", () => {
  const { convertWidth } = dialog;
  assert.equal(convertWidth(60, "pixels", 600), 360);
  assert.equal(
    convertWidth(null, "pixels", 720),
    720,
    "the picture's own: the text width",
  );
  assert.equal(convertWidth(5, "pixels", 200), 16, "at least 16 px");
  assert.equal(convertWidth(100, "pixels", 2000), 1600, "at most 1600 px");
  assert.equal(convertWidth(300, "percent", 600), 50);
  assert.equal(
    convertWidth(600, "percent", 600),
    null,
    "the whole text width is 100 %",
  );
  assert.equal(
    convertWidth(1600, "percent", 600),
    null,
    "wider than the text: 100 %",
  );
  assert.equal(convertWidth(16, "percent", 720), 5, "at least 5 %");
  // There and back keeps a percent that the text width divides evenly.
  for (const percent of [10, 25, 50, 75])
    assert.equal(
      convertWidth(convertWidth(percent, "pixels", 800), "percent", 800),
      percent,
    );
});
