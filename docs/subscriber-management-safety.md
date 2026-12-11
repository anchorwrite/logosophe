# Subscriber and account management safety

Subscriber Add creates an invitation with the existing tenant defaults. It does not verify email or replace another subscriber's memberships. Existing subscribers must use Update; duplicate Add requests return 409. Existing non-subscriber roles are retained.

Subscriber Update includes inactive records, loads existing memberships before enabling Save, provides a load retry, and keeps email and verification fields immutable through the general update endpoint. Active, verification and bans determine subscription capability; additional roles survive activation and deactivation.

Unsubscribe retains the subscriber, account and basic membership records, clears subscriber verification/proofs, and revokes only subscription capability. Hard subscriber removal erases subscriber-owned content, workflows, membership and GPS records while retaining the sign-in account, its sessions, preferences and sign-in proofs. D1 changes run in a transaction; backing storage is cleaned before database rows are removed, so storage failures retain data for retry.

Full User Management deletion is global-admin-only and supports subscriber/tenant records that do not yet have a sign-in account. Credentials users still use Admin Users. Full deletion removes account sessions, email proofs and owned data while preserving unrelated owners and shared objects.

Logosophe uses web-only schema-aware cleanup. There is no PanScan binding, Apple revocation flow, native session requirement, vector index or story-agent dependency. Its existing web subscription confirmation and welcome-email flows are unchanged. Administrative audit logs are retained.

Run `yarn workspace worker test:unit` from the repository root; CI also runs this before its normal build.
