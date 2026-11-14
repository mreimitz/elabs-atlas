---
kind: customer-pitch
template: corporate
title: "Two ways through: AI analysis"
# the owner's note: keep this comment
customer: ""
defaults:
  transition: fade
story:
  scenes:
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: atlas:diagrams/ai-stack
      fallback: "The AI stack diagram"
      beats:
        - label: Sources
          focus: [src-1, src-2]
        - label: Engine
          focus: [engine]
    - type: demo
      id: sc-demo
      title: "Live app"
      ref: https://example.invalid/app
      fallback: "A sales app screenshot"
    - type: image
      id: sc-lineage
      title: "Detail: lineage"
      ref: atlas:images/lineage
      fallback: "Lineage picture"
  connections:
    - from: s-cover
      to: sc-arch
      meaning: continue
      label: "Technical path"
    - from: sc-arch
      to: sc-lineage
      meaning: explore
      label: "See lineage"
    - from: s-cover
      to: s-end
      meaning: goto
      label: "Short path"
  routes:
    - title: Technical
      default: true
      stops: [s-cover, sc-arch, sc-demo, s-end]
    - title: Executive
      stops: [s-cover, s-end]
---

--- {#s-cover layout=cover}
# Two ways through
## Pick a path

--- {#s-end layout=end}
# Thank you
