# Tenant, Workflow and access-management follow-ups

## Behavior

- The signed-in identity supplies Workflow senders and administrator scope. Browser-supplied user emails, global-admin flags and tenant lists do not authorize operations.
- OAuth tenant administrators need an administrative role on a current membership. Credentials-based tenant administrators keep administration of their assigned tenants without subscribing. Ordinary verified subscribers can use their member tenants, while non-subscribers cannot acquire content access just by holding a content role.
- Dashboard navigation exposes appropriate tenant functions; system-only pages have server guards. Administrators can assign ordinary local roles, while global access-catalog changes stay system-only.
- Workflow dashboard list, history, details, transitions, statistics, reports, health and settings run against this application's D1. There is no legacy Workflow Worker URL or email-as-Bearer transport. Health reports measured counts and latency; unmeasured metrics are explicitly unavailable.
- Roles, permissions and grants use explicit validated commands, confirmation dialogs, stable IDs, reserved built-in identities, reference-aware deletion and transactional action audits. The permissions framework remains available for future entitlement policies; this PR introduces no monetization.
- Direct Workflow send validates the stored tenant, current subscription/admin scope, participation and referenced media/share links. Audit entries identify the real actor and omit message contents.

## Validation and development

Run from `apps/worker/`:

```sh
node scripts/test-tenant-workflow-access.mjs
node scripts/test-d1-query-result.mjs
node scripts/test-action-audit.mjs
node scripts/test-log-retention.mjs
```

These checks use in-memory SQLite and mocks. They do not create cloud resources, send email, alter dev/production data or deploy. Browser regression `node scripts/test-access-management-ui.mjs` runs from Anchorwrite; it also accepts a Logosophe `apps/worker` path to test that application's installed React/Radix versions without adding dependencies to Logosophe.

The installed Better Auth D1 dialect already returns `numAffectedRows`. Its insert/update/delete regression confirms current affected-row results with no deprecated `numUpdatedOrDeletedRows` warning. No dependency upgrade or warning suppression is introduced. Restart an older dev process after updating the checkout; if the warning remains, capture the stack from that process before changing dependencies.

Keep this PR open for review. Do not merge or deploy until authorized. Existing local user files are excluded from the commit.

## Logosophe subscription emails

Verification looks up only the presented, unexpired proof and rejects unknown/expired/used links without searching unrelated subscribers. Activation, subscriber-role reconciliation and audit are atomic, preserve existing elevated roles and memberships, and reject blocked accounts. Resends require the subscriber's own authenticated session or a system administrator, enforce same-origin requests and a cooldown, and reuse a valid proof. The initial selected language and trusted application origin are captured for verification and welcome mail. Welcome delivery has a durable claim to prevent duplicate sends.

New additive schema: `packages/database/migrations/managed/0041_subscription_email_state.sql`. The deployment workflow applies it after the recovery bookmark and before deploying code. No production migration has been applied by this PR.

From the repository root, run `yarn dev` as usual. The worker workspace first runs `yarn db:migrate` against its existing local D1 state, then starts Next.js on port 3001. The same sequence runs with `yarn workspace worker dev` or `yarn dev` from `apps/worker`. Wrangler lists pending changes and records successful applications in `d1_migrations`, so later restarts skip applied migrations. A migration failure prevents the dev server from starting. Wrangler's normal local confirmation prompt may appear when changes are pending.

`yarn db:migrate` applies pending local migrations separately, and `yarn db:migrations:list` lists them. The target is explicitly `--local`; these commands do not deploy or migrate production. They use the same `apps/worker/.wrangler/state` database as Next.js's existing Cloudflare development integration.

The managed directory begins with additive migrations 0040 and 0041. It deliberately excludes the historical SQL files in the parent directory, including table-drop and alternate-baseline scripts. Add future forward migrations to the managed directory. This assumes the existing Logosophe local database; it does not replay the old baseline or create a disposable database. Existing manually applied 0040/0041 schemas are safe to adopt because both scripts use `IF NOT EXISTS`; actual successful applications are then recorded by Wrangler.

The focused automated check is `node scripts/test-subscription-safety.mjs` from `apps/worker`. `node scripts/test-dev-migrations.mjs` from the repository root verifies the real Yarn startup chain using fake local executables and in-memory SQLite; it starts no server and creates no D1 resource.

The account owner has completed the Forge transition; [Resend Forge](./RESEND_FORGE.md) retains the configuration guidance and records completion. The obsolete email Worker and URL secret remain retired, and the shared Logosophe D1 is retained.

### Verification page rendering

The verification route loads its five-language copy on the server and passes it to the client. Server markup and the first browser render therefore use the same strings, independent of shared i18n initialization. The client reuses one pending request per mounted token when development Strict Mode repeats effects, preventing a second consumed-proof response from overwriting success. Success and error bodies are localized, shown once, and navigation retains the route language. Invalid/replayed proofs remain rejected by the server; rendering does not weaken proof validation.

`node scripts/test-verification-page.mjs` from `apps/worker` checks route-language SSR and request parsing in CI. For the full local browser check, use `node scripts/test-verification-page.mjs --browser /path/to/project-with-playwright` with the existing Anchorwrite browser-test installation. It hydrates actual server markup in development Strict Mode across all five languages and mocks every API response. These checks send no email, consume no real tokens and change no accounts.

### Saved language restoration

Account preferences now restore the page language and localized URL together. Footer and Preferences language changes share the same behavior for signed-in and anonymous users, preserving the page, query, and fragment. Startup no longer writes stale browser defaults over saved account preferences; theme-only saves do not overwrite language. The root layout owns the single preferences provider. Anonymous visitors retain an explicitly localized URL, and restoring account preferences never redirects one-use verification links.

Checks: `node scripts/test-language-preferences.mjs` (included in existing CI) and optional `node scripts/test-language-preferences.mjs --browser /path/to/existing-playwright-project`. Browser fixtures exercise the real provider in development Strict Mode with mocked APIs in all five languages, including saved preferences, reload, stale browser storage and delayed responses. No live account changes or email delivery.
