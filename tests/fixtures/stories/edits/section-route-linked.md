---
kind: customer-pitch
template: corporate
title: "Section host"
story:
  sections:
    - id: in-lib
      link: ws/00000000-0000-4000-8000-000000000613#rt-lib
      exits:
        done: s-close
  connections:
    # The opening leads on to the middle.
    - id: cn-on
      from: s-open
      to: s-mid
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
      stops: [s-open, s-mid, in-lib, s-close]
---

--- {#s-open}
# Opening

--- {#s-mid}
# Between the sections

--- {#s-close}
# Close

--- {#s-live}
# Live demo
