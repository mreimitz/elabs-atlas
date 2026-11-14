---
kind: customer-pitch
template: corporate
title: "Governance library"
story:
  sections:
    - title: Governance
      id: se-gov
      scenes: [s-why, s-how]
      exits: [done, deep]
  connections:
    - id: cn-live
      from: s-how
      exit: deep
      meaning: explore
      label: "See it live"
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
