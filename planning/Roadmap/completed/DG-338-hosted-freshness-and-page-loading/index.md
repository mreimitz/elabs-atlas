# Hosted freshness and page loading: conditional reads, one change stream, pages in one hop

## Concepts

* [Hosted freshness and page loading: conditional reads, one change stream, pages in one hop](item.md) - Revision, published-document, snapshot and design-state reads answer 304 from one version statement; one server-sent event stream per tab delivers document.changed over the existing per-reader outbox filter and replaces the one-second document poll; the remaining pollers share one 30 s cadence while the page is visible; product and project pages render each section from one request after a composed resolve, with no first-load delay; and the browser remembers answers between navigations with stale-while-revalidate.
