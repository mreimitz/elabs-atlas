---
kind: customer-pitch
template: corporate
title: "Scenes and routes from other stories"
story:
  sections:
    - link: brief#s-intro
      id: in-intro
      exits:
        done: in-all
    - link: outer#rt-lib
      id: in-all
      title: "The partner library, whole"
      exits:
        done: s-close
    - link: brief#sc-estate
      id: in-estate
      title: "Their estate, reused"
      exits: {}
      inputs:
        customer: "Acme Retail"
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, in-intro, in-all, s-close]
    - title: "Estate"
      id: rt-estate
      stops: [in-estate]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
