---
kind: customer-pitch
template: corporate
title: "L-415: a demo whose open is neither frame nor tab"
customer: ""
story:
  scenes:
    - type: demo
      id: sc-demo
      title: "The live demo"
      ref: https://demo.example.com/
      fallback: "A picture of the dashboard"
      open: window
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
