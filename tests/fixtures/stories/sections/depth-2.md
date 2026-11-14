---
kind: customer-pitch
template: corporate
title: "Depth 2"
story:
  sections:
    - title: "Level 2"
      id: se-d2
      scenes: [s-d2, in-d3]
      exits: [done]
    - link: depth-3#se-d3
      id: in-d3
      title: "Level 3"
      exits: {}
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-d2]
---

--- {#s-d2}
# Level 2
