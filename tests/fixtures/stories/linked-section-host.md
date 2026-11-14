---
kind: customer-pitch
template: corporate
title: Host
story:
  sections:
    - link: lib#se-gov
      id: in-first
      title: "Governance (first pass)"
      exits:
        done: s-close
    - link: lib#se-gov
      id: in-recap
      title: "Governance (recap)"
      exits:
        done: s-close
    - link: loop#se-loop
      id: in-loop
      title: "A cycle"
      exits: {}
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, in-first, s-close, in-recap]
    - title: Cycle
      id: rt-cycle
      stops: [in-loop]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
