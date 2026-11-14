---
kind: customer-pitch
template: corporate
title: "Brief host"
story:
  sections:
    - link: brief#se-brief
      id: in-acme
      title: "Acme brief"
      exits:
        done: in-beta
      inputs:
        customer: "Acme Retail"
        logo: "ws/assets/acme-logo.png"
    - link: brief#se-brief
      id: in-beta
      title: "Beta brief"
      exits:
        done: in-outer
      inputs:
        logo: "beta-logo.png"
        region: "North"
    - link: outer#se-outer
      id: in-outer
      title: "Partner story"
      exits:
        done: s-close
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, in-acme, in-beta, in-outer, s-close]
---

--- {#s-open}
# Opening

--- {#s-close}
# Close
