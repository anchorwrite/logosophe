import {auditStatement} from './audit-log';

export interface RetentionResult {
  success: boolean;
  disabled?: boolean;
  message: string;
  retentionDays: number;
  hardDeleteDelay: number;
  archiveResult: {archived:number;errors:number};
  hardDeleteResult: {deleted:number;errors:number};
  processed: number;
}
/** The same policy serves manual runs and cron. Delay is measured from the
 * retention cutoff, not from creation alone or an unrecorded archive date. */
export function retentionCutoffs(retentionDays:number,delay:number,now=Date.now()) {
  if(!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>3650||!Number.isInteger(delay)||delay<1||delay>365)throw Error('Invalid log retention settings');
  return {archive:new Date(now-retentionDays*86400000).toISOString(),purge:new Date(now-(retentionDays+delay)*86400000).toISOString()};
}
export async function runLogRetention(db:D1Database,actor:string,options:{manual?:boolean;now?:number}={}) : Promise<RetentionResult> {
  const rows=await db.prepare("SELECT Key,Value FROM SystemSettings WHERE Key IN ('log_retention_days','log_archive_enabled','log_hard_delete_delay')").all<{Key:string;Value:string}>();
  const settings=new Map(rows.results.map(r=>[r.Key,r.Value]));
  const retentionDays=Number(settings.get('log_retention_days')??90),hardDeleteDelay=Number(settings.get('log_hard_delete_delay')??7);
  const cutoffs=retentionCutoffs(retentionDays,hardDeleteDelay,options.now);
  if(settings.get('log_archive_enabled')==='false')return {success:false,disabled:true,message:'Log archiving is disabled. Enable it in Retention Policy Management first.',retentionDays,hardDeleteDelay,archiveResult:{archived:0,errors:0},hardDeleteResult:{deleted:0,errors:0},processed:0};
  const result=await db.batch([
    db.prepare('UPDATE SystemLogs SET IsDeleted=1 WHERE IsDeleted=0 AND julianday(Timestamp)<julianday(?)').bind(cutoffs.archive),
    auditStatement(db,{actor,action:'audit_logs_archived',target:'system_logs',details:{fields:['IsDeleted'],next:`retentionDays=${retentionDays}`}},true),
    db.prepare('DELETE FROM SystemLogs WHERE IsDeleted=1 AND julianday(Timestamp)<julianday(?)').bind(cutoffs.purge),
    auditStatement(db,{actor,action:'audit_archived_logs_purged',access:'delete',target:'archived_logs',details:{next:`entryAgeDays>${retentionDays+hardDeleteDelay}`}},true),
    ...(options.manual?[auditStatement(db,{actor,action:'manual_log_archive',access:'admin',target:'log-archive',details:{next:`retentionDays=${retentionDays};hardDeleteDelay=${hardDeleteDelay}`}})]:[]),
  ]);
  const archived=result[0].meta.changes||0,deleted=result[2].meta.changes||0;
  return {success:true,retentionDays,hardDeleteDelay,archiveResult:{archived,errors:0},hardDeleteResult:{deleted,errors:0},processed:archived+deleted,
    message:archived||deleted?`Archived ${archived} logs and permanently deleted ${deleted} eligible archived logs.`:`No logs are old enough to archive or delete. Active logs are retained for ${retentionDays} days; permanent deletion requires an entry age over ${retentionDays+hardDeleteDelay} days.`};
}
