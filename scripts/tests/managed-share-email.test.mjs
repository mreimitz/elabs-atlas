import test from "node:test";
import assert from "node:assert/strict";
import {
  EMAIL_ATTACHMENTS,
  shareEmail,
} from "../../server/managed/atlas-email.mjs";

// Sharing email (owner decision 2026-10-11, DG-133): a fixed English message
// in the sign-in design naming the sharer, the folder, the recipient's role
// and where they find the folder.

const ORIGIN = "https://atlas.example.test";
const base = {
  sharerName: "Gail <Admin>",
  folderName: "Payments & <Risk>",
  role: "contributor",
  place: "shared",
  origin: ORIGIN,
};

test("the sharing email names the sharer, the folder, the role and the place, escaped", () => {
  const message = shareEmail(base);
  assert.deepEqual(Object.keys(message).sort(), [
    "attachments",
    "html",
    "subject",
  ]);
  assert.equal(
    message.subject,
    "Gail <Admin> shared “Payments & <Risk>” with you",
  );
  assert.deepEqual(message.attachments, EMAIL_ATTACHMENTS);
  assert.ok(!message.html.includes("<Admin>"));
  assert.ok(!message.html.includes("<Risk>"));
  assert.match(message.html, /Payments &amp; &lt;Risk&gt;/);
  assert.match(
    message.html,
    /<strong[^>]*>Gail &lt;Admin&gt;<\/strong> shared this Atlas folder with you/,
  );
  assert.match(message.html, /As a Contributor you can view/);
  assert.match(message.html, /under <strong[^>]*>Shared with me<\/strong>/);
  assert.match(message.html, /href="https:\/\/atlas\.example\.test\/"/);
  assert.match(message.html, />Open Atlas</);
  // Every inline image the message refers to is attached.
  for (const [, id] of message.html.matchAll(/src="cid:([^"]+)"/g))
    assert.ok(
      EMAIL_ATTACHMENTS.some((image) => image.contentId === id),
      id,
    );
});

test("each role has its own sentence and a Public folder is found under Public", () => {
  const expected = {
    reader: "As a Reader you can view its published diagrams.",
    contributor:
      "As a Contributor you can view its published diagrams and also create and edit drafts.",
    "folder-owner":
      "As a Co-owner you can also create and edit drafts, manage sharing and approve publication.",
  };
  for (const [role, sentence] of Object.entries(expected))
    assert.ok(shareEmail({ ...base, role }).html.includes(sentence), role);
  assert.match(
    shareEmail({ ...base, place: "public" }).html,
    /under <strong[^>]*>Public<\/strong>/,
  );
});

test("a subject longer than 255 characters falls back to a fixed one", () => {
  const long = shareEmail({
    ...base,
    sharerName: "S".repeat(256),
    folderName: "F".repeat(256),
  });
  assert.equal(long.subject, "A folder was shared with you in Atlas");
  assert.match(long.html, /F{256}/);
});

test("a folder name longer than 256 characters is shortened, never refused", () => {
  const html = shareEmail({ ...base, folderName: "🗂".repeat(4096) }).html;
  assert.match(html, />(?:🗂){255}…</u);
  assert.ok(!html.includes("🗂".repeat(256)));
});

test("malformed input is refused", () => {
  for (const change of [
    { sharerName: "" },
    { sharerName: "Gail\nBcc: x" },
    { sharerName: "x".repeat(257) },
    { folderName: " " },
    { folderName: "a\u0000b" },
    { folderName: 7 },
    { role: "administrator" },
    { role: "toString" },
    { place: "personal" },
    { place: undefined },
    { origin: `${ORIGIN}/path` },
    { origin: "not a url" },
  ])
    assert.throws(
      () => shareEmail({ ...base, ...change }),
      TypeError,
      JSON.stringify(change),
    );
});
