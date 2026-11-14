---
kind: customer-pitch
template: corporate
title: "L-411: an optional stop that is not a stop"
customer: ""
story:
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, s-b, s-c]
      optional: [s-b]
    - id: rt-short
      title: Short
      stops: [s-a, s-c]
      optional:
        - s-b
---

--- {#s-a}
# A

--- {#s-b}
# B

--- {#s-c}
# C
