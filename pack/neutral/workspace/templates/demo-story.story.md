---
kind: customer-pitch
template: corporate
title: "{{title}}"
customer: "{{customer}}"
story:
  scenes:
    - type: demo
      id: sc-demo
      title: "{{demo-title}}"
      ref: "{{demo-address}}"
      explanation: "{{demo-explanation}}"
      fallback: "{{demo-fallback}}"
  routes:
    - id: rt-main
      title: Main
      audience: "{{audience}}"
      default: true
      stops: [s-cover, s-setup, sc-demo, s-recap, s-end]
---

--- {#s-cover layout=cover}
# {{title}}
## {{promise}}
::slot{name=date}
{{date}}

--- {#s-setup layout=title-content}
# What you will ==see==
{{demo-setup}}
:::guidance
A demo story: set the scene, show the live demo, sum it up. The subtitle holds the promise. Plan
about 15 minutes, most of them in the demo.
:::

--- {#s-recap layout=title-content}
# What it ==means==
{{demo-recap}}
:::guidance
The demo scene before this slide opens an outside page after the presenter starts it. Its
address must start with https://. Its fallback is what the audience sees when the page cannot
be shown: describe the screenshot or recording that stands in for it.
:::

--- {#s-end layout=end}
::slot{name=cta}
{{next-step}}
::slot{name=contact}
{{contact}}
