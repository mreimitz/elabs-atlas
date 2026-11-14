---
kind: customer-pitch
template: corporate
title: "Two origins"
# DG-289 navigation fixture: one shared section instance (in-gov) reached by Explore from two
# scenes, so the same instance is visited twice with separate return points (authoring §7);
# a side scene off B carries a Go to, so Back after a Go to restores a detour context.
story:
  sections:
    - link: govlib#se-gov
      id: in-gov
      title: "Governance"
      exits:
        done: s-end
        deep: s-end
  connections:
    - id: cn-a-gov
      from: s-a
      to: in-gov
      meaning: explore
      label: "Governance, from A"
    - id: cn-b-gov
      from: s-b
      to: in-gov
      meaning: explore
      label: "Governance, from B"
    - id: cn-b-side
      from: s-b
      to: s-side
      meaning: explore
      label: "A side question"
    - id: cn-side-end
      from: s-side
      to: s-end
      meaning: goto
      label: "Skip to the end"
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-a, s-b, s-end]
---

--- {#s-a}
# Scene A

--- {#s-b}
# Scene B

--- {#s-side}
# A side question

--- {#s-end}
# The end
