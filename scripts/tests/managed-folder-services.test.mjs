import test from "node:test";
import assert from "node:assert/strict";
import { authorizeFolderManager } from "../../server/managed/policy.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
test("inspection manager authority uses current folder path without proposed owners or assignee login evidence", () => {
  const f = fixture();
  assert.equal(
    authorizeFolderManager({
      actor: f.actors.dana,
      folderId: "team",
      facts: f.facts,
      now: NOW,
    }).allowed,
    true,
  );
  for (const actor of [
    f.actors.alice,
    { ...f.actors.erin, deploymentRole: "platform-administrator" },
  ])
    assert.equal(
      authorizeFolderManager({
        actor,
        folderId: "team",
        facts: f.facts,
        now: NOW,
      }).allowed,
      false,
    );
  const stripped = { ...f.actors.dana };
  delete stripped.sessionVersion;
  assert.equal(
    authorizeFolderManager({
      actor: stripped,
      folderId: "team",
      facts: f.facts,
      now: NOW,
    }).allowed,
    false,
  );
});
