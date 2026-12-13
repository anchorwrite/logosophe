# User Management sessions and activity

User Management separates authentication records from activity. It does not claim to know whether a person currently has a browser tab or app open.

- **Valid sessions** counts unexpired, parseable browser sessions and, in companion-app projects, mobile sessions. Expired/malformed records are excluded. Mobile reviewer sessions also require their issuing link session to remain valid. An unopened test/reviewer link source is excluded; a used legacy source and separately issued browser sessions can be counted. These are authentication records, not a device count. Counts do not grant permissions or override an account block.
- **Last activity** is the newest retained, non-deleted, valid system log attributed to the user's `UserEmail`. Targeting a user in an administrator's log does not count as that user's activity. Future and malformed timestamps are excluded. The screen displays the event type and marks log activity within 15 minutes; a recent sign-out can appear with zero valid sessions. Background/server actions logged under a user can also appear: this is log activity, not proof of human presence.
- Tenant administrators see only shared users and activity from their managed tenants or general account events with no tenant. Global administrators see all retained activity for the listed user. Ordinary credential users cannot access the dashboard API.
- **Last Login** uses actual sign-in logs, ordinary browser-session creation, test-link use, and (where supported) mobile-session creation. Link creation and session expiry are not logins. The value is normalized to UTC and displayed in the browser's local timezone. Sorting compares parsed timestamps, places unknown dates last in both directions, and uses email to break ties.
- **Account status** says Blocked or Unblocked rather than implying that a valid session means an active person. Session filters say Has valid sessions / No valid sessions. The historical sign-in filter says Ever signed in / Never signed in.
- Refresh fetches a new snapshot with `no-store`. Activity coverage is limited by what the application logs and how long logs are retained. No new heartbeat or request logging is introduced; unlogged activity cannot be inferred. A null activity timestamp means no attributable retained log, not proof that the account has never been used.

No migration, secret change or session cleanup is required. This is a reporting change: existing sign-in, sign-out, onboarding, reviewer grants and revocation behavior remain in place. Do not delete old sessions merely to change the display.

## Validation

Logosophe remains web-only: no `MobileSessions` query, native-app dependency, or mobile database is added. Run these checks from `apps/worker`:

```sh
node scripts/test-user-management-activity.mjs
node scripts/test-user-session-summary.mjs
```

The SQL test exercises the real route against isolated SQLite: web/mobile or web-only counts, old sessions, unused/used reviewer links, role/tenant multiplication, recent sign-out with no sessions, actor-vs-target attribution, deleted/future logs, chronological sorting, filters, pagination, query validation and admin/tenant authorization. It verifies session and link rows remain unchanged. The UI test renders the actual summary components, including the web-only variant and recent sign-out state.

Before merging, verify the production build. After deployment, open `/dashboard/user-management`, check an account with older valid sessions, sort Last Login and Last activity in both directions, refresh, and compare the event timestamp with `/dashboard/logs`. Do not use reviewer credentials to test deletion or global session cleanup.
