---
kind: customer-pitch
template: corporate
title: Why do I need an analytics engine for AI?
customer: ""
surface: dark
defaults:
  transition: fade
story:
  scenes:
    - type: diagram
      id: sc-perf
      title: "Unmatched performance"
      ref: ws/diagrams/engine-performance.yaml
  sections:
    - id: se-layer
      title: "Why a semantic layer"
      scenes:
        - s-missing
        - s-layer
        - s-yours
      exits:
        - done
        - deep
      details:
        - s-reason-1
      purpose: "Show why AI needs a governed layer"
      inputs:
        - name: customer
          type: text
          label: "Customer name"
          required: true
        - name: estate
          type: asset
          label: "Their estate"
      estimate: 6
      audience: "Data leaders"
  connections:
    - id: cn-reason
      from: s-yours
      to: s-reason-1
      meaning: explore
      label: "How it reasons"
    - id: cn-cost
      from: s-reason-1
      exit: deep
      meaning: explore
      label: "What it costs"
    - id: cn-different
      from: s-layer
      to: s-different
      meaning: explore
      label: "Skip to what is different"
    - id: cn-perf
      from: s-different
      to: sc-perf
      meaning: explore
      label: "See the performance"
    - id: cn-cost-end
      from: s-end
      to: s-cost
      meaning: explore
      label: "What it costs"
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-cover, s-value, s-missing, s-layer, s-yours, s-different, s-end]

---

--- {#s-cover layout=cover artwork=cover-arcs}
# Why do I need an analytics engine for AI?
## Can't I just use an LLM on my data?
::slot{name=date}
April 2026
::notes
Customers are asking, sometimes bluntly, why they still need an analytics engine when they already have a data platform, a hyperscaler, and access to LLMs. That is the right question. Our answer is not that the engine replaces those investments. It is that it makes them work better. AI needs more than a database behind it.
::

--- {#s-value layout=title-content footnote="Source: “The Widening Value Gap”, Boston Consulting Group (September 2025)"}
# AI is everywhere. ==Value== is not.
:::columns{ratio=1:2}
:::column
::stat{value="5%" kicker="Only" label="of organizations are achieving AI value at scale" tone=accent}
:::
:::column
:::card-row{cols=2 band="The problem is the back-end"}
:::card{#c-rigid title="Rigid, Narrow Answers" tone=neutral reveal="1-"}
SQL returns only what was asked
:::
:::card{#c-frag title="Incomplete, Fragmented Data" tone=neutral reveal="1-"}
Queries miss context or require brittle joins
:::
:::card{#c-calc title="Limited Calculation Power" tone=neutral reveal="2-"}
LLMs predict text, SQL struggles with reasoning
:::
:::card{#c-cost title="Compounding Costs" tone=neutral reveal="2-"}
Every reasoning step triggers more compute
:::
:::
:::
:::
::notes
AI adoption is accelerating, but value is not keeping up. The issue is not usually the model itself. The issue is what sits behind the model. [click] When AI is connected directly to SQL-based systems, it inherits the same problems those systems already had: rigid answers, fragmented data, [click] limited calculation and compounding cost.
::

--- {#s-missing layout=title-2-content}
# What's missing is the ==trusted intelligence layer==
## Delivering key benefits that unlock the potential of AI
::slot{name=left}
::story{#e-til ref=ws/fixture-til-layers step=all mode=stepping lens=visual caption="Without an intelligence layer, AI inherits the same old SQL limitations"}
::slot{name=right}
:::feature-list
:::feature{title="Ensures that data is trusted and optimized"}
for AI consumption
:::
:::feature{title="Provides semantics for AI"}
to better understand how to use data
:::
:::feature{title="Delivers high-speed analytical calculations"}
that unlock data with context
:::
:::feature{title="Drives better AI reasoning"}
by "steering" it to deeper discoveries
:::
:::feature{title="Reduces query volumes"}
against the DW and cost per question
:::
:::
::notes
Most AI stacks are built with agents, copilots, or LLMs on top, [click] and data platforms or warehouses underneath. [click] What is missing is the layer in the middle that turns stored data into trusted, business-ready intelligence.
::

--- {#s-layer layout=title-content}
# An engine is the ==trusted intelligence layer== for AI
## Reason deeper. Cost less. Deploy faster.
:::badge-list{separator=plus}
::badge{icon=lucide/sparkles title="Better Reasoning & Insight" text="Built to support chain-of-thought reasoning"}
::badge{icon=lucide/scale title="Significantly Lower Cost" text="Fewer warehouse queries and lower cost-per-question"}
::badge{icon=lucide/database title="Re-use Your Existing Data Estate" text="Existing investments become AI-ready"}
:::
::notes
An analytics engine is the trusted intelligence layer for AI. It helps AI reason deeper, cost less, and deploy faster. We do that in three ways.
::

--- {#s-yours layout=title-content}
# Your ==trusted intelligence layer==
## Better insight & reasoning, lower cost
:::columns{ratio=3:2}
:::column
:::comparison{left="SQL-based AI" right="Engine-driven AI" highlight="Up to 75 % reduction in warehouse cost"}
:::side
- Limited reasoning
- Repeat queries
- Costly, unpredictable
:::
:::side
- In-memory calculations
- Enhanced reasoning
- No added query cost
:::
:::
:::column
:::quote-panel{name="A success story" role="Leading jewelry and accessories retailer" tone=accent}
By deploying an analytics engine on top of its warehouse, the company shifted user interaction workloads to the engine and cut data warehouse cost by 75 %.
:::
:::callout{tone=success}
**Key results** — 75 % reduction in data warehouse costs · faster performance · 100 % user adoption
:::
:::
:::
::notes
In a SQL-based architecture, every AI interaction becomes another query to your data warehouse. With an engine, data refreshes are predictable and the reasoning happens in memory.
::

--- {#s-different layout=title-content}
# What makes the engine ==different==
## The engine gives AI the trusted layer it needs for real outcomes.
:::badge-list{labels=true}
::badge{icon=lucide/shield-check title="Trusted Data Products" text="Timely, accurate, governed data sets" label="TRUST"}
::badge{icon=lucide/brain title="Analytics Engine" text="Context-rich calculation that reveals hidden relationships" label="CONTEXT"}
::badge{icon=lucide/boxes title="Agentic Experience" text="An assistant plus MCP for any AI strategy" label="FREEDOM"}
:::
::notes
The engine does not compete with data warehouses or LLMs. It makes them better by giving AI the critical intelligence layer it needs.
::

--- {#s-end layout=end artwork=end-arcs}
::slot{name=cta}
Get started now
::slot{name=contact}
example.com
::notes
The next step is not to boil the ocean. Start with one high-value use case where trusted data already exists, the business question matters, and the outcome can be measured.
::

--- {#s-reason-1 layout=title-content}
# Better reasoning & ==insight==
## Give AI not only an answer, but the means to dig deeper
:::columns{ratio=1:1}
:::column
:::card{title="Traditional stacks — answer what was asked" tone=neutral icon=lucide/alert-triangle}
Insights are limited to literal SQL responses to queries, with no surrounding perspective or context for where to go next.
:::
:::card{title="An engine — discovers what matters" tone=accent icon=lucide/check}
The analytics engine adds broader context, hidden relationships, and unexpected patterns to every answer, helping AI investigate beyond the first response.
:::
:::column
:::guidance
Drop your discovery demo here: `::image{ref=…}` of a screenshot or a short clip.
:::
:::
:::

--- {#s-cost layout=title-content}
# Significantly ==lower cost==
## Built for step-by-step reasoning
:::comparison{left="Without an engine at the back" right="With an engine" highlight="~1/6th the cost per question vs. warehouse-query-based approaches"}
:::side
- Built for transactions
- Multiple steps, re-running queries
- Excess compute
:::
:::side
- Fewer queries to the warehouse
- Incremental refinements
- Efficient in-memory processing, faster paths to answers
:::
:::

