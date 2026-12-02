import test from "node:test";
import assert from "node:assert/strict";
import {
  ANNOUNCEMENT_TEXT_MAX,
  announcementBlocks,
  announcementPlainText,
  announcementSentence,
  cleanAnnouncementText,
  renderAnnouncementText,
  safeHref,
} from "../../server/managed/announcement-text.mjs";
import {
  ANNOUNCEMENT_SUBJECT_MAX,
  EMAIL_ATTACHMENTS,
  announcementEmail,
} from "../../server/managed/atlas-email.mjs";
import { MAIL_HTML_MAX } from "../../server/managed/directory.mjs";

// DG-312: the announcement text (the simple text style rendered to
// email-safe HTML on the server) and the announcement email built from it.

const r = (text) => renderAnnouncementText(text);

test("the text style: paragraphs, line breaks, bold, italic, lists", () => {
  assert.equal(ANNOUNCEMENT_TEXT_MAX, 10000);
  assert.equal(
    r("Hello **team**, *you* and __b__ _i_."),
    "<p>Hello <strong>team</strong>, <em>you</em> and <strong>b</strong> <em>i</em>.</p>",
  );
  assert.equal(r("a\nb\n\nc"), "<p>a<br>b</p><p>c</p>");
  assert.equal(
    r("- one\n- two\n  more\n\n1. x\n2. y"),
    "<ul><li>one</li><li>two<br>more</li></ul><ol><li>x</li><li>y</li></ol>",
  );
  assert.equal(r("* a\n+ b"), "<ul><li>a</li><li>b</li></ul>");
  assert.equal(r("3) three"), '<ol start="3"><li>three</li></ol>');
  assert.equal(r("snake_case_name"), "<p>snake_case_name</p>");
  assert.equal(r("\\*not\\*"), "<p>*not*</p>");
  assert.equal(r("  \n\n"), "");
  assert.deepEqual(announcementBlocks("p\n\n- a\n- b"), [
    { kind: "p", text: "p" },
    { kind: "ul", start: 1, items: ["a", "b"] },
  ]);
});

test("raw HTML, headings, code and images are shown as text, never as markup", () => {
  assert.equal(
    r("<script>alert(1)</script>"),
    "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
  );
  assert.equal(
    r('<img src="x" onerror="y">'),
    "<p>&lt;img src=&quot;x&quot; onerror=&quot;y&quot;&gt;</p>",
  );
  assert.equal(
    r("# heading\n> quote\n`code`"),
    "<p># heading<br>&gt; quote<br>`code`</p>",
  );
  // An image shows its alt text; nothing is fetched.
  assert.equal(r("![img](https://x.test/y.png)"), "<p>img</p>");
  assert.doesNotMatch(r("![img](https://x.test/y.png)"), /<img|src=/);
  // Control characters other than line breaks go; tabs become spaces.
  assert.equal(cleanAnnouncementText("a\u0007b\tc\r\nd\re"), "ab  c\nd\ne");
  assert.equal(r("a\u0007b\tc\r\nd"), "<p>ab  c<br>d</p>");
});

test("links: only http, https and mailto; the address is escaped", () => {
  assert.equal(
    r("[go](https://a.test/?x=1&y=2)"),
    '<p><a href="https://a.test/?x=1&amp;y=2">go</a></p>',
  );
  assert.equal(
    r("[m](mailto:a@b.test)"),
    '<p><a href="mailto:a@b.test">m</a></p>',
  );
  assert.equal(
    r("see https://atlas.example/path. ok"),
    '<p>see <a href="https://atlas.example/path">https://atlas.example/path</a>. ok</p>',
  );
  for (const bad of [
    "[x](data:text/html,hi)",
    "[j](javascript:alert)",
    "[f](ftp://a.test)",
    "[v](vbscript:x)",
  ]) {
    const html = r(bad);
    assert.doesNotMatch(html, /<a\b|href=/, bad);
  }
  assert.equal(safeHref("https://a.test/c"), "https://a.test/c");
  assert.equal(safeHref("HTTP://A.TEST"), "http://a.test/");
  assert.equal(safeHref("mailto:a@b.test"), "mailto:a@b.test");
  for (const bad of [
    "javascript:alert(1)",
    "data:x",
    "ftp://a.test",
    "https://",
    "mailto:nobody",
    "https://a.test/ c",
    'https://a.test/"x',
    "https://a.test/<x>",
    `https://${"a".repeat(2050)}.test`,
  ])
    assert.equal(safeHref(bad), null, bad);
  // Styles go on each element.
  assert.equal(
    renderAnnouncementText("[go](https://a.test)", { a: ' class="l"' }),
    '<p><a href="https://a.test/" class="l">go</a></p>',
  );
});

test("the plain text is one line without markup", () => {
  assert.equal(
    announcementPlainText("Hi **all**\n\n- [one](https://x.test)\n- two"),
    "Hi all one two",
  );
  assert.equal(announcementPlainText("<b>x</b>"), "<b>x</b>");
});

const ORIGIN = "https://atlas.example";
const base = {
  senderName: "Alex <Admin>",
  subject: "News & <updates>",
  text: "Hello **everyone**.",
  origin: ORIGIN,
};
const release = {
  version: "1.261103.120000",
  date: "2026-11-03",
  paragraphs: ["Announcements", "Administrators can email everyone."],
  changes: [
    { type: "new", text: "Announcement emails." },
    { type: "fixed", text: "A <fix>." },
  ],
};

test("the email: Announcement eyebrow, escaped headline, Open Atlas, the sender's notice", () => {
  const email = announcementEmail(base);
  assert.equal(email.subject, "News & <updates>");
  assert.equal(email.attachments, EMAIL_ATTACHMENTS);
  assert.equal(email.releaseDetail, null);
  assert.match(email.html, />Announcement</);
  assert.match(email.html, /News &amp; &lt;updates&gt;/);
  assert.doesNotMatch(email.html, /<updates>/);
  assert.match(email.html, /Hello <strong>everyone<\/strong>\./);
  assert.match(email.html, />Open Atlas</);
  assert.match(email.html, new RegExp(`href="${ORIGIN}/"`));
  assert.doesNotMatch(email.html, /See what/);
  assert.doesNotMatch(email.html, /What's new in/);
  assert.match(
    email.html,
    /You are receiving this because you use Atlas\. Alex &lt;Admin&gt; sent this announcement\. Atlas never asks for your password by email\./,
  );
});

test("with release notes: What's new in <version> and See what's new opening that release", () => {
  const email = announcementEmail({ ...base, release });
  assert.equal(email.releaseDetail, "full");
  assert.match(email.html, /What's new in 1\.261103\.120000/);
  assert.match(email.html, />2026-11-03</);
  assert.match(email.html, /Administrators can email everyone\./);
  assert.match(email.html, /Announcement emails\./);
  assert.match(email.html, /A &lt;fix&gt;\./);
  assert.match(email.html, />See what(&#39;|')s new</);
  assert.doesNotMatch(email.html, />Open Atlas</);
  assert.match(
    email.html,
    /href="https:\/\/atlas\.example\/#settings&amp;release=1\.261103\.120000"/,
  );
  // A version with a + is encoded in the link.
  const plus = announcementEmail({
    ...base,
    release: { ...release, version: "2.0+b" },
  });
  assert.match(plus.html, /#settings&amp;release=2\.0%2Bb"/);
  assert.throws(
    () =>
      announcementEmail({ ...base, release: { ...release, version: "a b" } }),
    TypeError,
  );
});

test("the test subject is prefixed [Test] and kept within 255 points", () => {
  assert.equal(ANNOUNCEMENT_SUBJECT_MAX, 255);
  assert.equal(
    announcementEmail({ ...base, test: true }).subject,
    "[Test] News & <updates>",
  );
  const long = "x".repeat(255);
  const subject = announcementEmail({
    ...base,
    subject: long,
    test: true,
  }).subject;
  assert.ok(subject.startsWith("[Test] x"));
  assert.ok([...subject].length <= 255);
  assert.ok(subject.endsWith("…"));
  assert.throws(
    () => announcementEmail({ ...base, subject: "x".repeat(256) }),
    TypeError,
  );
  assert.throws(() => announcementEmail({ ...base, text: "  \n" }), TypeError);
});

test("long release notes are shortened to fit the mail limit; a text too long for it is refused", () => {
  const many = {
    ...release,
    paragraphs: [
      "First",
      ..."y"
        .repeat(60)
        .split("")
        .map(() => "p".repeat(1500)),
    ],
    changes: Array.from({ length: 300 }, (_, n) => ({
      type: "improved",
      text: `${n} ${"c".repeat(400)}`,
    })),
  };
  const email = announcementEmail({ ...base, release: many });
  assert.ok(["brief", "titles"].includes(email.releaseDetail));
  assert.ok(email.html.length <= MAIL_HTML_MAX);
  assert.match(email.html, /changes are listed in Atlas\./);
  const huge = Array.from(
    { length: 4000 },
    () => "**b** [l](https://a.test)",
  ).join("\n");
  assert.throws(
    () => announcementEmail({ ...base, text: huge, release }),
    RangeError,
  );
});

test("DG-494: Home's line is the subject cut to its first sentence, as plain text", () => {
  for (const [subject, line] of [
    ["Atlas 2.0 is here. Read what changed", "Atlas 2.0 is here."],
    ["Maintenance tonight!  Expect downtime.", "Maintenance tonight!"],
    ["Ready? Then read on", "Ready?"],
    ['He said "go." Then left', 'He said "go."'],
    ["Version 2.0 ships today", "Version 2.0 ships today"],
    ["One sentence only.", "One sentence only."],
    ["  Spaced \t out  ", "Spaced out"],
    [". Hello there. Bye", ". Hello there."],
    ["Wait...what", "Wait...what"],
    [
      "\u65b0\u7248\u672c\u5df2\u53d1\u5e03\u3002\u8bf7\u67e5\u770b",
      "\u65b0\u7248\u672c\u5df2\u53d1\u5e03\u3002",
    ],
  ])
    assert.equal(announcementSentence(subject), line, subject);
});
