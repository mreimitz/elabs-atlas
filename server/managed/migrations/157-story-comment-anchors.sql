-- rollback: add-only
-- Comments on a story's slides, scenes and connections (DG-229): additive.
-- The two anchor checks of 151 admit the kinds 'slide', 'scene' and
-- 'connection' (server/managed/comment-anchors-story.mjs). An element or rect
-- anchor on a story keeps its kind. No table, column or row changes. Older
-- code keeps working: it never offers these anchors, so it neither writes nor
-- reads such a thread. Earlier checksums are unchanged.
LOCK TABLE public.comment_threads IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.comment_threads
  DROP CONSTRAINT comment_threads_anchor_check,
  ADD CONSTRAINT comment_threads_anchor_check CHECK (jsonb_typeof(anchor) = 'object' AND anchor->>'kind' IN ('element','rect','story','text','block','chart','embed','entry','whiteboard','row','slide','scene','connection') AND octet_length(anchor::text) <= 4096),
  DROP CONSTRAINT comment_threads_published_anchor_check,
  ADD CONSTRAINT comment_threads_published_anchor_check CHECK (published_anchor IS NULL OR (jsonb_typeof(published_anchor) = 'object' AND published_anchor->>'kind' IN ('element','rect','story','text','block','chart','embed','entry','whiteboard','row','slide','scene','connection') AND octet_length(published_anchor::text) <= 4096));
