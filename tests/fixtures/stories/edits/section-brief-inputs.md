---
kind: customer-pitch
template: corporate
title: "Section host"
story:
  sections:
    - id: in-brief
      link: brief#se-brief
      exits:
        done: s-close
      inputs:
        customer: "Acme Retail"
        logo: "ws/assets/acme-logo.png"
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
      stops: [s-open, s-mid, in-brief, s-close]
---

--- {#s-open}
# Opening

--- {#s-mid}
# Between the sections

--- {#s-close}
# Close

--- {#s-live}
# Live demo
