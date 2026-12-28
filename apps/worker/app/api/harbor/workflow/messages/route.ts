import {assertWorkflowMedia} from '@/lib/workflow-media';
import {tenantContentIds} from '@/lib/tenant-content-access';
import {isTenantAdminFor} from '@/lib/access';
import {dashboardWriteOrigin} from '@/lib/tenant-dashboard-api';
import { NextRequest, NextResponse } from 'next/server';
import { checkAccess } from '@/lib/access-control';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { isSystemAdmin } from '@/lib/access';
import { NormalizedLogging, extractRequestContext } from '@/lib/normalized-logging';

export async function POST(request: NextRequest) {
  try {
    const access = await checkAccess({
      requireAuth: true,
      allowedRoles: ['admin', 'tenant', 'author', 'editor', 'agent', 'reviewer', 'subscriber']
    });

    if (!access.hasAccess || !access.email) {
      return NextResponse.json(
        { success: false, error: 'You do not have permission to send workflow messages' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const tenantId = searchParams.get('tenantId');
    const workflowId = searchParams.get('workflowId');

    if (!tenantId || !workflowId) {
      return NextResponse.json(
        { success: false, error: 'Missing required parameters: tenantId and workflowId' },
        { status: 400 }
      );
    }

    // Get database context
    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;
    const enabled=await db.prepare("SELECT Value FROM SystemSettings WHERE Key='workflow_enabled'").first<{Value:string}>();
    if(enabled?.Value!=='true')return NextResponse.json({error:'Workflow system is disabled'},{status:409});
    if(!await dashboardWriteOrigin(request))return NextResponse.json({error:'Same-origin request required'},{status:403});
    if(!(await tenantContentIds(db,access.email)).includes(tenantId)||!await db.prepare('SELECT 1 FROM Workflows WHERE Id=? AND TenantId=?').bind(workflowId,tenantId).first())return NextResponse.json({error:'Access denied to workflow tenant'},{status:403});

    // Check if user is system admin (Credentials table with admin role)
    const isAdmin = await isSystemAdmin(access.email, db);
    
    if (isAdmin) {
      // System admins have full access to all tenants
      // Continue with message sending
    } else {
      // Check if user is a tenant admin (Credentials table with tenant role)
      const tenantAdminCheck=await isTenantAdminFor(access.email,tenantId,db);

      if (tenantAdminCheck) {
        // Tenant admins have full access within their assigned tenants
        // We need to verify they have access to this specific tenant
        const tenantAccessCheck = await db.prepare(`
          SELECT 1 FROM TenantUsers WHERE Email = ? AND TenantId = ?
        `).bind(access.email, tenantId).first();

        if (!tenantAccessCheck) {
          return NextResponse.json(
            { success: false, error: 'You do not have access to this tenant' },
            { status: 403 }
          );
        }
      } else {
        // Regular users need specific role assignments in the tenant
        // Follow the proper role checking logic from .cursorules
        
        // 1. Check TenantUsers table for base role
        const tenantUserCheck = await db.prepare(`
          SELECT RoleId FROM TenantUsers WHERE Email = ? AND TenantId = ?
        `).bind(access.email, tenantId).first<{ RoleId: string }>();

        // 2. Check UserRoles table for additional roles
        const userRolesCheck = await db.prepare(`
          SELECT RoleId FROM UserRoles WHERE Email = ? AND TenantId = ?
        `).bind(access.email, tenantId).all<{ RoleId: string }>();

        // 3. Collect all user roles
        const userRoles: string[] = [];
        
        if (tenantUserCheck) {
          userRoles.push(tenantUserCheck.RoleId);
        }
        
        if (userRolesCheck.results) {
          userRoles.push(...userRolesCheck.results.map(r => r.RoleId));
        }

        // 4. Check if user has any role that allows sending workflow messages
        const allowedRoles = ['author', 'editor', 'agent', 'reviewer', 'subscriber'];
        const hasAllowedRole = userRoles.some(role => allowedRoles.includes(role));
        
        if (!hasAllowedRole) {
          return NextResponse.json(
            { success: false, error: 'Your role does not allow sending workflow messages' },
            { status: 403 }
          );
        }
      }
    }

    // Verify the user has access to this workflow
    const workflowAccessCheck = await db.prepare(`
      SELECT 1 FROM WorkflowParticipants 
      WHERE WorkflowId = ? AND ParticipantEmail = ?
    `).bind(workflowId, access.email).first();

    if (!workflowAccessCheck) {
      return NextResponse.json(
        { success: false, error: 'You do not have access to this workflow' },
        { status: 403 }
      );
    }

    // Verify the workflow is still active
    const workflowStatusCheck = await db.prepare(`
      SELECT Status FROM Workflows WHERE Id = ?
    `).bind(workflowId).first<{ Status: string }>();

    if (!workflowStatusCheck || workflowStatusCheck.Status !== 'active') {
      return NextResponse.json(
        { success: false, error: 'This workflow is no longer active' },
        { status: 400 }
      );
    }

    const requestData = await request.json() as {
      content: string;
      messageType?: 'request' | 'response' | 'upload' | 'share_link' | 'review';
      mediaFileIds?: number[];
    };

    if (!requestData.content && (!requestData.mediaFileIds || requestData.mediaFileIds.length === 0)) {
      return NextResponse.json(
        { success: false, error: 'Message content or media files are required' },
        { status: 400 }
      );
    }

    if(requestData.mediaFileIds!==undefined){
      if(!Array.isArray(requestData.mediaFileIds)||requestData.mediaFileIds.length>20||requestData.mediaFileIds.some(id=>!Number.isSafeInteger(id)||id<1))return NextResponse.json({error:'Invalid attachments'},{status:400});
      for(const mediaId of requestData.mediaFileIds){
        try{await assertWorkflowMedia(db,access.email,tenantId,mediaId,isAdmin||await isTenantAdminFor(access.email,tenantId,db));}catch{return NextResponse.json({error:'Attachment access denied'},{status:403});}
      }
    }
    const messageId = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    // Create the message in the database
    const messageQuery = `
      INSERT INTO WorkflowMessages (Id, WorkflowId, SenderEmail, Content, MessageType, CreatedAt)
      VALUES (?, ?, ?, ?, ?, ?)
    `;

    const messageResult = await db.prepare(messageQuery).bind(
      messageId,
      workflowId,
      access.email,
      requestData.content || '',
      requestData.messageType || 'response',
      createdAt
    ).run();

    // If media files are attached, create separate messages for each
    const mediaMessageIds: string[] = [];
    if (requestData.mediaFileIds && requestData.mediaFileIds.length > 0) {
      for (const mediaFileId of requestData.mediaFileIds) {
        const mediaMessageId = crypto.randomUUID();
        mediaMessageIds.push(mediaMessageId);
        
        await db.prepare(`
          INSERT INTO WorkflowMessages (Id, WorkflowId, SenderEmail, MessageType, MediaFileId, Content, CreatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).bind(
          mediaMessageId,
          workflowId,
          access.email,
          'share_link',
          mediaFileId,
          '📎 Attached: ' + (await getMediaFileName(db, mediaFileId)),
          createdAt
        ).run();
      }
    }

    // Create read tracking records for all participants (except sender)
    const participantsQuery = `
      SELECT ParticipantEmail FROM WorkflowParticipants 
      WHERE WorkflowId = ? AND ParticipantEmail != ?
    `;
    
    const participants = await db.prepare(participantsQuery)
      .bind(workflowId, access.email)
      .all() as { results: { ParticipantEmail: string }[] };

    if (participants.results) {
      // Create read tracking for the main message
      for (const participant of participants.results) {
        await db.prepare(`
          INSERT OR IGNORE INTO WorkflowMessageRecipients 
          (WorkflowMessageId, ParticipantEmail, IsRead, CreatedAt)
          VALUES (?, ?, FALSE, ?)
        `).bind(messageId, participant.ParticipantEmail, createdAt).run();
      }

      // Create read tracking for media messages if any
      if (mediaMessageIds.length > 0) {
        for (const mediaMessageId of mediaMessageIds) {
          for (const participant of participants.results) {
            await db.prepare(`
              INSERT OR IGNORE INTO WorkflowMessageRecipients 
              (WorkflowMessageId, ParticipantEmail, IsRead, CreatedAt)
              VALUES (?, ?, FALSE, ?)
            `).bind(mediaMessageId, participant.ParticipantEmail, createdAt).run();
          }
        }
      }
    }

    // Log the message sending
    try {
      const normalizedLogging = new NormalizedLogging(db);
      const { ipAddress, userAgent } = extractRequestContext(request);
      await normalizedLogging.logMessagingOperations({
        userEmail: access.email,
        tenantId: tenantId,
        activityType: 'workflow_message_sent',
        accessType: 'write',
        targetId: workflowId,
        targetName: `Message in workflow ${workflowId}`,
        ipAddress,
        userAgent,
        metadata: {
          messageType: requestData.messageType || 'response',
          hasMediaFiles: requestData.mediaFileIds ? requestData.mediaFileIds.length > 0 : false,
          mediaFileCount: requestData.mediaFileIds ? requestData.mediaFileIds.length : 0
        }
      });
    } catch (logError) {
      console.error('Failed to log message sending:', logError);
      // Continue with message sending even if logging fails
    }

    return NextResponse.json({
      success: true,
      messageId,
      message: 'Message sent successfully'
    });
  } catch (error) {
    console.error('Error in workflow messages API route:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// Helper function to get media file name
async function getMediaFileName(db: any, mediaFileId: number): Promise<string> {
  try {
    const mediaFile = await db.prepare(`
      SELECT FileName FROM MediaFiles WHERE Id = ?
    `).bind(mediaFileId).first() as { FileName: string } | null;
    
    return mediaFile ? mediaFile.FileName : 'Unknown file';
  } catch (error) {
    console.error('Error getting media file name:', error);
    return 'Unknown file';
  }
} 