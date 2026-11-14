---
kind: customer-pitch
template: corporate
title: "L-407: an exit the source section does not declare"
customer: ""
story:
  sections:
    - id: in-gov
      link: lib#se-gov
      title: "Governance"
      exits:
        done: s-b
        later: s-b
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, in-gov, s-b]
---

--- {#s-a}
# A

--- {#s-b}
# B
