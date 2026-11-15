---
type: "Source Reference"
title: "External references for the hosted read path validation"
description: "Published patterns the concept output validates against: set-based authorization, batching, conditional requests, push, request waterfalls and query budgets."
resource: "https://www.usenix.org/conference/atc19/presentation/pang"
tags: ["research", "source", "RS-28"]
timestamp: "2026-11-08T10:13:54Z"
status: "captured"
---

# External references for the hosted read path validation

## Provenance

Web search on 2026-11-08; each entry paraphrases the point used in the [concept output](../outputs/2026-11-08-hosted-read-path-concept.md).

- **Zanzibar** (Pang et al., USENIX ATC 2019, https://www.usenix.org/conference/atc19/presentation/pang): Google's authorization service for Drive, YouTube and others stores relation tuples, answers checks and list expansions over a consistent snapshot ("zookie"), and serves at p95 under 10 ms through caching; groups are first-class ACL members. Used for V1 and V8.
- **Oso list filtering** (https://www.osohq.com/docs/develop/enforce/list-filtering, https://www.osohq.com/post/django-list-view): answer "what can this user see" with one filtered query instead of authorizing each item; a per-item yes/no "only enables filtering a collection of records that are already in the application". Used for V1.
- **GitLab project authorizations** (https://gitlab.com/gitlab-org/gitlab-ce/blob/333e39d4923b285dce21c65f2923f132c36f5bf7/app/models/project_authorization.rb, https://gitlab.com/gitlab-org/gitlab/-/merge_requests/234950): the effective access of a user to every project is materialized and refreshed when membership changes, because recomputing the recursive group inheritance per request was too slow; the refresh diffs rows instead of rewriting them. Used for V1 and the scale-up path in 5.1.
- **DataLoader / N+1** (https://graphql.org/learn/best-practices/#batching-and-caching): batch the keys one request needs into one read and cache per request. Used for V2.
- **Query-count assertions** (Django `assertNumQueries`, https://docs.djangoproject.com/en/stable/topics/testing/tools/#django.test.TransactionTestCase.assertNumQueries; pytest-django `django_assert_max_num_queries`, https://pytest-django.readthedocs.io/en/latest/helpers.html#django-assert-max-num-queries): tests pin the number of statements a code path may issue. Used for V4 and 5.7.
- **RFC 9110 conditional requests** (https://www.rfc-editor.org/rfc/rfc9110#name-conditional-requests): `If-None-Match` with an entity tag; 304 carries no body. Used for V5.
- **PostgreSQL LISTEN/NOTIFY** (https://www.postgresql.org/docs/current/sql-notify.html): notifications are delivered on commit, are not durable, and need a dedicated listening connection; a cursor over a durable table covers catch-up. Used for V6 and the call in section 8.
- **TanStack Query, Request Waterfalls** (https://tanstack.com/query/latest/docs/framework/react/guides/request-waterfalls): fetch independent data in parallel; for dependent requests "change the API so one request returns what you need"; diagnose with the browser's network tab. Used for V7 and 5.6.
- **Closure table versus recursive CTE** (general database practice, consulted 2026-11-08): a recursive CTE is adequate for shallow trees; a closure or path table pays off for deep, read-heavy hierarchies. Atlas's trees are shallow (depth cap 64, 192 folders in production), so the output keeps the recursive CTE plus the in-memory tree.

## Local artifact

None stored; the links above are the sources. Search results were read in the session on 2026-11-08.
