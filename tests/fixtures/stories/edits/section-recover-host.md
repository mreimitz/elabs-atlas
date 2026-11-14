---
kind: customer-pitch
template: corporate
title: "Recovery host"
story:
  sections:
    - id: in-gov
      # Its source, the governance library, was withdrawn.
      title: "Governance"
      link: govlib#se-gov
      exits:
        done: s-mid
        deep: s-live
    # The brief leads into governance on the short route.
    - id: in-brief
      title: "Customer brief"
      link: brief#se-brief
      exits:
        done: in-gov
      inputs:
        customer: "Acme Retail"
        logo: "ws/assets/acme-logo.png"
  connections:
    # The opening leads on to governance.
    - id: cn-on
      from: s-open
      to: in-gov
      meaning: continue
    - id: cn-again
      from: s-live
      to: in-gov
      meaning: goto
      label: "Back to governance"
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
    - title: "Short"
      id: rt-short
      stops:
        - in-brief
        - in-gov
        - s-mid
      optional: [in-gov]
  layout:
    s-open: {x: 0, y: 0}
    in-gov: {x: 200, y: 0}
    in-brief: {x: 200, y: 160}
---

--- {#s-open}
# Opening

--- {#s-mid}
# Between the sections

--- {#s-close}
# Close

--- {#s-live}
# Live demo
