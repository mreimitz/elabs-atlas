---
kind: customer-pitch
template: corporate
title: "Depth root"
story:
  sections:
    - link: depth-1#se-d1
      id: in-d1
      title: "Level 1"
      exits: {}
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-top, in-d1]
---

--- {#s-top}
# Top
