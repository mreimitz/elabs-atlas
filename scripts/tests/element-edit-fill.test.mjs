// DG-610 B6: the fill colour control of the element edit dialog. Opening and saving without
// touching it leaves the source as it is; a value it cannot read or a custom colour on brand is
// shown, not replaced; off brand one hex field takes a custom colour.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.localStorage = window.localStorage;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
window.ResizeObserver = NoResizeObserver;
// The open list scrolls to its entry; JSDOM has no layout.
window.Element.prototype.scrollIntoView = () => {};

const m = (
  await runnerImport(
    `${root}scripts/tests/helpers/element-edit-fill-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
// The active pack's app themes, from the module the app reads them from.
const { appThemes, LIGHT_THEME } = (
  await runnerImport(`${root}src/themes/app-theme.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;

const L = m.ELEMENT_EDIT_LABELS;
const path = m.managedPath("4c1d0f9e-0000-4000-8000-000000000610");
const UNSET = "__unset";

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const q = (slot) => document.querySelector(`[data-slot="${slot}"]`);
/** Type into a React-controlled input as a person does. */
const type = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
};

const diagram = (brand, fill) => `diagram: "2"
kind: marketecture
${brand}regions:
  - id: platform
    title: Platform # keep this comment
    type: band
    titlePlacement: cell
    children:
      - { id: portal, label: Portal${fill} }
`;
const OFF = "brand: off\n";

function load(text) {
  window.location.hash = m.toHash({ kind: "doc", path });
  m.lensStore.set({ ...m.lensStore.get(), target: "technical", position: 0 });
  m.modeStore.set({ modes: { ...m.modeStore.get().modes, [path]: "edit" } });
  m.diagramActions.load(text, path);
}
function session(id = "portal") {
  const { compiledText, compiled } = m.diagramStore.get();
  const opened = m.openEditSession(compiledText, compiled, {
    kind: "element",
    id,
  });
  assert.ok(opened, `${id} opens`);
  return opened;
}
const text = () => m.diagramStore.get().text;

test("an untouched fill is saved byte for byte, and an rgb() value stays as written", () => {
  for (const written of ['"rgb( 31, 95, 50 )"', '"#1F5F32"', "accent"]) {
    const source = diagram(OFF, `, fill: ${written}`);
    load(source);
    const opened = session();
    assert.equal(opened.values.fill, written.replaceAll('"', ""));
    m.saveEditSession(opened, { ...opened.values });
    assert.equal(text(), source);
    m.saveEditSession(opened, { ...opened.values, label: "Web portal" });
    assert.equal(text(), source.replace("Portal,", "Web portal,"));
  }
});

test("a value that is no text is staged as it reads, never as Not set", () => {
  for (const [written, shown] of [
    ["", L.fillEmpty],
    ['""', L.fillEmpty],
    ["5", "5"],
  ]) {
    load(diagram(OFF, `, fill: ${written}`));
    assert.equal(session().values.fill, shown, written);
  }
});

test("Not set removes the key and nothing else", () => {
  load(diagram(OFF, ', fill: "#1f5f32"'));
  const opened = session();
  m.saveEditSession(opened, { ...opened.values, fill: UNSET });
  assert.equal(text(), diagram(OFF, ""));
});

test("a typed custom colour is written quoted, so YAML does not read a comment", () => {
  load(diagram(OFF, ""));
  const opened = session();
  m.saveEditSession(opened, { ...opened.values, fill: "#1f5f32" });
  assert.equal(text(), diagram(OFF, ', fill: "#1f5f32"'));
});

test("Title fill shows only where a title cell is drawn, and one without a cell is left alone", () => {
  const keys = (values) =>
    m
      .tabFields("region", "appearance", values)
      .map((field) => field.key)
      .filter((key) => key === "fill" || key === "titleFill");
  load(diagram(OFF, ""));
  const cell = session("platform");
  assert.deepEqual(keys(cell.values), ["fill", "titleFill"]);
  assert.deepEqual(keys({ ...cell.values, title: "" }), ["fill"]);
  const source = diagram(OFF, "").replace(
    "titlePlacement: cell",
    "titleFill: accent",
  );
  load(source);
  const header = session("platform");
  assert.deepEqual(keys(header.values), ["fill"]);
  m.saveEditSession(header, { ...header.values, titleFill: "hero" });
  assert.equal(text(), source);
});

test("no Title fill for a region that runs as a column, though it asks for a title cell", () => {
  for (const [from, to] of [
    ["type: band", "type: band\n    direction: column"],
    ["type: band", "type: panel"],
    ["type: band", "type: grid\n    role: layer"],
  ]) {
    const source = diagram(OFF, "")
      .replace(from, to)
      .replace(
        "titlePlacement: cell",
        "titlePlacement: cell\n    titleFill: accent",
      );
    load(source);
    const opened = session("platform");
    assert.ok(
      !m
        .tabFields("region", "appearance", opened.values)
        .some((field) => field.key === "titleFill"),
      to,
    );
    m.saveEditSession(opened, { ...opened.values, titleFill: "hero" });
    assert.equal(text(), source, to);
  }
  load(diagram(OFF, "").replace("type: band", "type: panel\n    role: layer"));
  assert.ok(
    m
      .tabFields("region", "appearance", session("platform").values)
      .some((field) => field.key === "titleFill"),
    "a layer runs left to right",
  );
});

test("a colour without quotes is a comment to YAML: it can be replaced and removed", () => {
  const source = `diagram: "2"
kind: marketecture
brand: off
regions:
  - id: platform
    type: band
    children:
      - id: portal
        label: Portal
        fill: #1f5f32
        caption: Front door
`;
  for (const [fill, drawn] of [
    ["accent", "accent"],
    ["#00aa00", "#00aa00"],
    [UNSET, undefined],
  ]) {
    load(source);
    const opened = session();
    assert.equal(opened.values.fill, L.fillEmpty);
    m.saveEditSession(opened, { ...opened.values, fill });
    const { raw, issues } = m.parseArchYaml(text());
    assert.deepEqual(
      issues.filter((issue) => issue.severity === "error"),
      [],
      text(),
    );
    assert.deepEqual(raw.regions[0].children[0], {
      id: "portal",
      label: "Portal",
      ...(drawn && { fill: drawn }),
      caption: "Front door",
    });
  }
});

test("Fill is the last field of Appearance for a tile, region, node and zone", () => {
  for (const kind of ["tile", "region", "node", "zone"]) {
    const keys = m.tabFields(kind, "appearance", {}).map((field) => field.key);
    assert.equal(keys.at(-1), "fill", kind);
  }
});

test("the dialog's preview carries the brand line, so a custom colour is drawn", () => {
  load(diagram(OFF, ', fill: "#1f5f32"'));
  const opened = session();
  const { compiledText, compiled } = m.diagramStore.get();
  const preview = m.previewText(compiledText, compiled, opened, opened.values);
  assert.equal(m.parseArchYaml(preview).raw.brand, "off");
  assert.match(JSON.stringify(m.compileText(preview).ast), /#1f5f32/);
});

/** The dialog on `id`, inside a content theme when one is given. */
async function dialog(source, run, { id = "portal", theme } = {}) {
  load(source);
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  try {
    const inner = h(m.ElementEditHost);
    await act(async () =>
      view.render(
        h(
          m.ThemeProvider,
          { themes: appThemes, defaultTheme: LIGHT_THEME, storageKey: "t" },
          h(
            m.TooltipProvider,
            null,
            theme ? h(m.ContentThemeScope, { theme }, inner) : inner,
          ),
        ),
      ),
    );
    await act(async () => m.openElementEdit({ kind: "element", id }));
    await settle();
    const tab = [...document.querySelectorAll('[role="tab"]')].find((entry) =>
      entry.textContent.includes("Appearance"),
    );
    await act(async () => {
      tab.dispatchEvent(
        new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
      tab.focus();
    });
    await settle();
    await run();
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
}
const field = (key = "fill") => q(`element-edit-field-${key}`);
const trigger = (key) => field(key).querySelector('[role="combobox"]');
const hex = (key) => field(key).querySelector("[data-colour-custom] input");
const save = () => q("element-edit-save");
const key = (target, name) =>
  target.dispatchEvent(
    new window.KeyboardEvent("keydown", { key: name, bubbles: true }),
  );
/** Open the list with the keyboard and return its options. */
async function list(name) {
  await act(async () => {
    trigger(name).focus();
    key(trigger(name), "Enter");
  });
  await settle();
  return [...document.querySelectorAll('[role="option"]')];
}
async function choose(label, name) {
  const option = (await list(name)).find(
    (entry) => entry.textContent === label,
  );
  assert.ok(option, `${label} is listed`);
  await act(async () => {
    option.focus();
    key(option, "Enter");
  });
  await settle();
}
const allNames = [L.notSet, ...m.FILL_NAMES.map((name) => m.FILL_LABEL[name])];

test("on brand the list holds the dialect's fill names and labels only and says how to get others", async () => {
  await dialog(diagram("", ", fill: accent"), async () => {
    assert.match(
      field().textContent,
      /Only the colours of the design system\. To use others, turn on "Allow colours outside the design system" in Properties › Design\./,
    );
    assert.ok(!hex(), "no colour field");
    const options = await list();
    assert.deepEqual(
      options.map((option) => option.textContent),
      allNames,
    );
  });
});

for (const [name, brand] of [
  ["a wrong brand line", "brand: Off\n"],
  ["brand: on", "brand: on\n"],
])
  test(`${name} allows no custom colour`, async () => {
    await dialog(diagram(brand, ""), async () => {
      const options = await list();
      assert.deepEqual(
        options.map((option) => option.textContent),
        allNames,
      );
    });
  });

test("a custom colour left on brand is shown with its error and does not block other changes", async () => {
  const source = diagram("", ', fill: "#1f5f32"');
  await dialog(source, async () => {
    assert.match(trigger().textContent, /#1f5f32/);
    assert.equal(
      field().querySelector('[role="alert"]').textContent,
      L.fillOnBrand,
    );
    await choose("Accent");
    assert.ok(!field().querySelector('[role="alert"]'), "no error");
    assert.equal(save().disabled, false);
    await act(async () => save().click());
    await settle();
    assert.equal(text(), diagram("", ", fill: accent"));
  });
  load(source);
  const opened = session();
  m.saveEditSession(opened, { ...opened.values, label: "Web portal" });
  assert.equal(text(), source.replace("Portal,", "Web portal,"));
});

test("off brand: Custom colour by keyboard, a wrong entry blocks Save, a right one is written", async () => {
  await dialog(diagram(OFF, ""), async () => {
    await choose(L.fillCustom);
    assert.equal(hex().value, "");
    assert.ok(!field().querySelector('[role="alert"]'), "no error");
    await act(async () => type(hex(), "greenish"));
    await settle();
    const alert = field().querySelector('[role="alert"]');
    assert.equal(alert.textContent, L.fillUnreadable);
    assert.ok(
      document
        .getElementById(hex().getAttribute("aria-describedby"))
        .contains(alert),
      "the error is tied to the field",
    );
    assert.equal(hex().getAttribute("aria-invalid"), "true");
    assert.equal(save().disabled, true);
    await act(async () => type(hex(), "#1f5f32"));
    await settle();
    assert.ok(!field().querySelector('[role="alert"]'), "no error");
    assert.match(field().textContent, /Stays the same in dark mode\./);
    await act(async () => save().click());
    await settle();
    assert.equal(text(), diagram(OFF, ', fill: "#1f5f32"'));
  });
});

test("a custom field emptied cannot be saved as Not set by accident", async () => {
  await dialog(diagram(OFF, ', fill: "#1f5f32"'), async () => {
    await act(async () => type(hex(), ""));
    await settle();
    assert.equal(save().disabled, true);
  });
});

test("an unreadable value stays in the field with its error; another field still saves", async () => {
  const source = diagram(OFF, ", fill: greenish");
  await dialog(source, async () => {
    assert.equal(hex().value, "greenish");
    assert.equal(
      field().querySelector('[role="alert"]').textContent,
      L.fillUnreadable,
    );
    assert.equal(save().disabled, true, "nothing is changed yet");
  });
  load(source);
  const opened = session();
  m.saveEditSession(opened, { ...opened.values, label: "Web portal" });
  assert.equal(text(), source.replace("Portal,", "Web portal,"));
});

test("a custom colour comes back when Custom colour is chosen again", async () => {
  await dialog(diagram(OFF, ', fill: "#1F5F32"'), async () => {
    await choose("Accent");
    assert.ok(!hex());
    await choose(L.notSet);
    await choose(L.fillCustom);
    assert.equal(hex().value, "#1F5F32");
  });
});

test("a colour written without quotes says that it needs them", async () => {
  await dialog(diagram(OFF, ", fill: "), async () => {
    assert.equal(
      field().querySelector('[role="alert"]').textContent,
      L.fillNotWritten,
    );
  });
});

test("a region with a title cell has a second list of the same kind", async () => {
  await dialog(
    diagram(OFF, ""),
    async () => {
      assert.ok(field("fill"));
      await choose(L.fillCustom, "titleFill");
      assert.ok(hex("titleFill"));
    },
    { id: "platform" },
  );
});

test("no colour list on a phone", async () => {
  const wide = window.matchMedia;
  window.matchMedia = (query) => ({ ...wide(query), matches: true });
  try {
    load(diagram(OFF, ""));
    const host = document.createElement("div");
    document.body.append(host);
    const view = m.createRoot(host);
    await act(async () =>
      view.render(
        h(
          m.ThemeProvider,
          { themes: appThemes, defaultTheme: LIGHT_THEME, storageKey: "t" },
          h(m.TooltipProvider, null, h(m.ElementEditHost)),
        ),
      ),
    );
    await act(async () => m.openElementEdit({ kind: "element", id: "portal" }));
    await settle();
    for (const tab of document.querySelectorAll('[role="tab"]')) {
      await act(async () => tab.focus());
      assert.ok(!field(), "no colour list");
    }
    assert.ok(q("element-edit"), "the dialog is open");
    await act(async () => view.unmount());
    host.remove();
  } finally {
    window.matchMedia = wide;
  }
});

test("the swatches are the diagram theme's colours, not the app's", async () => {
  const theme = {
    theme: "swatch-test",
    version: "1.0.0",
    brand: { accent: { light: "#ab12cd", dark: "#ab12cd" } },
  };
  await dialog(
    diagram(OFF, ""),
    async () => {
      const option = (await list()).find(
        (entry) => entry.textContent === m.FILL_LABEL.accent,
      );
      assert.match(
        option.querySelector("[data-colour-swatch]").getAttribute("style"),
        /rgb\(171, 18, 205\)|#ab12cd/i,
      );
    },
    { theme },
  );
});
