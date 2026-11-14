-- DG-339 "Live lock notice" (owner decision 2026-11-13): a document's draft
-- lock gets its own change notice, so a viewer's page learns at once that
-- someone started or stopped editing instead of polling the lock.
--
-- * lock.changed: the holder of a document's draft lock changed (acquired
--   while free or expired, released, handed over, taken over). resource_id
--   is the document. A heartbeat that renews the holder's own live lock, a
--   takeover request and a refused hand-over write none.
--
-- A row names IDs only, never the holder. It reaches only readers who may
-- read the document's head now (the "head" rule of document.changed in
-- server/managed/event-services.mjs, listVisible, docs/managed-policy.md
-- "Per-reader event filter"). The event time fence of migration 087 applies
-- to it as to every type. Only the type check changes; no grant changes.
ALTER TABLE public.event_outbox DROP CONSTRAINT event_outbox_type_check;
ALTER TABLE public.event_outbox ADD CONSTRAINT event_outbox_type_check CHECK (type IN (
  'document.changed','publication.created','folder.policy.changed','access.revoked','release.available',
  'comment.changed','design.changed','catalog.changed','inbox.changed','lock.changed'));
