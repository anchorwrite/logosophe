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

New additive schema: `packages/database/migrations/0041_subscription_email_state.sql`. The deployment workflow applies it after the recovery bookmark and before deploying code. This PR has not applied it to any live database. Before testing in your existing regular local database, run from the repository root:

```sh
yarn wrangler d1 execute logosophe --local --config apps/worker/wrangler.jsonc --file packages/database/migrations/0041_subscription_email_state.sql
```

Then restart the regular development server and test subscription with your own account. The focused automated check is `node scripts/test-subscription-safety.mjs` from `apps/worker`.

The account owner has completed the Forge transition; [Resend Forge](./RESEND_FORGE.md) retains the configuration guidance and records completion. The obsolete email Worker and URL secret remain retired, and the shared Logosophe D1 is retained.
