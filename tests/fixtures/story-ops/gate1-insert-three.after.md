---
kind: customer-pitch
template: corporate
title: "A new story"
customer: ""
story:
  scenes:
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/00000000-0000-4000-8000-000000000001
  routes:
    - id: rt-default
      title: "Main"
      default: true
      stops:
        - s-intro
        - s-why
        - sc-arch
---

--- {#s-intro layout=cover}
# Introduction

--- {#s-why layout=title-content}
# Why it matters
