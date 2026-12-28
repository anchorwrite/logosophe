# Logosophe email delivery

Contact forms and tenant applications are delivered directly by the main Logosophe Worker through Resend, using the same existing `AUTH_RESEND_KEY` as account email. They use `EMAIL_FROM_ADDRESS` and the fixed `EMAIL_TO_ADDRESS` in the main Worker configuration. The sender's submitted address is included in the message body and never determines the delivery recipient.

The separate `email-worker` workspace, `deploy:email` script and GitHub Actions email deployment workflow have been removed. The root build now builds the application alone. No old submission history is read, copied or migrated, and no new raw form submissions are saved in D1. The action audit stores anonymous submission identifiers and field names, without form contents or claimed identities.

The retired worker was configured to use the same Logosophe D1 database as the main app. Do not delete that database. This source change does not delete a deployed Worker, alter its secrets, or drop any submission tables. After both production forms were tested successfully, the obsolete deployed `logosophe-email` Worker and unused `EMAIL_WORKER_URL` secret were removed. The shared D1 database remains in place.

Local forms use the same environment-resolved provider key as the application. They no longer forward requests to the production email Worker. Delivery still sends real email when a real key is configured; automated regression tests replace the provider with a local stub and send no email.

Input lengths and field types are bounded; HTML is escaped. Public forms remain public endpoints. SMTP migration and deployment-level spam protection are separate configuration decisions.

Subscription verification and welcome delivery capture language and trusted origin separately from authentication. See [subscription safeguards](./tenant-workflow-followups.md) and [Resend Forge activation](./RESEND_FORGE.md).
