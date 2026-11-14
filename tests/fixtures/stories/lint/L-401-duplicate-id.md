---
kind: customer-pitch
template: corporate
title: "L-401: duplicate and malformed ids"
customer: ""
story:
  connections:
    - id: cn-next
      from: s-a
      to: s-b
      meaning: continue
    - id: cn-next
      from: s-b
      to: s-a
      meaning: goto
  routes:
    - id: rt_Main
      title: Main
      default: true
      stops: [s-a, s-b]
---

--- {#s-a}
# A

--- {#s-b}
# B
