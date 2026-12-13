// A reusable sign-in link is a grant, never an authenticated browser session.
export async function isTestLinkToken(db: D1Database, token: string) {
  return !!await db.prepare('SELECT 1 FROM TestSessions WHERE SessionToken = ?').bind(token).first();
}

export async function logoutUser(db: D1Database, email: string, userId: string) {
  const statements = [db.prepare(`DELETE FROM "session" WHERE userId = ?
    AND NOT EXISTS (SELECT 1 FROM TestSessions t WHERE t.SessionToken = "session".token)`)
    .bind(userId)];

  const results = await db.batch(statements);
  return results.slice(0, 1).reduce((sum, result) => sum + result.meta.changes, 0);
}

// Recheck grant validity in the insert so concurrent explicit revocation fails closed.
export async function createTestBrowserSession(db: D1Database, token: string) {
  const now = new Date().toISOString();
  const grant = await db.prepare(`SELECT t.Id, s.expiresAt FROM TestSessions t
    JOIN "session" s ON s.token = t.SessionToken
    JOIN "user" u ON u.id = s.userId AND u.email = t.TestUserEmail
    WHERE t.SessionToken = ? AND julianday(s.expiresAt) > julianday(?) AND COALESCE(u.banned, 0) = 0`)
    .bind(token, now).first<{ Id: number; expiresAt: string }>();
  if (!grant) return null;
  const browserToken = crypto.randomUUID();
  const expiresAt = new Date(Math.min(Date.parse(grant.expiresAt), Date.now() + 30 * 86400000)).toISOString();
  const [created] = await db.batch([
    db.prepare(`INSERT INTO "session" (id, userId, token, expiresAt, createdAt, updatedAt)
      SELECT ?, u.id, ?, ?, ?, ? FROM TestSessions t
      JOIN "session" s ON s.token = t.SessionToken
      JOIN "user" u ON u.id = s.userId AND u.email = t.TestUserEmail
      WHERE t.Id = ? AND t.SessionToken = ? AND julianday(s.expiresAt) > julianday(?) AND COALESCE(u.banned, 0) = 0`)
      .bind(crypto.randomUUID(), browserToken, expiresAt, now, now, grant.Id, token, now),
    db.prepare(`INSERT INTO TestBrowserSessions (Token, TestSessionId)
      SELECT token, ? FROM "session" WHERE token = ?`).bind(grant.Id, browserToken),
    db.prepare(`INSERT INTO SystemLogs (LogType, Timestamp, UserEmail, Provider, ActivityType, AccessType)
      SELECT 'authentication', ?, TestUserEmail, 'test', 'signin', 'auth' FROM TestSessions WHERE Id = ?
      AND EXISTS (SELECT 1 FROM "session" WHERE token = ?)`)
      .bind(now, grant.Id, browserToken),
    db.prepare(`UPDATE TestSessions SET LastAccessed = ? WHERE Id = ?
      AND EXISTS (SELECT 1 FROM "session" WHERE token = ?)`)
      .bind(now, grant.Id, browserToken),
  ]);
  return created.meta.changes ? { token: browserToken, expiresAt } : null;
}

// Run for the auth API as well as server-side auth(), including legacy cookies.
export function testLinkAuthGuard(db: D1Database) {
  return async (ctx: {
    path?: string;
    context: { authCookies: { sessionToken: { name: string } }; secret: string };
    getSignedCookie: (name: string, secret: string) => Promise<string | false | null>;
    error: (status: 'UNAUTHORIZED', body: { message: string }) => unknown;
  }) => {
    if (ctx.path === '/sign-out') return;
    const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
    if (token && await isTestLinkToken(db, token)) {
      // A null before-hook return would be ignored by Better Auth. Clear the
      // cookie for this lookup so its normal get-session endpoint returns null.
      if (ctx.path === '/get-session') return { context: { headers: new Headers({ cookie: '' }) } };
      throw ctx.error('UNAUTHORIZED', { message: 'Use the sign-in link to start a new browser session.' });
    }
  };
}
