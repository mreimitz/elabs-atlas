/**
 * DG-411 deliverable A: the acceptance story of the story page v2 ("From nightly batch to
 * streaming"). Nine scenes of mixed kinds, three detours, eight routes, one optional stop and one
 * scene on no route, built from the fixtures in scripts/tests/fixtures/story-v2/.
 *
 * `createAcceptanceStory({ api, folderId })` creates the three diagrams, the two Markdown
 * documents and the story in `folderId` through the hosted API. `api(page, method, path, body)` is
 * the helper the walks pass; here `page` is any signed-in page.
 */
import { readFileSync } from "node:fs";

const FIXTURES = new URL("../fixtures/story-v2/", import.meta.url);
const read = (name) => readFileSync(new URL(name, FIXTURES), "utf8");

/** The scenes' referenced items: placeholder name, fixture file, kind and title. */
export const ACCEPTANCE_PARTS = [
  ["today", "today.diagram.yaml", "diagram", "Today: the batch pipeline"],
  ["target", "target.diagram.yaml", "diagram", "Target: one event backbone"],
  ["registry", "registry.diagram.yaml", "diagram", "Schema registry"],
  [
    "decision",
    "decision-record.document.md",
    "doc",
    "Decision record 014: delivery guarantees",
  ],
  [
    "sizing",
    "sizing-appendix.document.md",
    "doc",
    "Appendix B: sizing assumptions",
  ],
];

export const ACCEPTANCE_TITLE = "From nightly batch to streaming";

/** The story source with each `{{ref:name}}` replaced by `ws/<id>` from `ids`. */
export function acceptanceSource(ids) {
  return read("story.story.md").replace(/\{\{ref:(\w+)\}\}/g, (_, name) => {
    if (!ids[name]) throw new Error(`No document id for ${name}.`);
    return `ws/${ids[name]}`;
  });
}

export async function createAcceptanceStory({ api, folderId, page = null }) {
  const ids = {};
  for (const [name, file, kind, title] of ACCEPTANCE_PARTS) {
    const made = await api(page, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml: read(file),
      schemaVersion: "1",
      dependencySelections: [],
    });
    if (made.status !== 201)
      throw new Error(`Creating ${title}: ${JSON.stringify(made.body)}`);
    ids[name] = made.body.id;
  }
  const created = await api(page, "POST", "/api/v1/stories", {
    folderId,
    title: ACCEPTANCE_TITLE,
    yaml: acceptanceSource(ids),
  });
  if (created.status !== 201)
    throw new Error(`Creating the story: ${JSON.stringify(created.body)}`);
  const storyId = created.body?.id ?? created.body?.document?.id;
  return { storyId, documentIds: Object.values(ids), body: created.body };
}
