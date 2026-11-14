---
kind: customer-pitch
template: corporate
title: "A minimal mixed story"
customer: ""
story:
  scenes:
    - type: slide
      id: s-open
      explanation: "What the story is about and the two ways through it."
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/fixture-til-layers
      lens: technical
      explanation: "How the parts of the platform connect."
      fallback: "The architecture diagram as a picture"
      beats:
        - id: bt-src
          label: Sources
          focus: [src-1, src-2]
        - id: bt-eng
          label: Engine
          focus: [engine]
    - type: demo
      id: sc-demo
      title: "The live app"
      ref: https://example.invalid/app
      fallback: "A screenshot of the sales app"
    - type: image
      id: sc-detail
      title: "Detail: lineage"
      ref: ws/fixture-lineage-image
      alt: "Lineage from the source to the chart"
  connections:
    - id: cn-arch
      from: s-open
      to: sc-arch
      meaning: continue
      label: "The architecture"
    - id: cn-demo
      from: sc-arch
      to: sc-demo
      meaning: continue
      label: "See it live"
    - id: cn-detail
      from: sc-arch
      to: sc-detail
      meaning: explore
      label: "Lineage in detail"
      estimate: 3
    - id: cn-end
      from: sc-demo
      to: s-end
      meaning: continue
    - id: cn-short
      from: s-open
      to: s-end
      meaning: goto
      label: "Skip to the summary"
  routes:
    - id: rt-tech
      title: Technical
      audience: Architects
      default: true
      stops: [s-open, sc-arch, sc-demo, s-end]
    - id: rt-exec
      title: Executive
      audience: Executives
      stops: [s-open, s-end]
    - id: rt-arch
      title: "Architecture deep dive"
      audience: "Architects"
      stops:
        - s-open
        - sc-arch
        - sc-detail
        - sc-demo
        - s-end
      optional:
        - sc-demo
---

--- {#s-open layout=cover}
# A minimal mixed story
## Two routes through one source

--- {#s-end layout=end}
# Thank you
