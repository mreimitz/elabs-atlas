---
kind: customer-pitch
template: corporate
title: "Section host"
story:
  sections:
    - id: in-gov
      title: "Governance"
      scenes:
        - s-gov-why
        - s-gov-how
      provenance: govlib#se-gov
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
    - id: cn-gov-live
      from: s-gov-how
      to: s-live
      meaning: explore
      label: "See it live"
    - id: cn-gov-done
      from: in-gov
      to: s-mid
      meaning: continue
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

--- {#s-gov-why}
# Why governance

--- {#s-gov-how}
# How it works
