// DG-605 (lead decision 2026-12-19, option A): who sees the Logos and Artwork pages' upload, and
// how an upload lands in the person's theme draft (no route of its own).
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { parse } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const upload = await server.ssrLoadModule(
  "/src/design/system-artwork-upload.ts",
);

const THEME_PUBLICATION = "00000000-0000-4000-8000-0000000000aa";
const system = {
  id: "northwind",
  members: [
    { kind: "document-design", publicationId: "design-pub" },
    { kind: "theme", publicationId: THEME_PUBLICATION },
  ],
};
const owner = { canEdit: true, phone: false, state: "ready" };

test("artworkUploadTheme: the Colours page's create rule, and only for a system with a theme", () => {
  const { artworkUploadTheme } = upload;
  assert.equal(artworkUploadTheme({}, system, owner), THEME_PUBLICATION);
  // Who may change themes decides, not the area's widest right.
  assert.equal(
    artworkUploadTheme(
      { changes: { themes: true, stories: false, documents: false } },
      system,
      { ...owner, canEdit: false },
    ),
    THEME_PUBLICATION,
  );
  assert.equal(
    artworkUploadTheme(
      { changes: { themes: false, stories: true, documents: true } },
      system,
      owner,
    ),
    null,
  );
  assert.equal(
    artworkUploadTheme({}, system, { ...owner, canEdit: false }),
    null,
  );
  assert.equal(artworkUploadTheme({}, { ...system, id: "base" }, owner), null);
  assert.equal(
    artworkUploadTheme({}, { ...system, id: "unfiled" }, owner),
    null,
  );
  assert.equal(artworkUploadTheme({}, system, { ...owner, phone: true }), null);
  assert.equal(
    artworkUploadTheme({}, system, { ...owner, state: "restricted" }),
    null,
  );
  assert.equal(
    artworkUploadTheme({}, system, { ...owner, state: "readonly" }),
    null,
  );
  assert.equal(artworkUploadTheme({}, null, owner), null);
  assert.equal(
    artworkUploadTheme(
      {},
      { ...system, members: system.members.slice(0, 1) },
      owner,
    ),
    null,
    "no theme, nowhere to put the picture",
  );
});

const IMAGE = `sha256:${"e".repeat(64)}`;
const HEAD = [
  "# Northwind theme",
  "name: Northwind",
  "logos:",
  "  primary: logo",
  "artwork:",
  "  logo:",
  `    image: 'sha256:${"a".repeat(64)}'`,
  "    format: svg",
  "    kind: logo",
  "",
].join("\n");

/** A client that answers like the server for one theme draft and records every call. */
function fakeClient({ head = HEAD, packageDraftId = "package-draft" } = {}) {
  const calls = [];
  return {
    calls,
    client: {
      createDesignDraft: async (input) => {
        calls.push(["createDesignDraft", input]);
        return { id: "draft-doc", packageDraftId };
      },
      getDocument: async (id) => {
        calls.push(["getDocument", id]);
        return { value: { headRevisionId: "rev-1" }, etag: '"e1"' };
      },
      getRevision: async (id, rid) => {
        calls.push(["getRevision", id, rid]);
        return { id: "rev-1", yaml: head, schemaVersion: 1 };
      },
      saveRevision: async (id, input, etag) => {
        calls.push(["saveRevision", id, input, etag]);
        return { id: "rev-2" };
      },
    },
  };
}
const svgFile = (name = "mark.svg") =>
  new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], name, {
    type: "image/svg+xml",
  });
const stored = async () => ({ image: IMAGE, format: "svg" });

test("addToThemeDraft: a dark logo lands in the draft's artwork and its inverse slot", async () => {
  const { client, calls } = fakeClient();
  const outcome = await upload.addToThemeDraft(
    { themePublicationId: THEME_PUBLICATION, file: svgFile(), ground: "dark" },
    { client, upload: stored },
  );
  assert.deepEqual(outcome, {
    ok: true,
    slug: "logo-on-dark",
    draftId: "draft-doc",
    openId: "package-draft",
  });
  assert.deepEqual(calls[0], [
    "createDesignDraft",
    { sourcePublicationId: THEME_PUBLICATION },
  ]);
  const [, id, saved, etag] = calls.find(([name]) => name === "saveRevision");
  assert.equal(id, "draft-doc");
  assert.equal(etag, '"e1"');
  assert.equal(saved.expectedRevisionId, "rev-1");
  assert.equal(saved.schemaVersion, 1);
  assert.match(saved.yaml, /^# Northwind theme/, "comments survive");
  const theme = parse(saved.yaml);
  assert.equal(theme.logos.inverse, "logo-on-dark");
  assert.equal(theme.logos.primary, "logo", "the other ground is untouched");
  assert.equal(theme.artwork["logo-on-dark"].image, IMAGE);
  assert.equal(theme.artwork["logo-on-dark"].kind, "logo");
});

test("addToThemeDraft: a taken name gets a number; a light logo writes the primary slot", async () => {
  const { client, calls } = fakeClient();
  const outcome = await upload.addToThemeDraft(
    { themePublicationId: THEME_PUBLICATION, file: svgFile(), ground: "light" },
    { client, upload: stored },
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.slug, "logo-2");
  const theme = parse(calls.find(([name]) => name === "saveRevision")[2].yaml);
  assert.equal(theme.logos.primary, "logo-2");
  assert.equal(theme.artwork.logo.image, `sha256:${"a".repeat(64)}`);
});

test("addToThemeDraft: the Artwork page's add names the piece after the file and writes no slot", async () => {
  const { client, calls } = fakeClient({ packageDraftId: null });
  const outcome = await upload.addToThemeDraft(
    {
      themePublicationId: THEME_PUBLICATION,
      file: svgFile("Blue waves.svg"),
      ground: null,
    },
    { client, upload: stored },
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.slug, "blue-waves");
  assert.equal(outcome.openId, "draft-doc", "an unpackaged draft opens itself");
  const theme = parse(calls.find(([name]) => name === "saveRevision")[2].yaml);
  assert.equal(theme.artwork["blue-waves"].image, IMAGE);
  assert.deepEqual(theme.logos, { primary: "logo" });
});

test("addToThemeDraft: refusals write nothing and say why", async () => {
  const tooBig = new File([new Uint8Array(600 * 1024)], "big.svg", {
    type: "image/svg+xml",
  });
  const refused = fakeClient();
  const big = await upload.addToThemeDraft(
    { themePublicationId: THEME_PUBLICATION, file: tooBig, ground: "dark" },
    { client: refused.client, upload: stored },
  );
  assert.equal(big.ok, false);
  assert.equal(refused.calls.length, 0, "a refused file sends nothing");

  const forbidden = fakeClient();
  forbidden.client.createDesignDraft = async () => {
    throw Object.assign(new Error("no"), { status: 403 });
  };
  const denied = await upload.addToThemeDraft(
    { themePublicationId: THEME_PUBLICATION, file: svgFile(), ground: "dark" },
    { client: forbidden.client, upload: stored },
  );
  assert.deepEqual(denied, {
    ok: false,
    message: upload.ARTWORK_UPLOAD_LABELS.refused,
  });

  const broken = fakeClient({ head: "name: [unclosed\n" });
  const unreadable = await upload.addToThemeDraft(
    { themePublicationId: THEME_PUBLICATION, file: svgFile(), ground: "dark" },
    { client: broken.client, upload: stored },
  );
  assert.equal(unreadable.ok, false);
  assert.ok(
    !broken.calls.some(([name]) => name === "saveRevision"),
    "an unreadable draft is never overwritten",
  );
});
