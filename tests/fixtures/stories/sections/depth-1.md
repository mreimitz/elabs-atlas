---
kind: customer-pitch
template: corporate
title: "Depth 1"
story:
  sections:
    - title: "Level 1"
      id: se-d1
      scenes: [s-d1, in-d2]
      exits: [done]
    - link: depth-2#se-d2
      id: in-d2
      title: "Level 2"
      exits: {}
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-d1]
---

--- {#s-d1}
# Level 1
