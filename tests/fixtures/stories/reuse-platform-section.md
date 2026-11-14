---
kind: customer-pitch
template: corporate
title: "Platform library"
story:
  sections:
    - title: "Platform essentials"
      id: se-plat
      scenes: [s-p-intro, in-pgov, s-p-wrap]
      details: [s-p-live]
      exits: [done, deep]
    - link: govlib#se-gov
      id: in-pgov
      title: "Governance inside the platform"
      exits:
        done: s-p-wrap
        deep: s-p-live
  connections:
    - id: cn-plive
      from: s-p-live
      exit: deep
      meaning: explore
      label: "Open the customer demo"
  routes:
    - title: All
      id: rt-plat
      default: true
      stops: [se-plat]
---

--- {#s-p-intro}
# The platform

--- {#s-p-wrap}
# What the platform gives you

--- {#s-p-live}
# Governance, live in the platform
