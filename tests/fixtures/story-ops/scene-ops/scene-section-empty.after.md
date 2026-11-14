---
kind: customer-pitch
template: corporate
title: "A new story"
customer: ""
story:
  sections:
    - id: se-first
      title: "First part"
      scenes: []
      exits:
        - done
  routes:
    - id: rt-default
      title: "Main"
      default: true
      stops:
        - se-first
---
