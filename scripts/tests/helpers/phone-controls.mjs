// DG-619: what the theme editor's browser script expects of a phone's design page, and how long it
// waits for it. Both parts are free of the browser, so theme-editor-phone-controls.test.mjs runs
// them without the app: an answer that failed or a page that was not read must never pass.
import assert from "node:assert/strict";
import { parse } from "yaml";

/** The `theme:` name in the text of publication `id`, whose snapshot must be readable. */
function themeNameOf({ status, body }, id) {
  assert.equal(status, 200, `publication ${id} can be read (${status})`);
  const name = parse(body.snapshot.root.yaml)?.theme;
  assert.equal(typeof name, "string", `publication ${id} is a theme`);
  return name;
}

/**
 * The names each of the script's `PHONE_CONTROLS` has for `draft` (`{ id, publicationId }`, the
 * publication it was started from), from the server's answers and never from the page: "Only
 * changed" needs something to compare with (a published theme of the draft's name, or the readable
 * source of a copy); "Side by side" and the samples are for who may edit the draft; "Version
 * shown" needs a sample, and its other two names an earlier version. `read(path)` answers
 * `{ status, body }` of a GET. An answer that is missing or refused throws, so it cannot lower what
 * is expected; only a copy's source may be unreadable (403 or 404), as the page allows.
 */
export async function phoneControlNames(read, draft) {
  const document = await read(`/api/v1/documents/${draft.id}`);
  assert.equal(
    document.status,
    200,
    `the draft can be read (${document.status})`,
  );
  // `canEdit: false` marks a reader; whoever may edit gets no flag (read-services.mjs).
  const mayEdit = document.body.canEdit !== false;
  const revision = await read(
    `/api/v1/documents/${draft.id}/revisions/${document.body.headRevisionId}`,
  );
  assert.equal(
    revision.status,
    200,
    `the draft's text can be read (${revision.status})`,
  );
  const name = parse(revision.body.yaml)?.theme;
  assert.equal(typeof name, "string", "the draft's text names its theme");

  assert.ok(draft.publicationId, "the draft was started from a publication");
  const snapshot = (id) => read(`/api/v1/publications/${id}/snapshot`);
  let baseline =
    themeNameOf(await snapshot(draft.publicationId), draft.publicationId) ===
    name;
  const copied = document.body.copiedFromPublicationId;
  if (!baseline && copied) {
    const source = await snapshot(copied);
    if (source.status !== 403 && source.status !== 404) {
      themeNameOf(source, copied);
      baseline = true;
    }
  }

  let design = null;
  if (mayEdit) {
    const preview = await read(`/api/v1/design-drafts/${draft.id}/preview`);
    assert.equal(
      preview.status,
      200,
      `the draft's samples can be read (${preview.status})`,
    );
    design = preview.body.designs.find((one) => one.kind === "theme");
    assert.ok(design, "the draft's preview holds its theme");
  }
  return {
    search: ["Find a colour, font or part"],
    "Only changed": baseline ? [/^Only changed \(\d+\)$/] : [],
    "Preview scheme": ["Light", "Dark", ...(mayEdit ? ["Side by side"] : [])],
    "Version shown": design?.samples.length
      ? ["Draft", ...(design.previousVersion ? ["Published", "Compare"] : [])]
      : [],
  };
}

/**
 * Reads the page's faults until there are none or `timeout` ms are over, and answers the last ones.
 * A read that throws or does not end is a fault with its error's text, before what the last
 * finished read found: only a read that ended and found nothing answers an empty list.
 */
export async function settledFaults(
  read,
  { timeout = 15000, interval = 250 } = {},
) {
  const end = Date.now() + timeout;
  let found = [];
  for (;;) {
    let timer;
    let faults;
    try {
      faults = await Promise.race([
        read(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`no answer in ${timeout} ms`)),
            Math.max(0, end - Date.now()),
          );
        }),
      ]);
      assert.ok(Array.isArray(faults), "the read answers a list");
      found = faults;
    } catch (error) {
      faults = [`the page was not read: ${error?.message ?? error}`, ...found];
    } finally {
      clearTimeout(timer);
    }
    if (faults.length === 0 || Date.now() + interval >= end) return faults;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
