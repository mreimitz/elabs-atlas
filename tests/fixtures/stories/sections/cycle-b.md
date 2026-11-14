---
kind: customer-pitch
template: corporate
title: "Cycle b"
story:
  sections:
    - title: "Cycle b"
      id: se-b
      scenes: [s-b, in-a]
      exits: [done]
    - link: cycle-a#se-a
      id: in-a
      title: "Cycle a"
      exits: {}
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-b]
---

--- {#s-b}
# Cycle b
