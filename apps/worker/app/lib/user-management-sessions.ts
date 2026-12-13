/** Read-only dashboard expressions. Session validity is not evidence of presence. */
export function userManagementSessionSql(includeMobileSessions: boolean, restrictActivityToTenants = false) {
  const webSessionCount = `(SELECT COUNT(*) FROM "session" ws
    WHERE ws.userId = u.id AND julianday(ws.expiresAt) > julianday('now')
      AND NOT EXISTS (SELECT 1 FROM TestSessions link
        WHERE link.SessionToken = ws.token AND link.LastAccessed IS NULL))`;
  // Logosophe has no companion app or MobileSessions table.
  const mobileSessionCount = includeMobileSessions ? `(SELECT COUNT(*) FROM MobileSessions ms
    WHERE u.id IS NOT NULL AND ms.email = combined_users.user_email AND julianday(ms.expires_at) > julianday('now')
      AND (ms.TestSessionId IS NULL OR EXISTS (
        SELECT 1 FROM TestSessions link JOIN "session" grant_session ON grant_session.token = link.SessionToken
        WHERE link.Id = ms.TestSessionId AND julianday(grant_session.expiresAt) > julianday('now'))))` : '0';
  const sessionCount = `(${webSessionCount} + ${mobileSessionCount})`;
  const hasActiveSession = `(${sessionCount} > 0)`;
  const lastLogin = `(SELECT strftime('%Y-%m-%dT%H:%M:%fZ', login.at) FROM (
    SELECT Timestamp AS at FROM SystemLogs
      WHERE UserEmail = combined_users.user_email AND ActivityType = 'signin' AND COALESCE(IsDeleted,0) = 0
    UNION ALL
    SELECT ws.createdAt FROM "session" ws WHERE ws.userId = u.id
      AND NOT EXISTS (SELECT 1 FROM TestSessions link WHERE link.SessionToken = ws.token)
    UNION ALL
    SELECT LastAccessed FROM TestSessions WHERE TestUserEmail = combined_users.user_email
    ${includeMobileSessions ? 'UNION ALL SELECT created_at FROM MobileSessions WHERE email = combined_users.user_email' : ''}
    ) login WHERE julianday(login.at) IS NOT NULL AND julianday(login.at) <= julianday('now')
    ORDER BY julianday(login.at) DESC LIMIT 1)`;
  // Attribute the actor, never TargetId/TargetName: an admin action on a user
  // must not make that user appear active. Deleted/future/invalid logs are excluded.
  const activityWhere = `sl.UserEmail = combined_users.user_email AND COALESCE(sl.IsDeleted,0) = 0
    AND julianday(sl.Timestamp) IS NOT NULL AND julianday(sl.Timestamp) <= julianday('now')
    ${restrictActivityToTenants ? "AND (NULLIF(sl.TenantId,'') IS NULL OR sl.TenantId IN (SELECT TenantId FROM activity_tenants))" : ''}`;
  const lastActivity = `(SELECT strftime('%Y-%m-%dT%H:%M:%fZ',sl.Timestamp) FROM SystemLogs sl
    WHERE ${activityWhere} ORDER BY julianday(sl.Timestamp) DESC, sl.Id DESC LIMIT 1)`;
  const lastActivityType = `(SELECT sl.ActivityType FROM SystemLogs sl
    WHERE ${activityWhere} ORDER BY julianday(sl.Timestamp) DESC, sl.Id DESC LIMIT 1)`;
  const hasSignedIn = `(${hasActiveSession} OR ${lastLogin} IS NOT NULL OR EXISTS (
    SELECT 1 FROM SystemLogs WHERE UserEmail = combined_users.user_email
      AND ActivityType = 'signout' AND COALESCE(IsDeleted,0) = 0
      AND julianday(Timestamp) IS NOT NULL AND julianday(Timestamp) <= julianday('now')))`;
  return {webSessionCount,mobileSessionCount,sessionCount,hasActiveSession,lastLogin,lastActivity,lastActivityType,hasSignedIn};
}
