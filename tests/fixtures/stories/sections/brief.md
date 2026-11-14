---
kind: customer-pitch
template: corporate
title: "Customer brief library"
story:
  scenes:
    - type: diagram
      id: sc-estate
      title: "Their estate"
      ref: ws/diagrams/customer-estate.yaml
  sections:
    - title: "Customer brief"
      id: se-brief
      scenes: [s-intro, s-ask]
      details: [sc-estate]
      exits: [done]
      purpose: "Introduce the customer and what they ask for"
      inputs:
        - name: customer
          type: text
          label: "Customer name"
          required: true
        - name: logo
          type: asset
          label: "Customer logo"
      estimate: 4
      audience: "Account team"
  connections:
    - id: cn-estate
      from: s-ask
      to: sc-estate
      meaning: explore
      label: "Their estate"
  routes:
    - title: "All"
      id: rt-lib
      default: true
      stops: [se-brief]
---

--- {#s-intro}
# Who the customer is

--- {#s-ask}
# What they ask for
