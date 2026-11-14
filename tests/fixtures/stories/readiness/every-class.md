---
kind: customer-pitch
template: corporate
title: "Readiness: every class"
customer: Fixture
story:
  scenes:
    - type: diagram
      id: sc-gone
      title: "Gone"
      ref: ws/DIAGRAM-GONE
      fallback: "The diagram that was deleted"
    - type: diagram
      id: sc-secret
      title: "Secret"
      ref: ws/DIAGRAM-SECRET
      fallback: "A diagram only some readers may open"
    - type: demo
      id: sc-demo
      title: "Live app"
      ref: https://refuses.example/app
      fallback: "A sales app screenshot"
    - type: video
      id: sc-vid
      title: "Walkthrough"
      src: https://media.example/walkthrough.mp4
      fallback: "A still of the walkthrough"
  sections:
    - id: se-empty
      title: Nothing yet
      scenes: []
      exits: [done]
    - link: ws/LIBRARY#se-gov
      id: in-lib
      title: Governance
      exits: {}
    - link: ws/LIBRARY#se-gov
      id: in-big
      title: Governance again
      exits: {}
  routes:
    - id: rt-side
      title: Side
      stops: [s-cover, se-empty]
    - id: rt-main
      title: Main
      default: true
      stops: [sc-gone, sc-secret, sc-demo, sc-vid, in-lib, in-big, s-end]
    - id: rt-clean
      title: Clean
      stops: [s-cover, s-end]
---

--- {#s-cover}
# Ready to present

The cover slide.

--- {#s-end}
# Thank you

The closing slide.
