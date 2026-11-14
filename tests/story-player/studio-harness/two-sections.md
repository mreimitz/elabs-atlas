---
kind: customer-pitch
template: corporate
title: "Two sections on one route"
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
    - type: demo
      id: sc-more
      title: "A second app"
      ref: https://example.invalid/more
      fallback: "A screenshot of the second app"
    - type: demo
      id: sc-last
      title: "A third app"
      ref: https://example.invalid/last
      fallback: "A screenshot of the third app"
  sections:
    - id: se-group
      title: "Section 1"
      scenes:
        - sc-arch
        - sc-demo
      exits:
        - done
    - id: se-two
      title: "Section 2"
      scenes:
        - sc-more
        - sc-last
      exits:
        - done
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
      to: sc-more
      meaning: continue
    - id: cn-more
      from: sc-more
      to: sc-last
      meaning: continue
    - id: cn-last
      from: sc-last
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
      stops: [s-open, se-group, se-two, s-end]
    - id: rt-exec
      title: Executive
      audience: Executives
      stops: [s-open, s-end]
---

--- {#s-open layout=cover}

# A minimal mixed story

## Two routes through one source

--- {#s-end layout=end}

# Thank you
