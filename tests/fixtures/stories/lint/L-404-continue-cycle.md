---
kind: customer-pitch
template: corporate
title: "L-404: a continue cycle"
customer: ""
story:
  connections:
    - id: cn-there
      from: s-a
      to: s-b
      meaning: continue
    - id: cn-back
      from: s-b
      to: s-a
      meaning: continue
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
