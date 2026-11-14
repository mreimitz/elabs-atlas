---
kind: customer-pitch
template: corporate
title: "L-412: a layout position for an id the story does not have"
customer: ""
story:
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, s-b]
  layout:
    s-a: {x: 0, y: 0}
    s-gone: {x: 240, y: 0}
    s-b:
      x: 480
      y: -40.5
---

--- {#s-a}
# A

--- {#s-b}
# B
