---
kind: customer-pitch
template: corporate
title: Library
story:
  sections:
    - title: Governance
      id: se-gov
      scenes: [s-why, s-how]
      exits: [done, deep]
  routes:
    - title: All
      id: rt-lib
      default: true
      stops: [se-gov]
---

--- {#s-why}
# Why governance

--- {#s-how}
# How it works
