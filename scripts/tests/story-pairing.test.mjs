// DG-366 (RS-32 element identity contract §5): the four pairing rules, run on the 11 cases of
// `tests/fixtures/stories-rework/identity/matching.cases.json`, plus the rendered-scene reader
// (`src/story-player/stage/scene-elements.ts`) on slides the shipped renderer drew, in JSDOM.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { pairDescriptors } from "../../src/spec/story-pairing.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const { cases } = JSON.parse(
  await read("tests/fixtures/stories-rework/identity/matching.cases.json"),
);

test("matching.cases.json holds the contract's 11 cases", () => {
  assert.equal(cases.length, 11);
});

for (const c of cases)
  test(`pairing: ${c.name}`, () => {
    const result = pairDescriptors(c.from, c.to);
    assert.deepEqual(result.pairs, c.pairs);
    assert.deepEqual(result.enter, c.enter);
    assert.deepEqual(result.leave, c.leave);
    if (c.geometry) assert.deepEqual(result.geometry, c.geometry);
  });

test("pairing: a text block with an id or a role does not pair by text", () => {
  const result = pairDescriptors(
    [
      { key: "h", id: "h-one", kind: "heading", text: "Overview" },
      { key: "t", role: "title", kind: "heading", text: "Same" },
    ],
    [
      { key: "i", id: "h-two", kind: "heading", text: "Overview" },
      { key: "p", kind: "heading", text: "Same" },
    ],
  );
  assert.deepEqual(result.pairs, []);
  assert.deepEqual(result.enter, ["i", "p"]);
  assert.deepEqual(result.leave, ["h", "t"]);
});

test("pairing: a primitive's text never pairs by the text rule", () => {
  const result = pairDescriptors(
    [{ key: "a", kind: "card", text: "Sources" }],
    [{ key: "x", kind: "card", text: "Sources" }],
  );
  assert.deepEqual(result.pairs, []);
});

test("pairing: geometry skips every pair below a paired ancestor, however deep", () => {
  const result = pairDescriptors(
    [
      { key: "a", id: "b-one", kind: "box" },
      { key: "b", id: "p-row", kind: "card-row", inside: "a" },
      { key: "c", id: "p-card", kind: "card", inside: "b" },
    ],
    [
      { key: "x", id: "b-one", kind: "box" },
      { key: "y", id: "p-new", kind: "card-row", inside: "x" },
      { key: "z", id: "p-card", kind: "card", inside: "y" },
    ],
  );
  assert.deepEqual(result.pairs, [
    ["a", "x", "id"],
    ["c", "z", "id"],
  ]);
  assert.deepEqual(result.geometry, ["x"]);
  assert.deepEqual(result.enter, ["y"]);
  assert.deepEqual(result.leave, ["b"]);
});

// ---- The rendered-scene reader ---------------------------------------------------------------

const server = await ssrTestServer(root);
after(() => server.close());
const { describeScene, pairScenes } = await server.ssrLoadModule(
  `${root}src/story-player/stage/scene-elements.ts`,
);
const { manifest } = parseTemplate(
  await read("pack/neutral/workspace/templates/corporate.story-template.yaml"),
);
const contract = contractFromManifest(manifest);
const story = await read(
  "tests/fixtures/stories-rework/identity/ids-primitives.after.md",
);

/** Each slide of `text` rendered into the open shadow root of its own host, in one JSDOM. */
function mount(text) {
  const { tree } = compilePresentation(text, contract, null, {
    purpose: "save",
  });
  const dom = new JSDOM("<!doctype html><body></body>");
  const hosts = new Map();
  for (const slide of tree.slides) {
    const host = dom.window.document.createElement("section");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<div class="sv-canvas">${renderSlide(slide, manifest)}</div>`;
    dom.window.document.body.append(host);
    hosts.set(slide.id, host);
  }
  return hosts;
}

const label = (el) =>
  el.getAttribute("data-id") ??
  el.getAttribute("data-region") ??
  `${el.getAttribute("data-block")}:${el.textContent}`;

test("describeScene reads a slide inside its shadow root, nesting by describable ancestor", () => {
  const hosts = mount(story);
  const { descriptors } = describeScene(hosts.get("s-value"));
  assert.deepEqual(descriptors, [
    { key: "0", kind: "heading", role: "title", text: "Business value" },
    { key: "1", kind: "card-row", id: "p-aac" },
    { key: "2", kind: "card", id: "p-aad", inside: "1" },
    { key: "3", kind: "card", id: "p-aae", inside: "1" },
  ]);
  // A container holding the host reads the same scene.
  const wrapper = hosts.get("s-value").ownerDocument.createElement("div");
  wrapper.append(hosts.get("s-value"));
  assert.deepEqual(describeScene(wrapper).descriptors, descriptors);
});

test("describeScene reads only the scene shown: never a stage's leave layer, never a slide's outgoing layer", () => {
  const hosts = mount(story);
  const doc = hosts.get("s-value").ownerDocument;
  const alone = describeScene(hosts.get("s-value")).descriptors;
  // The player's stage: the same slide leaving and entering, so every id is drawn twice.
  const stage = doc.createElement("main");
  const layer = (name, slideId) => {
    const el = doc.createElement("section");
    el.setAttribute("data-stage-layer", name);
    const host = doc.createElement("div");
    host.attachShadow({ mode: "open" }).innerHTML =
      hosts.get(slideId).shadowRoot.innerHTML;
    el.append(host);
    stage.append(el);
    return el;
  };
  layer("leave", "s-value");
  const entering = layer("enter", "s-value");
  assert.deepEqual(describeScene(stage).descriptors, alone);
  assert.deepEqual(describeScene(entering).descriptors, alone);
  // A layer the caller names is read even while it leaves (the stage pairs it with the next).
  assert.deepEqual(
    describeScene(stage.querySelector('[data-stage-layer="leave"]'))
      .descriptors,
    alone,
  );
  // Inside one slide view: the outgoing slide still fading out is not an element.
  const view = doc.createElement("section");
  const shadow = view.attachShadow({ mode: "open" });
  const markup = hosts.get("s-value").shadowRoot.innerHTML;
  shadow.innerHTML = `<div class="sv-layer" data-phase="leave">${markup}</div><div class="sv-layer" data-phase="enter">${markup}</div>`;
  const ids = describeScene(view).descriptors.flatMap((d) =>
    d.id ? [d.id] : [],
  );
  assert.deepEqual(ids, ["p-aac", "p-aad", "p-aae"]);
  assert.equal(describeScene(view).descriptors.length, alone.length);
});

test("pairScenes pairs a slide with its copy by id, title by role, text by text", () => {
  const copy = story
    .replace(
      "# Security detail\n\nAccess follows the person, and every read is recorded.",
      "# Security in depth\n\nAccess follows the   person, and every read is recorded.\n\nNew line.",
    )
    .replace(
      "--- {#s-next layout=end}",
      '--- {#s-copy layout=title-content}\n# Business value\n\n:::card-row{#p-aac}\n:::card{#p-aad title="Fewer reports" tone=neutral}\nMoved\n:::\n:::\n\n--- {#s-next layout=end}',
    );
  const hosts = mount(copy);
  const value = mount(story).get("s-value");
  const toCopy = pairScenes(value, hosts.get("s-copy"));
  assert.deepEqual(
    toCopy.pairs.map(([a, b, rule]) => [label(a), label(b), rule]),
    [
      ["p-aac", "p-aac", "id"],
      ["p-aad", "p-aad", "id"],
      ["title", "title", "role"],
    ],
  );
  assert.deepEqual(toCopy.geometry.map(label), ["p-aac", "title"]);
  assert.deepEqual(toCopy.leave.map(label), ["p-aae"]);
  assert.deepEqual(toCopy.enter, []);

  const security = pairScenes(
    mount(story).get("s-security"),
    hosts.get("s-security"),
  );
  assert.deepEqual(
    security.pairs.map(([a, b, rule]) => [label(a), label(b), rule]),
    [
      ["title", "title", "role"],
      [
        "paragraph:Access follows the person, and every read is recorded.",
        "paragraph:Access follows the   person, and every read is recorded.",
        "text",
      ],
    ],
  );
  assert.deepEqual(security.enter.map(label), ["paragraph:New line."]);
  assert.deepEqual(security.leave, []);
});

test("pairScenes pairs embeds without a shared id by kind and reference", () => {
  const withEmbeds = story.replace(
    "Access follows the person, and every read is recorded.",
    "::diagram{#e-one ref=ws/fixture-til-layers}",
  );
  const one = mount(withEmbeds).get("s-security");
  const two = mount(withEmbeds.replace("#e-one", "#e-two")).get("s-security");
  const result = pairScenes(one, two);
  assert.deepEqual(
    result.pairs.map(([a, b, rule]) => [label(a), label(b), rule]),
    [
      ["title", "title", "role"],
      ["e-one", "e-two", "ref"],
    ],
  );
});
