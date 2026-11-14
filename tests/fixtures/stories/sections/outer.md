---
kind: customer-pitch
template: corporate
title: "Partner library"
story:
  sections:
    - title: "Partner story"
      id: se-outer
      scenes: [s-o-intro, in-nested]
      exits: [done]
    - link: brief#se-brief
      id: in-nested
      title: "Partner brief"
      exits: {}
      inputs:
        customer: "Nested Partner"
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-outer]
---

--- {#s-o-intro}
# Our partner
