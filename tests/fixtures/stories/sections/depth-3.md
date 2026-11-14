---
kind: customer-pitch
template: corporate
title: "Depth 3"
story:
  sections:
    - title: "Level 3"
      id: se-d3
      scenes: [s-d3, in-d4]
      exits: [done]
    - link: depth-4#se-d4
      id: in-d4
      title: "Level 4"
      exits: {}
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-d3]
---

--- {#s-d3}
# Level 3
