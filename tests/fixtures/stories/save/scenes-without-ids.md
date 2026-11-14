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
      ref: ws/fixture-til-layers
      explanation: |
        Two lines of reader
        explanation.
      fallback: "The architecture diagram as a picture"
      beats:
        - label: Sources
          focus: [src-1, src-2]
        - focus: [engine]
    - type: demo
      ref: https://example.invalid/app
      fallback: "A screenshot of the sales app"
    - type: image
      ref: ws/fixture-lineage-image
      title: "Detail: lineage"
    - type: illustration
      ref: ws/fixture-two-paths
      beats:
        - label: Overview
          focus: [all]
  sections:
    - title: "The middle"
      scenes: [s-b]
      exits: [done]
  connections:
    - from: s-a
      to: s-b
      meaning: continue
    - from: s-b
      to: s-c
      meaning: continue
  routes:
    - title: Main
      default: true
      stops: [s-a, s-b, s-c]
---

--- {#s-a}
# A

--- {#s-b}
# B

--- {#s-c}
# C
