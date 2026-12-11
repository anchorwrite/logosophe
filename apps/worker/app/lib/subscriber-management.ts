/** Dashboard maintenance only. Native/web enrollment and email-proof flows remain separate. */
export function subscriberRoleStatements(db: D1Database, email: string) {
  const eligible = `EXISTS(SELECT 1 FROM Subscribers s WHERE s.Email=? AND s.Active=1
    AND s.EmailVerified IS NOT NULL AND s.EmailVerified<>'' AND COALESCE(s.Banned,0)=0
    AND NOT EXISTS(SELECT 1 FROM "user" u WHERE u.email=s.Email AND COALESCE(u.banned,0)<>0))`;
  return [
    db.prepare(`DELETE FROM UserRoles WHERE Email=? AND RoleId='subscriber' AND NOT ${eligible}`).bind(email,email),
    db.prepare(`UPDATE TenantUsers SET RoleId='user',UpdatedAt=CURRENT_TIMESTAMP
      WHERE Email=? AND RoleId='subscriber' AND NOT ${eligible}`).bind(email,email),
    db.prepare(`UPDATE "user" SET role='user',updatedAt=? WHERE email=? AND role='subscriber' AND NOT ${eligible}`)
      .bind(new Date().toISOString(),email,email),
    db.prepare(`UPDATE "user" SET role='subscriber',updatedAt=? WHERE email=? AND (role IS NULL OR role='user')
      AND NOT EXISTS(SELECT 1 FROM Credentials WHERE Email=?) AND ${eligible}`)
      .bind(new Date().toISOString(),email,email,email),
    db.prepare(`INSERT INTO UserRoles(TenantId,Email,RoleId)
      SELECT TenantId,Email,'subscriber' FROM TenantUsers WHERE Email=? AND ${eligible}
      ON CONFLICT(TenantId,Email,RoleId) DO NOTHING`).bind(email,email),
  ];
}
