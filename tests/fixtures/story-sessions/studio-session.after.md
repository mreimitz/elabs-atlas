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
      title: "How the platform fits together"
      ref: ws/fixture-til-layers
      lens: technical
      explanation: "How the parts of the platform connect."
      notes: "Pause on the engine before the demo."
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
      explanation: "Try the app the way a sales lead would."
      fallback: "A screenshot of the sales app"
    - type: diagram
      id: sc-flow
      title: "Data flow"
      ref: ws/00000000-0000-4000-8000-000000000001
      lens: visual
  sections:
    - id: se-more
      title: "More detail"
      scenes: []
      exits:
        - done
    - id: in-gov
      link: govlib#se-gov
      exits:
        done: sc-arch
        deep: s-end
    - id: in-brief
      link: brief#se-brief
      exits:
        done: in-gov
      inputs:
        customer: "Acme Retail"
    - id: se-core
      title: "The core"
      scenes:
        - sc-arch
        - sc-demo
      exits:
        - done
  connections:
    - id: cn-arch
      from: s-open
      to: in-brief
      meaning: continue
      label: "The architecture"
    - id: cn-demo
      from: sc-arch
      to: sc-demo
      meaning: continue
      label: "See it live"
    - id: cn-detail
      from: sc-arch
      to: sc-demo
      meaning: explore
      label: "Lineage in detail"
      estimate: 3
    - id: cn-end
      from: sc-demo
      to: s-end
      meaning: continue
      label: "Wrap up"
  routes:
    - id: rt-tech
      title: Technical
      audience: Architects
      default: true
      stops: [s-open, in-brief, in-gov, sc-demo, sc-arch, sc-flow, se-more, s-end]
    - id: rt-exec
      title: Executive
      audience: Executives
      stops: [s-open, sc-arch]
    - id: rt-arch
      title: "Architecture deep dive"
      audience: "Architects"
      stops:
        - s-open
        - sc-arch
        - sc-demo
        - s-end
      optional:
        - sc-demo
---

--- {#s-open layout=cover}
# Why this story
## Two routes through one source

--- {#s-end layout=end}
# Thank you
