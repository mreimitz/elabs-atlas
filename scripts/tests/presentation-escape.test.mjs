// DG-218: while presenting, the shell's keymap is not mounted, so the presentation decides what
// one Escape does. A thread opened from a comment chip (the comments reader, an app layer)
// closes first and presenting goes on; the next Escape ends presenting; a key a card or menu
// already used ends nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
// One module graph, so the test registers its layer on the stack the presentation reads.
const { presentingEscape, registerLayer } = (
  await runnerImport("virtual:presentation-escape-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:presentation-escape-test"
            ? "\0presentation-escape-test"
            : null,
        load: (id) =>
          id === "\0presentation-escape-test"
            ? `export { presentingEscape } from "${root}src/interaction/presentation-mode.ts";\n` +
              `export { registerLayer } from "${root}src/shell/layer-stack.ts";`
            : null,
      },
    ],
  })
).module;

function escape(extra = {}) {
  const event = {
    key: "Escape",
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {},
    ...extra,
  };
  return event;
}

test("Escape closes an open reader first and keeps presenting", () => {
  let closed = 0;
  const remove = registerLayer({
    id: "comments-reader",
    close: () => {
      closed += 1;
      remove();
    },
  });
  assert.equal(presentingEscape(escape()), "layer");
  assert.equal(closed, 1, "the reader closed");
  assert.equal(presentingEscape(escape()), "exit", "the next Escape leaves");
  assert.equal(closed, 1);
});

test("an Escape a card or menu used ends nothing", () => {
  assert.equal(presentingEscape(escape({ defaultPrevented: true })), "used");
});

test("other keys are not the presentation's", () => {
  assert.equal(presentingEscape(escape({ key: "Enter" })), null);
});
