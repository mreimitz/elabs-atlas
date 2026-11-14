---
kind: customer-pitch
template: corporate
title: "L-409: a demo without a fallback"
customer: ""
story:
  scenes:
    - type: demo
      id: sc-demo
      title: "The live app"
      ref: https://example.invalid/app
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, sc-demo, s-b]
---

--- {#s-a}
# A

--- {#s-b}
# B
