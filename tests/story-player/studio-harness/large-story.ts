/**
 * DG-293 criterion 15: the RS-26 study 8 representative large story
 * (tests/fixtures/stories/synthetic-large-story.json: 40 scenes, 46 scene instances, 7 section
 * instances, 53 connections, 3 routes) as a story source the studio draws. Owned sections A, B
 * and C keep their scenes; the linked sections L1 (twice), L2 and L3 are `link:` instances
 * (`in-l1-1`, `in-l1-2`, `in-l2`, `in-l3`), nested where the fixture nests them; a stop or a
 * connection inside a linked instance is that instance. The slides are slides; the other types
 * are the full-stage scenes the studio knows (a document is a `document-excerpt`, a video its
 * poster image).
 */
import synthetic from "../../fixtures/stories/synthetic-large-story.json";

type Scene = { id: string; type: string; title: string; explanation?: string };
type Section = {
  id: string;
  section: string;
  kind: string;
  parent: string | null;
  scenes: string[];
};
type Connection = { from: string; to: string; meaning: string };
type Route = { id: string; name: string; default?: boolean; stops: string[] };

const instance = (id: string) => `in-${id.toLowerCase().replace("@", "-")}`;
const quote = (text: string) => JSON.stringify(text);

export function largeStoryText(): string {
  const scenes = synthetic.scenes as Scene[];
  const sections = synthetic.sections as Section[];
  const linked = new Map(
    sections.filter((s) => s.kind === "linked").map((s) => [s.id, s]),
  );
  /** A stop or a connection end ("A/s-01", "L1@1/s-27"): the scene, or its linked instance. */
  const stop = (raw: string) => {
    const [owner, id] = raw.split("/") as [string, string];
    return linked.has(owner) ? instance(owner) : id;
  };
  const collapse = (stops: string[]) =>
    stops.map(stop).filter((s, i, all) => i === 0 || all[i - 1] !== s);

  const owned = new Set(
    sections.filter((s) => s.kind === "owned").flatMap((s) => s.scenes),
  );
  const full = scenes.filter((s) => owned.has(s.id) && s.type !== "slide");
  const sceneLines = full.flatMap((s) => {
    const type =
      s.type === "document"
        ? "document-excerpt"
        : s.type === "video"
          ? "image"
          : s.type;
    const ref = type === "demo" ? "https://example.invalid/app" : `ws/${s.id}`;
    return [
      `    - type: ${type}`,
      `      id: ${s.id}`,
      `      title: ${quote(s.title)}`,
      `      ref: ${ref}`,
      ...(s.explanation ? [`      explanation: ${quote(s.explanation)}`] : []),
      `      fallback: ${quote(`The ${s.title}`)}`,
    ];
  });

  const seen = new Set<string>();
  const connectionLines = (synthetic.connections as Connection[]).flatMap(
    (c) => {
      const from = stop(c.from);
      const to = stop(c.to);
      const key = `${from}>${to}`;
      if (from === to || seen.has(key)) return [];
      seen.add(key);
      return [
        `    - id: cn-${seen.size}`,
        `      from: ${from}`,
        `      to: ${to}`,
        `      meaning: ${c.meaning}`,
      ];
    },
  );

  const sectionLines = sections.flatMap((s) => {
    if (s.kind === "linked")
      return [
        `    - link: ${s.section.toLowerCase()}#se-${s.section.toLowerCase()}`,
        `      id: ${instance(s.id)}`,
        `      title: ${quote(`Linked ${s.id}`)}`,
        "      exits: {}",
      ];
    const nested = sections
      .filter((n) => n.parent === s.id)
      .map((n) => instance(n.id));
    return [
      `    - id: se-${s.id.toLowerCase()}`,
      `      title: ${quote(`Section ${s.id}`)}`,
      `      scenes: [${[...s.scenes, ...nested].join(", ")}]`,
      "      exits: []",
    ];
  });

  const routeLines = (synthetic.routes as Route[]).flatMap((r) => [
    `    - id: rt-${r.id}`,
    `      title: ${quote(r.name)}`,
    ...(r.default ? ["      default: true"] : []),
    `      stops: [${collapse(r.stops).join(", ")}]`,
  ]);

  const slides = scenes.filter((s) => owned.has(s.id) && s.type === "slide");
  return [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    'title: "Study 8 large story"',
    "story:",
    "  scenes:",
    ...sceneLines,
    "  connections:",
    ...connectionLines,
    "  sections:",
    ...sectionLines,
    "  routes:",
    ...routeLines,
    "---",
    "",
    ...slides.map((s) => `--- {#${s.id} layout=title-content}\n# ${s.title}\n`),
  ].join("\n");
}
