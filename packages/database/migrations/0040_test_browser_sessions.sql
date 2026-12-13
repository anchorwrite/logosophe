-- Keep reusable links separate from revocable browser sessions. Additive and retry-safe.
CREATE TABLE IF NOT EXISTS TestBrowserSessions (
  Token TEXT PRIMARY KEY REFERENCES "session"(token) ON DELETE CASCADE,
  TestSessionId INTEGER NOT NULL REFERENCES TestSessions(Id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_test_browser_link ON TestBrowserSessions(TestSessionId);
CREATE TRIGGER IF NOT EXISTS revoke_test_browser_sessions BEFORE DELETE ON TestSessions BEGIN
  DELETE FROM "session" WHERE token IN (SELECT Token FROM TestBrowserSessions WHERE TestSessionId = OLD.Id);
END;
CREATE TRIGGER IF NOT EXISTS revoke_test_grant_browser_sessions BEFORE DELETE ON "session" BEGIN
  DELETE FROM "session" WHERE token IN (SELECT b.Token FROM TestBrowserSessions b
    JOIN TestSessions t ON t.Id = b.TestSessionId WHERE t.SessionToken = OLD.token);
END;
