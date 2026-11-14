---
kind: customer-pitch
template: corporate
title: "Scenes without ids"
customer: ""
# the author's comment stays where it is
story:
  scenes:
    - type: diagram
      title: "The architecture"   # a trailing comment
      id: sc-000
      ref: ws/fixture-til-layers
      explanation: |
        Two lines of reader
        explanation.
      fallback: "The architecture diagram as a picture"
      beats:
        - label: Sources
          id: bt-001
          focus: [src-1, src-2]
        - focus: [engine]
          id: bt-002
    - type: demo
      ref: https://example.invalid/app
      fallback: "A screenshot of the sales app"
      id: sc-003
    - type: image
      ref: ws/fixture-lineage-image
      title: "Detail: lineage"
      id: sc-004
    - type: illustration
      ref: ws/fixture-two-paths
      beats:
        - label: Overview
          id: bt-006
          focus: [all]
      id: sc-005
  sections:
    - title: "The middle"
      id: se-007
      scenes: [s-b]
      exits: [done]
  connections:
    - from: s-a
      to: s-b
      meaning: continue
      id: cn-008
    - from: s-b
      to: s-c
      meaning: continue
      id: cn-009
  routes:
    - title: Main
      id: rt-00a
      default: true
      stops: [s-a, s-b, s-c]
---

--- {#s-a}
# A

--- {#s-b}
# B

--- {#s-c}
# C
