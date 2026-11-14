---
title: Ping
# DG-289 navigation fixture (from RS-26 study 2): two scenes that explore each other, so the
# return stack can only grow until the 8-frame bound refuses the ninth side trip.
story:
  connections:
    - { id: cn-ab, from: s-a, to: s-b, meaning: explore, label: "To B" }
    - { id: cn-ba, from: s-b, to: s-a, meaning: explore, label: "To A" }
  routes:
    - { title: Main, id: rt-m, default: true, stops: [s-a] }
---

--- {#s-a}
# A

--- {#s-b}
# B
