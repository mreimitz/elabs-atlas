import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const {
  RecoverableCodeEditor,
  act,
  createElement: h,
  createRoot,
} = (
  await runnerImport(
    `${root}scripts/tests/helpers/recoverable-code-editor-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "recovery-engine-fixture",
          enforce: "pre",
          transform(code, id) {
            if (id.endsWith("/src/editor/recoverable-code-editor.tsx"))
              return code.replace(
                '"@elabs-ai/components-editor"',
                '"virtual:recovery-code-editor"',
              );
          },
          resolveId(id) {
            return id === "virtual:recovery-code-editor"
              ? "\0recovery-code-editor"
              : null;
          },
          load(id) {
            if (id === "\0recovery-code-editor")
              return `import { createElement } from 'react'; export const CodeEditor = (props) => createElement('textarea', { 'data-loaded-engine': '', 'aria-label': props.ariaLabel, value: props.value, readOnly: props.readOnly, onChange: e => props.onChange?.(e.target.value) });`;
          },
        },
      ],
    },
  )
).module;

const mount = () => {
  const host = document.createElement("div");
  document.body.append(host);
  return { host, view: createRoot(host) };
};

test("an engine import failure exposes recovery and keeps the exact source in an editable fallback", async () => {
  const { host, view } = mount();
  const text = "# Existing work\n\nDo not lose this text.\n";
  const loadEngine = async () => {
    throw new Error("Missing deployment chunk");
  };
  try {
    await act(async () =>
      view.render(
        h(RecoverableCodeEditor, {
          value: text,
          ariaLabel: "Document Markdown",
          loadEngine,
        }),
      ),
    );
    assert.match(host.textContent, /Source editor could not load/);
    assert.ok(!host.querySelector("[data-loaded-engine]"));
    const fallback = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Use plain text",
    );
    assert.ok(fallback, "a failed editor has a working recovery action");
    await act(async () => fallback.click());
    const textarea = host.querySelector(
      'textarea[aria-label="Document Markdown"]',
    );
    assert.ok(textarea);
    assert.equal(
      textarea.value,
      text,
      "loading failure preserves exact document source",
    );
    assert.equal(textarea.readOnly, false);
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});

test("retry mounts the shared source editor after the engine becomes available", async () => {
  const { host, view } = mount();
  let attempts = 0;
  const loadEngine = async () => {
    if (++attempts === 1) throw new Error("Temporary chunk failure");
  };
  try {
    await act(async () =>
      view.render(
        h(RecoverableCodeEditor, {
          value: "nodes: []\n",
          ariaLabel: "Diagram YAML",
          loadEngine,
        }),
      ),
    );
    const retry = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Retry source editor",
    );
    assert.ok(retry);
    await act(async () => retry.click());
    assert.equal(attempts, 2);
    assert.equal(
      host.querySelector("[data-loaded-engine]")?.value,
      "nodes: []\n",
    );
    assert.ok(!host.textContent.includes("could not load"));
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});

test("plain-text recovery preserves read-only authorization", async () => {
  const { host, view } = mount();
  try {
    await act(async () =>
      view.render(
        h(RecoverableCodeEditor, {
          value: "Restricted source\n",
          readOnly: true,
          ariaLabel: "Read-only source",
          loadEngine: async () => {
            throw new Error("Unavailable");
          },
        }),
      ),
    );
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "Use plain text")
        .click(),
    );
    const textarea = host.querySelector("textarea");
    assert.equal(textarea.value, "Restricted source\n");
    assert.equal(textarea.readOnly, true);
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});
