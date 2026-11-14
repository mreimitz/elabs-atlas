import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The diagram store's hook has no server snapshot, so a Node render cannot read it. Wrap the
// server dispatcher so external-store hooks read the current snapshot; nothing else is mocked.
const internals = createRequire(import.meta.url)(
  "react",
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
let dispatcher = null;
Object.defineProperty(internals, "H", {
  configurable: true,
  get: () =>
    dispatcher && {
      ...dispatcher,
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    },
  set: (value) => {
    dispatcher = value;
  },
});

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: { CardBody },
} = await runnerImport(`${root}src/interaction/details-card.tsx`, {
  root,
  configFile: false,
  logLevel: "error",
});

const details = {
  kind: "composite",
  name: "Billing",
  eyebrow: "Diagram",
  componentPath: "billing.diagram.yaml",
  docsUnverified: false,
  badges: [],
};
const render = (extra) =>
  renderToStaticMarkup(
    createElement(CardBody, { details, titleId: "t", ...extra }),
  );

test("DG-114: hover cards show the 352 px preview, the read-only details keep the default", () => {
  const large = render({ largePreview: true });
  assert.match(large, /data-slot="component-preview"[^>]*h-\[22rem\]/);
  const plain = render({});
  assert.match(plain, /data-slot="component-preview"/);
  assert.doesNotMatch(plain, /h-\[22rem\]/);
  assert.match(plain, /h-44/);
});
