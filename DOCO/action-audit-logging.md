# Action audit logging

The system log records who performed an action, its tenant, affected record and completion. Operational errors belong in Worker/console diagnostics. This follows Genairrator PR #510 while retaining logosophe's own APIs and data model.

## Scope and changes

The source survey covered 219 API routes and 77 pages, following helpers where a route delegates the action. Static logger references are evidence, not proof that every method/branch logs. Routine reads, stream polling and heartbeats do not acquire new audit events.

- Audit shared role, permission and grant CRUD using the authenticated actor and the actual SQL target ID. Keep these catalog writes system-administrator-only. A rejected/stale/no-row mutation does not produce a success event.
- Audit log retention changes, exports and archived purges. Tenant log requests must name an administered tenant; leaving the filter blank cannot expose the whole log.
- Pair database mutations with audit inserts where possible. Roll back data when the paired audit insert fails. Use bounded, allowlisted summaries: no passwords, tokens, message/template bodies, full requests or raw coordinates.
- Correct the legacy generic logger so authentication, media, messaging and activity events retain their requested category. Remove synthetic `logging_failure` events; leave those failures in operational output.
- Attribute Workflow settings to the authenticated administrator rather than a browser-supplied email; commit settings and audit entries together. Add the missing dashboard Workflow lifecycle and per-success remote bulk events. Existing WorkflowHistory and messaging journals remain separate.
- Record media access assignments/removals and share-link revocation with the actual actor. Preserve assignments outside a non-system actor's permitted tenants and emit tenant-specific entries without other tenants' assignment lists.
- Record subscription invitations/activation, administrator updates and deactivation, preferences and web logout. Existing profile/avatar/admin-user/messaging/publication action logging remains in place. Profile audit metadata contains changed field names rather than copied profile text.
- Compare legacy SQLite and ISO timestamps chronologically in log queries and retention logic.

This application has no Genairrator story templates, runtime character voice policy or AI spending controls; those features are not introduced by this change. Account-erasure behavior is retained.

## Reliability boundaries

An audit entry for a multi-service action is written at the existing completion boundary; it is not a distributed transaction with a remote Worker or email delivery. Existing best-effort audit callers remain best effort. Existing Workflow history and message records are retained; no message content is duplicated into the new action events. No live database writes, migrations, new Cloudflare resources or deployments are required for these changes.

## Validation and manual check

`node scripts/test-action-audit.mjs` exercises actual routes and SQL against in-memory SQLite: actor and target accuracy; blocked/stale suppression; transactional rollback; metadata privacy; event categories; operational failure separation; tenant log/media isolation; spoof-resistant settings; retention changes; and mixed timestamp ordering. Run this from the worker app directory in the Logosophe monorepo, or the Anchorwrite repository root.

In regular dev, perform one disposable role/grant or sharing change and inspect the log for the authenticated actor, correct tenant and target. As a tenant administrator, verify another tenant and an omitted tenant filter are rejected. Do not use production data for these checks.

## Archive refresh and scheduled-policy follow-up

Manual archive now refreshes both statistics and the log table. A zero-eligible run explains the retention rule; disabled archiving and failed transactions are reported as failures, even when an older server returns HTTP 200. The action button shows progress and blocks duplicate clicks.

Manual and scheduled jobs now call the same `runLogRetention` helper. With a 90-day retention and seven-day delay, records first become purge-eligible after 97 days from their timestamps. The old cron used seven days alone and could immediately delete newly archived records. The shared job commits mutations and action audits together, so an audit-write failure rolls back the archive/purge transaction. No local or production log data was changed while implementing this fix.

Validation: actual API/cron handlers against in-memory SQLite, TypeScript, and a real Radix browser fixture proving statistics/table refresh, no-eligible feedback and disabled/error handling. The browser fixture mocks every API request and sends no email. `test-log-retention.mjs` runs in the existing CI job; browser checks are manual-only.
