---
kind: customer-pitch
template: corporate
title: Why do I need an analytics engine for AI?
customer: ""
surface: dark
defaults:
  transition: fade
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

--- {#s-legal layout=title-content internal=false}
# Legal Disclaimer
## Product roadmaps
<div class="t-small">
<p>Product roadmaps provide a general overview of our anticipated product direction as of the date hereof. The vendor undertakes no intention or obligation to update or revise any forward-looking statements contained herein, whether as a result of new information, future events or otherwise.</p>
<p>The information in this document is proprietary information of the vendor and is not to be used for any purpose other than to provide customers, prospective customers, partners and strategic partners with a general overview of our product direction. Any features or functionality described in this document may change at any time.</p>
<p>Roadmap information should not be relied on in making a purchasing decision, as the development, release, and timing of any features or functionality described for the vendor's products remains at our sole discretion.</p>
</div>
::notes
This must be presented to all customers when discussing future capabilities. Do not remove or hide.
::

--- {#s-appendix layout=appendix hidden=true}
# Appendix

--- {#s-reason-1 layout=title-content hidden=true}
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

--- {#s-reason-2 layout=title-content hidden=true}
# Better reasoning & ==insight==
## Answer more types of questions, together
:::comparison{left="Text to SQL" right="Engine"}
:::side
- Analytical — simple questions from a dataset
:::
:::side
- Analytical · Unstructured · General · Compound · Ambiguous · Speculative · Blind spots
:::
:::

--- {#s-cost layout=title-content hidden=true}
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

--- {#s-estate layout=title-2-content hidden=true}
# Re-use Your ==Existing Data Estate==
## Your existing data estate is an asset that AI can immediately use
::slot{name=left}
:::step-list{direction=column}
:::step{title="Trusted Analytics"}
:::
:::step{title="Curated Data Sets"}
:::
:::step{title="Business Logic & Semantics"}
:::
:::step{title="Security & Governance"}
:::
:::
::slot{name=right}
:::feature-list
:::feature{title="Engine-backed AI reuses what you've built"}
Data files, analytics apps, business logic, security, governance, and lineage become the institutional memory AI needs.
:::
:::feature{title="Faster deployment"}
Use existing apps, logic, and governed data
:::
:::feature{title="Lower risk"}
Trusted definitions and governance carry over
:::
:::feature{title="Higher ROI"}
Compound value on prior analytics investment
:::
:::

--- {#s-barc layout=title-content footnote="* 100 indicates the established reference value for the test, not a perfect score."}
# Unmatched ==performance==
## The engine outperforms a query-based tool in an independent benchmark
:::columns{ratio=3:2}
:::column
:::stat-grid{cols=3 rows=2}
::stat{value="3X" label="faster response times than the query-based tool" tone=accent}
::stat{value="30%" label="less user interactions than the query-based tool" tone=accent}
::stat{value="2X" label="the sessions completed at scale" tone=accent}
::stat{value="<2.2 s" label="for every context change (filters)" tone=highlight}
::stat{value="0%" label="performance impact when scaled" tone=highlight}
::stat{value="100*" label="productivity and scalability reference" tone=highlight}
:::
:::column
:::callout{tone=info}
**Overview** — An independent analyst benchmarked both tools under real-world conditions, measuring productivity and scalability.
:::
:::callout{tone=success}
**Key takeaways** — The engine delivered consistently fast and predictable performance across all concurrency levels; the query-based tool showed inconsistent response times under load.
:::
:::
:::
::notes
Performance is not a side issue anymore. With agentic AI, a single agent can generate hundreds of queries or reasoning steps. In the benchmark, the engine delivered approximately three times faster response times.
::

--- {#s-paths layout=title-content hidden=true}
# Two paths. One ==trusted intelligence foundation==.
## Delivering the back-end power AI needs to shine
::diagram{#e-paths ref=ws/fixture-two-paths lens=visual mode=figure}
