-- DG-217: collaboration statistics. Daily totals of what happened on each
-- asset, by each person and on the whole platform, rolled up once per
-- completed UTC day by server/managed/stats-rollup.mjs. The rows are derived
-- data: a day is rolled up again (DELETE then INSERT in one transaction) to
-- the same numbers from the same sources, and the routes compute today live
-- with the same statements.
--
-- A day is a UTC calendar day. The sources, per day D (D 00:00Z inclusive to
-- D+1 00:00Z exclusive):
-- - views: public.asset_views rows with own = false whose started_at falls
--   on D, split by channel (views_user, views_mcp). The owner's own draft
--   views are never counted.
-- - unique_viewers: distinct asset_views.viewer_id of those rows.
-- - assets_viewed (per person): distinct asset_views.document_id of those rows.
-- - comments_created: public.comment_entries whose created_at falls on D (a
--   thread's first entry and every reply; a later deletion keeps the count),
--   by the thread's document_id (asset) or the entry's author_id (person).
-- - comments_resolved: public.comment_threads with status = 'resolved' whose
--   resolved_at falls on D, by document_id (asset) or resolved_by (person). A
--   thread reopened before its day is rolled up is not counted.
-- - revisions: public.revisions whose created_at falls on D, by document_id
--   (asset) or actor_id (person).
-- - active_users (platform): distinct people who on D viewed (non-own), wrote
--   a comment entry, resolved a thread or saved a revision.
--
-- Only days with activity have rows in the three daily tables; a day is
-- complete when stats_rollup_days has its row (rolled_at is when). Additive:
-- four new tables and four indexes on the source timestamps; no existing
-- table, row or checksum changes.
CREATE TABLE public.stats_asset_daily (
  day date NOT NULL,
  document_id uuid NOT NULL REFERENCES public.documents(id),
  views_user integer NOT NULL CHECK (views_user >= 0),
  views_mcp integer NOT NULL CHECK (views_mcp >= 0),
  unique_viewers integer NOT NULL CHECK (unique_viewers >= 0),
  comments_created integer NOT NULL CHECK (comments_created >= 0),
  comments_resolved integer NOT NULL CHECK (comments_resolved >= 0),
  revisions integer NOT NULL CHECK (revisions >= 0),
  PRIMARY KEY (day, document_id)
);
CREATE INDEX stats_asset_daily_document ON public.stats_asset_daily(document_id, day);

CREATE TABLE public.stats_user_daily (
  day date NOT NULL,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  views_user integer NOT NULL CHECK (views_user >= 0),
  views_mcp integer NOT NULL CHECK (views_mcp >= 0),
  assets_viewed integer NOT NULL CHECK (assets_viewed >= 0),
  comments_created integer NOT NULL CHECK (comments_created >= 0),
  comments_resolved integer NOT NULL CHECK (comments_resolved >= 0),
  revisions integer NOT NULL CHECK (revisions >= 0),
  PRIMARY KEY (day, subject_id)
);
CREATE INDEX stats_user_daily_subject ON public.stats_user_daily(subject_id, day);

CREATE TABLE public.stats_platform_daily (
  day date PRIMARY KEY,
  views_user integer NOT NULL CHECK (views_user >= 0),
  views_mcp integer NOT NULL CHECK (views_mcp >= 0),
  unique_viewers integer NOT NULL CHECK (unique_viewers >= 0),
  active_users integer NOT NULL CHECK (active_users >= 0),
  comments_created integer NOT NULL CHECK (comments_created >= 0),
  comments_resolved integer NOT NULL CHECK (comments_resolved >= 0),
  revisions integer NOT NULL CHECK (revisions >= 0)
);

CREATE TABLE public.stats_rollup_days (
  day date PRIMARY KEY,
  rolled_at timestamptz NOT NULL
);

-- The rollup and the live day read their sources by time range.
CREATE INDEX asset_views_started ON public.asset_views(started_at) WHERE own = false;
CREATE INDEX comment_entries_created ON public.comment_entries(created_at);
CREATE INDEX comment_threads_resolved ON public.comment_threads(resolved_at) WHERE status = 'resolved';
CREATE INDEX revisions_created ON public.revisions(created_at);

REVOKE ALL ON public.stats_asset_daily FROM PUBLIC;
REVOKE ALL ON public.stats_user_daily FROM PUBLIC;
REVOKE ALL ON public.stats_platform_daily FROM PUBLIC;
REVOKE ALL ON public.stats_rollup_days FROM PUBLIC;
