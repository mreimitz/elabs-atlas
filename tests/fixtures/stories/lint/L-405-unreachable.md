---
kind: customer-pitch
template: corporate
title: "L-405: a scene no route reaches"
customer: ""
story:
  scenes:
    - type: diagram
      id: sc-orphan
      title: "Not on any route"
      ref: ws/fixture-two-paths
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, s-b]
---

--- {#s-a}
# A

--- {#s-b}
# B
