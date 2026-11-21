---
kind: customer-pitch
template: corporate
title: "L-413: a hidden slide in a story with routes"
customer: ""
story:
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, s-b, s-c]
---

--- {#s-a}
# A

--- {#s-b hidden=true}
# B

--- {#s-c}
# C
