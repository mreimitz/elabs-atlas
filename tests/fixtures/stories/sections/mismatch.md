---
kind: customer-pitch
template: corporate
title: "Exit route mismatch"
story:
  sections:
    - link: brief#se-brief
      id: in-x
      title: "Brief"
      exits:
        done: s-c
      inputs:
        customer: "Acme Retail"
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-a, in-x, s-b, s-c]
---

--- {#s-a}
# First

--- {#s-b}
# Second

--- {#s-c}
# Third
