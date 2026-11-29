---
kind: customer-pitch
template: corporate
title: "L-414: a scene duration that is not whole seconds from 1 to 300"
customer: ""
story:
  scenes:
    - type: image
      id: sc-picture
      title: "The picture"
      ref: ws/fixture-lineage-image
      alt: "Lineage from the source to the chart"
      duration: 301
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, sc-picture, s-b]
---

--- {#s-a}
# A

--- {#s-b}
# B
