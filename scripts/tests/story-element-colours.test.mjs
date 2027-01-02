/**
 * DG-610: the Slide tab's Colours of a box or element, mounted through `SlideTabSections` in a DOM;
 * no browser, no server.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-element-colours.test.mjs
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import {
  ATTRIBUTE_BEHIND_A_WORD,
  storyText,
} from "./helpers/story-colour-cases.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { SlideTabSections } = await load(
  "src/story-editor/slide-tab-sections.tsx",
);
const { storyColours } = await load("src/managed/story-colours.ts");
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const BOX = ":::box{#b-1 x=5 y=5 w=20 h=20}\nBody # kept\n:::";
const story = ({ brand = "brand: off\n", box = BOX } = {}) =>
  `---\ntitle: Colours\n${brand}---\n\n--- {#s-a layout=freeform}\n${box}\n\n:::callout{#p-1 tone=info}\nNote\n:::\n`;
const boxWith = (attributes) => BOX.replace("h=20}", `h=20 ${attributes}}`);

async function mount(source, { nodeId = "b-1", editable = true } = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const state = { source, writes: [], nodeId };
  const draw = () =>
    act(async () =>
      reactRoot.render(
        h(
          TooltipProvider,
          null,
          h(SlideTabSections, {
            source: state.source,
            slideId: "s-a",
            manifest: {},
            selection: {
              slideId: "s-a",
              kind: state.nodeId.startsWith("b-") ? "box" : "block",
              nodeId: state.nodeId,
            },
            editable,
            diagnostics: [],
            onSelectionChange() {},
            onSourceEdit(next) {
              state.writes.push(next);
              state.source = next;
              draw();
            },
          }),
        ),
      ),
    );
  await draw();
  const section = () =>
    host.querySelector('[data-slot="story-slide-tab-colours"]');
  const field = (key) =>
    host.querySelector(`[data-slot="story-element-${key}"]`);
  const hex = (key) => field(key)?.querySelector("input");
  const list = (key) => field(key).querySelector('[role="combobox"]');
  const press = (target, key) =>
    act(async () => {
      target.dispatchEvent(
        new window.KeyboardEvent("keydown", { key, bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  return {
    host,
    state,
    section,
    field,
    hex,
    list,
    /** Opens the list of `key` and takes the entry named `name`. */
    async choose(key, name) {
      await press(list(key), "Enter");
      const option = [...document.querySelectorAll('[role="option"]')].find(
        (o) => o.textContent === name,
      );
      assert.ok(option, `the entry ${name}`);
      option.focus();
      await press(option, "Enter");
    },
    async type(key, value) {
      const input = hex(key);
      const set = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      await act(async () => {
        input.focus();
        set.call(input, value);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    },
    press,
    async select(id) {
      state.nodeId = id;
      await draw();
    },
    async write(next) {
      state.source = next;
      await draw();
    },
    async close() {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

test("the section shows only off brand, to a person who may edit, and follows the text", async () => {
  const ui = await mount(story({ brand: "" }));
  try {
    assert.ok(!ui.section());
    assert.doesNotMatch(ui.host.textContent, /Colours|Text colour/);
    await ui.write(story());
    assert.ok(ui.section(), "off brand");
    assert.equal(ui.section().querySelector("h4").textContent, "Colours");
    for (const [key, label] of [
      ["color", "Text colour"],
      ["background-color", "Background"],
    ]) {
      const trigger = ui.list(key);
      assert.equal(
        ui.field(key).querySelector(`label[for="${trigger.id}"]`).textContent,
        label,
      );
      assert.equal(trigger.textContent, "From the design");
      assert.ok(!ui.hex(key));
    }
    await ui.write(story({ brand: "brand: on\n" }));
    assert.ok(!ui.section());
  } finally {
    await ui.close();
  }
  const reader = await mount(story(), { editable: false });
  try {
    assert.ok(!reader.section());
  } finally {
    await reader.close();
  }
});

test("a phone gets no section", async () => {
  const width = window.innerWidth;
  const media = window.matchMedia;
  window.innerWidth = 390;
  window.matchMedia = globalThis.matchMedia = (query) => ({
    ...media(query),
    matches: /max-width/.test(query),
  });
  const ui = await mount(story());
  try {
    assert.ok(!ui.section());
  } finally {
    await ui.close();
    window.innerWidth = width;
    window.matchMedia = globalThis.matchMedia = media;
  }
});

test("a typed colour is one write of one quoted attribute, and From the design removes it", async () => {
  for (const source of [story(), story().replaceAll("\n", "\r\n")]) {
    const ui = await mount(source);
    try {
      await ui.choose("color", "Custom colour");
      assert.deepEqual(ui.state.writes, [], "nothing typed yet");
      assert.equal(
        ui.hex("color").getAttribute("aria-label"),
        "Text colour, colour value",
      );
      // The states a hand passes through on the way to #1f5f32.
      for (const typed of ["#", "#1", "#1f5", "#1f5f", "#1f5f3"])
        await ui.type("color", typed);
      assert.deepEqual(ui.state.writes, [], "no write before it is typed out");
      await ui.type("color", "#1f5f32");
      assert.deepEqual(ui.state.writes, [
        source.replace("h=20}", 'h=20 color="#1f5f32"}'),
      ]);
      await ui.choose("color", "From the design");
      assert.equal(ui.state.writes.length, 2);
      assert.equal(ui.state.source, source);
    } finally {
      await ui.close();
    }
  }
});

test("a value that is no colour yet stays in the field and shows why", async () => {
  const ui = await mount(story());
  try {
    await ui.choose("background-color", "Custom colour");
    await ui.type("background-color", "#f5f0d");
    assert.equal(ui.hex("background-color").value, "#f5f0d");
    assert.match(
      ui.field("background-color").querySelector('[role="alert"]').textContent,
      /^This is not a colour Atlas reads\./,
    );
    assert.equal(
      ui.hex("background-color").getAttribute("aria-invalid"),
      "true",
    );
    await ui.press(ui.hex("background-color"), "Enter");
    assert.deepEqual(ui.state.writes, []);
  } finally {
    await ui.close();
  }
});

test("a short hex is written on Enter", async () => {
  const ui = await mount(story());
  try {
    await ui.choose("color", "Custom colour");
    await ui.type("color", "#1f5");
    assert.deepEqual(ui.state.writes, []);
    await ui.press(ui.hex("color"), "Enter");
    assert.equal(ui.state.writes.length, 1);
    assert.match(ui.state.source, /h=20 color="#1f5"\}/);
  } finally {
    await ui.close();
  }
});

test("a written value is replaced in place, among attributes in any order", async () => {
  const source = story({
    box: ':::box{background-color="#f5f0dc" #b-1 x=5 color=#b4232a y=5 w=20 h=20}\nBody\n:::',
  });
  const ui = await mount(source);
  try {
    assert.equal(ui.hex("color").value, "#b4232a");
    assert.equal(ui.hex("background-color").value, "#f5f0dc");
    await ui.type("color", "#1f5f32");
    assert.deepEqual(ui.state.writes, [
      source.replace("color=#b4232a", 'color="#1f5f32"'),
    ]);
  } finally {
    await ui.close();
  }
});

test("an element of the design takes both, and another selection starts afresh", async () => {
  const source = story();
  const ui = await mount(source, { nodeId: "p-1" });
  try {
    await ui.choose("background-color", "Custom colour");
    await ui.type("background-color", "#f5f0dc");
    assert.deepEqual(ui.state.writes, [
      source.replace("tone=info}", 'tone=info background-color="#f5f0dc"}'),
    ]);
    await ui.choose("color", "Custom colour");
    await ui.type("color", "#12");
    await ui.select("b-1");
    assert.ok(!ui.hex("color"));
    assert.ok(!ui.hex("background-color"));
    await ui.select("p-1");
    assert.ok(!ui.hex("color"), "the half-typed value is gone");
    assert.equal(ui.hex("background-color").value, "#f5f0dc");
  } finally {
    await ui.close();
  }
});

test("a malformed value in the source is shown with its problem", async () => {
  const ui = await mount(story({ box: boxWith('color="red"') }));
  try {
    assert.equal(ui.hex("color").value, "red");
    assert.match(
      ui.field("color").querySelector('[role="alert"]').textContent,
      /^This is not a colour Atlas reads\./,
    );
    assert.deepEqual(ui.state.writes, []);
  } finally {
    await ui.close();
  }
});

test("the list of colours left holds both attributes of a box", () => {
  assert.deepEqual(
    storyColours(
      story({ box: boxWith('color="#1f5f32" background-color="#f5f0dc"') }),
    ),
    ["#1f5f32", "#f5f0dc"],
  );
});

for (const body of ATTRIBUTE_BEHIND_A_WORD)
  test(`the list of colours left holds an attribute behind a word that only looks like one: ${JSON.stringify(body)}`, () => {
    assert.deepEqual(storyColours(storyText(body, "brand: off")), ["#1f5f32"]);
  });

test("the list of colours left holds both attributes of an element", () => {
  assert.deepEqual(
    storyColours(
      story().replace(
        "tone=info}",
        'tone=info color="#1f5f32" background-color="#f5f0dc"}',
      ),
    ),
    ["#1f5f32", "#f5f0dc"],
  );
});
