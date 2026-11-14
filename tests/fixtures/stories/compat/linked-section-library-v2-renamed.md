---
kind: customer-pitch
template: corporate
title: Library
story:
  sections:
    - title: Governance
      id: se-governance
      scenes: [s-why, s-how]
      exits: [done, deep]
  routes:
    - title: All
      id: rt-lib
      default: true
      stops: [se-governance]
---

--- {#s-why}
# Why governance

--- {#s-how}
# How it works
