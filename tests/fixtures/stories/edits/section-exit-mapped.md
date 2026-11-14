---
kind: customer-pitch
template: corporate
title: "Section host"
story:
  sections:
    - id: in-gov
      link: govlib#se-gov
      exits:
        done: s-mid
        deep: s-live
  connections:
    # The opening leads on to the middle.
    - id: cn-on
      from: s-open
      to: in-gov
      meaning: continue
    - id: cn-demo
      from: s-close
      to: s-live
      meaning: explore
      label: "See it live"
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, in-gov, s-mid, s-close]
---

--- {#s-open}
# Opening

--- {#s-mid}
# Between the sections

--- {#s-close}
# Close

--- {#s-live}
# Live demo
