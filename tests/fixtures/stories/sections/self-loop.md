---
kind: customer-pitch
template: corporate
title: "Self loop"
story:
  sections:
    - title: "Itself"
      id: se-self
      scenes: [s-self]
      exits: [done]
    - link: self-loop#se-self
      id: in-self
      title: "Itself again"
      exits: {}
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [se-self, in-self]
---

--- {#s-self}
# Itself
