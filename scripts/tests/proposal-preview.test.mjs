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
for (const name of [
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "Element",
  "Node",
  "MutationObserver",
  "DOMRect",
  "NodeFilter",
  "CustomEvent",
])
  globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const {
  ProposalComparePreview,
  configureManaged,
  act,
  createElement: h,
  createRoot,
} = (
  await runnerImport(`${root}scripts/tests/helpers/proposal-preview-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "capture-shared-diff-inputs",
        enforce: "pre",
        transform(code, id) {
          if (id.endsWith("/src/managed/proposal-compare-preview.tsx"))
            return code.replace('"./yaml-diff"', '"virtual:preview-diff"');
        },
        resolveId(id) {
          return id === "virtual:preview-diff" ? "\0preview-diff" : null;
        },
        load(id) {
          if (id === "\0preview-diff")
            return `import { createElement } from 'react'; export const YamlDiff = ({before, after, label}) => createElement('pre', {'data-original': before, 'data-proposed': after, 'aria-label': label}, before + '\\n' + after);`;
        },
      },
    ],
  })
).module;
const head = {
  id: "saved-head",
  createdAt: "2026-11-13T12:00:00Z",
  summary: "Update solution",
  yaml: "# Proposed exact text\n",
};
const baseline = {
  publication: {
    id: "exact-publication",
    title: "Trusted solution",
    number: 7,
  },
  snapshot: { root: { yaml: "# Original exact text\n" } },
};
const settle = async () =>
  act(async () => {
    for (let i = 0; i < 3; i++)
      await new Promise((resolve) => setTimeout(resolve, 0));
  });
const mount = async (client) => {
  configureManaged({ client });
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(
      h(ProposalComparePreview, {
        open: true,
        onOpenChange: () => {},
        publicationId: "exact-publication",
        head,
        markdown: true,
        location: "Public / Solutions",
      }),
    ),
  );
  await settle();
  return {
    close: async () => {
      await act(async () => view.unmount());
      host.remove();
    },
  };
};
test("pre-submit comparison reads the exact publication and sends the saved proposal text to the shared diff", async () => {
  const reads = [];
  const mounted = await mount({
    getPublicationSnapshot: async (id) => {
      reads.push(id);
      return baseline;
    },
  });
  try {
    assert.deepEqual(reads, ["exact-publication"]);
    const diff = document.querySelector(
      '[aria-label="Original publication and proposed saved version"]',
    );
    assert.ok(diff);
    assert.equal(diff.dataset.original, baseline.snapshot.root.yaml);
    assert.equal(diff.dataset.proposed, head.yaml);
    assert.match(
      document.body.textContent,
      /Trusted solution.*Published version 7/,
    );
    assert.match(document.body.textContent, /Public \/ Solutions/);
  } finally {
    await mounted.close();
  }
});
test("an inaccessible comparison baseline shows no substituted text and offers a working retry", async () => {
  let reads = 0;
  const mounted = await mount({
    getPublicationSnapshot: async () => {
      if (++reads === 1) throw new Error("Temporary outage");
      return baseline;
    },
  });
  try {
    assert.match(
      document.body.textContent,
      /original version could not be loaded/,
    );
    assert.equal(document.querySelector("[data-original]"), null);
    const retry = [...document.querySelectorAll("button")].find(
      (node) => node.textContent === "Retry comparison",
    );
    assert.ok(retry);
    await act(async () => retry.click());
    await settle();
    assert.equal(reads, 2);
    assert.equal(
      document.querySelector("[data-original]").dataset.original,
      baseline.snapshot.root.yaml,
    );
  } finally {
    await mounted.close();
  }
});
// DG-557: a converted original's placeholder references are not the proposer's changes.
test("a converted original says so above the comparison, and only then", async () => {
  const note = () => document.querySelector('[role="note"]');
  const plain = await mount({
    getPublicationSnapshot: async () => baseline,
  });
  try {
    assert.ok(document.querySelector("[data-original]"));
    assert.equal(note(), null);
  } finally {
    await plain.close();
  }
  const converted = await mount({
    getPublicationSnapshot: async () => ({
      ...baseline,
      snapshot: {
        root: {
          ...baseline.snapshot.root,
          convertedCharts: [{ reference: "ws/any", yaml: "chart: 1" }],
        },
      },
    }),
  });
  try {
    assert.match(note().textContent, /shown converted. This is not the stored/);
    assert.ok(
      note().compareDocumentPosition(
        document.querySelector("[data-original]"),
      ) & window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
  } finally {
    await converted.close();
  }
});
