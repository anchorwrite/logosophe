# Activating Resend Forge for logosophe.com

Source: https://resend.com/features/forge (checked 2026-12-28).

The legacy-infrastructure banner is an account/domain configuration notice. Resend says Forge uses the same sending API; Logosophe keeps its existing Resend key and sender. No provider replacement or application deployment is required to activate it.

## Current status

The account owner confirmed that the Forge transition is complete. No further activation action is required for this PR. The steps below are retained as a reference. DNS and Resend settings were changed by the owner, not by this implementation.

## Activation reference

1. In Resend, open Domains, choose `logosophe.com`, and open its Configuration tab.
2. Find **Activate Resend Forge**. Copy the exact DNS record Resend displays for this domain.
3. Add that record at the domain's authoritative DNS provider, using the displayed record type, host, value and other settings. Do not guess these values. Retain unrelated DNS records, including the existing receiving-mail MX records; this is not a mailbox-provider migration.
4. Return to Resend and verify the record. Successful verification makes the domain eligible; onboarding then happens automatically after Resend's sender-reputation checks. Eligibility is not a promise of immediate activation.
5. Check the domain's status, then test contact, tenant application, verification and welcome mail. Inspect Resend's delivery records and the receiving inboxes.

Forge currently routes messages with open or click tracking enabled through the legacy engine. Therefore some messages can still use that engine after activation. Resend also provides automatic delivery fallback. Do not change tracking settings merely to hide the banner without deciding whether those measurements are needed.

No DNS or Resend account setting has been changed by this PR. The project does not have a domain-specific Forge DNS record to check in; obtain it from the authenticated domain configuration.
