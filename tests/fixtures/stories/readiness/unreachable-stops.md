---
kind: customer-pitch
template: corporate
title: "Readiness: unreachable stops"
customer: ""
story:
  scenes:
    - type: demo
      id: sc-demo
      title: "Live app"
      ref: https://example.invalid/app
      fallback: "A sales app screenshot"
  sections:
    - id: se-main
      scenes: [s-cover, sc-demo]
      exits: [done]
    - id: se-empty
      scenes: []
      exits: [done]
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [se-main, s-end]
    - id: rt-short
      title: Short
      stops: [s-cover, s-gone, se-empty, s-end]
---

--- {#s-cover layout=cover}
# Ready to present
## One clean route, one with two dead stops

--- {#s-end layout=end}
# Thank you
