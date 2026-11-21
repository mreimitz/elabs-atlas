---
kind: customer-pitch
template: corporate
title: Stage harness scenes
customer: "Stage"
defaults:
  transition: fade
---

--- {#s-stage-a layout=freeform}
# One platform, from source to answer
Name the three parts before the detail.
:::box{#b-sources x=0 y=16 w=28 h=60}
:::card{title="Sources" tone=neutral}
Every system of record, loaded once
:::
:::
:::box{#b-engine x=32 y=16 w=28 h=60}
### Engine {#h-engine}
:::card{#p-engine title="Model" tone=accent-2}
One model that every app reads
:::
:::

--- {#s-stage-b layout=freeform auto-animate=true}
# One platform, from source to answer
Name the three parts before the detail.
:::box{#b-sources x=0 y=16 w=20 h=40}
:::card{title="Sources" tone=neutral}
Every system of record, loaded once
:::
:::
:::box{#b-engine x=26 y=12 w=46 h=86}
#### Engine {#h-engine}
:::card{#p-engine title="Model" tone=accent}
One model that every app reads
:::
:::
:::box{#b-apps x=78 y=16 w=20 h=40}
:::card{title="Apps" tone=neutral}
Every app asks the same model
:::
:::

--- {#s-stage-c layout=title-content-light}
# Architecture
::diagram{#e-layers ref=ws/fixture-til-layers lens=visual mode=figure}
