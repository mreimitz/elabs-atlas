/** DG-114: one card body, sized by its content; the drill hint rides in the card. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../../", import.meta.url));
const body = (
  await runnerImport(`${root}src/interaction/details-card-body.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const details = (extra = {}) => ({
  kind: "service",
  name: "Customer ingestion",
  eyebrow: "Service",
  icon: "lucide/box",
  badges: [],
  docsUnverified: false,
  ...extra,
});

test("a catalog card keeps 320 px; a diagram card is 480 px", () => {
  assert.equal(body.detailsCardClass(details()), body.DETAILS_CARD_CLASS);
  assert.match(body.DETAILS_CARD_CLASS, /\bw-80\b/);
  const wide = body.detailsCardClass(
    details({ componentPath: "refs/gateway.yaml" }),
  );
  assert.equal(wide, body.DETAILS_CARD_WIDE_CLASS);
  assert.match(wide, /\bw-\[30rem\]/);
  assert.equal(
    wide.replace("w-[30rem]", "w-80"),
    body.DETAILS_CARD_CLASS,
    "only the width differs",
  );
});

test("the drill hint renders last, and only when given", () => {
  const hint = "Press Enter or double-click to open it read-only.";
  const html = renderToStaticMarkup(
    createElement(body.DetailsCardBody, {
      details: details(),
      titleId: "t",
      hint,
    }),
  );
  assert.match(
    html,
    /data-slot="details-card-hint"[^>]*>Press Enter or double-click to open it read-only\.</,
  );
  assert.ok(
    html.lastIndexOf("details-card-hint") >
      html.lastIndexOf("details-card-header"),
  );
  const none = renderToStaticMarkup(
    createElement(body.DetailsCardBody, { details: details(), titleId: "t" }),
  );
  assert.doesNotMatch(none, /details-card-hint/);
});
