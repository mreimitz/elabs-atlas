-- DG-339 "Event types": comments, the design state and the catalog revision
-- get their own change notices, so open pages learn about them over the
-- change stream instead of polling.
--
-- * comment.changed: a thread or entry of a document changed (a new thread,
--   a reply, an edit, a deleted entry, resolve, reopen, re-attach, an
--   accepted or rejected suggestion). resource_id is the document.
-- * design.changed: a design document (theme, story template, document
--   design) got a new publication, or became a tenant default. resource_id
--   is that design document.
-- * catalog.changed: the tenant's hosted catalog version advanced
--   (`GET /api/catalog/revision`). resource_id is NULL: the version is
--   one value every signed-in person reads.
--
-- A row names IDs only, never content. Who receives each type is decided at
-- delivery time by the per-reader filter (server/managed/event-services.mjs,
-- listVisible, docs/managed-policy.md "Per-reader event filter"); the event
-- time fence of migration 087 applies to every type alike. Only the type
-- check changes; no grant changes.
ALTER TABLE public.event_outbox DROP CONSTRAINT event_outbox_type_check;
ALTER TABLE public.event_outbox ADD CONSTRAINT event_outbox_type_check CHECK (type IN (
  'document.changed','publication.created','folder.policy.changed','access.revoked','release.available',
  'comment.changed','design.changed','catalog.changed'));
