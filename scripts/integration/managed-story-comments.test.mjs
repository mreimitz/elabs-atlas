import test from "node:test";
import assert from "node:assert/strict";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { serveMcp } from "./mcp-keys-fixture.mjs";

/**
 * DG-229 slice 1: comments on a story's slides, scenes and connections, on PostgreSQL through
 * the real managed server and `/mcp`.
 *
 * - On a source story, a thread starts on a slide, a scene (a demo scene), a connection, an area
 *   of one slide and an element of a slide (a heading id); a malformed id and a part the story
 *   does not have are 400 invalid-request, over HTTP and MCP alike.
 * - A consumer story that links the source's section `se-why` as `in-shared`: a part reached
 *   through the instance (`in-shared/sc-demo`) is 409 comment-on-source naming the source story
 *   and section (MCP answers carry `source` and `sectionId`); the consumer's own slide is
 *   commented on, and the same scene on the source story was accepted.
 * - A save of the source without its connection orphans the connection's thread (the reattach
 *   flow) and leaves the other threads; re-attaching it to the scene clears it.
 * - Search finds the scene's thread by the scene title its label carries, a word the entry does
 *   not hold.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-story-comments
 */

const front = (title, block) =>
  `---\nkind: customer-pitch\ntemplate: house-brand\ntitle: ${title}\ncustomer: Example\n${block}---\n`;
const slides = (title, ids) =>
  ids
    .map(
      (id) =>
        `\n--- {#${id} layout=section}\n# ${title} ${id} {#h-${id.slice(2)}}\n`,
    )
    .join("");
const sourceText = (withConnection) =>
  front(
    "Source story",
    [
      "story:",
      "  scenes:",
      "    - type: demo",
      "      id: sc-demo",
      "      title: Live console",
      "      ref: https://example.com/demo",
      "      fallback: A screenshot of the console.",
      "  sections:",
      "    - title: Why",
      "      id: se-why",
      "      scenes: [sc-demo]",
      "      exits: [done]",
      ...(withConnection
        ? [
            "  connections:",
            "    - id: cn-next",
            "      from: s-a",
            "      to: s-b",
            "      meaning: continue",
          ]
        : []),
      "  routes:",
      "    - title: Main",
      "      id: rt-main",
      "      default: true",
      "      stops: [s-a, s-b, se-why]",
      "",
    ].join("\n"),
  ) + slides("Source story", ["s-a", "s-b"]);
const consumerText = (source) =>
  front(
    "Consumer story",
    [
      "story:",
      "  sections:",
      `    - link: ws/${source}#se-why`,
      "      id: in-shared",
      "      title: Linked why",
      "      exits: {}",
      "  routes:",
      "    - title: Main",
      "      id: rt-main",
      "      default: true",
      "      stops: [s-c, in-shared]",
      "",
    ].join("\n"),
  ) + slides("Consumer story", ["s-c"]);

test("DG-229: comments on a story's slides, scenes and connections; a linked section's parts go to the source story", async (t) => {
  const w = await templateWorld(t);
  const { owner, author } = w;
  const folder = await w.restricted("Story comments", owner, [
    [author, "contributor"],
  ]);
  const tool = await serveMcp(t, w, [], "comments");

  // The stories' design (`house-brand`): published, so a story saves.
  const template = await w.createTemplate(
    author,
    "Story comments design",
    w.manifest("1.0.0"),
  );
  const designPublished = await w.publish(template.id);
  assert.equal(designPublished.status, 201, designPublished.body);

  const source = (
    await w.presentation(author, folder.id, "Source story", sourceText(true))
  ).id;
  // The consumer is written as stored: its link's checks are DG-294's, not this suite's.
  const created = await w.presentation(
    author,
    folder.id,
    "Consumer story",
    consumerText(source),
    { stored: true },
  );
  const consumer = created.document?.id ?? created.id;
  assert.equal(typeof consumer, "string");

  const list = (id) => `/api/v1/documents/${id}/comments`;
  const post = (id, anchor, body, anchorLabel) =>
    w.post(author, list(id), {
      anchor,
      body,
      ...(anchorLabel ? { anchorLabel } : {}),
    });
  const start = async (id, anchor, body, anchorLabel) => {
    const response = await post(id, anchor, body, anchorLabel);
    assert.equal(response.status, 201, response.body);
    assert.deepEqual(response.json.thread.anchor, anchor);
    return response.json.thread;
  };
  const refusedWith = async (response, status, code) => {
    assert.equal(response.status, status, response.body);
    assert.equal(response.json.code, code, response.body);
    return response.json;
  };
  const threadOf = async (id, threadId) => {
    const response = await w.get(author, `${list(id)}?status=all`);
    assert.equal(response.status, 200, response.body);
    return response.json.threads.find((thread) => thread.id === threadId);
  };
  const count = async (id) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM comment_threads WHERE document_id=$1",
        [id],
      )
    ).rows[0].n;

  const slide = await start(
    source,
    { kind: "slide", slideId: "s-a" },
    "Too dense?",
  );
  const scene = await start(
    source,
    { kind: "scene", sceneId: "sc-demo" },
    "Is this the right demo?",
    "Live console",
  );
  const connection = await start(
    source,
    { kind: "connection", connectionId: "cn-next" },
    "Why go on here?",
  );
  const area = await start(
    source,
    { kind: "rect", slide: "s-b", x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
    "Crowded corner.",
  );
  const element = await start(
    source,
    { kind: "element", elementId: "h-a" },
    "Shorter heading?",
  );
  assert.equal(await count(source), 5);

  await t.test(
    "a malformed id or a part the story lacks is 400 invalid-request",
    async () => {
      for (const anchor of [
        { kind: "scene", sceneId: "Bad Id" },
        { kind: "scene", sceneId: "sc-gone" },
        { kind: "slide", slideId: "sc-demo" },
        { kind: "connection", connectionId: "cn-next", extra: true },
        { kind: "rect", slide: "s-gone", x: 0, y: 0, w: 1, h: 1 },
        { kind: "element", elementId: "b-gone" },
      ])
        await refusedWith(
          await post(source, anchor, "No."),
          400,
          "invalid-request",
        );
      const byKey = await tool(author, "comment_create", {
        assetId: source,
        anchor: { kind: "scene", sceneId: "Bad Id" },
        body: "No.",
      });
      assert.equal(byKey.ok, false, byKey.body);
      assert.equal(byKey.value.code, "invalid-request", byKey.body);
      assert.equal(await count(source), 5, "nothing stored");
    },
  );

  await t.test("MCP comment_create takes the story anchors", async () => {
    const made = await tool(author, "comment_create", {
      assetId: source,
      anchor: { kind: "connection", connectionId: "cn-next" },
      body: "From a key.",
    });
    assert.equal(made.ok, true, made.body);
    assert.deepEqual(made.value.thread.anchor, {
      kind: "connection",
      connectionId: "cn-next",
    });
    const listed = await tool(author, "comment_list", {
      assetId: source,
      anchor: "scene",
    });
    assert.equal(listed.ok, true, listed.body);
    assert.deepEqual(
      listed.value.threads.map((thread) => thread.id),
      [scene.id],
    );
  });

  await t.test(
    "a part of a linked section is comment-on-source on the consumer, naming the source",
    async () => {
      const before = await count(consumer);
      const refusal = await refusedWith(
        await post(
          consumer,
          { kind: "scene", sceneId: "in-shared/sc-demo" },
          "Here?",
        ),
        409,
        "comment-on-source",
      );
      // The HTTP failure body carries its sentence as `error` (http.mjs `failure`).
      assert.match(refusal.error, new RegExp(`ws/${source}#se-why`));
      for (const anchor of [
        { kind: "slide", slideId: "in-shared/s-a" },
        { kind: "rect", slide: "in-shared/s-a", x: 0, y: 0, w: 1, h: 1 },
        { kind: "element", elementId: "in-shared/h-a" },
      ])
        await refusedWith(
          await post(consumer, anchor, "Here?"),
          409,
          "comment-on-source",
        );
      const byKey = await tool(author, "comment_create", {
        assetId: consumer,
        anchor: { kind: "scene", sceneId: "in-shared/sc-demo" },
        body: "Here?",
      });
      assert.equal(byKey.ok, false, byKey.body);
      assert.equal(byKey.value.code, "comment-on-source", byKey.body);
      assert.equal(byKey.value.source, `ws/${source}`);
      assert.equal(byKey.value.sectionId, "se-why");
      assert.equal(await count(consumer), before, "nothing stored");
      // The consumer's own slide is its own; the same scene on the source was accepted above.
      await start(consumer, { kind: "slide", slideId: "s-c" }, "Opening ok?");
      assert.deepEqual(scene.anchor, { kind: "scene", sceneId: "sc-demo" });
    },
  );

  await t.test(
    "a save without the connection orphans its threads into re-attach",
    async () => {
      await w.save(author, source, sourceText(false));
      const head = (await w.record(source)).headRevisionId;
      const lost = await threadOf(source, connection.id);
      assert.equal(lost.orphaned, true);
      assert.equal(lost.orphanedRevisionId, head);
      for (const kept of [slide, scene, area, element])
        assert.equal(
          (await threadOf(source, kept.id)).orphaned,
          false,
          kept.id,
        );
      // A connection the story no longer has is refused; re-attaching to the scene clears it.
      await refusedWith(
        await post(
          source,
          { kind: "connection", connectionId: "cn-next" },
          "Again?",
        ),
        400,
        "invalid-request",
      );
      const moved = await call(w.port, `/api/v1/comments/${connection.id}`, {
        method: "PATCH",
        headers: w.headers(author, { "Content-Type": "application/json" }),
        body: JSON.stringify({ anchor: { kind: "scene", sceneId: "sc-demo" } }),
      });
      assert.equal(moved.status, 200, moved.body);
      const back = await threadOf(source, connection.id);
      assert.deepEqual(
        [back.anchor, back.orphaned],
        [{ kind: "scene", sceneId: "sc-demo" }, false],
      );
    },
  );

  await t.test(
    "search finds a scene's thread by the scene title its label carries",
    async () => {
      const response = await w.get(author, "/api/v1/search?query=console");
      assert.equal(response.status, 200, response.body);
      const hit = (response.json.comments ?? []).find(
        (h) => h.threadId === scene.id,
      );
      assert.ok(hit, response.body);
      assert.equal(hit.anchorLabel, "Live console");
      assert.deepEqual(hit.part, {
        type: "scene",
        id: "sc-demo",
        label: "Live console",
      });
    },
  );

  await t.test(
    "a draft re-attach moves the reader copy of a slide, scene or connection thread, never a slide's area",
    async () => {
      const text = sourceText(true)
        .replace(
          "      fallback: A screenshot of the console.\n",
          "      fallback: A screenshot of the console.\n" +
            "    - type: demo\n      id: sc-two\n      title: Second console\n" +
            "      ref: https://example.com/two\n      fallback: A second screenshot.\n",
        )
        .replace("scenes: [sc-demo]", "scenes: [sc-demo, sc-two]")
        .replace(
          "      meaning: continue\n",
          "      meaning: continue\n    - id: cn-two\n      from: s-b\n      to: se-why\n      meaning: explore\n",
        );
      const story = (
        await w.presentation(author, folder.id, "Reader story", text)
      ).id;
      const published = await w.publish(story);
      assert.equal(published.status, 201, published.body);
      const reader = w.stranger;
      await w.grant(folder, reader, "reader");

      const readerStarts = async (anchor, body) => {
        const response = await w.post(reader, list(story), { anchor, body });
        assert.equal(response.status, 201, response.body);
        assert.notEqual(response.json.thread.publicationId, null);
        return response.json.thread;
      };
      const onSlide = await readerStarts(
        { kind: "slide", slideId: "s-a" },
        "Slide?",
      );
      const onScene = await readerStarts(
        { kind: "scene", sceneId: "sc-demo" },
        "Scene?",
      );
      const onConnection = await readerStarts(
        { kind: "connection", connectionId: "cn-next" },
        "Connection?",
      );
      const onArea = await readerStarts(
        { kind: "rect", slide: "s-a", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
        "Area?",
      );
      const readerSees = async (id) => {
        const response = await w.get(reader, `${list(story)}?status=all`);
        assert.equal(response.status, 200, response.body);
        const found = response.json.threads.find((x) => x.id === id);
        return { anchor: found.anchor, label: found.anchorLabel };
      };
      const move = async (id, anchor) => {
        const response = await call(w.port, `/api/v1/comments/${id}`, {
          method: "PATCH",
          headers: w.headers(author, { "Content-Type": "application/json" }),
          body: JSON.stringify({ anchor, anchorLabel: "Draft wording" }),
        });
        assert.equal(response.status, 200, response.body);
        assert.deepEqual(response.json.thread.anchor, anchor);
      };

      // The author (draft access) places each thread on another part the publication has.
      for (const [thread, anchor] of [
        [onSlide, { kind: "slide", slideId: "s-b" }],
        [onScene, { kind: "scene", sceneId: "sc-two" }],
        [onConnection, { kind: "connection", connectionId: "cn-two" }],
      ]) {
        await move(thread.id, anchor);
        assert.deepEqual(
          await readerSees(thread.id),
          { anchor, label: "" },
          `${anchor.kind}: the reader copy moves, without the draft label`,
        );
      }
      // A slide's area is not carried: the reader copy stays where it was.
      const area = {
        kind: "rect",
        slide: "s-b",
        x: 0.5,
        y: 0.5,
        w: 0.2,
        h: 0.2,
      };
      await move(onArea.id, area);
      assert.deepEqual((await readerSees(onArea.id)).anchor, onArea.anchor);
      assert.ok(
        !JSON.stringify(await readerSees(onArea.id)).includes("Draft wording"),
      );
    },
  );
});
