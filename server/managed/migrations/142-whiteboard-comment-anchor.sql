-- rollback: add-only
-- Comments on a whiteboard (DG-541): additive. The two anchor checks of 040
-- admit the kind 'whiteboard': one object, one frame or one area of a board,
-- with its place in board units (server/managed/comment-anchors-whiteboard.mjs).
-- No table, column or row changes. Older code keeps working: it never offers
-- comments on a whiteboard, so it neither writes nor reads such a thread.
-- Earlier checksums are unchanged.
LOCK TABLE public.comment_threads IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.comment_threads
  DROP CONSTRAINT comment_threads_anchor_check,
  ADD CONSTRAINT comment_threads_anchor_check CHECK (jsonb_typeof(anchor) = 'object' AND anchor->>'kind' IN ('element','rect','story','text','block','chart','embed','entry','whiteboard') AND octet_length(anchor::text) <= 4096),
  DROP CONSTRAINT comment_threads_published_anchor_check,
  ADD CONSTRAINT comment_threads_published_anchor_check CHECK (published_anchor IS NULL OR (jsonb_typeof(published_anchor) = 'object' AND published_anchor->>'kind' IN ('element','rect','story','text','block','chart','embed','entry','whiteboard') AND octet_length(published_anchor::text) <= 4096));
