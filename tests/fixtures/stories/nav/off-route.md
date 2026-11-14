---
title: Off-route
# DG-289 navigation fixture (from RS-26 study 2): a shared section that is not a route stop,
# reached by Go to, so its completion exit decides where Continue goes.
story:
  sections:
    - link: govlib#se-gov
      id: in-x
      title: "Governance (off the route)"
      exits:
        done: s-close
  connections:
    - id: cn-jump
      from: s-open
      to: in-x
      meaning: goto
      label: "Straight to governance"
  routes:
    - title: Short
      id: rt-short
      default: true
      stops: [s-open, s-close]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
