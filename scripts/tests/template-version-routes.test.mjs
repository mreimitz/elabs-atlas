import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { managedRoute } from "../../server/managed/routes/index.mjs";

/**
 * DG-228 D3: the template version operations of the contract are mounted, and a route takes a
 * request body exactly when its operation declares one. The server refuses any body to a route
 * without a body limit (400 `body-not-supported`), so a write whose operation takes a body but
 * whose route declares no limit can never succeed.
 */
const contract = JSON.parse(
  await readFile(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const sample = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) =>
      ["get", "post", "put", "patch", "delete"].includes(method),
    )
    .map(([method, op]) => ({ path, method, op })),
);
const TEMPLATE_VERSION_OPERATIONS = [
  "getTemplatePublicationContract",
  "getProposalStoryContract",
  "getTemplateProposalReview",
  "setTemplateReviewStories",
  "getStoryTemplatePanel",
  "getTemplateMigrationDetail",
  "getDesignDraftPackage",
  "getDesignDraftPreview",
  "setDesignSamples",
  // DG-608: what publishing a design draft moves.
  "getDesignDraftImpact",
];

test("template version operations: mounted, with a body limit exactly where the contract takes a body", () => {
  for (const id of TEMPLATE_VERSION_OPERATIONS) {
    const found = operations.find(({ op }) => op.operationId === id);
    assert.ok(found, id);
    const route = managedRoute(
      found.path.replace(/\{[^}]+\}/g, sample),
      found.method.toUpperCase(),
    );
    assert.ok(route, id);
    assert.equal(
      route.maxBodyBytes !== undefined,
      Boolean(found.op.requestBody),
      id,
    );
  }
});

test("setTemplateReviewStories: the limit holds five fully escaped story ids", () => {
  const body = JSON.stringify({
    documentIds: Array.from({ length: 5 }, () =>
      [...sample]
        .map((ch) => `\\u${ch.codePointAt(0).toString(16).padStart(4, "0")}`)
        .join(""),
    ),
  });
  const route = managedRoute(
    `/api/v1/proposals/${sample}/template-review-stories`,
    "POST",
  );
  assert.ok(route);
  // Pinned: 4 KiB, the documented limit (a change is a contract change, not a tuning).
  assert.equal(route.maxBodyBytes, 4096);
  assert.ok(
    route.maxBodyBytes >= Buffer.byteLength(body),
    `${route.maxBodyBytes} < ${Buffer.byteLength(body)}`,
  );
});
