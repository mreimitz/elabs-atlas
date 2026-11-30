import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeAudit, THIRD_PARTY } from "../audit-ui.mjs";

const cwd = "/repo";
const rawHex = (file) => ({ file, rule: "raw-hex", advisory: false, line: 1 });

test("only third-party vendored code is left out of the UI audit, and each exclusion says why", () => {
  for (const entry of THIRD_PARTY) {
    assert.ok(entry.dir.endsWith("/"), `${entry.dir} is a folder`);
    assert.match(entry.dir, /(^|\/)vendor\/$/);
    assert.ok(entry.reason.length > 20, `${entry.dir} states its reason`);
  }
  const verdict = judgeAudit(
    { findings: [rawHex("/repo/src/illustration/live/vendor/engine.css")] },
    { cwd },
  );
  assert.equal(verdict.failed, false);
  assert.equal(verdict.excluded.length, 1);
});

test("Atlas's own code keeps every blocking rule, next to and outside the vendored folder", () => {
  for (const file of [
    "src/illustration/live/runtime.css",
    "src/illustration/live/vendor-notes.css",
    "src/illustration/live/vendors/engine.css",
    "src/illustration/vendor/engine.css",
    "src/illustration/live/runtime/vendor/engine.css",
    "/repo/src/other/vendor/engine.css",
    "/repo/src/chrome/title-block.tsx",
  ]) {
    const verdict = judgeAudit({ findings: [rawHex(file)] }, { cwd });
    assert.equal(verdict.failed, true, file);
    assert.equal(verdict.blocking.length, 1, file);
  }
  const slop = judgeAudit(
    {
      findings: [
        { file: "src/a.tsx", category: "content-slop", advisory: false },
      ],
    },
    { cwd },
  );
  assert.equal(slop.failed, true);
  const advisoryOnly = judgeAudit(
    { findings: [{ file: "src/a.tsx", advisory: true, rule: "layout-anim" }] },
    { cwd },
  );
  assert.equal(advisoryOnly.failed, false);
});
