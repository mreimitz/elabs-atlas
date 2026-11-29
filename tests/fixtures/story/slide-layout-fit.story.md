---
kind: internal-update
template: deck-rebuild
title: Sample platform layout checks
team: "Team A"
---

--- {#s-stretch layout=title-content}
# Three rows share the height
## A stretched column hands each child an equal share
:::box{x=0 y=0 w=40 h=90}
<div class="u-col u-stretch u-fill u-gap-2 t-caption u-bold">
<div class="pr-tile pr-fill-steel u-col u-middle u-center">Sample platform</div>
<div class="pr-tile pr-fill-leaf u-col u-middle u-center">Team A services</div>
<div class="pr-tile pr-fill-lagoon u-col u-middle u-center">Shared data</div>
</div>
:::
:::box{x=45 y=0 w=40 h=90}
<div class="u-grid-2 u-gap-2 u-fill t-caption u-bold">
<div class="pr-tile pr-fill-steel u-col u-middle u-center">Grid cell one</div>
<div class="pr-tile pr-fill-leaf u-col u-middle u-center">Grid cell two</div>
</div>
:::

--- {#s-middle layout=title-content}
# A panel centres along its column
## u-middle on a tile, beside the row workaround it replaces
:::box{x=0 y=0 w=30 h=60}
<div class="pr-tile pr-fill-steel u-fill u-middle u-center t-caption u-bold">Sample platform</div>
:::
:::box{x=35 y=0 w=30 h=60}
<div class="pr-tile pr-fill-leaf u-fill u-row u-middle t-caption u-bold"><div class="u-fill u-center">Team A</div></div>
:::
:::box{x=70 y=0 w=30 h=60}
<div class="pr-tile pr-fill-lagoon u-fill u-col u-middle u-center t-caption u-bold">Shared data</div>
:::

--- {#s-fit layout=title-content}
# Sample platform at a glance
## A wide marketecture fitted to the content region
::diagram{ref=ws/sample-platform fit=region}

--- {#s-fit-light layout=title-content surface=light}
# Sample platform on the light surface
## The same drawing, fitted, on the light ground
::diagram{ref=ws/sample-platform fit=region}

--- {#s-plain layout=title-content}
# Sample platform as before
## Without fit the embed draws as it always has
::diagram{ref=ws/sample-platform}
