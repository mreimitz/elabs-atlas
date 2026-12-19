---
kind: customer-pitch
template: corporate
title: "Architecture host"
story:
  sections:
    - id: in-arch
      link: diaglib#se-arch
      exits:
        done: s-close
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, in-arch, s-close]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
