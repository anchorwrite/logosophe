type Account = { id: string; email: string };
type Row = { _rowid: number; [column: string]: unknown };
type ForeignKey = { child: string; parent: string; id: number; from: string; to: string; on_delete: string };

const identityColumns: Record<string,string[]> = {
 user:['email'],users:['email'],Credentials:['Email'],Subscribers:['Email'],Preferences:['Email','UserEmail'],
 TenantUsers:['Email'],UserRoles:['Email'],SubscriberHandles:['SubscriberEmail'],
 TestSessions:['TestUserEmail','CreatedBy'],verification:['identifier'],verification_tokens:['identifier'],
 MediaFiles:['UploadedBy'],MediaShareLinks:['CreatedBy'],PublishedContent:['PublisherId'],UserAvatars:['UserId','UploadedBy'],
 GPSTracking:['user_id'],SystemLogs:['UserId','UserEmail','TargetId'],UserActivity:['UserId','Email'],
 ContactSubmissions:['email','HandleEmail'],TenantSubmissions:['email'],
 Messages:['SenderEmail'],MessageRecipients:['RecipientEmail'],MessageRateLimits:['SenderEmail'],UserBlocks:['BlockerEmail','BlockedEmail'],
 Workflows:['InitiatorEmail'],WorkflowHistory:['InitiatorEmail','EventPerformedBy','PerformedBy','CompletedBy','DeletedBy'],
 WorkflowParticipants:['ParticipantEmail'],WorkflowMessages:['SenderEmail'],WorkflowMessageRecipients:['ParticipantEmail'],WorkflowInvitations:['InviterEmail','InviteeEmail'],
 ContentUsage:['UserEmail'],ContentRatings:['RaterEmail'],BlogComments:['AuthorEmail'],SubscriberPageViews:['ViewerEmail'],
};
const subscriberTables = new Set(['Subscribers', 'TenantUsers', 'UserRoles', 'SubscriberHandles', 'MediaFiles', 'MediaShareLinks', 'PublishedContent', 'GPSTracking', 'Messages', 'MessageRecipients', 'MessageRateLimits', 'UserBlocks', 'Workflows', 'WorkflowHistory', 'WorkflowParticipants', 'WorkflowMessages', 'WorkflowMessageRecipients', 'WorkflowInvitations', 'ContentUsage', 'ContentRatings', 'BlogComments', 'SubscriberPageViews', 'ContactSubmissions']);

const quote = (value: string) => '"' + value.replace(/"/g, '""') + '"';
const placeholders = (values: unknown[]) => values.map(() => '?').join(',');
function chunks<T>(values: T[]) {
  return Array.from({ length: Math.ceil(values.length / 80) }, (_, index) => values.slice(index * 80, index * 80 + 80));
}

export async function planAccountErasure(db: D1Database, account: Account, preserveAudit = true, subscriberOnly = false) {
  const legacyTable = await db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'users'").first();
  const legacy = legacyTable
    ? await db.prepare('SELECT id FROM users WHERE email = ?').bind(account.email).first<{ id: string }>()
    : null;
  const identities = [...new Set([account.email, account.id, ...(legacy ? [legacy.id] : [])])];
  // Production D1 rejects PRAGMA access to its internal tables.
  const applicationTables = "m.type = 'table' AND m.name NOT GLOB '_cf_*' AND m.name NOT GLOB 'sqlite_*'";
  const [columns, keys] = await db.batch<{ table_name: string; column_name: string } | ForeignKey>([
    db.prepare(`SELECT m.name AS table_name, p.name AS column_name
      FROM sqlite_schema m JOIN pragma_table_info(m.name) p WHERE ${applicationTables}`),
    db.prepare(`SELECT m.name AS child, f."table" AS parent, f.id, f."from", f."to", f.on_delete
      FROM sqlite_schema m JOIN pragma_foreign_key_list(m.name) f WHERE ${applicationTables}`),
  ]);
  const selected = new Map<string, Map<number, Row>>();
  function add(table: string, rows: Row[]) {
    if (!rows.length) return false;
    const existing = selected.get(table) ?? new Map<number, Row>();
    const before = existing.size;
    for (const row of rows) existing.set(row._rowid, row);
    selected.set(table, existing);
    return existing.size !== before;
  }

  const roots = Object.entries(identityColumns).flatMap(([table, names]) => {
    if ((preserveAudit && table === 'SystemLogs') || (subscriberOnly && !subscriberTables.has(table))) return [];
    const present = names.filter(name => columns.results.some(column =>
      'table_name' in column && column.table_name === table && column.column_name === name));
    if (!present.length) return [];
    const sql = present.map(name => `${quote(name)} IN (${placeholders(identities)})`).join(' OR ');
    return [{ table, statement: db.prepare(`SELECT rowid AS _rowid, * FROM ${quote(table)} WHERE ${sql}`)
      .bind(...present.flatMap(() => identities)) }];
  });
  const initial = await db.batch<Row>(roots.map(root => root.statement));
  for (const [index, root] of roots.entries()) add(root.table, initial[index].results);

  // Follow complete foreign keys, including composite tenant membership keys.
  // Nullable references with SET NULL survive according to the schema.
  const relationships = new Map<string, ForeignKey[]>();
  for (const key of keys.results) {
    if (!('child' in key) || key.on_delete === 'SET NULL') continue;
    const id = `${key.child}:${key.id}`;
    relationships.set(id, [...(relationships.get(id) ?? []), key]);
  }

  let changed = true;
  while (changed) {
    changed = false;
    const lookups = [...relationships.values()].flatMap(group => {
      const { child, parent } = group[0];
      const rows = selected.get(parent);
      if (!rows) return [];
      const join = group.map(key => `c.${quote(key.from)} = p.${quote(key.to)}`).join(' AND ');
      return chunks([...rows.keys()]).map(ids => ({
        child,
        statement: db.prepare(`SELECT c.rowid AS _rowid, c.* FROM ${quote(child)} c
          JOIN ${quote(parent)} p ON ${join} WHERE p.rowid IN (${placeholders(ids)})`).bind(...ids),
      }));
    });
    if (!lookups.length) break;
    const children = await db.batch<Row>(lookups.map(lookup => lookup.statement));
    for (const [index, lookup] of lookups.entries()) {
      if (add(lookup.child, children[index].results)) changed = true;
    }
  }
  return selected;
}

export type WebErasureEnv = { DB:D1Database;MEDIA_BUCKET?:R2Bucket };
async function eraseOwnedData(env: WebErasureEnv, email:string, subscriberOnly=false) {
  const { DB:db }=env;
  const user=await db.prepare('SELECT id FROM "user" WHERE email=?').bind(email).first<{id:string}>();
  const account={id:user?.id??email,email};
  const selected=await planAccountErasure(db,account,true,subscriberOnly);
  const schema=await db.prepare(`SELECT m.name AS table_name,p.name AS column_name FROM sqlite_schema m
    JOIN pragma_table_info(m.name) p WHERE m.type='table' AND m.name NOT GLOB '_cf_*' AND m.name NOT GLOB 'sqlite_*'`).all<{table_name:string;column_name:string}>();
  const storageTables=['MediaFiles','UserAvatars','MessageAttachments'].filter(table=>schema.results.some(column=>column.table_name===table&&column.column_name==='R2Key'));
  const keys = new Set<string>();
  for (const table of storageTables) {
    for (const row of selected.get(table)?.values() ?? []) {
      if (typeof row.R2Key === 'string' && row.R2Key && !row.IsPreset) keys.add(row.R2Key);
    }
  }

  // Keep objects still referenced by other records, including shared presets.
  for (const part of chunks([...keys])) {
    const references = await db.batch<{ _rowid: number; R2Key: string; IsPreset: number }>(
      storageTables.map(table => db.prepare(`SELECT rowid AS _rowid, R2Key, ${table === 'UserAvatars' ? 'IsPreset' : '0 AS IsPreset'}
        FROM ${quote(table)} WHERE R2Key IN (${placeholders(part)})`).bind(...part)),
    );
    for (const [index, table] of storageTables.entries()) {
      for (const row of references[index].results) {
        if (row.IsPreset || !selected.get(table)?.has(row._rowid)) keys.delete(row.R2Key);
      }
    }
  }

  if(keys.size&&!env.MEDIA_BUCKET)throw new Error('Media storage is required for deletion');
  for(const part of chunks([...keys]))await env.MEDIA_BUCKET!.delete(part);

  // D1 executes a batch as a transaction. Keep the account until all of its
  // dependent rows and backing sessions can be removed.
  const statements = [db.prepare('PRAGMA defer_foreign_keys = ON')];
  // These relationships are stored without foreign keys.
  for (const part of chunks(schema.results.some(column=>column.table_name==='WorkflowHistory'&&column.column_name==='WorkflowId') ? [...(selected.get('Workflows')?.values() ?? [])].map(row=>row.Id) : [])) {
    statements.push(db.prepare(`DELETE FROM WorkflowHistory WHERE WorkflowId IN (${placeholders(part)})`).bind(...part));
  }
  for (const [table, contentType] of [['SubscriberBlogPosts', 'blog_post'], ['SubscriberAnnouncements', 'announcement']]) {
    for (const part of chunks(schema.results.some(column=>column.table_name==='ContentLinks'&&column.column_name==='ContentType') ? [...(selected.get(table)?.values() ?? [])].map(row=>row.Id) : [])) {
      statements.push(
        db.prepare(`DELETE FROM ContentLinks WHERE ContentType = ? AND ContentId IN (${placeholders(part)})`)
          .bind(contentType, ...part),
        db.prepare(`DELETE FROM ContentLinks WHERE LinkedContentType = ? AND LinkedContentId IN (${placeholders(part)})`)
          .bind(contentType, ...part),
      );
    }
  }
  const tables = [...selected.keys()].filter(table => table !== 'user');
  tables.push('user');
  for (const table of tables) {
    for (const part of chunks([...(selected.get(table)?.keys() ?? [])])) {
      statements.push(db.prepare(`DELETE FROM ${quote(table)} WHERE rowid IN (${placeholders(part)})`).bind(...part));
    }
  }
  if(!subscriberOnly)statements.push(db.prepare(`DELETE FROM verification
    WHERE CASE WHEN json_valid(value) THEN lower(json_extract(value, '$.email')) END=lower(?)`).bind(email));
  else statements.push(db.prepare(`UPDATE "user" SET role='user',updatedAt=? WHERE email=? AND role='subscriber'`).bind(new Date().toISOString(),email));
  await db.batch(statements);
}

export const eraseAccount=(env:WebErasureEnv,email:string)=>eraseOwnedData(env,email);
export const eraseSubscriber=(env:WebErasureEnv,email:string)=>eraseOwnedData(env,email,true);
