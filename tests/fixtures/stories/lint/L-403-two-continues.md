---
kind: customer-pitch
template: corporate
title: "L-403: two continues from one scene"
customer: ""
story:
  connections:
    - id: cn-one
      from: s-a
      to: s-b
      meaning: continue
    - id: cn-two
      from: s-a
      to: s-c
      meaning: continue
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a]
---

--- {#s-a}
# A

--- {#s-b}
# B

--- {#s-c}
# C
