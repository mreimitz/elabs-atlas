import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { window } = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = window;
globalThis.document = window.document;
globalThis.CustomEvent = window.CustomEvent;
globalThis.Event = window.Event;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// This test exercises the SVG overlay and source edits. Canvas ground painting is unavailable in jsdom.
window.HTMLCanvasElement.prototype.getContext = () => null;
window.HTMLElement.prototype.scrollIntoView = () => {};
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { WhiteboardEditor, WhiteboardView, outlineOpen } = (
  await runnerImport(`${root}scripts/tests/helpers/whiteboard-canvases.mjs`, {
    root,
    server: { fs: { strict: false } },
  })
).module;
const { createElement: h, act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

const fixture = `title: Snap
whiteboard: 1
objects:
  - { id: s1, type: shape, shape: rect, box: { x: 10, y: 24, w: 20, h: 20 } }
  - { id: s2, type: shape, shape: rect, box: { x: 60, y: 120, w: 30, h: 30 } }
`;

const event = (name, x, y, touch = false) => {
  const input = new window.MouseEvent(name, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: name === "pointerup" ? 0 : 1,
  });
  Object.defineProperty(input, "pointerId", { value: touch ? 2 : 1 });
  if (touch) {
    Object.defineProperty(input, "pointerType", { value: "touch" });
  }
  return input;
};

test("the mounted editor renders snap guides, honors Alt, and lets touch turn snapping off", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const changes = [];
  function Harness() {
    const [text, setText] = useState(fixture);
    return h(WhiteboardEditor, {
      text,
      onChange: (next) => {
        changes.push(next);
        setText(next);
      },
    });
  }
  try {
    await act(async () => app.render(h(Harness)));
    const canvas = host.querySelector('[data-slot="whiteboard-editor"]');
    const actPointer = (type, x, y, touch) =>
      act(async () => canvas.dispatchEvent(event(type, x, y, touch)));
    const key = async (type, name) => {
      const input = new window.KeyboardEvent(type, {
        key: name,
        altKey: type === "keydown",
        cancelable: true,
        bubbles: true,
      });
      await act(async () => canvas.dispatchEvent(input));
      return input.defaultPrevented;
    };
    assert.equal(await key("keydown", "Alt"), false);
    assert.equal(await key("keyup", "Alt"), false);
    const line = () =>
      host.querySelector(
        '[data-slot="whiteboard-snap-guides"] [data-kind="line"][data-axis="x"] line',
      );
    const off = () =>
      host.querySelector('[data-slot="whiteboard-snapping-off"]');
    await actPointer("pointerdown", 20, 34);
    await actPointer("pointermove", 48, 34);
    assert.equal(line()?.getAttribute("x1"), "60.5");
    assert.equal(line()?.parentElement.dataset.at, "60");
    assert.equal(await key("keydown", "Alt"), true);
    assert.equal(line(), null);
    assert.equal(off()?.textContent.trim(), "Snapping off");
    assert.equal(await key("keyup", "Alt"), true);
    assert.equal(line()?.getAttribute("x1"), "60.5");
    assert.equal(line()?.parentElement.dataset.at, "60");
    await actPointer("pointerup", 48, 34);
    assert.equal(line(), null);
    assert.equal(loadWhiteboard(changes[0]).board.objects[0].box.x, 40);

    await actPointer("pointerdown", 50, 34, true);
    await actPointer("pointerup", 50, 34, true);
    const toggle = host.querySelector('[data-slot="whiteboard-zoom-snap"]');
    assert.equal(toggle?.getAttribute("aria-pressed"), "true");
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-pressed"), "false");
    assert.equal(off()?.textContent.trim(), "Snapping off");
    await actPointer("pointerdown", 50, 34, true);
    await actPointer("pointermove", 63, 34, true);
    assert.equal(line(), null);
    await actPointer("pointerup", 63, 34, true);
    assert.equal(loadWhiteboard(changes[1]).board.objects[0].box.x, 53);
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
});

test("the mounted editor previews tidy without writing and offers the connected shape handles", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const changes = [];
  function Harness() {
    const [text, setText] = useState(fixture);
    return h(WhiteboardEditor, {
      text,
      onChange: (next) => {
        changes.push(next);
        setText(next);
      },
    });
  }
  try {
    await act(async () => app.render(h(Harness)));
    const canvas = host.querySelector('[data-slot="whiteboard-editor"]');
    const key = (name, modifiers = {}) =>
      act(async () =>
        canvas.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: name,
            ctrlKey: true,
            bubbles: true,
            ...modifiers,
          }),
        ),
      );
    await key("a");
    await key("ˇ", {
      code: "KeyT",
      altKey: true,
      ctrlKey: false,
      shiftKey: true,
    });
    assert.equal(
      host.querySelectorAll('[data-slot="whiteboard-tidy-ghost"]').length,
      2,
    );
    const layout = document.querySelector("[data-tidy-layout]");
    assert.equal(document.activeElement, layout);
    assert.equal(layout.tagName, "BUTTON");
    assert.equal(layout.getAttribute("role"), "combobox");
    await act(async () => {
      layout.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          bubbles: true,
          key: "ArrowDown",
        }),
      );
    });
    const column = [...document.querySelectorAll('[role="option"]')].find(
      ({ textContent }) => textContent === "Column",
    );
    await act(async () => column.click());
    assert.deepEqual(changes, []);
    const ghosts = [
      ...host.querySelectorAll('[data-slot="whiteboard-tidy-ghost"]'),
    ];
    assert.ok(
      ghosts.some(({ style }) => style.left === "10px" && style.top === "60px"),
    );
    const form = layout.closest("form");
    const gap = form.querySelector('input[type="number"]');
    await act(async () =>
      gap.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    assert.equal(changes.length, 1);
    const after = loadWhiteboard(changes[0]).board;
    assert.deepEqual(after.objects[1].box, { x: 10, y: 60, w: 30, h: 30 });
    assert.equal(
      host.querySelectorAll('[data-slot="whiteboard-tidy-ghost"]').length,
      0,
    );

    await key("z");
    assert.equal(changes[1], fixture);
    await act(async () => {
      canvas.dispatchEvent(event("pointerdown", 70, 130));
      canvas.dispatchEvent(event("pointerup", 70, 130));
    });
    const plus = host.querySelector('[data-connected-direction="right"]');
    assert.equal(plus?.getAttribute("aria-label"), "Add connected item right");
    assert.match(plus.className, /(?:^| )pointer-events-none /);
    assert.match(plus.className, /focus-visible:opacity-100/);
    await act(async () => {
      canvas.dispatchEvent(event("pointermove", 70, 130));
      canvas.dispatchEvent(event("pointermove", 107, 135));
    });
    assert.match(plus.className, /(?:^| )pointer-events-auto$/);
    await act(async () => plus.click());
    const connected = loadWhiteboard(changes[2]).board;
    assert.equal(connected.objects.at(-1).type, "connector");
    assert.equal(connected.objects.at(-1).from.object, "s2");
    assert.ok(host.querySelector('[data-slot="whiteboard-text-field"]'));
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
});

for (const pointerType of ["mouse", "touch"]) {
  test(`the portalled Tidy layout accepts a ${pointerType} press without sending it to the canvas`, async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const app = createRoot(host);
    let controller;
    try {
      await act(async () =>
        app.render(
          h(WhiteboardEditor, {
            text: fixture,
            onChange() {},
            onReady: (ready) => {
              controller = ready;
            },
          }),
        ),
      );
      const canvas = host.querySelector('[data-slot="whiteboard-editor"]');
      let captured = 0;
      canvas.setPointerCapture = () => {
        captured += 1;
      };
      await act(async () => {
        controller.select(["s1", "s2"]);
        controller.onKey({
          key: "T",
          code: "KeyT",
          mod: false,
          alt: true,
          shift: true,
        });
      });
      const layout = document.querySelector("[data-tidy-layout]");
      await act(async () =>
        layout.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      const column = [...document.querySelectorAll('[role="option"]')].find(
        ({ textContent }) => textContent === "Column",
      );
      assert.ok(column && !canvas.contains(column));
      for (const name of ["pointermove", "pointerdown", "pointerup"]) {
        const press = event(name, 400, 300);
        Object.defineProperty(press, "pointerType", { value: pointerType });
        await act(async () => column.dispatchEvent(press));
      }
      if (pointerType === "touch") await act(async () => column.click());
      assert.equal(captured, 0);
      assert.equal(controller.busy, false);
      assert.deepEqual(controller.store.getSelection(), ["s1", "s2"]);
      assert.equal(layout.textContent, "Column");
      assert.equal(
        host.querySelectorAll('[data-slot="whiteboard-tidy-ghost"]').length,
        2,
      );
    } finally {
      await act(async () => app.unmount());
      host.remove();
    }
  });
}

for (const pointerType of ["mouse", "touch"]) {
  test(`a ${pointerType} press on Apply in the portalled Tidy popover arranges the selection`, async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const app = createRoot(host);
    const changes = [];
    let controller;
    try {
      await act(async () =>
        app.render(
          h(WhiteboardEditor, {
            text: fixture,
            onChange: (text) => changes.push(text),
            onReady: (ready) => {
              controller = ready;
            },
          }),
        ),
      );
      const canvas = host.querySelector('[data-slot="whiteboard-editor"]');
      await act(async () => {
        controller.select(["s1", "s2"]);
        controller.onKey({
          key: "T",
          code: "KeyT",
          mod: false,
          alt: true,
          shift: true,
        });
      });
      const apply = [...document.querySelectorAll("button")].find(
        ({ textContent }) => textContent === "Apply",
      );
      assert.ok(apply && !canvas.contains(apply));
      for (const name of ["pointerdown", "pointerup"]) {
        const press = event(name, 400, 300);
        Object.defineProperty(press, "pointerType", { value: pointerType });
        await act(async () => apply.dispatchEvent(press));
      }
      // `detail` 1 is a pointer's click; `element.click()` would be a keyboard's.
      await act(async () =>
        apply.dispatchEvent(
          new window.MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            detail: 1,
          }),
        ),
      );
      assert.equal(changes.length, 1);
      assert.equal(document.querySelector("[data-tidy-layout]"), null);
    } finally {
      await act(async () => app.unmount());
      host.remove();
    }
  });
}

test("Tidy closes when its selection changes or the selection tools go away", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  let controller;
  try {
    await act(async () =>
      app.render(
        h(WhiteboardEditor, {
          text: `${fixture}  - { id: s3, type: shape, shape: rect, box: { x: 140, y: 120, w: 30, h: 30 } }\n`,
          onChange() {},
          onReady: (ready) => {
            controller = ready;
          },
        }),
      ),
    );
    const open = () =>
      host.querySelector('[data-slot="whiteboard-tidy-ghost"]');
    const shortcut = {
      key: "ˇ",
      code: "KeyT",
      alt: true,
      shift: true,
      mod: false,
    };
    await act(async () => {
      controller.select(["s1", "s2"]);
      controller.onKey(shortcut);
    });
    assert.ok(open());
    await act(async () => controller.select(["s2", "s3"]));
    assert.equal(
      Boolean(open()),
      false,
      "another eligible selection does not inherit the preview",
    );
    await act(async () => {
      controller.select(["s1", "s2"]);
      controller.onKey(shortcut);
    });
    await act(async () => controller.select(["s2"]));
    assert.equal(Boolean(open()), false);
    await act(async () => controller.select(["s1", "s2"]));
    assert.equal(Boolean(open()), false);
    await act(async () => controller.onKey(shortcut));
    assert.ok(open());
    await act(async () => controller.setTool("hand"));
    await act(async () => controller.setTool("select"));
    assert.equal(Boolean(open()), false);
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
});

test("Sketch paths match in the mounted editor and reader without changing a Clean override", async () => {
  const text =
    fixture
      .replace(
        "whiteboard: 1",
        "whiteboard: 1\nstyle: { line: sketch, pattern: dashed }",
      )
      .replace(
        "type: shape, shape: rect",
        "type: shape, shape: rect, line: clean",
      ) +
    "  - { id: c1, type: connector, from: { object: s1, anchor: right }, to: { object: s2, anchor: left } }\n";
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const path = (id) =>
    host.querySelector(
      `[data-id="${id}"] [data-slot="whiteboard-sketch-path"]`,
    );
  try {
    await act(async () =>
      app.render(h(WhiteboardEditor, { text, onChange() {} })),
    );
    assert.equal(path("s1"), null);
    const shape = path("s2");
    const connector = path("c1");
    assert.match(shape?.getAttribute("d") ?? "", /^M.*Z$/);
    assert.ok(shape.style.strokeDasharray);
    assert.match(connector?.getAttribute("d") ?? "", /^M30 34 C/);
    assert.match(connector.getAttribute("d"), / 60 135$/);
    const generated = [shape.getAttribute("d"), connector.getAttribute("d")];
    await act(async () =>
      app.render(h(WhiteboardView, { state: { status: "ready", text } })),
    );
    assert.deepEqual(
      [path("s2")?.getAttribute("d"), path("c1")?.getAttribute("d")],
      generated,
    );
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
});

test("the selection toolbar sets a Sketch override and Follow board clears it", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const changes = [];
  function Harness() {
    const [text, setText] = useState(fixture);
    return h(WhiteboardEditor, {
      text,
      onChange: (next) => {
        changes.push(next);
        setText(next);
      },
    });
  }
  try {
    await act(async () => app.render(h(Harness)));
    const canvas = host.querySelector('[data-slot="whiteboard-editor"]');
    await act(async () => {
      canvas.dispatchEvent(event("pointerdown", 20, 34));
      canvas.dispatchEvent(event("pointerup", 20, 34));
    });
    const style = host.querySelector('button[aria-label="Line style"]');
    await act(async () => style.click());
    const sketch = document.querySelector('button[data-stroke-line="sketch"]');
    await act(async () => sketch.click());
    assert.equal(loadWhiteboard(changes[0]).board.objects[0].line, "sketch");
    assert.ok(
      host.querySelector('[data-id="s1"] [data-slot="whiteboard-sketch-path"]'),
    );
    const follow = [...document.querySelectorAll("button")].find(
      ({ textContent }) => textContent === "Follow board",
    );
    await act(async () => follow.click());
    assert.equal(loadWhiteboard(changes[1]).board.objects[0].line, "clean");
    assert.equal(
      host.querySelector('[data-id="s1"] [data-slot="whiteboard-sketch-path"]'),
      null,
    );
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
});

test("the Outline Properties controls update inherited style and commit exact geometry", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const changes = [];
  function Harness() {
    const [text, setText] = useState(fixture);
    return h(WhiteboardEditor, {
      text,
      onChange: (next) => {
        changes.push(next);
        setText(next);
      },
    });
  }
  try {
    await act(async () => app.render(h(Harness)));
    await act(async () => outlineOpen.set(true));
    const properties = () =>
      host.querySelector('[data-slot="whiteboard-properties"]');
    await act(async () =>
      properties().querySelector('[data-stroke-line="sketch"]').click(),
    );
    assert.equal(loadWhiteboard(changes[0]).board.objects[1].line, "sketch");
    const canvas = host.querySelector('[data-slot="whiteboard-editor"]');
    await act(async () => {
      canvas.dispatchEvent(event("pointerdown", 20, 34));
      canvas.dispatchEvent(event("pointerup", 20, 34));
    });
    const field = properties().querySelector('[data-geometry-field="x"]');
    const key = (name, additional = {}) =>
      act(async () =>
        field.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: name,
            bubbles: true,
            cancelable: true,
            ...additional,
          }),
        ),
      );
    field.value = "-17.25";
    await key("Enter");
    assert.equal(loadWhiteboard(changes[1]).board.objects[0].box.x, -17.25);
    await key("ArrowUp", { shiftKey: true });
    assert.equal(loadWhiteboard(changes[2]).board.objects[0].box.x, -9.25);
    field.value = "7.123";
    await key("Enter");
    assert.equal(changes.length, 3);
    assert.equal(field.getAttribute("aria-invalid"), "true");
    assert.match(properties().textContent, /Enter a number/);
    await key("Escape");
    assert.equal(field.getAttribute("aria-invalid"), null);
    assert.equal(field.value, "-9.25");
    const type = (value) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        ).set.call(field, value);
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    const nextField = properties().querySelector('[data-geometry-field="y"]');
    await act(async () => field.focus());
    await type("-13.25");
    await act(async () => nextField.focus());
    assert.equal(changes.length, 4, "leaving the field saves exactly once");
    assert.equal(loadWhiteboard(changes[3]).board.objects[0].box.x, -13.25);
    await act(async () => field.focus());
    await type("invalid");
    await act(async () => nextField.focus());
    assert.equal(changes.length, 4);
    assert.equal(field.value, "-13.25");
    await act(async () => field.focus());
    await type("-15.25");
    await act(async () => canvas.dispatchEvent(event("pointerdown", 70, 130)));
    await act(async () => canvas.dispatchEvent(event("pointerup", 70, 130)));
    assert.equal(loadWhiteboard(changes[4]).board.objects[0].box.x, -15.25);
  } finally {
    await act(async () => outlineOpen.set(false));
    await act(async () => app.unmount());
    host.remove();
  }
});

test("a ruler drag saves the painted guide, participates in snaps and stays out of the reader", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const changes = [];
  let controller;
  function Harness() {
    const [text, setText] = useState(fixture);
    return h(WhiteboardEditor, {
      text,
      onReady: (ready) => {
        controller = ready;
      },
      onChange: (next) => {
        changes.push(next);
        setText(next);
      },
    });
  }
  try {
    await act(async () => app.render(h(Harness)));
    const canvas = host.querySelector('[data-slot="whiteboard-editor"]');
    canvas.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 600,
      height: 400,
    });
    const ruler = host.querySelector('[data-ruler="y"]');
    const drag = (target, type, x, y) =>
      act(async () => target.dispatchEvent(event(type, x, y)));
    await act(async () => controller.store.setCamera({ x: 10.5, y: 0, k: 2 }));
    await drag(ruler, "pointerdown", 4, 40);
    await drag(ruler, "pointermove", 287, 80);
    assert.equal(
      host.querySelector("[data-ruler-draft]").getAttribute("x1"),
      "287.5",
    );
    assert.deepEqual(changes, []);
    await act(async () =>
      document.activeElement.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    await drag(ruler, "pointerup", 287, 80);
    assert.deepEqual(changes, []);
    await drag(ruler, "pointerdown", 4, 40);
    await drag(ruler, "pointermove", 287, 80);
    await drag(ruler, "pointerup", 287, 80);
    assert.deepEqual(loadWhiteboard(changes[0]).board.guides, [
      { id: "r1", axis: "x", at: 138.25 },
    ]);
    assert.equal(
      host.querySelector('[data-ruler-line="r1"]').getAttribute("stroke"),
      "var(--wb-selection)",
    );
    await act(async () => outlineOpen.set(true));
    const list = host.querySelector('[data-slot="whiteboard-guide-list"]');
    assert.equal(
      list.querySelector('[aria-pressed="true"]').textContent,
      "X 138.25",
    );
    await drag(canvas, "pointerdown", 50.5, 68);
    await drag(canvas, "pointermove", 305, 68);
    const snap = host.querySelector('[data-kind="reusable"] line');
    assert.equal(snap.getAttribute("x1"), "287.5");
    await drag(canvas, "pointerup", 305, 68);
    assert.equal(loadWhiteboard(changes[1]).board.objects[0].box.x, 138.25);
    await act(async () => controller.select([]));
    const remove = host.querySelector(
      'button[aria-label="Remove guide at X 138.25"]',
    );
    await act(async () => remove.click());
    assert.equal(host.querySelector('[data-ruler-line="r1"]'), null);
    assert.equal(loadWhiteboard(changes[2]).board.objects[0].box.x, 138.25);
    assert.doesNotMatch(changes[2], /^guides:/m);
    await act(async () => controller.undo());
    assert.equal(changes[3], changes[1]);
    await act(async () =>
      app.render(
        h(WhiteboardView, { state: { status: "ready", text: changes[3] } }),
      ),
    );
    assert.equal(host.querySelector("[data-ruler-line]"), null);
    assert.equal(host.querySelector("[data-ruler]"), null);
  } finally {
    await act(async () => outlineOpen.set(false));
    await act(async () => app.unmount());
    host.remove();
  }
});

test("connected touch targets clear the resize targets in screen pixels across zoom levels", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  let controller;
  try {
    await act(async () =>
      app.render(
        h(WhiteboardEditor, {
          text: fixture,
          onChange() {},
          onReady: (ready) => {
            controller = ready;
          },
        }),
      ),
    );
    await act(async () => {
      controller.store.setTool({ touch: true });
      controller.select(["s2"]);
    });
    for (const zoom of [0.25, 1, 4]) {
      await act(async () =>
        controller.store.setCamera({ x: 40, y: 40, k: zoom }),
      );
      const plus = host.querySelector('[data-connected-direction="right"]');
      assert.match(plus.className, / size-11 /);
      const edge = 40 + 90 * zoom;
      assert.ok(
        Number.parseFloat(plus.style.left) - 22 >= edge + 23,
        `overlap at ${zoom * 100}%`,
      );
      assert.ok(
        host.querySelector('[data-handle="e"]').style.visibility !== "hidden",
      );
    }
    await act(async () => {
      controller.store.setCamera({ x: 40, y: 90, k: 1 });
      controller.select(["s1", "s2"]);
    });
    const toolbar = host.querySelector(
      '[role="toolbar"][aria-label="Selection tools"]',
    );
    const top = Number.parseFloat(toolbar.style.top);
    assert.ok(
      top + 40 <= 114 - 23,
      "the multi-selection bar clears its top resize handle",
    );
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
});
