---
kind: customer-pitch
template: corporate
title: "Cycle a"
story:
  sections:
    - title: "Cycle a"
      id: se-a
      scenes: [s-a, in-b]
      exits: [done]
    - link: cycle-b#se-b
      id: in-b
      title: "Cycle b"
      exits: {}
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-a]
---

--- {#s-a}
# Cycle a
