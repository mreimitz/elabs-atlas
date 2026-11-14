---
kind: customer-pitch
template: corporate
title: "Reuse host"
story:
  scenes:
    - type: demo
      id: sc-demo
      title: "Customer demo"
      ref: https://example.invalid/demo
      fallback: "A screenshot of the customer demo"
  sections:
    - link: govlib#se-gov
      id: in-first
      title: "Governance (first pass)"
      exits:
        done: s-mid
        deep: sc-demo
    - link: platform#se-plat
      id: in-plat
      title: "Platform essentials"
      exits:
        done: in-recap
        deep: sc-demo
    - link: govlib#se-gov
      id: in-recap
      title: "Governance (recap)"
      exits:
        done: s-close
        deep: sc-demo
  connections:
    - id: cn-closer
      from: sc-demo
      to: s-detail
      meaning: explore
      label: "Look closer"
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, in-first, s-mid, in-plat, in-recap, s-close]
---

--- {#s-open}
# Opening

--- {#s-mid}
# Between the sections

--- {#s-close}
# Close

--- {#s-detail}
# A closer look at the demo
