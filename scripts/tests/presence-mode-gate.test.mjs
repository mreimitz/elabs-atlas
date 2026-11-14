import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = { getItem: () => null, setItem() {} };
const ID = "11111111-1111-4111-8111-111111111111";
const PATH = `atlas:managed:${ID}`;
globalThis.window = {
  location: { hash: `#m/doc/${ID}`, replace() {} },
  addEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const options = { root, configFile: false, logLevel: "error" };
const {
  module: { diagramStore, modeActions, modeStore, setLockGate },
} = await runnerImport(
  `${root}/scripts/tests/fixtures/presence-mode-gate-entry.ts`,
  options,
);

test("Edit does not enter edit mode while the lock gate says another person holds it", () => {
  diagramStore.set({ path: PATH });
  const asked = [];
  setLockGate({ blocksEdit: (id) => (asked.push(id), true) });
  modeActions.setMode("edit");
  assert.deepEqual(asked, [ID]);
  assert.notEqual(modeStore.get().modes[PATH], "edit");
  setLockGate({ blocksEdit: () => false });
  modeActions.setMode("edit");
  assert.equal(modeStore.get().modes[PATH], "edit");
  setLockGate(null);
});
