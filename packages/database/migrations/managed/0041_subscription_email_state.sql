-- Delivery state only; no historical account changes. Retry-safe on deploy.
CREATE TABLE IF NOT EXISTS SubscriberEmailState (
 Email TEXT PRIMARY KEY REFERENCES Subscribers(Email) ON DELETE CASCADE,
 Language TEXT NOT NULL DEFAULT 'en' CHECK(Language IN ('en','es','fr','de','nl')),
 Origin TEXT NOT NULL,
 VerificationSentAt TEXT,
 ActivationClaim TEXT,
 WelcomeState TEXT NOT NULL DEFAULT 'pending' CHECK(WelcomeState IN ('pending','sending','sent','failed'))
);
