/**
 * DG-293 S2 (map) fixtures, shared by the map harness (map.tsx) and
 * scripts/tests/story-studio-map.test.mjs, so the browser and the unit tests read the same bytes.
 *
 * - `BRANCH`: the default route "Main" visits a cover, the section "The core" and the end. The
 *   core holds the architecture and the nested section "The live part"; each has an optional
 *   branch (a detail reached by Explore). From the end, a go-to leaves Main for an appendix.
 * - `issues(mixed)`: the minimal mixed story with a connection to a scene it does not have
 *   (L-402 on "The live app") and a continue back to the cover (L-404 on the cover).
 */
export const BRANCH = `---
kind: customer-pitch
template: corporate
title: "A branching story"
customer: ""
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/fixture-til-layers
      lens: technical
      fallback: "The architecture diagram as a picture"
    - type: image
      id: sc-detail
      title: "Detail: lineage"
      ref: ws/fixture-lineage-image
      alt: "Lineage from the source to the chart"
    - type: demo
      id: sc-demo
      title: "The live app"
      ref: https://example.invalid/app
      fallback: "A screenshot of the sales app"
    - type: image
      id: sc-deep
      title: "Under the hood"
      ref: ws/fixture-lineage-image
      alt: "The engine at work"
    - type: image
      id: sc-appendix
      title: "Appendix"
      ref: ws/fixture-lineage-image
      alt: "Reference material"
  sections:
    - id: se-core
      title: "The core"
      scenes:
        - sc-arch
        - se-inner
      details:
        - sc-detail
      exits:
        - done
    - id: se-inner
      title: "The live part"
      scenes:
        - sc-demo
      details:
        - sc-deep
      exits:
        - done
  connections:
    - id: cn-core
      from: s-open
      to: se-core
      meaning: continue
    - id: cn-inner
      from: sc-arch
      to: se-inner
      meaning: continue
    - id: cn-detail
      from: sc-arch
      to: sc-detail
      meaning: explore
      label: "Lineage in detail"
    - id: cn-deep
      from: sc-demo
      to: sc-deep
      meaning: explore
      label: "Under the hood"
    - id: cn-end
      from: se-core
      to: s-end
      meaning: continue
    - id: cn-away
      from: s-end
      to: sc-appendix
      meaning: goto
      label: "The appendix"
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-open, se-core, s-end]
---

--- {#s-open layout=cover}
# A branching story
## Two levels deep

--- {#s-end layout=end}
# Thank you
`;

/** The mixed story with an L-402 (a connection to a missing scene) and an L-404 (a loop). */
export function issues(mixed: string): string {
  return mixed.replace(
    "  routes:\n",
    "    - id: cn-gone\n      from: sc-demo\n      to: s-gone\n      meaning: explore\n" +
      "    - id: cn-loop\n      from: s-end\n      to: s-open\n      meaning: continue\n" +
      "  routes:\n",
  );
}

const LONG =
  "a deliberately long scene title that keeps going so the card must clamp it";

/**
 * `STRESS`: a long story for the card review (owner directive 2026-11-07): sixteen stops on the
 * default route in every scene kind, long titles, an explore below every third stop, and a
 * collapsed section of four scenes, so the cards at the 0.8 first open must neither overlap nor
 * grow.
 */
export function stress(): string {
  const kinds = ["slide", "diagram", "demo", "illustration", "image"] as const;
  const scenes: string[] = [];
  const slides: string[] = [];
  const stops: string[] = [];
  const links: string[] = [];
  const at = (i: number) => `s-${String(i).padStart(2, "0")}`;
  let previous: string | null = null;
  for (let i = 1; i <= 16; i++) {
    const id = at(i);
    const kind = kinds[(i - 1) % kinds.length];
    const title = `Scene ${i} — ${LONG}`;
    if (kind === "slide") {
      scenes.push(`    - type: slide\n      id: ${id}`);
      slides.push(
        `--- {#${id} layout=title-content}\n# ${title}\n## The lede of slide ${i}, long enough to need two lines in the card's preview band\n::slot{name=kicker}\nPart ${i}\n`,
      );
    } else if (kind === "demo")
      scenes.push(
        `    - type: demo\n      id: ${id}\n      title: "${title}"\n      ref: https://demo-${i}.example.invalid/app\n      fallback: "A screenshot"`,
      );
    else
      scenes.push(
        `    - type: ${kind}\n      id: ${id}\n      title: "${title}"\n      ref: ws/fixture-til-layers\n      lens: technical${kind === "image" ? `\n      alt: "Picture ${i}"` : `\n      beats:\n        - id: bt-${i}a\n          label: Sources\n          focus: [a]\n        - id: bt-${i}b\n          label: Engine\n          focus: [b]\n        - id: bt-${i}c\n          label: Answers\n          focus: [c]`}`,
      );
    stops.push(id);
    if (previous)
      links.push(
        `    - id: cn-${id}\n      from: ${previous}\n      to: ${id}\n      meaning: continue`,
      );
    if (i % 3 === 0) {
      const detail = `d-${String(i).padStart(2, "0")}`;
      scenes.push(
        `    - type: image\n      id: ${detail}\n      title: "Detail ${i} — ${LONG}"\n      ref: ws/fixture-lineage-image\n      alt: "Detail ${i}"`,
      );
      links.push(
        `    - id: cn-${detail}\n      from: ${id}\n      to: ${detail}\n      meaning: explore\n      label: "Detail ${i} in depth"`,
      );
    }
    previous = id;
  }
  const members = ["m-1", "m-2", "m-3", "m-4"];
  members.forEach((id, n) =>
    scenes.push(
      `    - type: ${kinds[n % kinds.length]}\n      id: ${id}\n      title: "Member ${n + 1} — ${LONG}"\n      ref: ws/fixture-til-layers`,
    ),
  );
  links.push(
    `    - id: cn-se\n      from: ${previous}\n      to: se-big\n      meaning: continue`,
  );
  return `---
kind: customer-pitch
template: corporate
title: "A stress story"
customer: ""
story:
  scenes:
${scenes.join("\n")}
  sections:
    - id: se-big
      title: "A section with ${LONG}"
      scenes: [${members.join(", ")}]
      exits:
        - done
  connections:
${links.join("\n")}
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [${[...stops, "se-big"].join(", ")}]
---

${slides.join("\n")}`;
}
