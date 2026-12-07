// DG-534 (owner, 2026-12-06): the read-only whiteboard draws the diagrams' steady dot paper, not
// a CSS dot background whose spacing scaled with the zoom. At every zoom the dot stays 1.25 px
// across, the paper carries the ground's markers, a halo mask hugs the objects (the empty area
// on an empty board), and the loading skeleton keeps a calm, dotless background.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// A canvas and an image the halo mask can use: jsdom has neither.
const masks = [];
window.HTMLCanvasElement.prototype.getContext = () => ({
  createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  putImageData() {},
});
window.HTMLCanvasElement.prototype.toDataURL = function () {
  masks.push([this.width, this.height]);
  return `data:image/png;base64,mask${masks.length}`;
};
globalThis.Image = class {
  decode() {
    return Promise.resolve();
  }
};

const { WhiteboardView } = (
  await runnerImport(`${root}src/whiteboard/whiteboard-view.tsx`, {
    server: { fs: { strict: false } },
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const emptyBoard = "title: Nothing\nwhiteboard: 1\nobjects: []\n";
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function mount(state) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(h(WhiteboardView, { state })));
  return {
    host,
    unmount: async () => {
      await act(async () => view.unmount());
      host.remove();
    },
  };
}

const zoomOf = (host) =>
  Number(
    /scale\(([\d.e+-]+)\)/.exec(
      host
        .querySelector("[data-slot=whiteboard-camera]")
        .getAttribute("transform"),
    )[1],
  );

test("the board's dots keep one size at every zoom and the paper hugs the objects", async () => {
  const { host, unmount } = await mount({ status: "ready", text: small });
  try {
    assert.ok(
      host.querySelector("[style*=radial-gradient]") === null,
      "the old CSS dots are gone",
    );
    const svg = host.querySelector("svg.react-flow__background.dot-ground");
    assert.ok(svg, "the ground's paper renders");
    assert.equal(svg.dataset.gap, "16");
    assert.equal(svg.dataset.size, "1.25");
    await act(async () => later(250));
    assert.match(svg.style.maskImage, /^url\(data:image\/png/);
    assert.equal(svg.style.visibility, "visible");
    assert.ok(masks.length > 0, "a halo mask was painted");

    const group = host.querySelector("[data-slot=whiteboard-view]");
    // jsdom cannot compute stacking: the paper sits at z-index -1, so the host must be its own
    // stacking context or the host's background paints over the dots.
    assert.ok(group.classList.contains("isolate"), "the host isolates");
    assert.ok(
      host.querySelector("[data-slot=whiteboard-empty]") === null,
      "a drawn board has no empty hint",
    );
    const seen = [];
    const press = async (key, times) => {
      for (let i = 0; i < times; i++) {
        await act(async () =>
          group.dispatchEvent(
            new window.KeyboardEvent("keydown", {
              key,
              bubbles: true,
              cancelable: true,
            }),
          ),
        );
        seen.push(zoomOf(host));
        const circles = [...svg.querySelectorAll("circle")];
        assert.ok(circles.length > 0);
        for (const circle of circles)
          assert.equal(circle.getAttribute("r"), "0.625", `at ${seen.at(-1)}`);
      }
    };
    await press("-", 14);
    await press("+", 30);
    assert.ok(Math.min(...seen) <= 0.5, `zoomed out: ${Math.min(...seen)}`);
    assert.ok(Math.max(...seen) >= 4, `zoomed in: ${Math.max(...seen)}`);
    // The paper's tile steps by powers of two, so its dots never grow or shrink with the zoom.
    const pattern = svg.querySelector("[data-dot-level='0']");
    const gap = Number(pattern.getAttribute("width")) / zoomOf(host);
    assert.ok(Number.isInteger(Math.log2(gap / 8)), `power-of-two gap ${gap}`);
  } finally {
    await unmount();
  }
});

test("an empty board keeps its paper around the origin; the skeleton has no dots", async () => {
  const empty = await mount({ status: "ready", text: emptyBoard });
  try {
    const svg = empty.host.querySelector("svg.dot-ground");
    assert.ok(svg);
    await act(async () => later(250));
    assert.match(svg.style.maskImage, /^url\(data:image\/png/);
    // The hint comes after the paper in the document, so the dots never draw over it.
    const hint = empty.host.querySelector("[data-slot=whiteboard-empty]");
    assert.ok(hint, "the empty hint shows");
    assert.ok(
      svg.compareDocumentPosition(hint) &
        window.Node.DOCUMENT_POSITION_FOLLOWING,
      "the hint follows the paper",
    );
  } finally {
    await empty.unmount();
  }
  const loading = await mount({ status: "loading" });
  try {
    assert.ok(
      loading.host.querySelector(".dot-ground") === null,
      "the skeleton has no paper",
    );
    assert.ok(
      loading.host.querySelector("[style*=radial-gradient]") === null,
      "the skeleton has no CSS dots",
    );
  } finally {
    await loading.unmount();
  }
});

test("a board with no size mounts without throwing", async () => {
  // jsdom lays nothing out, so every rect is 0 x 0: the view must not fit into nothing.
  const { host, unmount } = await mount({ status: "ready", text: small });
  try {
    assert.ok(host.querySelector("svg.dot-ground"));
  } finally {
    await unmount();
  }
});
