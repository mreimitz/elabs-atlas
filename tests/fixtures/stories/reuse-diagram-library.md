---
kind: customer-pitch
template: corporate
title: "Architecture library"
story:
  scenes:
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/diagrams/architecture.yaml
      fallback: "The architecture as a picture"
  sections:
    - title: Architecture
      id: se-arch
      scenes: [s-arch-why, sc-arch]
      exits: [done]
  routes:
    - title: All
      id: rt-lib
      default: true
      stops: [se-arch]
---

--- {#s-arch-why}
# Why the architecture matters
