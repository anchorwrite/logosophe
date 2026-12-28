/** Action audit trail only. Operational errors belong in Worker diagnostics.
 * Callers supply authenticated identities and explicit, non-content metadata. */
export type AuditEvent = {
  actor: string;
  tenant?: string | null;
  action: string;
  target: string;
  category?: string;
  access?: 'write' | 'delete' | 'read' | 'admin';
  details?: Partial<Record<'fields' | 'files' | 'roles' | 'previousRoles' | 'roleId' | 'permissionId' |
    'previous' | 'next' | 'status' | 'count' | 'sourceId' | 'language' | 'provider' | 'policyVersion' |
    'enabled' | 'suggest' | 'retireAt' | 'mode' | 'dailyMicrodollars' | 'requestsPerMinute' |
    'speechEnabled' | 'speechCharactersPerDay' | 'revision' | 'tenantIds' | 'previousTenantIds',
    string | number | boolean | null | string[]>>;
};

function values(event: AuditEvent) {
  if (!event.actor || !event.target || !/^[a-z][a-z0-9_.-]{0,95}$/.test(event.action)) throw new Error('Invalid audit identity or action');
  const details = event.details ?? {};
  // Reject unexpected runtime keys too. Never serialize a request/body or an exception.
  const keys = new Set(['fields','files','roles','previousRoles','roleId','permissionId','previous','next','status','count','sourceId','language','provider','policyVersion','enabled','suggest','retireAt','mode','dailyMicrodollars','requestsPerMinute','speechEnabled','speechCharactersPerDay','revision','tenantIds','previousTenantIds']);
  for (const [key, value] of Object.entries(details)) {
    if (!keys.has(key) || !(value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) ||
      typeof value === 'string' && value.length <= 1000 || Array.isArray(value) && value.length <= 200 && value.every(v => typeof v === 'string' && v.length <= 320))) {
      throw new Error('Invalid audit details');
    }
  }
  return [event.category ?? 'system_operations', event.actor, event.tenant ?? 'system', event.action,
    event.access ?? 'write', event.target, JSON.stringify({ outcome: 'completed', ...details })];
}

/** Append to the same D1 batch as a mutation. changedOnly must immediately
 * follow that mutation so SQLite changes() prevents phantom success events. */
export function auditStatement(db: D1Database, event: AuditEvent, changedOnly = false) {
  return db.prepare(`INSERT INTO SystemLogs(LogType,Timestamp,UserEmail,TenantId,ActivityType,AccessType,TargetId,Metadata)
    SELECT ?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?,?,?,?,?,? ${changedOnly ? 'WHERE changes()>0' : ''}`).bind(...values(event));
}

export async function auditedMutation(db: D1Database, mutation: D1PreparedStatement, event: AuditEvent) {
  const result = await db.batch([mutation, auditStatement(db, event, true)]);
  return result[0];
}

/** For actions completed across storage/services. Do not use for errors or reads. */
export async function recordAudit(db: D1Database, event: AuditEvent) {
  await auditStatement(db, event).run();
}

