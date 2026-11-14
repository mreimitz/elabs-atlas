-- DG-339 "Event types": a person's inbox gets its own change notice, so an
-- open page learns about a new or changed inbox entry over the change stream
-- instead of polling.
--
-- * inbox.changed: an inbox entry of one person was written (a new entry, a
--   burst join that makes an entry unread again) or marked read.
--   resource_id is that person's subject id (the recipient), never a
--   document, a sender or the entry itself.
--
-- A row names IDs only, never content. It reaches only the person it names
-- (the "self" rule of server/managed/event-services.mjs, listVisible,
-- docs/managed-policy.md "Per-reader event filter"); a row naming no one
-- reaches no one. The event time fence of migration 087 applies to it as to
-- every type. Only the type check changes; no grant changes.
ALTER TABLE public.event_outbox DROP CONSTRAINT event_outbox_type_check;
ALTER TABLE public.event_outbox ADD CONSTRAINT event_outbox_type_check CHECK (type IN (
  'document.changed','publication.created','folder.policy.changed','access.revoked','release.available',
  'comment.changed','design.changed','catalog.changed','inbox.changed'));
