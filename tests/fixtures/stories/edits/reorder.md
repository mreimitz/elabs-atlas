---
kind: customer-pitch
template: corporate
title: "Edits keep ids"
customer: ""
story:
  scenes:
    - type: image
      id: sc-detail
      title: "Detail: lineage"
      ref: ws/fixture-lineage-image
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/fixture-til-layers
      beats:
        - id: bt-src
          label: Sources
          focus: [src-1]
    - type: demo
      id: sc-demo
      title: "The live app"
      ref: https://example.invalid/app
      fallback: "A screenshot of the sales app"
  sections:
    - id: se-core
      title: "The core"
      scenes: [sc-arch, sc-demo]
      exits: [done]
  connections:
    - id: cn-core
      from: s-open
      to: se-core
      meaning: continue
    - id: cn-detail
      from: sc-arch
      to: sc-detail
      meaning: explore
      label: "Lineage in detail"
  routes:
    - id: rt-exec
      title: Executive
      stops: [s-open, s-end]
    - id: rt-tech
      title: Technical
      default: true
      stops: [s-open, se-core, s-end]
---

--- {#s-end layout=end}
# Thank you

--- {#s-open layout=cover}
# Edits keep ids
