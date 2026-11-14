---
kind: customer-pitch
template: corporate
title: Slide stepper probe
customer: "Probe"
defaults:
  transition: none
---

--- {#s-probe layout=title-content}
# Every ==step form==
## Open, closed, only and list
:::card-row{cols=4}
:::card{#c-p1 title="Open 1-" reveal="1-"}
From the first Continue on
:::
:::card{#c-p2 title="Closed 1-2" reveal="1-2"}
At the first and second only
:::
:::card{#c-p3 title="Only 2" only="2"}
At the second, no space kept
:::
:::card{#c-p4 title="List 1,3" reveal="1,3"}
At the first and third
:::
:::

--- {#s-fragments layout=title-content}
# Fragments in ==order==
- Always there
- First fragment {.fragment}
- Second fragment {.fragment}
:::incremental{depth=1}
- Third, from an incremental list
- Fourth, from an incremental list
:::

--- {#s-animate layout=title-content}
# Entrance ==animations==
:::card-row{cols=3}
:::card{#c-appear title="Appear" animate=appear reveal="1-"}
Fades in
:::
:::card{#c-up title="Slide up" animate=slide-up reveal="2-"}
Rises into place
:::
:::card{#c-grow title="Grow" animate=grow reveal="3-"}
Grows into place
:::
:::

--- {#s-fade layout=title-content transition=fade}
# Transition ==fade==
## The slide fades in over the one before
The slide before fades out while this one fades in.

--- {#s-slide layout=title-content-light transition=slide}
# Transition ==slide==
## The slide slides in from the right
Going back, it slides out to the right again.

--- {#s-zoom layout=title-content transition=zoom}
# Transition ==zoom==
## The slide zooms in
The slide before grows and fades away.

--- {#s-move-a layout=freeform}
# Auto-animate, ==before==
:::box{#b-move x=0 y=0 w=30 h=30}
:::card{title="Moves"}
From the top left
:::
:::

--- {#s-move-b layout=freeform auto-animate=true}
# Auto-animate, ==after==
:::box{#b-move x=60 y=50 w=40 h=40}
:::card{title="Moves"}
To the bottom right, larger
:::
:::

--- {#s-uncounted layout=title-content uncounted=true}
# Not ==numbered==
This slide is presented without a page number.

--- {#s-hidden layout=title-content hidden=true}
# Not ==presented==
This slide stays in the source only.

--- {#s-last layout=title-content}
# Numbered ==again==
The numbering skips the uncounted slide.

--- {#s-link layout=title-content}
# An author ==link==
Read the [template contract](https://example.com/contract) before the next slide.
