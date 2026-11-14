---
kind: customer-pitch
template: corporate
title: "Section host"
story:
  scenes:
    - type: diagram
      id: sc-acme-estate
      title: "Their estate"
      ref: ws/diagrams/customer-estate.yaml
  sections:
    - id: in-brief
      title: "Customer brief"
      scenes:
        - s-acme-intro
        - s-acme-ask
      details:
        - sc-acme-estate
      provenance: brief#se-brief
  connections:
    # The opening leads on to the middle.
    - id: cn-on
      from: s-open
      to: s-mid
      meaning: continue
    - id: cn-demo
      from: s-close
      to: s-live
      meaning: explore
      label: "See it live"
    - id: cn-acme-estate
      from: s-acme-ask
      to: sc-acme-estate
      meaning: explore
      label: "Their estate"
    - id: cn-acme-done
      from: in-brief
      to: s-close
      meaning: continue
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, s-mid, in-brief, s-close]
---

--- {#s-open}
# Opening

--- {#s-mid}
# Between the sections

--- {#s-close}
# Close

--- {#s-live}
# Live demo

--- {#s-acme-intro}
# Who the customer is

--- {#s-acme-ask}
# What they ask for
