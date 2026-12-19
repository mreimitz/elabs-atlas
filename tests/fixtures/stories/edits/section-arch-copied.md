---
kind: customer-pitch
template: corporate
title: "Architecture host"
story:
  scenes:
    - type: diagram
      id: sc-host-arch
      title: "The architecture"
      ref: ws/diagrams/architecture.yaml
      fallback: "The architecture as a picture"
  sections:
    - id: in-arch
      title: "Architecture"
      scenes:
        - s-host-why
        - sc-host-arch
      provenance: diaglib#se-arch
  connections:
    - id: cn-arch-done
      from: in-arch
      to: s-close
      meaning: continue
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

--- {#s-host-why}
# Why the architecture matters
